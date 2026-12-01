import type { Pool, PoolClient } from 'pg';
import { ChoferNoDisponible, ChoferNoHabilitado } from '../../dominio/chofer.js';
import { eventoDeCambio, eventoDeSolicitud } from '../../dominio/eventos.js';
import {
  AsignarSinAceptar,
  FinalizarSinTarifa,
  ViajeNoEncontrado,
  type FiltroViajes,
  type NuevoViaje,
  type ViajeRepositorio,
} from '../../dominio/puertos/viajes.js';
import type { Estimacion } from '../../dominio/tarifa.js';
import {
  asignarChofer,
  cambiarEstado,
  ESTADOS_ACTIVOS,
  finalizarConTarifa,
  type Actor,
  type CambioDeEstado,
  type EstadoViaje,
  type PedidoDeCambio,
  type Viaje,
} from '../../dominio/viaje.js';
import { esUuid, esViolacionUnica } from './errores-pg.js';
import { insertarEvento } from './outbox-pg.js';
import { enTransaccion } from './transaccion.js';

interface FilaViaje {
  id: string;
  pasajero_id: string;
  chofer_id: string | null;
  estado: EstadoViaje;
  origen_lat: number;
  origen_lng: number;
  destino_lat: number;
  destino_lng: number;
  distancia_estimada_metros: number;
  duracion_estimada_segundos: number;
  tarifa_estimada_centavos: number;
  // Las tres son null hasta que el viaje se finaliza (#27).
  distancia_real_metros: number | null;
  duracion_real_segundos: number | null;
  tarifa_final_centavos: number | null;
}

interface FilaCambio {
  desde: EstadoViaje;
  hacia: EstadoViaje;
  actor: Actor;
  fecha: Date;
  motivo: string | null;
}

// PostGIS guarda el punto como (longitud, latitud): X es lng e Y es lat.
const COLUMNAS = `id, pasajero_id, chofer_id, estado,
  ST_Y(origen::geometry) AS origen_lat, ST_X(origen::geometry) AS origen_lng,
  ST_Y(destino::geometry) AS destino_lat, ST_X(destino::geometry) AS destino_lng,
  distancia_estimada_metros, duracion_estimada_segundos, tarifa_estimada_centavos,
  distancia_real_metros, duracion_real_segundos, tarifa_final_centavos`;

type Conexion = Pool | PoolClient;

export class ViajeRepositorioPg implements ViajeRepositorio {
  constructor(private readonly pool: Pool) {}

  // El viaje y su evento ViajeSolicitado, juntos o ninguno.
  async crear(datos: NuevoViaje): Promise<Viaje> {
    return enTransaccion(this.pool, async (cliente) => {
      const { rows } = await cliente.query<FilaViaje>(
        `INSERT INTO viajes (pasajero_id, origen, destino, creado_en,
                             distancia_estimada_metros, duracion_estimada_segundos, tarifa_estimada_centavos)
         VALUES ($1, ST_SetSRID(ST_MakePoint($3, $2), 4326)::geography,
                     ST_SetSRID(ST_MakePoint($5, $4), 4326)::geography,
                     $6, $7, $8, $9)
         RETURNING ${COLUMNAS}`,
        [
          datos.pasajeroId,
          datos.origen.lat,
          datos.origen.lng,
          datos.destino.lat,
          datos.destino.lng,
          datos.solicitadoEn,
          datos.estimacion.metros,
          datos.estimacion.segundos,
          datos.estimacion.tarifaCentavos,
        ],
      );
      const viaje = aViaje(rows[0]!, []);
      await insertarEvento(cliente, eventoDeSolicitud(viaje, datos.solicitadoEn));
      return viaje;
    });
  }

  async buscarPorId(id: string): Promise<Viaje | null> {
    if (!esUuid(id)) return null;
    return leerViaje(this.pool, id, false);
  }

  // El problema central (ADR-004). Dos choferes que aceptan el mismo viaje a
  // la vez: los dos piden el bloqueo de la fila del viaje, uno lo obtiene y el
  // otro espera. Cuando el primero confirma, el segundo lee el viaje ya
  // asignado y asignarChofer() lo rechaza con ViajeNoDisponible.
  async aceptar(viajeId: string, choferId: string, fecha: Date): Promise<Viaje> {
    if (!esUuid(viajeId)) throw new ViajeNoEncontrado(viajeId);
    if (!esUuid(choferId)) throw new ChoferNoHabilitado(choferId);

    try {
      return await enTransaccion(this.pool, async (cliente) => {
        // Orden fijo: primero el viaje, después el chofer. Toda operación que
        // bloquee los dos tiene que seguir este orden; si una lo invirtiera,
        // dos transacciones podrían esperarse entre sí para siempre (deadlock).
        const viaje = await leerViaje(cliente, viajeId, true);
        if (!viaje) throw new ViajeNoEncontrado(viajeId);

        // Con el chofer bloqueado, otra aceptación del mismo chofer (de otro
        // viaje) espera acá hasta que esta termine.
        const { rows } = await cliente.query<{ habilitado: boolean; disponible: boolean }>(
          'SELECT habilitado, disponible FROM choferes WHERE usuario_id = $1 FOR UPDATE',
          [choferId],
        );
        const chofer = rows[0];
        if (!chofer) throw new ChoferNoHabilitado(choferId);

        // Tiene que ser una consulta aparte, después del bloqueo: en READ
        // COMMITTED cada consulta ve lo confirmado hasta que empieza. Si fuera
        // parte del SELECT de arriba, vería la base de antes de esperar y no
        // encontraría el viaje que el otro acaba de confirmar.
        const activo = await cliente.query(
          'SELECT 1 FROM viajes WHERE chofer_id = $1 AND estado = ANY($2) LIMIT 1',
          [choferId, ESTADOS_ACTIVOS],
        );

        const asignado = asignarChofer(
          viaje,
          {
            id: choferId,
            habilitado: chofer.habilitado,
            disponible: chofer.disponible,
            tieneViajeActivo: activo.rowCount !== 0,
          },
          fecha,
        );
        await guardarCambio(cliente, asignado);
        return asignado;
      });
    } catch (error) {
      // Solo pasa si alguien se saltea el bloqueo: la base es la segunda línea.
      if (esViolacionUnica(error, 'viajes_un_activo_por_chofer')) throw new ChoferNoDisponible(choferId);
      throw error;
    }
  }

  async cambiarEstado(viajeId: string, pedido: PedidoDeCambio): Promise<Viaje> {
    if (pedido.hacia === 'asignado') throw new AsignarSinAceptar();
    if (pedido.hacia === 'finalizado') throw new FinalizarSinTarifa();
    if (!esUuid(viajeId)) throw new ViajeNoEncontrado(viajeId);

    return enTransaccion(this.pool, async (cliente) => {
      // Solo se bloquea el viaje: el chofer queda libre solo, porque "ocupado"
      // se deduce de tener un viaje activo.
      const viaje = await leerViaje(cliente, viajeId, true);
      if (!viaje) throw new ViajeNoEncontrado(viajeId);

      const cambiado = cambiarEstado(viaje, pedido);
      await guardarCambio(cliente, cambiado);
      return cambiado;
    });
  }

  // Igual que cambiarEstado, con el viaje bloqueado: si dos pedidos de
  // finalizar llegan a la vez, el segundo espera, lo lee ya finalizado y la
  // tabla de transiciones lo rechaza. La tarifa final se guarda en el mismo
  // UPDATE que el estado, así no puede quedar uno sin el otro.
  // Dos consultas en total, sin importar cuántos viajes vengan: los viajes y
  // después todos sus historiales juntos (= ANY). Pedir el historial de a uno
  // serían 50 consultas para 50 viajes (el problema "N+1").
  async listar(filtro: FiltroViajes): Promise<Viaje[]> {
    const condiciones: string[] = [];
    const valores: unknown[] = [];
    if (filtro.pasajeroId !== undefined) {
      if (!esUuid(filtro.pasajeroId)) return [];
      valores.push(filtro.pasajeroId);
      condiciones.push(`pasajero_id = $${valores.length}`);
    }
    if (filtro.choferId !== undefined) {
      if (!esUuid(filtro.choferId)) return [];
      valores.push(filtro.choferId);
      condiciones.push(`chofer_id = $${valores.length}`);
    }
    if (filtro.soloEnCurso) condiciones.push(`estado IN ('solicitado', 'asignado', 'chofer_en_camino', 'en_curso')`);
    if (filtro.soloSolicitados) condiciones.push(`estado = 'solicitado'`);
    valores.push(filtro.limite);
    const donde = condiciones.length > 0 ? `WHERE ${condiciones.join(' AND ')}` : '';

    const { rows } = await this.pool.query<FilaViaje>(
      `SELECT ${COLUMNAS} FROM viajes ${donde} ORDER BY creado_en DESC, id LIMIT $${valores.length}`,
      valores,
    );
    if (rows.length === 0) return [];

    const cambios = await this.pool.query<FilaCambio & { viaje_id: string }>(
      `SELECT viaje_id, desde, hacia, actor, fecha, motivo FROM viaje_cambios
       WHERE viaje_id = ANY($1) ORDER BY id`,
      [rows.map((fila) => fila.id)],
    );
    return rows.map((fila) =>
      aViaje(
        fila,
        cambios.rows.filter((cambio) => cambio.viaje_id === fila.id),
      ),
    );
  }

  async finalizar(viajeId: string, tarifaFinal: Estimacion, fecha: Date): Promise<Viaje> {
    if (!esUuid(viajeId)) throw new ViajeNoEncontrado(viajeId);

    return enTransaccion(this.pool, async (cliente) => {
      const viaje = await leerViaje(cliente, viajeId, true);
      if (!viaje) throw new ViajeNoEncontrado(viajeId);

      const finalizado = finalizarConTarifa(viaje, tarifaFinal, fecha);
      await guardarCambio(cliente, finalizado);
      return finalizado;
    });
  }
}

async function leerViaje(conexion: Conexion, id: string, bloquear: boolean): Promise<Viaje | null> {
  const { rows } = await conexion.query<FilaViaje>(
    `SELECT ${COLUMNAS} FROM viajes WHERE id = $1 ${bloquear ? 'FOR UPDATE' : ''}`,
    [id],
  );
  if (!rows[0]) return null;

  const historial = await conexion.query<FilaCambio>(
    'SELECT desde, hacia, actor, fecha, motivo FROM viaje_cambios WHERE viaje_id = $1 ORDER BY id',
    [id],
  );
  return aViaje(rows[0], historial.rows);
}

// Guarda el estado nuevo y solo la última entrada del historial: las
// anteriores ya están y no se tocan. También su evento, si tiene, en la misma
// transacción (#41).
async function guardarCambio(cliente: PoolClient, viaje: Viaje): Promise<void> {
  const cambio = viaje.historial.at(-1)!;
  await cliente.query(
    `UPDATE viajes SET estado = $2, chofer_id = $3,
       distancia_real_metros = $4, duracion_real_segundos = $5, tarifa_final_centavos = $6
     WHERE id = $1`,
    [
      viaje.id,
      viaje.estado,
      viaje.choferId,
      viaje.tarifaFinal?.metros ?? null,
      viaje.tarifaFinal?.segundos ?? null,
      viaje.tarifaFinal?.tarifaCentavos ?? null,
    ],
  );
  await cliente.query(
    `INSERT INTO viaje_cambios (viaje_id, desde, hacia, actor, fecha, motivo)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [viaje.id, cambio.desde, cambio.hacia, cambio.actor, cambio.fecha, cambio.motivo],
  );
  const evento = eventoDeCambio(viaje);
  if (evento) await insertarEvento(cliente, evento);
}

function aViaje(fila: FilaViaje, historial: FilaCambio[]): Viaje {
  return {
    id: fila.id,
    pasajeroId: fila.pasajero_id,
    choferId: fila.chofer_id,
    origen: { lat: fila.origen_lat, lng: fila.origen_lng },
    destino: { lat: fila.destino_lat, lng: fila.destino_lng },
    estimacion: {
      metros: fila.distancia_estimada_metros,
      segundos: fila.duracion_estimada_segundos,
      tarifaCentavos: fila.tarifa_estimada_centavos,
    },
    tarifaFinal:
      fila.tarifa_final_centavos === null
        ? null
        : {
            metros: fila.distancia_real_metros!,
            segundos: fila.duracion_real_segundos!,
            tarifaCentavos: fila.tarifa_final_centavos,
          },
    estado: fila.estado,
    historial: historial.map(
      (c): CambioDeEstado => ({ desde: c.desde, hacia: c.hacia, actor: c.actor, fecha: c.fecha, motivo: c.motivo }),
    ),
  };
}

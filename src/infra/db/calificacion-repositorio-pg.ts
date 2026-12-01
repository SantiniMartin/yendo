import type { Pool } from 'pg';
import { CalificacionDuplicada, type Calificacion, type Parte } from '../../dominio/calificacion.js';
import { eventoDeCalificacion } from '../../dominio/eventos.js';
import type { CalificacionRepositorio } from '../../dominio/puertos/calificaciones.js';
import type { ResumenCalificaciones } from '../../dominio/promedio.js';
import { esUuid, esViolacionUnica } from './errores-pg.js';
import { insertarEvento } from './outbox-pg.js';
import { enTransaccion } from './transaccion.js';

interface FilaCalificacion {
  viaje_id: string;
  parte: Parte;
  calificador_id: string;
  calificado_id: string;
  puntaje: number;
  creada_en: Date;
}

export class CalificacionRepositorioPg implements CalificacionRepositorio {
  constructor(private readonly pool: Pool) {}

  // El doble click: dos INSERT iguales a la vez. No hace falta un SELECT ...
  // FOR UPDATE: el índice de la restricción UNIQUE (viaje_id, parte) hace
  // que el segundo INSERT espere a que el primero termine. Si el primero
  // confirma, el segundo falla con "violación de restricción única" (23505) y
  // se traduce a CalificacionDuplicada. Leer antes "¿ya calificó?" y después
  // insertar dejaría pasar a los dos (la misma ventana del ADR-004).
  async registrar(calificacion: Calificacion): Promise<Calificacion> {
    try {
      return await enTransaccion(this.pool, async (cliente) => {
        const { rows } = await cliente.query<FilaCalificacion>(
          `INSERT INTO calificaciones (viaje_id, parte, calificador_id, calificado_id, puntaje, creada_en)
           VALUES ($1, $2, $3, $4, $5, $6)
           RETURNING viaje_id, parte, calificador_id, calificado_id, puntaje, creada_en`,
          [
            calificacion.viajeId,
            calificacion.parte,
            calificacion.calificadorId,
            calificacion.calificadoId,
            calificacion.puntaje,
            calificacion.creadaEn,
          ],
        );
        const guardada = aCalificacion(rows[0]!);
        // El promedio del calificado (#26), en la misma transacción: si la
        // calificación es duplicada, el INSERT de arriba ya falló y esto no
        // corre; si algo falla después, se deshace todo junto.
        //
        // No se lee el promedio para escribirlo de nuevo: dos calificaciones
        // al mismo chofer a la vez leerían el mismo valor y una pisaría a la
        // otra (la "actualización perdida"). El UPDATE suma sobre el valor que
        // está en la fila: el segundo espera el lock de fila del primero y,
        // cuando este confirma, suma sobre el valor nuevo. Si es la primera
        // calificación del usuario y llegan dos a la vez, ON CONFLICT hace que
        // la segunda espere en la clave primaria y pase al UPDATE.
        await cliente.query(
          `INSERT INTO promedios_calificacion (usuario_id, cantidad, suma)
           VALUES ($1, 1, $2)
           ON CONFLICT (usuario_id) DO UPDATE
             SET cantidad = promedios_calificacion.cantidad + 1,
                 suma = promedios_calificacion.suma + EXCLUDED.suma`,
          [guardada.calificadoId, guardada.puntaje],
        );
        // En la misma transacción: si la calificación no se guarda, el evento
        // tampoco existe (ADR-007).
        await insertarEvento(cliente, eventoDeCalificacion(guardada));
        return guardada;
      });
    } catch (error) {
      if (esViolacionUnica(error, 'calificaciones_una_por_parte')) {
        throw new CalificacionDuplicada(calificacion.viajeId, calificacion.parte);
      }
      throw error;
    }
  }

  async resumenes(usuarioIds: readonly string[]): Promise<Map<string, ResumenCalificaciones>> {
    const resumenes = new Map<string, ResumenCalificaciones>();
    // Un id que no es uuid no tiene calificaciones, y PostgreSQL rechazaría el cast.
    const ids = usuarioIds.filter(esUuid);
    if (ids.length === 0) return resumenes;

    const { rows } = await this.pool.query<{ usuario_id: string; cantidad: number; suma: number }>(
      `SELECT usuario_id, cantidad, suma FROM promedios_calificacion WHERE usuario_id = ANY($1::uuid[])`,
      [ids],
    );
    for (const fila of rows) resumenes.set(fila.usuario_id, { cantidad: fila.cantidad, suma: fila.suma });
    return resumenes;
  }
}

function aCalificacion(fila: FilaCalificacion): Calificacion {
  return {
    viajeId: fila.viaje_id,
    parte: fila.parte,
    calificadorId: fila.calificador_id,
    calificadoId: fila.calificado_id,
    puntaje: fila.puntaje,
    creadaEn: fila.creada_en,
  };
}

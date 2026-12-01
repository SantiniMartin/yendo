import type { Pool, PoolClient } from 'pg';
import type { Evento, EventoNuevo } from '../../dominio/eventos.js';
import {
  LIMITE_EVENTOS_DEL_VIAJE,
  MAX_INTENTOS,
  type Outbox,
  type ResultadoDespacho,
} from '../../dominio/puertos/eventos.js';
import { esUuid } from './errores-pg.js';
import { enTransaccion } from './transaccion.js';

interface FilaEvento {
  id: string;
  tipo: Evento['tipo'];
  datos: Evento['datos'];
  ocurrido_en: Date;
}

// Lo usan los repositorios con el cliente de SU transacción: así el evento
// se guarda o se deshace junto con el cambio (ADR-007).
export async function insertarEvento(cliente: PoolClient, evento: EventoNuevo): Promise<void> {
  await cliente.query('INSERT INTO eventos_outbox (tipo, datos, ocurrido_en) VALUES ($1, $2, $3)', [
    evento.tipo,
    evento.datos,
    evento.ocurridoEn,
  ]);
}

export class OutboxPg implements Outbox {
  constructor(private readonly pool: Pool) {}

  // El id del evento es un uuid y no sirve para ordenar: el orden lo da la
  // columna secuencia. "Después de X" es "con secuencia mayor que la de X". Si
  // X no existe, la subconsulta da null, COALESCE la cambia por 0 y vienen todos.
  // Usa el índice eventos_outbox_por_viaje (0010).
  async delViaje(viajeId: string, despuesDe: string | null): Promise<Evento[]> {
    const desde = despuesDe !== null && esUuid(despuesDe) ? despuesDe : null;
    const { rows } = await this.pool.query<FilaEvento>(
      `SELECT id, tipo, datos, ocurrido_en FROM eventos_outbox
       WHERE datos->>'viajeId' = $1
         AND secuencia > COALESCE(
           (SELECT secuencia FROM eventos_outbox WHERE id = $2 AND datos->>'viajeId' = $1), 0)
       ORDER BY secuencia
       LIMIT $3`,
      [viajeId, desde, LIMITE_EVENTOS_DEL_VIAJE],
    );
    return rows.map((fila) => ({ id: fila.id, tipo: fila.tipo, datos: fila.datos, ocurridoEn: fila.ocurrido_en }) as Evento);
  }

  async despachar(
    limite: number,
    entregar: (evento: Evento) => Promise<void>,
    fecha: Date,
  ): Promise<ResultadoDespacho> {
    return enTransaccion(this.pool, async (cliente) => {
      // FOR UPDATE SKIP LOCKED: si hay dos instancias del servidor, cada una
      // se lleva eventos distintos en vez de esperar o entregar los mismos.
      const { rows } = await cliente.query<FilaEvento>(
        `SELECT id, tipo, datos, ocurrido_en FROM eventos_outbox
         WHERE publicado_en IS NULL AND descartado_en IS NULL
         ORDER BY secuencia
         LIMIT $1
         FOR UPDATE SKIP LOCKED`,
        [limite],
      );

      let entregados = 0;
      for (const fila of rows) {
        const evento = { id: fila.id, tipo: fila.tipo, datos: fila.datos, ocurridoEn: fila.ocurrido_en } as Evento;
        try {
          await entregar(evento);
        } catch (error) {
          const mensaje = error instanceof Error ? error.message : String(error);
          const { rows: actualizada } = await cliente.query<{ intentos: number }>(
            `UPDATE eventos_outbox
             SET intentos = intentos + 1, ultimo_error = $2,
                 descartado_en = CASE WHEN intentos + 1 >= $3 THEN $4::timestamptz END
             WHERE id = $1
             RETURNING intentos`,
            [fila.id, mensaje, MAX_INTENTOS, fecha],
          );
          const descartado = actualizada[0]!.intentos >= MAX_INTENTOS;
          return { entregados, fallido: { id: fila.id, tipo: fila.tipo, error: mensaje, descartado } };
        }
        await cliente.query('UPDATE eventos_outbox SET publicado_en = $2 WHERE id = $1', [fila.id, fecha]);
        entregados++;
      }
      return { entregados };
    });
  }
}

import type { Pool } from 'pg';
import {
  PLAZO_EN_PROCESO_MS,
  type IdempotenciaRepositorio,
  type RespuestaGuardada,
  type ResultadoReserva,
} from '../../dominio/puertos/idempotencia.js';
import { esUuid } from './errores-pg.js';

interface FilaIdempotencia {
  huella: string;
  estado: 'en_proceso' | 'completada';
  respuesta_estado: number | null;
  respuesta_cuerpo: unknown;
}

export class IdempotenciaRepositorioPg implements IdempotenciaRepositorio {
  constructor(private readonly pool: Pool) {}

  // La clave primaria (usuario_id, clave) es lo que impide ejecutar dos veces:
  // si dos pedidos con la misma clave llegan a la vez, el INSERT de uno inserta
  // y el del otro no (ON CONFLICT DO NOTHING). Ese otro lee el estado de la fila.
  async reservar(usuarioId: string, clave: string, huella: string, ahora: Date): Promise<ResultadoReserva> {
    if (!esUuid(usuarioId)) throw new Error(`Usuario inválido para la idempotencia: ${usuarioId}`);

    // Un segundo intento solo hace falta si, entre el INSERT y el SELECT,
    // otro pedido liberó la clave (borró la fila).
    for (let intento = 0; intento < 3; intento++) {
      const insertada = await this.pool.query(
        `INSERT INTO idempotencia (usuario_id, clave, huella, estado, iniciada_en)
         VALUES ($1, $2, $3, 'en_proceso', $4)
         ON CONFLICT (usuario_id, clave) DO NOTHING`,
        [usuarioId, clave, huella, ahora],
      );
      if (insertada.rowCount === 1) return { tipo: 'nueva' };

      const { rows } = await this.pool.query<FilaIdempotencia>(
        `SELECT huella, estado, respuesta_estado, respuesta_cuerpo
         FROM idempotencia WHERE usuario_id = $1 AND clave = $2`,
        [usuarioId, clave],
      );
      const fila = rows[0];
      if (!fila) continue;

      if (fila.huella !== huella) return { tipo: 'otra_huella' };
      if (fila.estado === 'completada') {
        return { tipo: 'completada', respuesta: { estado: fila.respuesta_estado!, cuerpo: fila.respuesta_cuerpo } };
      }

      // Sigue en proceso. Si lleva demasiado, se supone que se cayó y se toma.
      // El UPDATE es atómico: si dos pedidos intentan tomarla, solo uno cambia la fila.
      const limite = new Date(ahora.getTime() - PLAZO_EN_PROCESO_MS);
      const tomada = await this.pool.query(
        `UPDATE idempotencia SET iniciada_en = $3
         WHERE usuario_id = $1 AND clave = $2 AND estado = 'en_proceso' AND iniciada_en <= $4`,
        [usuarioId, clave, ahora, limite],
      );
      return tomada.rowCount === 1 ? { tipo: 'nueva' } : { tipo: 'en_proceso' };
    }

    return { tipo: 'en_proceso' };
  }

  async completar(usuarioId: string, clave: string, respuesta: RespuestaGuardada): Promise<void> {
    await this.pool.query(
      `UPDATE idempotencia SET estado = 'completada', respuesta_estado = $3, respuesta_cuerpo = $4
       WHERE usuario_id = $1 AND clave = $2`,
      [usuarioId, clave, respuesta.estado, JSON.stringify(respuesta.cuerpo)],
    );
  }

  async liberar(usuarioId: string, clave: string): Promise<void> {
    await this.pool.query('DELETE FROM idempotencia WHERE usuario_id = $1 AND clave = $2', [usuarioId, clave]);
  }
}

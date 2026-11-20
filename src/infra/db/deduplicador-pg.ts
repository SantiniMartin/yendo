import type { Pool } from 'pg';
import type { Deduplicador } from '../../dominio/puertos/eventos.js';
import { enTransaccion } from './transaccion.js';

export class DeduplicadorPg implements Deduplicador {
  constructor(private readonly pool: Pool) {}

  // La marca y el efecto van en la misma transacción. Si el mismo evento llega
  // dos veces a la vez, el segundo INSERT espera en la clave primaria hasta que
  // el primero termine: si el primero confirmó, choca y no repite el efecto; si
  // se deshizo (el efecto falló), el segundo lo intenta de nuevo.
  //
  // Si el efecto escribe en otro lado (un aviso por SSE, #21) y se confirma pero
  // falla el COMMIT, el aviso ya salió y se va a repetir: eso no lo puede
  // evitar ninguna tabla. Ver ADR-007.
  async procesarUnaVez(consumidor: string, eventoId: string, efecto: () => Promise<void>): Promise<boolean> {
    return enTransaccion(this.pool, async (cliente) => {
      const { rowCount } = await cliente.query(
        `INSERT INTO eventos_procesados (consumidor, evento_id) VALUES ($1, $2)
         ON CONFLICT (consumidor, evento_id) DO NOTHING`,
        [consumidor, eventoId],
      );
      if (rowCount === 0) return false;

      await efecto();
      return true;
    });
  }
}

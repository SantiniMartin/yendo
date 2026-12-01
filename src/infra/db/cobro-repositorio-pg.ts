import type { Pool } from 'pg';
import type { CobroRegistrado, EstadoCobro, Liquidacion } from '../../dominio/cobro.js';
import { eventoDeCobro } from '../../dominio/eventos.js';
import type { CobroRepositorio } from '../../dominio/puertos/cobros.js';
import { esUuid } from './errores-pg.js';
import { insertarEvento } from './outbox-pg.js';
import { enTransaccion } from './transaccion.js';

interface FilaCobro {
  viaje_id: string;
  pasajero_id: string;
  chofer_id: string;
  monto_centavos: number;
  estado: EstadoCobro;
  operacion_id: string | null;
  motivo: string | null;
  intentos: number;
  registrado_en: Date;
}

interface FilaLiquidacion {
  viaje_id: string;
  chofer_id: string;
  monto_centavos: number;
  comision_centavos: number;
  registrada_en: Date;
}

const COLUMNAS_COBRO = `viaje_id, pasajero_id, chofer_id, monto_centavos, estado, operacion_id, motivo, intentos,
  registrado_en`;

export class CobroRepositorioPg implements CobroRepositorio {
  constructor(private readonly pool: Pool) {}

  async buscarPorViaje(viajeId: string): Promise<CobroRegistrado | null> {
    if (!esUuid(viajeId)) return null;
    const { rows } = await this.pool.query<FilaCobro>(`SELECT ${COLUMNAS_COBRO} FROM cobros WHERE viaje_id = $1`, [
      viajeId,
    ]);
    return rows[0] ? aCobro(rows[0]) : null;
  }

  // ON CONFLICT DO NOTHING: si dos instancias registran el mismo viaje a la
  // vez, la clave primaria viaje_id deja pasar a una sola. La otra no inserta
  // nada (rowCount 0) y tampoco deja un evento.
  async registrar(cobro: CobroRegistrado): Promise<boolean> {
    return enTransaccion(this.pool, async (cliente) => {
      const { rowCount } = await cliente.query(
        `INSERT INTO cobros (${COLUMNAS_COBRO})
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         ON CONFLICT (viaje_id) DO NOTHING`,
        [
          cobro.viajeId,
          cobro.pasajeroId,
          cobro.choferId,
          cobro.montoCentavos,
          cobro.estado,
          cobro.operacionId,
          cobro.motivo,
          cobro.intentos,
          cobro.registradoEn,
        ],
      );
      if (rowCount === 0) return false;
      await insertarEvento(cliente, eventoDeCobro(cobro));
      return true;
    });
  }

  // El WHERE estado = 'rechazado' hace de candado: de dos pagos simultáneos,
  // el segundo UPDATE espera al primero y después ya no encuentra la fila
  // rechazada (rowCount 0), así que no emite un segundo CobroAprobado.
  async aprobarReintento(viajeId: string, operacionId: string, intentos: number, fecha: Date): Promise<boolean> {
    return enTransaccion(this.pool, async (cliente) => {
      const { rows } = await cliente.query<FilaCobro>(
        `UPDATE cobros SET estado = 'aprobado', operacion_id = $2, motivo = NULL, intentos = $3, registrado_en = $4
         WHERE viaje_id = $1 AND estado = 'rechazado'
         RETURNING ${COLUMNAS_COBRO}`,
        [viajeId, operacionId, intentos, fecha],
      );
      if (!rows[0]) return false;
      await insertarEvento(cliente, eventoDeCobro(aCobro(rows[0])));
      return true;
    });
  }

  async liquidar(liquidacion: Liquidacion): Promise<boolean> {
    const { rowCount } = await this.pool.query(
      `INSERT INTO liquidaciones (viaje_id, chofer_id, monto_centavos, comision_centavos, registrada_en)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (viaje_id) DO NOTHING`,
      [
        liquidacion.viajeId,
        liquidacion.choferId,
        liquidacion.montoCentavos,
        liquidacion.comisionCentavos,
        liquidacion.registradaEn,
      ],
    );
    return rowCount !== 0;
  }

  async buscarLiquidacion(viajeId: string): Promise<Liquidacion | null> {
    if (!esUuid(viajeId)) return null;
    const { rows } = await this.pool.query<FilaLiquidacion>(
      `SELECT viaje_id, chofer_id, monto_centavos, comision_centavos, registrada_en
       FROM liquidaciones WHERE viaje_id = $1`,
      [viajeId],
    );
    const fila = rows[0];
    if (!fila) return null;
    return {
      viajeId: fila.viaje_id,
      choferId: fila.chofer_id,
      montoCentavos: fila.monto_centavos,
      comisionCentavos: fila.comision_centavos,
      registradaEn: fila.registrada_en,
    };
  }

  // Usa el índice parcial cobros_rechazados_por_pasajero (0012).
  async tienePagoPendiente(pasajeroId: string): Promise<boolean> {
    if (!esUuid(pasajeroId)) return false;
    const { rowCount } = await this.pool.query(
      `SELECT 1 FROM cobros WHERE pasajero_id = $1 AND estado = 'rechazado' LIMIT 1`,
      [pasajeroId],
    );
    return rowCount !== 0;
  }
}

function aCobro(fila: FilaCobro): CobroRegistrado {
  return {
    viajeId: fila.viaje_id,
    pasajeroId: fila.pasajero_id,
    choferId: fila.chofer_id,
    montoCentavos: fila.monto_centavos,
    estado: fila.estado,
    operacionId: fila.operacion_id,
    motivo: fila.motivo,
    intentos: fila.intentos,
    registradoEn: fila.registrado_en,
  };
}

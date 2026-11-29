import type { Pool } from 'pg';
import { CalificacionDuplicada, type Calificacion, type Parte } from '../../dominio/calificacion.js';
import { eventoDeCalificacion } from '../../dominio/eventos.js';
import type { CalificacionRepositorio } from '../../dominio/puertos/calificaciones.js';
import { esViolacionUnica } from './errores-pg.js';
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

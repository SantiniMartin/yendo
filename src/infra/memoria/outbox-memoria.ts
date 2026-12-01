import { randomUUID } from 'node:crypto';
import type { Evento, EventoNuevo } from '../../dominio/eventos.js';
import {
  LIMITE_EVENTOS_DEL_VIAJE,
  MAX_INTENTOS,
  type Outbox,
  type ResultadoDespacho,
} from '../../dominio/puertos/eventos.js';

interface Guardado {
  evento: Evento;
  publicadoEn: Date | null;
  intentos: number;
  ultimoError: string | null;
  descartadoEn: Date | null;
}

// La outbox en memoria. ViajeRepositorioMemoria la llama con agregar() sin
// ningún await entre el cambio y el evento, así que los dos quedan juntos
// (igual que la transacción en PostgreSQL).
export class OutboxMemoria implements Outbox {
  private readonly guardados: Guardado[] = [];

  // No es parte del puerto: lo usan los repositorios en memoria.
  agregar(evento: EventoNuevo): void {
    this.guardados.push({
      evento: structuredClone({ ...evento, id: randomUUID() }) as Evento,
      publicadoEn: null,
      intentos: 0,
      ultimoError: null,
      descartadoEn: null,
    });
  }

  async despachar(
    limite: number,
    entregar: (evento: Evento) => Promise<void>,
    fecha: Date,
  ): Promise<ResultadoDespacho> {
    const pendientes = this.guardados.filter((g) => !g.publicadoEn && !g.descartadoEn).slice(0, limite);

    let entregados = 0;
    for (const guardado of pendientes) {
      try {
        await entregar(structuredClone(guardado.evento));
      } catch (error) {
        const mensaje = error instanceof Error ? error.message : String(error);
        guardado.intentos++;
        guardado.ultimoError = mensaje;
        const descartado = guardado.intentos >= MAX_INTENTOS;
        if (descartado) guardado.descartadoEn = new Date(fecha);
        return { entregados, fallido: { id: guardado.evento.id, tipo: guardado.evento.tipo, error: mensaje, descartado } };
      }
      guardado.publicadoEn = new Date(fecha);
      entregados++;
    }
    return { entregados };
  }

  async delViaje(viajeId: string, despuesDe: string | null): Promise<Evento[]> {
    const delViaje = this.guardados.map((g) => g.evento).filter((e) => e.datos.viajeId === viajeId);
    const posicion = delViaje.findIndex((e) => e.id === despuesDe);
    return structuredClone(delViaje.slice(posicion + 1, posicion + 1 + LIMITE_EVENTOS_DEL_VIAJE));
  }

  // Para los tests: todos los eventos, entregados o no, en orden.
  todos(): Evento[] {
    return this.guardados.map((g) => structuredClone(g.evento));
  }
}

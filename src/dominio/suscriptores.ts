// Los que reaccionan a los eventos (#41). Cada uno es un Manejador: recibe un
// evento y hace su efecto. Se suscriben en composicion.ts.

import type { Evento } from './eventos.js';
import type { Deduplicador, Manejador } from './puertos/eventos.js';
import type { Notificacion, Notificador } from './puertos/notificador.js';

// Envuelve a un consumidor para que el mismo evento, entregado dos veces,
// tenga un solo efecto. `nombre` identifica al consumidor: dos consumidores
// distintos procesan cada uno el mismo evento.
export function idempotente(nombre: string, deduplicador: Deduplicador, manejador: Manejador): Manejador {
  return async (evento) => {
    await deduplicador.procesarUnaVez(nombre, evento.id, () => manejador(evento));
  };
}

// Avisa a las personas del viaje lo que pasó: al pasajero que un chofer lo
// aceptó o que terminó, y a la otra parte cuando alguien cancela. El aviso
// queda para avisos fuera de la pantalla del viaje (una notificación push). Lo
// que se ve en vivo dentro del viaje lo manda el seguimiento por SSE (#21).
export function notificarViajes(notificador: Notificador): Manejador {
  return async (evento) => {
    for (const notificacion of notificacionesDe(evento)) await notificador.notificar(notificacion);
  };
}

function notificacionesDe(evento: Evento): Notificacion[] {
  switch (evento.tipo) {
    case 'ViajeAsignado': {
      const { viajeId, pasajeroId, choferId } = evento.datos;
      return [{ destinatarioId: pasajeroId, tipo: 'viaje-aceptado', datos: { viajeId, choferId } }];
    }
    case 'ViajeFinalizado': {
      const { viajeId, pasajeroId } = evento.datos;
      return [{ destinatarioId: pasajeroId, tipo: 'viaje-finalizado', datos: { viajeId } }];
    }
    // La saga del cobro (#27): el pasajero se entera del resultado; el chofer,
    // de que cobró.
    case 'CobroAprobado': {
      const { viajeId, pasajeroId, choferId, montoCentavos } = evento.datos;
      return [
        { destinatarioId: pasajeroId, tipo: 'pago-aprobado', datos: { viajeId, montoCentavos } },
        { destinatarioId: choferId, tipo: 'viaje-liquidado', datos: { viajeId } },
      ];
    }
    case 'CobroRechazado': {
      const { viajeId, pasajeroId, motivo } = evento.datos;
      return [{ destinatarioId: pasajeroId, tipo: 'pago-rechazado', datos: { viajeId, motivo } }];
    }
    case 'ViajeCancelado': {
      // A los dos, salvo al que canceló. Si fue el operador, a los dos.
      const { viajeId, pasajeroId, choferId, actor, motivo } = evento.datos;
      const destinatarios = [
        ...(actor !== 'pasajero' ? [pasajeroId] : []),
        ...(choferId && actor !== 'chofer' ? [choferId] : []),
      ];
      return destinatarios.map((destinatarioId) => ({
        destinatarioId,
        tipo: 'viaje-cancelado',
        datos: { viajeId, motivo },
      }));
    }
    default:
      return [];
  }
}

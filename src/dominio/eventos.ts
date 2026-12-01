// Eventos del dominio (#41): avisos de que algo ya pasó, para que otras partes
// reaccionen (notificar, el seguimiento por SSE en #21, el promedio del chofer
// en #26) sin que el caso de uso que lo provocó tenga que conocerlas.
//
// Se guardan en la outbox en la misma transacción que el cambio (ADR-007): si
// el cambio se confirma, el evento también; si se deshace, el evento no existe.

import type { Calificacion } from './calificacion.js';
import type { CobroRegistrado } from './cobro.js';
import type { Punto } from './puertos/distancias.js';
import type { Actor, EstadoViaje, Viaje } from './viaje.js';

// `datos` es lo que necesita quien reacciona, en tipos que pasan por JSON sin
// cambiar (por eso no hay fechas adentro: la fecha es `ocurridoEn`).
export type DatosEvento =
  | {
      tipo: 'ViajeSolicitado';
      datos: { viajeId: string; pasajeroId: string; origen: Punto; destino: Punto; tarifaEstimadaCentavos: number };
    }
  | { tipo: 'ViajeAsignado'; datos: { viajeId: string; pasajeroId: string; choferId: string } }
  // El chofer salió a buscar al pasajero, y el pasajero subió (#21: los
  // muestra el seguimiento en tiempo real).
  | { tipo: 'ChoferEnCamino'; datos: { viajeId: string; pasajeroId: string; choferId: string } }
  | { tipo: 'ViajeIniciado'; datos: { viajeId: string; pasajeroId: string; choferId: string } }
  | {
      tipo: 'ViajeCancelado';
      datos: {
        viajeId: string;
        pasajeroId: string;
        // Si se canceló antes de que alguien lo aceptara, no hay chofer.
        choferId: string | null;
        estado: EstadoViaje;
        actor: Actor;
        motivo: string;
      };
    }
  | {
      tipo: 'ViajeFinalizado';
      // La tarifa final va en el evento: el cobro (#27) la necesita.
      datos: { viajeId: string; pasajeroId: string; choferId: string; tarifaFinalCentavos: number };
    }
  // Lo emite la calificación mutua (#25). Lo va a usar el promedio (#26).
  // La saga del cobro (#27, saga-cobro.ts): el resultado de cobrarle al
  // pasajero. CobroAprobado dispara la liquidación al chofer; CobroRechazado,
  // la compensación.
  | {
      tipo: 'CobroAprobado';
      datos: { viajeId: string; pasajeroId: string; choferId: string; montoCentavos: number; operacionId: string };
    }
  | {
      tipo: 'CobroRechazado';
      datos: { viajeId: string; pasajeroId: string; choferId: string; montoCentavos: number; motivo: string };
    }
  | {
      tipo: 'CalificacionRegistrada';
      datos: { viajeId: string; calificadorId: string; calificadoId: string; puntaje: number };
    };

export type TipoEvento = DatosEvento['tipo'];

// Un evento todavía sin id: el id lo pone la outbox al guardarlo.
export type EventoNuevo = DatosEvento & { ocurridoEn: Date };

// Un evento guardado. El id es único y estable: si el mismo evento se entrega
// dos veces, los consumidores lo reconocen por el id y no lo repiten.
export type Evento = EventoNuevo & { id: string };

// El evento del resultado de un cobro: aprobado o rechazado.
export function eventoDeCobro(cobro: CobroRegistrado): EventoNuevo {
  const base = {
    viajeId: cobro.viajeId,
    pasajeroId: cobro.pasajeroId,
    choferId: cobro.choferId,
    montoCentavos: cobro.montoCentavos,
  };
  if (cobro.estado === 'aprobado') {
    return {
      tipo: 'CobroAprobado',
      ocurridoEn: cobro.registradoEn,
      datos: { ...base, operacionId: cobro.operacionId ?? '' },
    };
  }
  return { tipo: 'CobroRechazado', ocurridoEn: cobro.registradoEn, datos: { ...base, motivo: cobro.motivo ?? '' } };
}

export function eventoDeCalificacion(calificacion: Calificacion): EventoNuevo {
  return {
    tipo: 'CalificacionRegistrada',
    ocurridoEn: calificacion.creadaEn,
    datos: {
      viajeId: calificacion.viajeId,
      calificadorId: calificacion.calificadorId,
      calificadoId: calificacion.calificadoId,
      puntaje: calificacion.puntaje,
    },
  };
}

export function eventoDeSolicitud(viaje: Viaje, fecha: Date): EventoNuevo {
  return {
    tipo: 'ViajeSolicitado',
    ocurridoEn: fecha,
    datos: {
      viajeId: viaje.id,
      pasajeroId: viaje.pasajeroId,
      origen: { ...viaje.origen },
      destino: { ...viaje.destino },
      tarifaEstimadaCentavos: viaje.estimacion.tarifaCentavos,
    },
  };
}

// El evento que corresponde al último cambio del historial, o null si ese
// cambio no tiene evento. Todos los cambios tienen uno, salvo
// "sin choferes disponibles", que todavía no lo usa nadie.
export function eventoDeCambio(viaje: Viaje): EventoNuevo | null {
  const cambio = viaje.historial.at(-1);
  if (!cambio) return null;
  const base = { viajeId: viaje.id, pasajeroId: viaje.pasajeroId };

  if (cambio.hacia === 'asignado' && viaje.choferId) {
    return { tipo: 'ViajeAsignado', ocurridoEn: cambio.fecha, datos: { ...base, choferId: viaje.choferId } };
  }
  if (cambio.hacia === 'chofer_en_camino' && viaje.choferId) {
    return { tipo: 'ChoferEnCamino', ocurridoEn: cambio.fecha, datos: { ...base, choferId: viaje.choferId } };
  }
  if (cambio.hacia === 'en_curso' && viaje.choferId) {
    return { tipo: 'ViajeIniciado', ocurridoEn: cambio.fecha, datos: { ...base, choferId: viaje.choferId } };
  }
  if (cambio.hacia === 'finalizado' && viaje.choferId && viaje.tarifaFinal) {
    return {
      tipo: 'ViajeFinalizado',
      ocurridoEn: cambio.fecha,
      datos: { ...base, choferId: viaje.choferId, tarifaFinalCentavos: viaje.tarifaFinal.tarifaCentavos },
    };
  }
  if (cambio.hacia === 'cancelado_por_pasajero' || cambio.hacia === 'cancelado_por_chofer') {
    return {
      tipo: 'ViajeCancelado',
      ocurridoEn: cambio.fecha,
      datos: {
        ...base,
        choferId: viaje.choferId,
        estado: cambio.hacia,
        actor: cambio.actor,
        // Toda cancelación tiene motivo (invariante 3).
        motivo: cambio.motivo ?? '',
      },
    };
  }
  return null;
}

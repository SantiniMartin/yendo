// Variante F (#25): pasajero y chofer se califican mutuamente al terminar el
// viaje, dentro de una ventana de tiempo. Es dominio puro: decide si la
// calificación se puede hacer y a quién califica. Que no haya dos de la misma
// parte para el mismo viaje lo garantiza la base (UNIQUE), no este archivo.

import { ViajeNoEncontrado } from './puertos/viajes.js';
import type { EstadoViaje, Viaje } from './viaje.js';

// Quién califica: el pasajero califica al chofer y el chofer al pasajero.
export type Parte = 'pasajero' | 'chofer';

export const PUNTAJE_MINIMO = 1;
export const PUNTAJE_MAXIMO = 5;

// Cuánto tiempo después de finalizar se puede calificar. Se cambia con la
// variable de entorno CALIFICACION_VENTANA_HORAS.
export const VENTANA_CALIFICACION_HORAS_POR_DEFECTO = 24;

export interface Calificacion {
  viajeId: string;
  parte: Parte;
  calificadorId: string;
  calificadoId: string;
  puntaje: number;
  creadaEn: Date;
}

// Arma la calificación de `calificadorId` para el viaje, o lanza un error si
// no se puede. Los chequeos, en orden:
//
// 1. Que haya participado del viaje. Si no, ViajeNoEncontrado: un viaje ajeno
//    da el mismo error que uno que no existe (igual que GET /viajes/:id).
// 2. Que el viaje se haya hecho: solo un viaje finalizado se califica. Uno
//    cancelado o todavía en curso, no (ViajeNoCalificable).
// 3. Que esté dentro de la ventana desde que se finalizó (FueraDeVentana).
// 4. Que el puntaje sea un entero de 1 a 5 (PuntajeInvalido).
export function prepararCalificacion(
  viaje: Viaje,
  calificadorId: string,
  puntaje: number,
  ahora: Date,
  ventanaHoras: number,
): Calificacion {
  const parte = parteDe(viaje, calificadorId);
  if (!parte) throw new ViajeNoEncontrado(viaje.id);

  if (viaje.estado !== 'finalizado') throw new ViajeNoCalificable(viaje.estado);

  // Un viaje finalizado siempre tiene el cambio a 'finalizado' en el historial.
  const finalizadoEn = viaje.historial.find((cambio) => cambio.hacia === 'finalizado')!.fecha;
  const cierre = new Date(finalizadoEn.getTime() + ventanaHoras * 3_600_000);
  if (ahora > cierre) throw new FueraDeVentana(ventanaHoras);

  if (!Number.isInteger(puntaje) || puntaje < PUNTAJE_MINIMO || puntaje > PUNTAJE_MAXIMO) {
    throw new PuntajeInvalido(puntaje);
  }

  return {
    viajeId: viaje.id,
    parte,
    calificadorId,
    // El chofer existe: un viaje finalizado siempre tiene chofer.
    calificadoId: parte === 'pasajero' ? viaje.choferId! : viaje.pasajeroId,
    puntaje,
    creadaEn: ahora,
  };
}

function parteDe(viaje: Viaje, usuarioId: string): Parte | null {
  if (usuarioId === viaje.pasajeroId) return 'pasajero';
  if (viaje.choferId !== null && usuarioId === viaje.choferId) return 'chofer';
  return null;
}

// Ya hay una calificación de esa parte para ese viaje. Es lo que recibe el
// segundo click cuando el usuario toca el botón dos veces.
export class CalificacionDuplicada extends Error {
  constructor(viajeId: string, parte: Parte) {
    super(`El ${parte} ya calificó el viaje ${viajeId}`);
    this.name = 'CalificacionDuplicada';
  }
}

export class ViajeNoCalificable extends Error {
  constructor(estado: EstadoViaje) {
    super(`Solo se puede calificar un viaje finalizado, y este está en ${estado}`);
    this.name = 'ViajeNoCalificable';
  }
}

export class FueraDeVentana extends Error {
  constructor(ventanaHoras: number) {
    super(`El plazo para calificar es de ${ventanaHoras} h desde que terminó el viaje, y ya pasó`);
    this.name = 'FueraDeVentana';
  }
}

export class PuntajeInvalido extends Error {
  constructor(puntaje: number) {
    super(`El puntaje tiene que ser un entero de ${PUNTAJE_MINIMO} a ${PUNTAJE_MAXIMO}, y llegó ${puntaje}`);
    this.name = 'PuntajeInvalido';
  }
}

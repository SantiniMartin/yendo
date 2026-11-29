// Caso de uso de la variante F (#25): calificar un viaje. Solo usa puertos:
// se prueba con los adaptadores en memoria.

import { prepararCalificacion, type Calificacion } from './calificacion.js';
import type { CalificacionRepositorio } from './puertos/calificaciones.js';
import type { Reloj } from './puertos/reloj.js';
import { ViajeNoEncontrado, type ViajeRepositorio } from './puertos/viajes.js';

export interface DependenciasCalificaciones {
  viajes: ViajeRepositorio;
  calificaciones: CalificacionRepositorio;
  reloj: Reloj;
  // Cuántas horas después de finalizar se puede calificar.
  ventanaCalificacionHoras: number;
}

// No hace falta bloquear el viaje: ya está finalizado, que es un estado final,
// así que no puede cambiar entre que se lee y se guarda la calificación. La
// carrera que queda es la del doble click (dos calificaciones iguales a la
// vez), y esa la resuelve la restricción UNIQUE de la base.
export async function calificarViaje(
  deps: DependenciasCalificaciones,
  calificadorId: string,
  viajeId: string,
  puntaje: number,
): Promise<Calificacion> {
  const viaje = await deps.viajes.buscarPorId(viajeId);
  if (!viaje) throw new ViajeNoEncontrado(viajeId);

  const calificacion = prepararCalificacion(
    viaje,
    calificadorId,
    puntaje,
    deps.reloj.ahora(),
    deps.ventanaCalificacionHoras,
  );
  return deps.calificaciones.registrar(calificacion);
}

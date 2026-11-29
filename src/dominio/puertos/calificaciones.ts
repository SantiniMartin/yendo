import type { Calificacion } from '../calificacion.js';

// Dónde se guardan las calificaciones (#25).
export interface CalificacionRepositorio {
  // Guarda la calificación y su evento CalificacionRegistrada, juntos o
  // ninguno (#41). Si esa parte ya calificó el viaje, lanza
  // CalificacionDuplicada y no guarda nada. Dos llamadas simultáneas con la
  // misma calificación (doble click): una la guarda y la otra recibe
  // CalificacionDuplicada.
  registrar(calificacion: Calificacion): Promise<Calificacion>;
}

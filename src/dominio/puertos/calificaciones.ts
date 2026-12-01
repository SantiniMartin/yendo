import type { Calificacion } from '../calificacion.js';
import type { ResumenCalificaciones } from '../promedio.js';

// Dónde se guardan las calificaciones (#25) y el promedio de cada usuario (#26).
export interface CalificacionRepositorio {
  // Guarda la calificación, suma su puntaje al promedio del calificado y deja
  // el evento CalificacionRegistrada, todo junto o nada (#41, #26). Si esa
  // parte ya calificó el viaje, lanza CalificacionDuplicada y no guarda nada
  // (tampoco toca el promedio). Dos llamadas simultáneas con la misma
  // calificación (doble click): una la guarda y la otra recibe
  // CalificacionDuplicada. Calificaciones distintas al mismo usuario a la vez:
  // todas cuentan en el promedio, ninguna se pierde.
  registrar(calificacion: Calificacion): Promise<Calificacion>;
  // Cuántas calificaciones recibió cada usuario y cuánto suman. Los que no
  // tienen ninguna no aparecen en el resultado.
  resumenes(usuarioIds: readonly string[]): Promise<Map<string, ResumenCalificaciones>>;
}

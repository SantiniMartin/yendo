import type { ChoferCercano, CriterioCercanos, UbicacionRegistrada } from '../ubicacion.js';
import type { ResultadoRetencion, ResumenDiario } from '../retencion.js';
import type { Punto } from './distancias.js';

// Dónde está cada chofer (#19). Guarda la última posición de cada uno, que es
// la que se usa para buscar, y el historial de todas las que mandó (para el
// seguimiento del viaje, #21). El historial no crece para siempre: ver
// aplicarRetencion (#22). Ver ADR-006.
export interface UbicacionRepositorio {
  // Reemplaza la última posición del chofer y agrega una entrada al historial.
  // Si llega una con fecha anterior a la que ya está, va al historial pero no
  // pisa la última: la más nueva siempre gana.
  registrar(choferId: string, punto: Punto, fecha: Date): Promise<void>;
  // La última posición del chofer, o null si nunca mandó una.
  ultima(choferId: string): Promise<UbicacionRegistrada | null>;
  // Los choferes que pueden recibir un viaje: disponibles, sin un viaje activo
  // y con una ubicación de `desde` en adelante, dentro del radio. Del más
  // cercano al más lejano; a igual distancia, por id, para que el orden no
  // dependa de la base.
  buscarCercanos(criterio: CriterioCercanos): Promise<ChoferCercano[]>;
  // Cuántos metros recorrió el chofer entre dos fechas, uniendo sus
  // ubicaciones en orden (#27). null si mandó menos de dos: con un solo punto
  // no hay recorrido que medir.
  metrosRecorridos(choferId: string, desde: Date, hasta: Date): Promise<number | null>;
  // La retención del historial (#22, docs/retencion.md): resume por chofer y
  // por día los puntos anteriores a `corte` y los borra, en una sola
  // operación (o se hacen las dos cosas o ninguna). Deja los de los choferes
  // que tienen un viaje activo: se resumen en una pasada posterior, cuando el
  // viaje termine. Si un día ya tenía resumen, le suma lo nuevo.
  aplicarRetencion(corte: Date): Promise<ResultadoRetencion>;
  // Los resúmenes diarios de un chofer, del día más viejo al más nuevo.
  resumenesDiarios(choferId: string): Promise<ResumenDiario[]>;
}

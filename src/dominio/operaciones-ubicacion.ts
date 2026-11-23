// Casos de uso de las ubicaciones (#19): el chofer manda dónde está y se
// buscan los choferes cercanos a un punto. Igual que operaciones-viaje.ts,
// solo usan puertos, y la autorización la chequea la ruta.

import { ChoferNoEncontrado } from './autenticacion.js';
import { ChoferNoDisponible, ChoferNoHabilitado } from './chofer.js';
import type { ChoferRepositorio } from './puertos/choferes.js';
import type { Punto } from './puertos/distancias.js';
import type { Reloj } from './puertos/reloj.js';
import type { UbicacionRepositorio } from './puertos/ubicaciones.js';
import { ANTIGUEDAD_MAXIMA_UBICACION_MS, type ChoferCercano, type UbicacionRegistrada } from './ubicacion.js';

export interface DependenciasUbicaciones {
  choferes: ChoferRepositorio;
  ubicaciones: UbicacionRepositorio;
  reloj: Reloj;
}

// Solo un chofer habilitado y disponible manda su ubicación. Uno en un viaje
// sigue disponible (ADR-004), así que la sigue mandando: la necesita el
// seguimiento del viaje (#21).
//
// Si el chofer deja de estar disponible justo después de este chequeo, la
// ubicación se guarda igual, pero no pasa nada: la búsqueda vuelve a mirar la
// disponibilidad y no lo encuentra.
export async function registrarUbicacion(
  deps: DependenciasUbicaciones,
  choferId: string,
  punto: Punto,
): Promise<UbicacionRegistrada> {
  const chofer = await deps.choferes.buscarPorUsuarioId(choferId);
  if (!chofer) throw new ChoferNoEncontrado(choferId);
  if (!chofer.habilitado) throw new ChoferNoHabilitado(choferId);
  if (!chofer.disponible) throw new ChoferNoDisponible(choferId);

  const registradaEn = deps.reloj.ahora();
  await deps.ubicaciones.registrar(choferId, punto, registradaEn);
  return { choferId, punto: { ...punto }, registradaEn };
}

// Los choferes que podrían tomar un viaje que sale de `punto`. Los que no
// mandan su ubicación hace más de ANTIGUEDAD_MAXIMA_UBICACION_MS quedan afuera.
export async function buscarChoferesCercanos(
  deps: DependenciasUbicaciones,
  punto: Punto,
  opciones: { radioMetros: number; limite: number },
): Promise<ChoferCercano[]> {
  const desde = new Date(deps.reloj.ahora().getTime() - ANTIGUEDAD_MAXIMA_UBICACION_MS);
  return deps.ubicaciones.buscarCercanos({ punto, ...opciones, desde });
}

import type { Usuario } from './usuario.js';

export interface Vehiculo {
  // Se guarda en mayúsculas y sin espacios: "ab 123 cd" y "AB123CD" son la misma patente.
  patente: string;
  marca: string;
  modelo: string;
  color: string;
}

// Un usuario con rol chofer, con su vehículo. Se registra sin habilitar:
// recién puede trabajar cuando un admin lo habilita (enunciado 6.1).
// La disponibilidad y el viaje activo llegan con #16.
export interface Chofer {
  usuario: Usuario;
  vehiculo: Vehiculo;
  habilitado: boolean;
  habilitadoEn: Date | null;
}

export function normalizarPatente(patente: string): string {
  return patente.replace(/\s+/g, '').toUpperCase();
}

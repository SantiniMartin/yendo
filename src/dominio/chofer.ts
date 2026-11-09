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
export interface Chofer {
  usuario: Usuario;
  vehiculo: Vehiculo;
  habilitado: boolean;
  habilitadoEn: Date | null;
  // El chofer avisa si está trabajando (#16). Solo uno habilitado puede estar
  // disponible. Estar en un viaje no lo cambia: "ocupado" se deduce de que
  // tenga un viaje activo, así no hay dos datos que mantener sincronizados.
  disponible: boolean;
}

export function normalizarPatente(patente: string): string {
  return patente.replace(/\s+/g, '').toUpperCase();
}

export class ChoferNoHabilitado extends Error {
  constructor(choferId: string) {
    super(`El chofer ${choferId} todavía no fue habilitado por un admin`);
    this.name = 'ChoferNoHabilitado';
  }
}

// No está disponible o ya tiene un viaje activo.
export class ChoferNoDisponible extends Error {
  constructor(choferId: string) {
    super(`El chofer ${choferId} no está disponible o ya tiene un viaje activo`);
    this.name = 'ChoferNoDisponible';
  }
}

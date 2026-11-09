import type { Chofer, Vehiculo } from '../chofer.js';
import type { NuevoUsuario } from './usuarios.js';

export interface ChoferRepositorio {
  // Crea el usuario, el chofer y el vehículo juntos: o se guardan los tres o
  // ninguno. Lanza EmailYaRegistrado o PatenteYaRegistrada.
  registrar(usuario: NuevoUsuario, vehiculo: Vehiculo): Promise<Chofer>;
  buscarPorUsuarioId(usuarioId: string): Promise<Chofer | null>;
  // Los que todavía no habilitó un admin, del más antiguo al más nuevo.
  listarPendientes(): Promise<Chofer[]>;
  // Devuelve null si no existe. Habilitar a uno ya habilitado no cambia la
  // fecha original.
  habilitar(usuarioId: string, fecha: Date): Promise<Chofer | null>;
  // Devuelve null si no existe. Lanza ChoferNoHabilitado si se pide
  // disponible = true para uno que todavía no está habilitado.
  cambiarDisponibilidad(usuarioId: string, disponible: boolean): Promise<Chofer | null>;
}

export class PatenteYaRegistrada extends Error {
  constructor(patente: string) {
    super(`Ya hay un vehículo registrado con la patente ${patente}`);
    this.name = 'PatenteYaRegistrada';
  }
}

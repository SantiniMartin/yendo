import { ChoferNoHabilitado, type Chofer, type Vehiculo } from '../../dominio/chofer.js';
import { PatenteYaRegistrada, type ChoferRepositorio } from '../../dominio/puertos/choferes.js';
import type { NuevoUsuario } from '../../dominio/puertos/usuarios.js';
import type { UsuarioRepositorioMemoria } from './usuario-repositorio-memoria.js';

interface DatosChofer {
  vehiculo: Vehiculo;
  habilitadoEn: Date | null;
  disponible: boolean;
}

// Comparte el repositorio de usuarios: igual que en PostgreSQL, un chofer es
// un usuario más, y el email tiene que ser único entre todos.
export class ChoferRepositorioMemoria implements ChoferRepositorio {
  private readonly porUsuarioId = new Map<string, DatosChofer>();

  constructor(private readonly usuarios: UsuarioRepositorioMemoria) {}

  async registrar(datosUsuario: NuevoUsuario, vehiculo: Vehiculo): Promise<Chofer> {
    // La patente se revisa antes de crear el usuario: si está repetida, no
    // tiene que quedar un usuario suelto (en PostgreSQL lo evita la transacción).
    const patente = vehiculo.patente.toUpperCase();
    for (const datos of this.porUsuarioId.values()) {
      if (datos.vehiculo.patente.toUpperCase() === patente) throw new PatenteYaRegistrada(vehiculo.patente);
    }

    const usuario = await this.usuarios.crear(datosUsuario);
    this.porUsuarioId.set(usuario.id, { vehiculo: { ...vehiculo }, habilitadoEn: null, disponible: false });
    return (await this.buscarPorUsuarioId(usuario.id))!;
  }

  async buscarPorUsuarioId(usuarioId: string): Promise<Chofer | null> {
    const datos = this.porUsuarioId.get(usuarioId);
    const usuario = await this.usuarios.buscarPorId(usuarioId);
    if (!datos || !usuario) return null;

    return {
      usuario,
      vehiculo: { ...datos.vehiculo },
      habilitado: datos.habilitadoEn !== null,
      habilitadoEn: datos.habilitadoEn ? new Date(datos.habilitadoEn) : null,
      disponible: datos.disponible,
    };
  }

  async listarPendientes(): Promise<Chofer[]> {
    const pendientes: Chofer[] = [];
    for (const [usuarioId, datos] of this.porUsuarioId) {
      if (datos.habilitadoEn === null) pendientes.push((await this.buscarPorUsuarioId(usuarioId))!);
    }
    return pendientes.sort((a, b) => a.usuario.creadoEn.getTime() - b.usuario.creadoEn.getTime());
  }

  async habilitar(usuarioId: string, fecha: Date): Promise<Chofer | null> {
    const datos = this.porUsuarioId.get(usuarioId);
    if (!datos) return null;

    datos.habilitadoEn ??= new Date(fecha);
    return this.buscarPorUsuarioId(usuarioId);
  }

  async cambiarDisponibilidad(usuarioId: string, disponible: boolean): Promise<Chofer | null> {
    const datos = this.porUsuarioId.get(usuarioId);
    if (!datos) return null;
    if (disponible && datos.habilitadoEn === null) throw new ChoferNoHabilitado(usuarioId);

    datos.disponible = disponible;
    return this.buscarPorUsuarioId(usuarioId);
  }

  // No es parte del puerto: lo usa ViajeRepositorioMemoria para leer el
  // chofer sin await, así la aceptación no se puede intercalar con otra.
  estadoParaAceptar(usuarioId: string): { habilitado: boolean; disponible: boolean } | null {
    const datos = this.porUsuarioId.get(usuarioId);
    return datos ? { habilitado: datos.habilitadoEn !== null, disponible: datos.disponible } : null;
  }
}

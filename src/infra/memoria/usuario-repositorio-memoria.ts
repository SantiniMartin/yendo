import { randomUUID } from 'node:crypto';
import type { Reloj } from '../../dominio/puertos/reloj.js';
import {
  EmailYaRegistrado,
  type NuevoUsuario,
  type UsuarioRepositorio,
} from '../../dominio/puertos/usuarios.js';
import type { Usuario } from '../../dominio/usuario.js';
import { RelojSistema } from '../reloj-sistema.js';

// Devuelve siempre copias: si el que llama modifica el objeto, no cambia lo
// guardado. Así se comporta igual que el repositorio de PostgreSQL.
export class UsuarioRepositorioMemoria implements UsuarioRepositorio {
  // Indexado por email en minúsculas, igual que el índice único de la tabla.
  private readonly porEmail = new Map<string, Usuario>();

  constructor(private readonly reloj: Reloj = new RelojSistema()) {}

  async crear(datos: NuevoUsuario): Promise<Usuario> {
    const clave = datos.email.toLowerCase();
    if (this.porEmail.has(clave)) throw new EmailYaRegistrado(datos.email);

    const usuario: Usuario = { ...datos, id: randomUUID(), creadoEn: this.reloj.ahora() };
    this.porEmail.set(clave, usuario);
    return structuredClone(usuario);
  }

  async buscarPorId(id: string): Promise<Usuario | null> {
    for (const usuario of this.porEmail.values()) {
      if (usuario.id === id) return structuredClone(usuario);
    }
    return null;
  }

  async buscarPorEmail(email: string): Promise<Usuario | null> {
    const usuario = this.porEmail.get(email.toLowerCase());
    return usuario ? structuredClone(usuario) : null;
  }
}

import type { Rol, Usuario } from '../usuario.js';

export interface NuevoUsuario {
  email: string;
  nombre: string;
  passwordHash: string;
  rol: Rol;
}

export interface UsuarioRepositorio {
  // Lanza EmailYaRegistrado si el email ya existe, sin importar mayúsculas.
  crear(datos: NuevoUsuario): Promise<Usuario>;
  buscarPorId(id: string): Promise<Usuario | null>;
  // No distingue mayúsculas: Ana@x.com encuentra a ana@x.com.
  buscarPorEmail(email: string): Promise<Usuario | null>;
}

export class EmailYaRegistrado extends Error {
  constructor(email: string) {
    super(`Ya hay un usuario registrado con el email ${email}`);
    this.name = 'EmailYaRegistrado';
  }
}

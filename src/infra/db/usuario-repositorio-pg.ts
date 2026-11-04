import type { Pool } from 'pg';
import type { Rol, Usuario } from '../../dominio/usuario.js';
import {
  EmailYaRegistrado,
  type NuevoUsuario,
  type UsuarioRepositorio,
} from '../../dominio/puertos/usuarios.js';

interface FilaUsuario {
  id: string;
  email: string;
  nombre: string;
  password_hash: string;
  rol: Rol;
  creado_en: Date;
}

const COLUMNAS = 'id, email, nombre, password_hash, rol, creado_en';

// Código de PostgreSQL para "violación de restricción única".
const VIOLACION_UNICA = '23505';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class UsuarioRepositorioPg implements UsuarioRepositorio {
  constructor(private readonly pool: Pool) {}

  async crear(datos: NuevoUsuario): Promise<Usuario> {
    try {
      const { rows } = await this.pool.query<FilaUsuario>(
        `INSERT INTO usuarios (email, nombre, password_hash, rol)
         VALUES ($1, $2, $3, $4)
         RETURNING ${COLUMNAS}`,
        [datos.email, datos.nombre, datos.passwordHash, datos.rol],
      );
      return aUsuario(rows[0]!);
    } catch (error) {
      if (esViolacionUnica(error, 'usuarios_email_unico')) throw new EmailYaRegistrado(datos.email);
      throw error;
    }
  }

  async buscarPorId(id: string): Promise<Usuario | null> {
    // Un id que no es UUID no puede existir; sin este chequeo PostgreSQL
    // responde con un error de sintaxis en vez de "no encontrado".
    if (!UUID.test(id)) return null;

    const { rows } = await this.pool.query<FilaUsuario>(
      `SELECT ${COLUMNAS} FROM usuarios WHERE id = $1`,
      [id],
    );
    return rows[0] ? aUsuario(rows[0]) : null;
  }

  async buscarPorEmail(email: string): Promise<Usuario | null> {
    // lower(email) usa el índice único usuarios_email_unico.
    const { rows } = await this.pool.query<FilaUsuario>(
      `SELECT ${COLUMNAS} FROM usuarios WHERE lower(email) = lower($1)`,
      [email],
    );
    return rows[0] ? aUsuario(rows[0]) : null;
  }
}

function aUsuario(fila: FilaUsuario): Usuario {
  return {
    id: fila.id,
    email: fila.email,
    nombre: fila.nombre,
    passwordHash: fila.password_hash,
    rol: fila.rol,
    creadoEn: fila.creado_en,
  };
}

function esViolacionUnica(error: unknown, restriccion: string): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === VIOLACION_UNICA &&
    'constraint' in error &&
    error.constraint === restriccion
  );
}

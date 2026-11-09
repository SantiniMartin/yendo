import type { Pool, PoolClient } from 'pg';
import type { Rol, Usuario } from '../../dominio/usuario.js';
import {
  EmailYaRegistrado,
  type NuevoUsuario,
  type UsuarioRepositorio,
} from '../../dominio/puertos/usuarios.js';
import { esUuid, esViolacionUnica } from './errores-pg.js';

export interface FilaUsuario {
  id: string;
  email: string;
  nombre: string;
  password_hash: string;
  rol: Rol;
  creado_en: Date;
}

const COLUMNAS = 'id, email, nombre, password_hash, rol, creado_en';

export class UsuarioRepositorioPg implements UsuarioRepositorio {
  constructor(private readonly pool: Pool) {}

  async crear(datos: NuevoUsuario): Promise<Usuario> {
    return insertarUsuario(this.pool, datos);
  }

  async buscarPorId(id: string): Promise<Usuario | null> {
    if (!esUuid(id)) return null;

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

// Recibe el pool o un cliente: el registro de choferes la llama dentro de su
// transacción, para crear el usuario y el chofer juntos.
export async function insertarUsuario(conexion: Pool | PoolClient, datos: NuevoUsuario): Promise<Usuario> {
  try {
    const { rows } = await conexion.query<FilaUsuario>(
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

export function aUsuario(fila: FilaUsuario): Usuario {
  return {
    id: fila.id,
    email: fila.email,
    nombre: fila.nombre,
    passwordHash: fila.password_hash,
    rol: fila.rol,
    creadoEn: fila.creado_en,
  };
}

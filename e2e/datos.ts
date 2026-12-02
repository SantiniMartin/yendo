import { randomUUID } from 'node:crypto';
import { expect, type Page } from '@playwright/test';
import pg from 'pg';
import { ContrasenasArgon2 } from '../src/infra/seguridad/contrasenas-argon2.js';
import { URL_BASE_E2E } from './entorno.js';

// Los usuarios de cada test, creados directo en la base (como el seed): el
// operador no se puede registrar por la API, y el chofer tiene que estar
// habilitado por un admin. Cada test tiene los suyos, con un email único.

export const CONTRASENA = 'clave-de-los-e2e';

let hash: Promise<string> | null = null;
const hashDeLaContrasena = () => (hash ??= new ContrasenasArgon2().hashear(CONTRASENA));

export interface Usuario {
  email: string;
  nombre: string;
}

async function enLaBase<T>(trabajo: (cliente: pg.Client) => Promise<T>): Promise<T> {
  const cliente = new pg.Client({ connectionString: URL_BASE_E2E });
  await cliente.connect();
  try {
    return await trabajo(cliente);
  } finally {
    await cliente.end();
  }
}

export async function crearUsuario(rol: 'pasajero' | 'chofer' | 'operador', nombre: string): Promise<Usuario> {
  const sufijo = randomUUID().slice(0, 8);
  const usuario = { email: `${rol}.${sufijo}@e2e.test`, nombre: `${nombre} ${sufijo}` };
  const passwordHash = await hashDeLaContrasena();
  await enLaBase(async (cliente) => {
    await cliente.query('BEGIN');
    const { rows } = await cliente.query<{ id: string }>(
      'INSERT INTO usuarios (email, nombre, password_hash, rol) VALUES ($1, $2, $3, $4) RETURNING id',
      [usuario.email, usuario.nombre, passwordHash, rol],
    );
    if (rol === 'chofer') {
      // Habilitado pero sin trabajar: el test lo pone disponible desde la pantalla.
      await cliente.query(
        'INSERT INTO choferes (usuario_id, habilitado, habilitado_en, disponible) VALUES ($1, true, now(), false)',
        [rows[0]!.id],
      );
      await cliente.query(
        `INSERT INTO vehiculos (chofer_id, patente, marca, modelo, color) VALUES ($1, $2, 'Fiat', 'Cronos', 'Gris')`,
        // Única por chofer (hay un índice único): sale del mismo sufijo que el email.
        [rows[0]!.id, `E2E${sufijo.toUpperCase()}`],
      );
    }
    await cliente.query('COMMIT');
  });
  return usuario;
}

// Inicia sesión desde la pantalla de login, como lo haría la persona.
export async function iniciarSesion(pagina: Page, usuario: Usuario): Promise<void> {
  await pagina.goto('/');
  await pagina.getByLabel('Email').fill(usuario.email);
  await pagina.getByLabel('Contraseña').fill(CONTRASENA);
  await pagina.getByRole('button', { name: 'Entrar' }).click();
  await expect(pagina.getByText(usuario.nombre)).toBeVisible();
}

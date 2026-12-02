import { pathToFileURL } from 'node:url';
import pg from 'pg';
import { prepararBase, vaciarBase } from '../tests/ayudantes/base.js';
import { URL_BASE_E2E } from './entorno.js';

// La base de los E2E: existe, tiene el esquema al día y está vacía. Cada test
// crea después sus propios usuarios (datos.ts), así no dependen del seed ni
// de lo que dejó otro test.
//
// Corre dos veces, y las dos son necesarias:
// - Como script, en el comando que levanta la API (playwright.config.ts):
//   Playwright arranca los servidores ANTES del globalSetup, y la API
//   necesita la base creada y migrada para que /ready dé 200.
// - Como globalSetup, al empezar la corrida: vacía lo que dejó la anterior,
//   también cuando la API ya estaba levantada (reuseExistingServer).

async function crearSiFalta(url: string): Promise<void> {
  const nombre = decodeURIComponent(new URL(url).pathname.slice(1));
  const admin = new URL(url);
  admin.pathname = '/postgres';
  const cliente = new pg.Client({ connectionString: admin.toString() });
  await cliente.connect();
  try {
    const { rowCount } = await cliente.query('SELECT 1 FROM pg_database WHERE datname = $1', [nombre]);
    // El nombre no puede ir como parámetro en CREATE DATABASE: se escapa como identificador.
    if (rowCount === 0) await cliente.query(`CREATE DATABASE ${cliente.escapeIdentifier(nombre)}`);
  } finally {
    await cliente.end();
  }
}

export default async function preparar(): Promise<void> {
  await crearSiFalta(URL_BASE_E2E);
  const pool = new pg.Pool({ connectionString: URL_BASE_E2E });
  try {
    await prepararBase(pool);
    await vaciarBase(pool);
  } finally {
    await pool.end();
  }
}

// npx tsx e2e/preparar.ts
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await preparar();
}

import pg from 'pg';
import { migrar } from '../../src/infra/db/migrar.js';

// La base de los tests de integración (#30).

export function urlBaseDeTests(): string {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) {
    throw new Error('Falta TEST_DATABASE_URL. Copiá .env.example a .env y levantá la base con docker compose up -d.');
  }
  return url;
}

// Aplica las migraciones que falten. Se llama una vez por archivo.
export async function prepararBase(pool: pg.Pool): Promise<void> {
  const cliente = await pool.connect();
  try {
    await migrar(cliente);
  } finally {
    cliente.release();
  }
}

// Deja la base en un estado conocido: todas las tablas vacías, menos la de
// migraciones (el esquema queda). Las tablas se leen del catálogo, así que una
// tabla nueva queda incluida sin tocar los tests. RESTART IDENTITY: las
// secuencias (ids de eventos) vuelven a empezar.
export async function vaciarBase(pool: pg.Pool): Promise<void> {
  const { rows } = await pool.query<{ tabla: string }>(
    `SELECT format('%I.%I', schemaname, tablename) AS tabla
     FROM pg_tables
     WHERE schemaname = 'public' AND tablename <> 'migraciones'
       -- La tabla de sistemas de referencia de PostGIS: viene con la extensión.
       AND tablename <> 'spatial_ref_sys'`,
  );
  if (rows.length === 0) return;
  await pool.query(`TRUNCATE ${rows.map((r) => r.tabla).join(', ')} RESTART IDENTITY CASCADE`);
}

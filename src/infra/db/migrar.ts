import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ClientBase, Pool } from 'pg';

// Tres niveles arriba de este archivo, tanto en src/infra/db como en dist/infra/db.
const CARPETA_MIGRACIONES = fileURLToPath(new URL('../../../db/migraciones/', import.meta.url));

// Número arbitrario que identifica el lock: si dos procesos migran a la vez,
// el segundo espera a que termine el primero en vez de aplicar lo mismo dos veces.
const LLAVE_LOCK = 20260001;

// Los archivos .sql de la carpeta, en el orden en que se aplican.
async function archivosDeMigracion(carpeta: string): Promise<string[]> {
  return (await readdir(carpeta)).filter((archivo) => archivo.endsWith('.sql')).sort();
}

// Aplica, en orden alfabético, los archivos .sql de la carpeta que todavía no
// están registrados en la tabla `migraciones`. Cada archivo corre en su propia
// transacción: si falla, no queda aplicado a medias. Devuelve los aplicados.
//
// Recibe un cliente y no un pool porque el lock vale para una sola conexión.
export async function migrar(cliente: ClientBase, carpeta = CARPETA_MIGRACIONES): Promise<string[]> {
  await cliente.query('SELECT pg_advisory_lock($1)', [LLAVE_LOCK]);
  try {
    await cliente.query(`
      CREATE TABLE IF NOT EXISTS migraciones (
        nombre text PRIMARY KEY,
        aplicada_en timestamptz NOT NULL DEFAULT now()
      )
    `);
    const { rows } = await cliente.query<{ nombre: string }>('SELECT nombre FROM migraciones');
    const yaAplicadas = new Set(rows.map((fila) => fila.nombre));

    const archivos = await archivosDeMigracion(carpeta);
    const aplicadas: string[] = [];

    for (const archivo of archivos) {
      if (yaAplicadas.has(archivo)) continue;

      const sql = await readFile(path.join(carpeta, archivo), 'utf8');
      await cliente.query('BEGIN');
      try {
        await cliente.query(sql);
        await cliente.query('INSERT INTO migraciones (nombre) VALUES ($1)', [archivo]);
        await cliente.query('COMMIT');
      } catch (error) {
        await cliente.query('ROLLBACK');
        throw new Error(`Falló la migración ${archivo}`, { cause: error });
      }
      aplicadas.push(archivo);
    }

    return aplicadas;
  } finally {
    await cliente.query('SELECT pg_advisory_unlock($1)', [LLAVE_LOCK]);
  }
}

// Los archivos de la carpeta que todavía no están aplicados en la base. Solo
// mira, no cambia nada: lo usa /ready para saber si el esquema está al día.
// Si la tabla `migraciones` no existe, ninguna se aplicó todavía.
export async function migracionesPendientes(pool: Pool, carpeta = CARPETA_MIGRACIONES): Promise<string[]> {
  const { rows: tabla } = await pool.query<{ existe: boolean }>("SELECT to_regclass('migraciones') IS NOT NULL AS existe");
  let aplicadas = new Set<string>();
  if (tabla[0]?.existe) {
    const { rows } = await pool.query<{ nombre: string }>('SELECT nombre FROM migraciones');
    aplicadas = new Set(rows.map((fila) => fila.nombre));
  }

  const archivos = await archivosDeMigracion(carpeta);
  return archivos.filter((archivo) => !aplicadas.has(archivo));
}

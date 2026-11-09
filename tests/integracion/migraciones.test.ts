import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migracionesPendientes, migrar } from '../../src/infra/db/migrar.js';

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error('Falta TEST_DATABASE_URL. Copiá .env.example a .env.');

describe('migraciones', () => {
  const cliente = new pg.Client({ connectionString: url });

  beforeAll(async () => {
    await cliente.connect();
    // Arranca de una base vacía para probar el esquema completo desde cero.
    await cliente.query('DROP SCHEMA public CASCADE');
    await cliente.query('CREATE SCHEMA public');
    await migrar(cliente);
  });

  afterAll(async () => {
    await cliente.end();
  });

  it('no vuelve a aplicar las migraciones que ya corrieron', async () => {
    expect(await migrar(cliente)).toEqual([]);
  });

  it('instala PostGIS', async () => {
    const { rows } = await cliente.query(`SELECT ST_Distance(
      'SRID=4326;POINT(-58.3816 -34.6037)'::geography,
      'SRID=4326;POINT(-58.3712 -34.6083)'::geography
    ) AS metros`);

    expect(rows[0].metros).toBeGreaterThan(900);
    expect(rows[0].metros).toBeLessThan(1200);
  });

  it('rechaza un rol que no existe', async () => {
    await expect(
      cliente.query(
        `INSERT INTO usuarios (email, nombre, password_hash, rol)
         VALUES ('x@yendo.test', 'X', 'hash', 'superusuario')`,
      ),
    ).rejects.toThrow(/check constraint/);
  });

  it('no permite dos usuarios con el mismo email en distinto caso', async () => {
    await cliente.query(
      `INSERT INTO usuarios (email, nombre, password_hash, rol)
       VALUES ('ana@yendo.test', 'Ana', 'hash', 'pasajero')`,
    );

    await expect(
      cliente.query(
        `INSERT INTO usuarios (email, nombre, password_hash, rol)
         VALUES ('ANA@yendo.test', 'Ana', 'hash', 'pasajero')`,
      ),
    ).rejects.toThrow(/usuarios_email_unico/);
  });

  it('deshace una migración que falla a la mitad', async () => {
    const carpeta = await mkdtemp(path.join(tmpdir(), 'migraciones-'));
    try {
      await writeFile(
        path.join(carpeta, '9999_rota.sql'),
        'CREATE TABLE tabla_a_medias (id int); SELECT * FROM tabla_que_no_existe;',
      );

      await expect(migrar(cliente, carpeta)).rejects.toThrow('Falló la migración 9999_rota.sql');

      const { rows } = await cliente.query(`SELECT to_regclass('tabla_a_medias') AS tabla`);
      expect(rows[0].tabla).toBeNull();
    } finally {
      await rm(carpeta, { recursive: true });
    }
  });

  // migracionesPendientes es lo que usa /ready para saber si el esquema está al día.
  describe('migracionesPendientes', () => {
    const pool = new pg.Pool({ connectionString: url });

    afterAll(async () => {
      await pool.end();
    });

    it('no hay ninguna cuando todas las migraciones están aplicadas', async () => {
      expect(await migracionesPendientes(pool)).toEqual([]);
    });

    it('lista un archivo nuevo que todavía no se aplicó', async () => {
      const carpeta = await mkdtemp(path.join(tmpdir(), 'migraciones-'));
      try {
        await writeFile(path.join(carpeta, '9998_nueva.sql'), 'SELECT 1;');

        expect(await migracionesPendientes(pool, carpeta)).toEqual(['9998_nueva.sql']);
      } finally {
        await rm(carpeta, { recursive: true });
      }
    });

    it('si la tabla de control no existe, todas están pendientes', async () => {
      // Un esquema vacío aparte, para no tocar la tabla `migraciones` real:
      // otros archivos de tests comparten esta base.
      await cliente.query('CREATE SCHEMA sin_control');
      const poolSinControl = new pg.Pool({ connectionString: url, options: '-c search_path=sin_control' });
      try {
        const pendientes = await migracionesPendientes(poolSinControl);

        expect(pendientes).toContain('0001_postgis_y_usuarios.sql');
      } finally {
        await poolSinControl.end();
        await cliente.query('DROP SCHEMA sin_control');
      }
    });
  });
});

import pg from 'pg';
import { afterAll, beforeAll } from 'vitest';
import { migrar } from '../../src/infra/db/migrar.js';
import { UsuarioRepositorioPg } from '../../src/infra/db/usuario-repositorio-pg.js';
import { probarContratoUsuarioRepositorio } from '../contratos/usuario-repositorio.js';

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error('Falta TEST_DATABASE_URL. Copiá .env.example a .env.');

const pool = new pg.Pool({ connectionString: url });

beforeAll(async () => {
  const cliente = await pool.connect();
  try {
    await migrar(cliente);
  } finally {
    cliente.release();
  }
});

afterAll(async () => {
  await pool.end();
});

probarContratoUsuarioRepositorio('PostgreSQL', async () => {
  await pool.query('TRUNCATE usuarios');
  return new UsuarioRepositorioPg(pool);
});

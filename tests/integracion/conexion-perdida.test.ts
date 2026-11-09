import pg from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { crearDependencias } from '../../src/composicion.js';
import { SECRETO_TESTS } from '../ayudantes/dependencias.js';

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error('Falta TEST_DATABASE_URL. Copiá .env.example a .env.');

// Un nombre propio para encontrar solo las conexiones de este test.
const APLICACION = 'prueba_conexion_perdida';

describe('conexión perdida con la base', () => {
  const dependencias = crearDependencias({
    persistencia: 'postgres',
    databaseUrl: `${url}?application_name=${APLICACION}`,
    jwtSecreto: SECRETO_TESTS,
    jwtDuracionMinutos: 60,
  });
  const admin = new pg.Client({ connectionString: url });

  afterAll(async () => {
    await dependencias.cerrar();
    await admin.end();
  });

  it('el proceso no se cae y /ready se recupera cuando PostgreSQL corta una conexión inactiva', async () => {
    await admin.connect();
    // Esta consulta deja una conexión abierta e inactiva en el pool.
    expect(await dependencias.baseLista()).toBe(true);

    // PostgreSQL corta esa conexión (como si se reiniciara). Sin un manejador
    // del evento 'error' del pool, Node mataría el proceso y vitest marcaría
    // el error como no capturado.
    await admin.query('SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE application_name = $1', [
      APLICACION,
    ]);
    await new Promise((resolver) => setTimeout(resolver, 200));

    // El pool descarta la conexión rota y abre una nueva.
    expect(await dependencias.baseLista()).toBe(true);
  });
});

import { existsSync } from 'node:fs';
import { defineConfig } from 'vitest/config';

// Tres niveles de tests (#30). `npm test` corre los tres; cada uno se puede
// correr solo con --project (ver los scripts test:* de package.json).
//
// - unitarias: el dominio y los adaptadores sueltos, sin HTTP ni base.
// - api: la app de Express entera por HTTP (supertest), con los adaptadores
//   en memoria. Prueba rutas, validación, permisos y errores.
// - integracion: contra PostgreSQL real (docker compose up -d). Los
//   repositorios, la concurrencia y los flujos completos por HTTP con la misma
//   composición que usa el servidor.

// La integración necesita TEST_DATABASE_URL: en local sale de .env y en el CI
// viene del workflow.
if (existsSync('.env')) process.loadEnvFile('.env');

const API = ['tests/http/**/*.test.ts', 'tests/seguridad/**/*.test.ts', 'tests/{apagado,app,pruebas,salud}.test.ts'];
const INTEGRACION = ['tests/integracion/**/*.test.ts'];

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'unitarias',
          include: ['tests/**/*.test.ts'],
          exclude: [...API, ...INTEGRACION],
        },
      },
      {
        test: {
          name: 'api',
          include: API,
        },
      },
      {
        test: {
          name: 'integracion',
          include: INTEGRACION,
          // Comparten una sola base: corren de a un archivo para no pisarse
          // los datos, y después de los otros dos niveles.
          fileParallelism: false,
          sequence: { groupOrder: 1 },
        },
      },
    ],
  },
});

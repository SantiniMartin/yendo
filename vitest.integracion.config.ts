import { existsSync } from 'node:fs';
import { defineConfig } from 'vitest/config';

// Los tests de integración necesitan la base de tests levantada
// (docker compose up -d). En CI la variable viene del workflow.
if (existsSync('.env')) process.loadEnvFile('.env');

export default defineConfig({
  test: {
    include: ['tests/integracion/**/*.test.ts'],
    // Comparten una sola base: corren de a un archivo para no pisarse los datos.
    fileParallelism: false,
  },
});

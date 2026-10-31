import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    // Necesitan PostgreSQL: corren aparte con npm run test:integracion.
    exclude: ['tests/integracion/**'],
  },
});

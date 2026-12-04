import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  // web/ es el frontend (#43): tiene su propio package.json y su propio tsconfig.
  { ignores: ['dist/', 'coverage/', 'node_modules/', 'web/'] },
  js.configs.recommended,
  tseslint.configs.recommended,
  {
    // Los scripts de k6 (docs/pruebas-de-carga.md) no corren en Node sino en
    // k6, que define sus propias variables globales.
    files: ['k6/**/*.js'],
    languageOptions: { globals: { __ENV: 'readonly', __VU: 'readonly', __ITER: 'readonly' } },
  },
  {
    // Arquitectura hexagonal: el dominio solo conoce sus puertos. Express, pg
    // y el resto de la infraestructura entran por los adaptadores de src/infra.
    files: ['src/dominio/**/*.ts'],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['express', 'express/*', 'pg', 'pg-*', 'argon2', 'pino', 'pino-*', 'zod', 'supertest'],
              message: 'El dominio no importa librerías de infraestructura: usá un puerto de src/dominio/puertos.',
            },
            {
              group: ['**/infra/**', '**/composicion*', '**/app*', '**/servidor*'],
              message: 'El dominio no depende de los adaptadores: ellos dependen del dominio.',
            },
          ],
        },
      ],
    },
  },
);

import { defineConfig, devices } from '@playwright/test';
import { URL_BASE_E2E } from './e2e/entorno.js';

// Tests End-to-End (#44, ADR-012): un navegador de verdad usa el frontend, que
// habla con la API compilada y con PostgreSQL, todo por un único punto de
// entrada que sirve la página en / y reenvía /api a la API.
//
//   npm run e2e            (necesita la base: docker compose up -d --wait)
//   npm run e2e:reporte    (abre el reporte HTML de la última corrida)
//
// Ese punto de entrada es E2E_URL. Si no se define, Playwright levanta todo
// solo: la API en el puerto 3917 y `vite preview` en el 4917, que sirve el
// frontend compilado y reenvía /api, igual que lo hará Nginx (#42). Con el
// gateway andando, E2E_URL apunta a Nginx y no se levanta nada.

// Puertos poco comunes: con reuseExistingServer, Playwright usa lo que ya esté
// escuchando en ese puerto, aunque sea otra aplicación (4173 es el de
// cualquier vite preview).
const PUERTO_API = 3917;
const PUERTO_WEB = 4917;
const externo = process.env.E2E_URL;
const enCi = !!process.env.CI;

export default defineConfig({
  testDir: './e2e',
  globalSetup: './e2e/preparar.ts',
  // Los pasos de un viaje se esperan unos a otros (el chofer ve el pedido
  // cada 5 s, la saga cobra unos instantes después): un test puede tardar.
  timeout: 60_000,
  expect: { timeout: 15_000 },
  // De a uno: todos comparten la lista de viajes que esperan chofer.
  workers: 1,
  fullyParallel: false,
  forbidOnly: enCi,
  retries: enCi ? 1 : 0,
  reporter: enCi ? [['list'], ['html', { open: 'never' }]] : [['list'], ['html', { open: 'on-failure' }]],
  use: {
    baseURL: externo ?? `http://localhost:${PUERTO_WEB}`,
    // Si un test falla, queda la traza (pasos, red, capturas) en el reporte.
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    locale: 'es-AR',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: externo
    ? undefined
    : [
        {
          name: 'api',
          // Primero la base (ver e2e/preparar.ts), después la API compilada.
          command: 'npm run build && npx tsx e2e/preparar.ts && node dist/servidor.js',
          url: `http://localhost:${PUERTO_API}/ready`,
          reuseExistingServer: !enCi,
          timeout: 120_000,
          env: {
            NODE_ENV: 'production',
            PORT: String(PUERTO_API),
            PERSISTENCIA: 'postgres',
            DATABASE_URL: URL_BASE_E2E,
            JWT_SECRETO: 'secreto-solo-para-los-e2e-de-32-caracteres-o-mas',
            RUTAS_DE_PRUEBA: 'false',
            // El navegador habla con el mismo origen que sirve la página: sin CORS.
            CORS_ORIGENES: '',
            // Todos los pedidos llegan desde la misma IP (el proxy de la
            // página), y cada test hace varios logins y POST /viajes (cada
            // cambio de origen o destino pide una estimación): con los límites
            // de producción, la segunda corrida seguida da 429. Los límites
            // tienen sus propios tests (tests/seguridad/limite-de-tasa.test.ts).
            LIMITE_AUTENTICACION_MAX: '1000',
            LIMITE_COSTOSOS_MAX: '1000',
            LIMITE_GENERAL_MAX: '10000',
            LOG_LEVEL: 'warn',
          },
        },
        {
          name: 'web',
          command: `npm run build && npx vite preview --port ${PUERTO_WEB} --strictPort`,
          cwd: 'web',
          url: `http://localhost:${PUERTO_WEB}`,
          reuseExistingServer: !enCi,
          timeout: 120_000,
          // vite.config.ts reenvía /api a esta dirección (también en preview).
          env: { API_URL: `http://localhost:${PUERTO_API}` },
        },
      ],
});

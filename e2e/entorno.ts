// La base de los E2E: separada de la de desarrollo (yendo) y de la de los
// tests de integración (yendo_test). preparar.ts la crea si no existe y la
// vacía al empezar cada corrida. En el CI viene de E2E_DATABASE_URL.
export const URL_BASE_E2E = process.env.E2E_DATABASE_URL ?? 'postgres://yendo:yendo@localhost:54320/yendo_e2e';

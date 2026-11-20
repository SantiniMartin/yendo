import type { LimitesDeTasa } from '../../src/infra/http/seguridad.js';

// Límites tan altos que no se alcanzan: para los tests que hacen muchos
// pedidos desde la misma IP (todos los de supertest vienen de 127.0.0.1) y no
// están probando el límite de tasa.
export const SIN_LIMITES: LimitesDeTasa = {
  autenticacion: { maxPedidos: 1_000_000, ventanaMs: 60_000 },
  costosos: { maxPedidos: 1_000_000, ventanaMs: 60_000 },
  general: { maxPedidos: 1_000_000, ventanaMs: 60_000 },
};

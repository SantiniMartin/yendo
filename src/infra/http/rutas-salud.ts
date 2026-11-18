import { Router } from 'express';
import type { Dependencias } from '../../composicion.js';
import { sinConsulta } from './validacion.js';

// Dos preguntas distintas que le hace quien opera el servidor (Docker,
// Nginx, un balanceador):
//
// - /health: "¿el proceso está vivo?". Si no responde, hay que reiniciarlo.
// - /ready: "¿puede atender pedidos ahora?" (la base contesta y las
//   migraciones están aplicadas). Si responde 503, no hay que mandarle
//   tráfico, pero tampoco reiniciarlo.
//
// Los dos son públicos (sin token) y no devuelven datos internos.
export function rutasSalud(dependencias: Dependencias) {
  const router = Router();

  // No mira la base a propósito: si la base se cae, reiniciar el servidor
  // no la arregla. Tampoco cambia durante el apagado: el proceso sigue vivo.
  router.get('/health', sinConsulta, (_req, res) => {
    res.json({ estado: 'ok' });
  });

  router.get('/ready', sinConsulta, async (req, res) => {
    // Durante el apagado ordenado dejamos de estar listos antes de cerrar.
    if (req.app.locals.cerrando) {
      res.status(503).json({ estado: 'cerrando' });
    } else if (!(await dependencias.baseLista())) {
      res.status(503).json({ estado: 'base_no_lista' });
    } else {
      res.json({ estado: 'listo' });
    }
  });

  return router;
}

import { Router } from 'express';
import { responderError } from './errores.js';

// Rutas solo para demostrar el comportamiento del servidor. Se montan
// únicamente si ENDPOINT_LENTO=true (ver app.ts).

const ESPERA_MAXIMA_MS = 30_000;

export function rutasPruebas() {
  const router = Router();

  // GET /pruebas/lento?ms=5000 tarda ese tiempo en responder. Sirve para
  // mostrar el apagado ordenado: se hace el pedido, se manda SIGTERM al
  // servidor y se ve que la respuesta llega igual antes de que se apague.
  router.get('/lento', (req, res) => {
    const ms = Number(req.query.ms ?? 5000);
    if (!Number.isInteger(ms) || ms < 0 || ms > ESPERA_MAXIMA_MS) {
      responderError(res, 400, 'datos_invalidos', `ms tiene que ser un entero entre 0 y ${ESPERA_MAXIMA_MS}`);
      return;
    }
    setTimeout(() => res.json({ esperadoMs: ms }), ms);
  });

  return router;
}

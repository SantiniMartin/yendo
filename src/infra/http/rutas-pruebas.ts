import { Router } from 'express';
import { responderError } from './errores.js';

// Rutas solo para demostrar el comportamiento del servidor. Se montan
// únicamente si RUTAS_DE_PRUEBA=true (ver app.ts). No tienen que existir en producción.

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

  // GET /pruebas/error provoca un error inesperado a propósito, como si la base
  // hubiera fallado. Sirve para mostrar el manejo de errores: el cliente recibe
  // un mensaje genérico con un requestId, y en el log queda el detalle completo
  // con ese mismo requestId.
  router.get('/error', () => {
    throw new Error('simulacro: relation "usuarios" does not exist (consulta SELECT * FROM usuarios)');
  });

  // Lo mismo, pero con una promesa rechazada dentro de un handler asincrónico:
  // Express 5 también la manda al manejador de errores.
  router.get('/error-asincrono', async () => {
    await new Promise((resolver) => setTimeout(resolver, 10));
    throw new Error('simulacro asincrónico: connection refused a 10.0.0.5:5432');
  });

  return router;
}

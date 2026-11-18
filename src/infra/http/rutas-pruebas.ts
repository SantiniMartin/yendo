import { Router } from 'express';
import { z } from 'zod';
import { sinConsulta } from './validacion.js';

// Rutas solo para demostrar el comportamiento del servidor. Se montan
// únicamente si RUTAS_DE_PRUEBA=true (ver app.ts). No tienen que existir en producción.

const ESPERA_MAXIMA_MS = 30_000;

// La única ruta de la API con parámetro de consulta. Si falta, 5 segundos.
const esquemaConsultaLento = z.strictObject({
  ms: z.coerce.number().int().min(0).max(ESPERA_MAXIMA_MS).default(5000),
});

export function rutasPruebas() {
  const router = Router();

  // GET /pruebas/lento?ms=5000 tarda ese tiempo en responder. Sirve para
  // mostrar el apagado ordenado: se hace el pedido, se manda SIGTERM al
  // servidor y se ve que la respuesta llega igual antes de que se apague.
  router.get('/lento', (req, res) => {
    const { ms } = esquemaConsultaLento.parse(req.query);
    setTimeout(() => res.json({ esperadoMs: ms }), ms);
  });

  // GET /pruebas/error provoca un error inesperado a propósito, como si la base
  // hubiera fallado. Sirve para mostrar el manejo de errores: el cliente recibe
  // un mensaje genérico con un requestId, y en el log queda el detalle completo
  // con ese mismo requestId.
  router.get('/error', sinConsulta, () => {
    throw new Error('simulacro: relation "usuarios" does not exist (consulta SELECT * FROM usuarios)');
  });

  // Lo mismo, pero con una promesa rechazada dentro de un handler asincrónico:
  // Express 5 también la manda al manejador de errores.
  router.get('/error-asincrono', sinConsulta, async () => {
    await new Promise((resolver) => setTimeout(resolver, 10));
    throw new Error('simulacro asincrónico: connection refused a 10.0.0.5:5432');
  });

  return router;
}

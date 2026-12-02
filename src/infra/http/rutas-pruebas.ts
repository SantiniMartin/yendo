import { monitorEventLoopDelay } from 'node:perf_hooks';
import { Router } from 'express';
import { z } from 'zod';
import type { Pagos } from '../../dominio/puertos/pagos.js';
import { PagosSimulados } from '../memoria/pagos-simulados.js';
import { sinConsulta } from './validacion.js';

// Rutas solo para demostrar el comportamiento del servidor. Se montan
// únicamente si RUTAS_DE_PRUEBA=true (ver app.ts). No tienen que existir en producción.

const ESPERA_MAXIMA_MS = 30_000;

// La única ruta de la API con parámetro de consulta. Si falta, 5 segundos.
const esquemaConsultaLento = z.strictObject({
  ms: z.coerce.number().int().min(0).max(ESPERA_MAXIMA_MS).default(5000),
});

export function rutasPruebas(pagos: Pagos) {
  const router = Router();

  // POST /pruebas/pagos/rechazar-proximo hace que el proveedor de pagos
  // simulado rechace el próximo cobro. Sirve para probar a mano la
  // compensación de la saga (PRUEBAS.md): se finaliza un viaje, el cobro se
  // rechaza, el chofer no cobra y el pasajero no puede pedir otro viaje hasta
  // pagar con POST /viajes/:id/pagar.
  router.post('/pagos/rechazar-proximo', sinConsulta, (_req, res) => {
    if (!(pagos instanceof PagosSimulados)) {
      res.status(409).json({ error: { codigo: 'sin_pagos_simulados', mensaje: 'Solo funciona con el proveedor simulado' } });
      return;
    }
    pagos.rechazarProximo('Fondos insuficientes (simulado)');
    res.status(204).end();
  });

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

  // Métricas del proceso para las mediciones (#24, docs/mediciones.md). El
  // simulador las reinicia al empezar y las lee al terminar.
  //
  // El lag del event loop se mide con monitorEventLoopDelay: cada 10 ms Node
  // anota cuánto tardó de más en volver a atender. Si el hilo está ocupado con
  // una cuenta larga, ese retraso crece, y con él la espera de todos los pedidos.
  const RESOLUCION_MS = 10;
  const lag = monitorEventLoopDelay({ resolution: RESOLUCION_MS });
  lag.enable();
  // Cada valor incluye los 10 ms de espera del propio monitor: se restan para
  // informar solo el retraso de más (0 = el hilo estaba libre).
  const ms = (nanosegundos: number) =>
    Math.max(0, Math.round((nanosegundos / 1e6 - RESOLUCION_MS) * 100) / 100);
  const mb = (bytes: number) => Math.round((bytes / 1024 / 1024) * 10) / 10;
  let picoRss = 0;
  const muestreo = setInterval(() => (picoRss = Math.max(picoRss, process.memoryUsage().rss)), 1000);
  muestreo.unref();

  router.get('/metricas', sinConsulta, (_req, res) => {
    const memoria = process.memoryUsage();
    res.json({
      lagMs: { p50: ms(lag.percentile(50)), p99: ms(lag.percentile(99)), max: ms(lag.max) },
      memoriaMb: { rss: mb(memoria.rss), rssMaximo: mb(Math.max(picoRss, memoria.rss)), heapUsado: mb(memoria.heapUsed) },
    });
  });

  router.post('/metricas/reiniciar', sinConsulta, (_req, res) => {
    lag.reset();
    picoRss = 0;
    res.status(204).end();
  });

  return router;
}

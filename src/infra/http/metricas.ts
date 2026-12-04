import express, { type RequestHandler } from 'express';
import type { Metricas } from '../metricas.js';

// La parte HTTP de las métricas (#45): medir cada pedido de la API y
// exponerlas para que Grafana Alloy las lea.

// La etiqueta de los pedidos que no llegaron a ninguna ruta: un 404, o uno
// que cortó antes el límite de tasa (429) o un JSON mal formado (400).
export const SIN_RUTA = 'sin_ruta';

// Anota en qué prefijo se montó el router que atiende el pedido ('/viajes',
// '/choferes'...). Hace falta porque cuando una ruta termina con error,
// Express ya devolvió req.baseUrl a '' antes de que se mida, y la ruta
// quedaría como '/:id/aceptar' en vez de '/viajes/:id/aceptar'.
export function marcarPrefijo(prefijo: string): RequestHandler {
  return (_req, res, next) => {
    res.locals.prefijoRuta = prefijo;
    next();
  };
}

// Mide cuánto tardó cada pedido y lo anota en el histograma cuando termina.
//
// La etiqueta `ruta` es la PLANTILLA de la ruta ('/viajes/:id/aceptar'), nunca
// la URL real ('/viajes/6f1c.../aceptar'). Cada valor distinto de una etiqueta
// crea una serie nueva que el servidor guarda en memoria y Grafana Cloud
// cobra: con la URL real, un atacante que pida 100.000 URLs inventadas haría
// crecer la memoria sin límite. Lo que no llegó a una ruta va como
// '/viajes/*' (si entró a un router) o 'sin_ruta' (si ni eso).
export function medirPedidos(metricas: Metricas): RequestHandler {
  return (req, res, next) => {
    const fin = metricas.duracionPedidos.startTimer();

    res.on('finish', () => {
      // El seguimiento en tiempo real (SSE) es una conexión que dura minutos:
      // medirlo como un pedido más arruinaría la latencia de todos.
      if (String(res.getHeader('content-type') ?? '').startsWith('text/event-stream')) return;

      fin({ metodo: req.method, ruta: plantillaDeRuta(req.route?.path, res.locals.prefijoRuta), estado: String(res.statusCode) });
    });

    next();
  };
}

function plantillaDeRuta(ruta: unknown, prefijo: unknown): string {
  const base = typeof prefijo === 'string' ? prefijo : '';
  // Entró a un router pero no llegó a una ruta: por ejemplo, un 401 sin token
  // (la autenticación corta antes de elegir la ruta). '/viajes/*' dice más que
  // 'sin_ruta' y sigue habiendo un solo valor por router.
  if (typeof ruta !== 'string') return base ? `${base}/*` : SIN_RUTA;
  const completa = base + ruta;
  // POST /viajes se monta como '/viajes' + '/': sin la barra final.
  return completa.length > 1 && completa.endsWith('/') ? completa.slice(0, -1) : completa;
}

// La app del puerto interno de métricas: solo GET /metrics, sin token. No se
// monta en la API pública (el puerto 3000) porque cualquiera vería qué
// endpoints existen, cuánto se usan y cuánto tardan. Este puerto no se
// publica: lo lee solo Alloy.
export function crearAppMetricas(metricas: Metricas) {
  const app = express();
  app.disable('x-powered-by');

  app.get('/metrics', async (_req, res) => {
    res.set('Content-Type', metricas.registro.contentType);
    res.send(await metricas.registro.metrics());
  });

  app.use((_req, res) => {
    res.status(404).end();
  });

  return app;
}

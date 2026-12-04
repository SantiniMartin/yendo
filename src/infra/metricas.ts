import { collectDefaultMetrics, Histogram, Registry } from 'prom-client';

// Las métricas del servidor (#45, ADR-011), en el formato de Prometheus. El
// servidor solo las cuenta y las expone en GET /metrics, en un puerto interno
// (ver http/servidor-metricas.ts). Grafana Alloy las va a buscar cada 15
// segundos y las manda a Grafana Cloud: el servidor no conoce a Grafana, así
// que si Alloy no está corriendo no pasa nada.
//
// Es infraestructura pura: el dominio no sabe que existen.

export interface Metricas {
  // Dónde se anotan todas. Cada servidor (y cada test) tiene el suyo, en vez
  // del registro global de prom-client: así dos apps no se mezclan los números.
  registro: Registry;
  // Cuánto tardó cada pedido HTTP, por método, ruta y estado. De acá salen
  // los pedidos por segundo y la latencia p50, p95 y p99 por endpoint.
  duracionPedidos: Histogram<'metodo' | 'ruta' | 'estado'>;
}

export interface OpcionesMetricas {
  // Las métricas del proceso de Node que trae prom-client: el lag del event
  // loop (nodejs_eventloop_lag_*), la memoria, el CPU y la recolección de
  // basura. Cada llamada arranca sus propios medidores, así que los tests las
  // apagan.
  delProceso: boolean;
}

// En segundos, como pide la convención de Prometheus. Van de 5 ms a 10 s: la
// mayoría de los pedidos tarda unos pocos milisegundos, y los de más de 10 s
// ya son un problema sin importar cuánto más tardaron.
const LIMITES_SEGUNDOS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10];

export function crearMetricas(opciones: OpcionesMetricas = { delProceso: true }): Metricas {
  const registro = new Registry();
  if (opciones.delProceso) collectDefaultMetrics({ register: registro });

  const duracionPedidos = new Histogram({
    name: 'http_duracion_pedidos_segundos',
    help: 'Duración de los pedidos HTTP, en segundos',
    labelNames: ['metodo', 'ruta', 'estado'] as const,
    buckets: LIMITES_SEGUNDOS,
    registers: [registro],
  });

  return { registro, duracionPedidos };
}

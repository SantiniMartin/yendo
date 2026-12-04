import { randomUUID } from 'node:crypto';
import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { crearAppMetricas, medirPedidos, SIN_RUTA } from '../../src/infra/http/metricas.js';
import { crearMetricas, type Metricas } from '../../src/infra/metricas.js';
import { appDePrueba } from '../ayudantes/http.js';

// Las métricas de los pedidos (#45). Cuentan por la plantilla de la ruta, nunca
// por la URL real, y no se exponen en la API pública.

// Cuántos pedidos anotó el histograma, por ruta, método y estado.
async function conteos(metricas: Metricas) {
  const { values } = await metricas.duracionPedidos.get();
  return values
    .filter((v) => v.metricName === 'http_duracion_pedidos_segundos_count')
    .map((v) => ({ ...v.labels, cantidad: v.value }));
}

describe('métricas de los pedidos', () => {
  it('anota cada pedido con su método, ruta y estado', async () => {
    const { app, deps } = appDePrueba();

    await request(app).get('/health');
    await request(app).get('/health');

    expect(await conteos(deps.metricas)).toEqual([{ metodo: 'GET', ruta: '/health', estado: '200', cantidad: 2 }]);
  });

  it('usa la plantilla de la ruta, también cuando la ruta termina con error', async () => {
    const { app, deps, crearUsuario } = appDePrueba();
    const { token } = await crearUsuario('pasajero');

    // Dos viajes distintos que no existen: 404 desde el manejador de errores.
    await request(app).get(`/viajes/${randomUUID()}`).set('Authorization', `Bearer ${token}`);
    await request(app).get(`/viajes/${randomUUID()}`).set('Authorization', `Bearer ${token}`);

    expect(await conteos(deps.metricas)).toContainEqual({
      metodo: 'GET',
      ruta: '/viajes/:id',
      estado: '404',
      cantidad: 2,
    });
  });

  it('POST /viajes queda como /viajes, sin la barra final', async () => {
    const { app, deps, crearUsuario } = appDePrueba();
    const { token } = await crearUsuario('pasajero');

    // Sin Idempotency-Key: 400, pero la ruta es la misma.
    await request(app).post('/viajes').set('Authorization', `Bearer ${token}`).send({});

    expect((await conteos(deps.metricas)).map((c) => c.ruta)).toContain('/viajes');
  });

  it('las URLs que no existen van todas a una sola serie', async () => {
    const { app, deps } = appDePrueba();

    for (let i = 0; i < 20; i++) await request(app).get(`/inventada-${i}`);

    expect(await conteos(deps.metricas)).toEqual([{ metodo: 'GET', ruta: SIN_RUTA, estado: '404', cantidad: 20 }]);
  });

  it('lo que entra a un router sin llegar a una ruta va como /prefijo/*', async () => {
    const { app, deps } = appDePrueba();

    // Sin token: autenticar() corta antes de que Express elija la ruta.
    await request(app).get(`/viajes/${randomUUID()}`);
    await request(app).post(`/viajes/${randomUUID()}/aceptar`);

    expect(await conteos(deps.metricas)).toEqual([
      { metodo: 'GET', ruta: '/viajes/*', estado: '401', cantidad: 1 },
      { metodo: 'POST', ruta: '/viajes/*', estado: '401', cantidad: 1 },
    ]);
  });

  it('no mide las conexiones de tiempo real (SSE)', async () => {
    const metricas = crearMetricas({ delProceso: false });
    const app = express();
    app.use(medirPedidos(metricas));
    app.get('/sse', (_req, res) => {
      res.setHeader('Content-Type', 'text/event-stream');
      res.end();
    });

    await request(app).get('/sse');

    expect(await conteos(metricas)).toEqual([]);
  });

  it('la API pública no expone /metrics', async () => {
    const { app } = appDePrueba();

    const respuesta = await request(app).get('/metrics');

    expect(respuesta.status).toBe(404);
  });
});

describe('app del puerto de métricas', () => {
  it('expone las métricas en el formato de Prometheus', async () => {
    const metricas = crearMetricas({ delProceso: false });
    metricas.duracionPedidos.observe({ metodo: 'GET', ruta: '/health', estado: '200' }, 0.003);

    const respuesta = await request(crearAppMetricas(metricas)).get('/metrics');

    expect(respuesta.status).toBe(200);
    expect(respuesta.headers['content-type']).toContain('text/plain');
    expect(respuesta.text).toContain('http_duracion_pedidos_segundos_count{metodo="GET",ruta="/health",estado="200"} 1');
  });

  it('con las del proceso incluye el lag del event loop', async () => {
    const respuesta = await request(crearAppMetricas(crearMetricas({ delProceso: true }))).get('/metrics');

    expect(respuesta.text).toContain('nodejs_eventloop_lag_p99_seconds');
  });

  it('no responde nada más', async () => {
    const respuesta = await request(crearAppMetricas(crearMetricas({ delProceso: false }))).get('/viajes');

    expect(respuesta.status).toBe(404);
  });
});

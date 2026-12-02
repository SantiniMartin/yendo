import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { crearApp } from '../src/app.js';
import { dependenciasDePrueba } from './ayudantes/dependencias.js';

describe('GET /pruebas/lento', () => {
  it('no existe si no se activa RUTAS_DE_PRUEBA', async () => {
    const respuesta = await request(crearApp(dependenciasDePrueba())).get('/pruebas/lento?ms=0');

    expect(respuesta.status).toBe(404);
  });

  it('activado, tarda lo que se le pide en responder', async () => {
    const app = crearApp(dependenciasDePrueba(), { rutasDePrueba: true });
    const antes = Date.now();

    const respuesta = await request(app).get('/pruebas/lento?ms=100');

    expect(respuesta.status).toBe(200);
    expect(respuesta.body).toEqual({ esperadoMs: 100 });
    // Margen de 10 ms: el temporizador puede adelantarse un poco.
    expect(Date.now() - antes).toBeGreaterThanOrEqual(90);
  });

  it('rechaza una espera que no es un entero entre 0 y 30000', async () => {
    const app = crearApp(dependenciasDePrueba(), { rutasDePrueba: true });

    for (const ms of ['-1', 'abc', '1.5', '30001']) {
      const respuesta = await request(app).get(`/pruebas/lento?ms=${ms}`);

      expect(respuesta.status, `ms=${ms}`).toBe(400);
    }
  });
});

describe('GET /pruebas/metricas (#24)', () => {
  it('devuelve el lag del event loop y la memoria, y se puede reiniciar', async () => {
    const app = crearApp(dependenciasDePrueba(), { rutasDePrueba: true });

    expect((await request(app).post('/pruebas/metricas/reiniciar')).status).toBe(204);
    const respuesta = await request(app).get('/pruebas/metricas');

    expect(respuesta.status).toBe(200);
    expect(respuesta.body).toEqual({
      lagMs: { p50: expect.any(Number), p99: expect.any(Number), max: expect.any(Number) },
      memoriaMb: { rss: expect.any(Number), rssMaximo: expect.any(Number), heapUsado: expect.any(Number) },
    });
    expect(respuesta.body.memoriaMb.rss).toBeGreaterThan(0);
  });
});

describe('POST /pruebas/pagos/rechazar-proximo', () => {
  it('no existe si no se activa RUTAS_DE_PRUEBA', async () => {
    const respuesta = await request(crearApp(dependenciasDePrueba())).post('/pruebas/pagos/rechazar-proximo');

    expect(respuesta.status).toBe(404);
  });

  it('activado, el proveedor simulado rechaza el próximo cobro y aprueba el siguiente', async () => {
    const deps = dependenciasDePrueba();
    const app = crearApp(deps, { rutasDePrueba: true });

    expect((await request(app).post('/pruebas/pagos/rechazar-proximo')).status).toBe(204);

    const cobro = { viajeId: 'v1', pasajeroId: 'p1', montoCentavos: 1000, clave: 'viaje-v1-intento-1' };
    expect(await deps.pagos.cobrar(cobro)).toMatchObject({ aprobado: false });
    expect(await deps.pagos.cobrar({ ...cobro, viajeId: 'v2', clave: 'viaje-v2-intento-1' })).toMatchObject({
      aprobado: true,
    });
  });
});

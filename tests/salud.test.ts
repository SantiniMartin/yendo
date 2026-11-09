import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { crearApp } from '../src/app.js';
import { dependenciasDePrueba } from './ayudantes/dependencias.js';

describe('/health', () => {
  it('responde 200 sin token', async () => {
    const respuesta = await request(crearApp(dependenciasDePrueba())).get('/health');

    expect(respuesta.status).toBe(200);
    expect(respuesta.body).toEqual({ estado: 'ok' });
  });

  it('no mira la base: sigue en 200 aunque la base no esté lista', async () => {
    const dependencias = { ...dependenciasDePrueba(), baseLista: async () => false };

    const respuesta = await request(crearApp(dependencias)).get('/health');

    expect(respuesta.status).toBe(200);
  });
});

describe('/ready', () => {
  it('responde 200 sin token cuando la base contesta', async () => {
    const respuesta = await request(crearApp(dependenciasDePrueba())).get('/ready');

    expect(respuesta.status).toBe(200);
    expect(respuesta.body).toEqual({ estado: 'listo' });
  });

  it('responde 503 cuando la base no está lista', async () => {
    const dependencias = { ...dependenciasDePrueba(), baseLista: async () => false };

    const respuesta = await request(crearApp(dependencias)).get('/ready');

    expect(respuesta.status).toBe(503);
    expect(respuesta.body).toEqual({ estado: 'base_no_lista' });
  });

  it('responde 503 mientras el servidor se está apagando, pero /health sigue en 200', async () => {
    const app = crearApp(dependenciasDePrueba());
    app.locals.cerrando = true;

    const ready = await request(app).get('/ready');
    const health = await request(app).get('/health');

    expect(ready.status).toBe(503);
    expect(ready.body).toEqual({ estado: 'cerrando' });
    expect(health.status).toBe(200);
  });
});

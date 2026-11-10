import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { appConRegistro } from '../ayudantes/registro.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

describe('requestId', () => {
  it('si el cliente no manda X-Request-Id, el servidor genera uno y lo devuelve', async () => {
    const { app } = appConRegistro();

    const respuesta = await request(app).get('/health');

    expect(respuesta.headers['x-request-id']).toMatch(UUID);
  });

  it('cada pedido recibe un requestId distinto', async () => {
    const { app } = appConRegistro();

    const primero = await request(app).get('/health');
    const segundo = await request(app).get('/health');

    expect(primero.headers['x-request-id']).not.toBe(segundo.headers['x-request-id']);
  });

  it('acepta el X-Request-Id que manda el cliente, y es el mismo en la respuesta de error y en el log', async () => {
    const { app, lineas } = appConRegistro();

    const respuesta = await request(app).get('/ruta-que-no-existe').set('X-Request-Id', 'mi-pedido-123');

    expect(respuesta.headers['x-request-id']).toBe('mi-pedido-123');
    expect(respuesta.body.error.requestId).toBe('mi-pedido-123');
    expect(lineas.map((l) => l.requestId)).toEqual(['mi-pedido-123']);
  });

  it('descarta un X-Request-Id que no es seguro y genera uno propio', async () => {
    const { app } = appConRegistro();
    const sospechosos = ['con espacios', 'a'.repeat(65), '<script>alert(1)</script>', 'una/barra', ''];

    for (const sospechoso of sospechosos) {
      const respuesta = await request(app).get('/health').set('X-Request-Id', sospechoso);

      expect(respuesta.headers['x-request-id'], sospechoso).toMatch(UUID);
    }
  });
});

describe('registro de pedidos', () => {
  it('escribe una línea JSON por pedido, con método, ruta, estado, duración y requestId', async () => {
    const { app, lineas } = appConRegistro();

    const respuesta = await request(app).get('/health');

    expect(lineas).toHaveLength(1);
    expect(lineas[0]).toMatchObject({
      level: 'info',
      msg: 'pedido',
      metodo: 'GET',
      ruta: '/health',
      estado: 200,
      requestId: respuesta.headers['x-request-id'],
    });
    expect(lineas[0]?.duracionMs).toEqual(expect.any(Number));
  });

  it('no guarda la parte ?consulta de la ruta, ni el cuerpo, ni el token', async () => {
    const { app, lineas } = appConRegistro();

    await request(app)
      .post('/auth/login?secreto=valor-de-la-consulta')
      .set('Authorization', 'Bearer token-que-no-debe-guardarse')
      .send({ email: 'ana@yendo.test', contrasena: 'clave-que-no-debe-guardarse' });

    const todo = JSON.stringify(lineas);
    expect(todo).toContain('/auth/login');
    expect(todo).not.toContain('valor-de-la-consulta');
    expect(todo).not.toContain('token-que-no-debe-guardarse');
    expect(todo).not.toContain('clave-que-no-debe-guardarse');
  });

  it('registra también los pedidos rechazados, con su estado', async () => {
    const { app, lineas } = appConRegistro();

    await request(app).get('/usuarios/yo');

    expect(lineas.find((l) => l.msg === 'pedido')).toMatchObject({ ruta: '/usuarios/yo', estado: 401 });
  });
});

describe('pedidos simultáneos', () => {
  it('cada error queda registrado con el requestId de su propio pedido', async () => {
    const { app, lineas } = appConRegistro({ rutasDePrueba: true });
    const ids = Array.from({ length: 12 }, (_, i) => `pedido-${i}`);

    // Todos a la vez: el error de cada uno se escribe después de una espera
    // dentro del handler, así los pedidos se intercalan.
    const respuestas = await Promise.all(
      ids.map((id) => request(app).get('/pruebas/error-asincrono').set('X-Request-Id', id)),
    );

    for (const [i, respuesta] of respuestas.entries()) {
      expect(respuesta.status).toBe(500);
      expect(respuesta.body.error.requestId).toBe(ids[i]);
    }
    const errores = lineas.filter((l) => l.level === 'error');
    expect(errores.map((l) => l.requestId).sort()).toEqual([...ids].sort());
  });
});

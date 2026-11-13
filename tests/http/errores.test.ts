import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { appConRegistro, dependenciasConRegistro } from '../ayudantes/registro.js';
import { crearApp } from '../../src/app.js';

// El texto de un error inesperado, que no tiene que llegar nunca al cliente.
const ERROR_DE_LA_BASE = 'duplicate key value violates unique constraint "usuarios_email_unico" en 10.0.0.5:5432';

describe('un error inesperado', () => {
  it('el cliente recibe un mensaje genérico y un requestId, sin detalles internos', async () => {
    const { app } = appConRegistro({ rutasDePrueba: true });

    const respuesta = await request(app).get('/pruebas/error');

    expect(respuesta.status).toBe(500);
    expect(respuesta.body).toEqual({
      error: { codigo: 'error_interno', mensaje: 'Ocurrió un error inesperado', requestId: expect.any(String) },
    });
    const texto = JSON.stringify(respuesta.body) + JSON.stringify(respuesta.headers);
    expect(texto).not.toContain('usuarios');
    expect(texto).not.toContain('SELECT');
    expect(texto).not.toContain('stack');
    expect(texto).not.toMatch(/\bat .*\.ts/);
  });

  it('el detalle completo queda en el log, con el mismo requestId que recibió el cliente', async () => {
    const { app, lineas } = appConRegistro({ rutasDePrueba: true });

    const respuesta = await request(app).get('/pruebas/error');

    // Se busca por el requestId de la respuesta: así se relacionan las dos cosas.
    const delPedido = lineas.filter((l) => l.requestId === respuesta.body.error.requestId);
    const lineaDelError = delPedido.find((l) => l.level === 'error');
    const lineaDelPedido = delPedido.find((l) => l.msg === 'pedido');
    expect(lineaDelError?.msg).toBe('error inesperado');
    expect(JSON.stringify(lineaDelError?.err)).toContain('relation \\"usuarios\\" does not exist');
    expect(lineaDelPedido).toMatchObject({ ruta: '/pruebas/error', estado: 500 });
  });

  it('una promesa rechazada en un handler asincrónico también llega al manejador', async () => {
    const { app } = appConRegistro({ rutasDePrueba: true });

    const respuesta = await request(app).get('/pruebas/error-asincrono');

    expect(respuesta.status).toBe(500);
    expect(respuesta.body.error.codigo).toBe('error_interno');
    expect(JSON.stringify(respuesta.body)).not.toContain('10.0.0.5');
  });

  it('un fallo de la base en una ruta real no se filtra al cliente', async () => {
    const { dependencias, lineas } = dependenciasConRegistro();
    dependencias.usuarios.buscarPorEmail = async () => {
      throw new Error(ERROR_DE_LA_BASE);
    };

    const respuesta = await request(crearApp(dependencias))
      .post('/auth/login')
      .send({ email: 'ana@yendo.test', contrasena: 'clave-de-prueba' });

    expect(respuesta.status).toBe(500);
    expect(JSON.stringify(respuesta.body)).not.toContain('duplicate key');
    expect(JSON.stringify(respuesta.body)).not.toContain('10.0.0.5');
    // En cambio el log sí lo tiene, para quien investigue.
    expect(JSON.stringify(lineas)).toContain('duplicate key value violates');
  });
});

describe('formato único de error', () => {
  it('una ruta que no existe responde con el formato de la API, no con el HTML de Express', async () => {
    const { app } = appConRegistro();

    const respuesta = await request(app).get('/ruta-que-no-existe');

    expect(respuesta.status).toBe(404);
    expect(respuesta.body).toEqual({
      error: { codigo: 'ruta_no_encontrada', mensaje: 'La ruta no existe', requestId: expect.any(String) },
    });
  });

  it('un error de validación trae el detalle por campo y el requestId', async () => {
    const { app } = appConRegistro();

    const respuesta = await request(app).post('/auth/registro').send({});

    expect(respuesta.status).toBe(400);
    expect(respuesta.body.error.codigo).toBe('datos_invalidos');
    expect(respuesta.body.error.requestId).toEqual(expect.any(String));
    expect(respuesta.body.error.detalles.length).toBeGreaterThan(0);
  });

  it('un error del dominio (sin token) trae su código y el requestId', async () => {
    const { app } = appConRegistro();

    const respuesta = await request(app).get('/usuarios/yo');

    expect(respuesta.status).toBe(401);
    expect(respuesta.body.error).toMatchObject({ codigo: 'no_autenticado', requestId: expect.any(String) });
  });

  it('un JSON mal formado responde 400 con requestId y queda en el log con ese mismo id', async () => {
    const { app, lineas } = appConRegistro();

    const respuesta = await request(app)
      .post('/auth/login')
      .set('Content-Type', 'application/json')
      .send('{"email": ');

    expect(respuesta.status).toBe(400);
    expect(respuesta.body.error).toMatchObject({ codigo: 'pedido_invalido', requestId: expect.any(String) });
    expect(lineas[0]?.requestId).toBe(respuesta.body.error.requestId);
  });

  it('el requestId del cuerpo es el mismo que el del encabezado', async () => {
    const { app } = appConRegistro();

    const respuesta = await request(app).get('/ruta-que-no-existe');

    expect(respuesta.body.error.requestId).toBe(respuesta.headers['x-request-id']);
  });
});

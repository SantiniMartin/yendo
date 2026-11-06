import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { crearApp } from '../src/app.js';
import { dependenciasDePrueba } from './ayudantes/dependencias.js';

describe('app', () => {
  it('responde 404 a una ruta que no existe', async () => {
    const respuesta = await request(crearApp(dependenciasDePrueba())).get('/ruta-que-no-existe');

    expect(respuesta.status).toBe(404);
  });

  it('responde 400 con el formato de error a un JSON mal formado', async () => {
    const respuesta = await request(crearApp(dependenciasDePrueba()))
      .post('/auth/login')
      .set('Content-Type', 'application/json')
      .send('{"email": ');

    expect(respuesta.status).toBe(400);
    expect(respuesta.body.error.codigo).toBe('pedido_invalido');
  });

  it('rechaza un cuerpo de más de 10 kB', async () => {
    const respuesta = await request(crearApp(dependenciasDePrueba()))
      .post('/auth/login')
      .send({ email: 'a@yendo.test', contrasena: 'x'.repeat(20_000) });

    expect(respuesta.status).toBe(413);
  });
});

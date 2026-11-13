import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { appDePrueba, sinRequestId } from '../ayudantes/http.js';

const PASAJERO = { email: 'paula@yendo.test', nombre: 'Paula', contrasena: 'clave-segura', rol: 'pasajero' };
const CHOFER = {
  email: 'carlos@yendo.test',
  nombre: 'Carlos',
  contrasena: 'clave-segura',
  rol: 'chofer',
  vehiculo: { patente: 'AB 123 CD', marca: 'Toyota', modelo: 'Etios', color: 'Blanco' },
};

describe('POST /auth/registro', () => {
  let app: ReturnType<typeof appDePrueba>['app'];

  beforeEach(() => {
    ({ app } = appDePrueba());
  });

  it('registra un pasajero y no devuelve el hash de la contraseña', async () => {
    const respuesta = await request(app).post('/auth/registro').send(PASAJERO);

    expect(respuesta.status).toBe(201);
    expect(respuesta.body).toMatchObject({ email: 'paula@yendo.test', nombre: 'Paula', rol: 'pasajero' });
    expect(JSON.stringify(respuesta.body)).not.toMatch(/hash|clave-segura/i);
  });

  it('registra un chofer con su vehículo, pendiente de habilitación', async () => {
    const respuesta = await request(app).post('/auth/registro').send(CHOFER);

    expect(respuesta.status).toBe(201);
    expect(respuesta.body).toMatchObject({
      rol: 'chofer',
      habilitado: false,
      vehiculo: { patente: 'AB123CD', marca: 'Toyota' },
    });
  });

  it('rechaza un chofer sin vehículo', async () => {
    const sinVehiculo = { ...CHOFER, vehiculo: undefined };

    const respuesta = await request(app).post('/auth/registro').send(sinVehiculo);

    expect(respuesta.status).toBe(400);
    expect(respuesta.body.error.detalles).toContainEqual(expect.objectContaining({ campo: 'vehiculo' }));
  });

  it.each(['operador', 'admin', 'superusuario'])('no permite registrarse como %s', async (rol) => {
    const respuesta = await request(app)
      .post('/auth/registro')
      .send({ ...PASAJERO, rol });

    expect(respuesta.status).toBe(400);
  });

  it('rechaza campos que no están en el esquema', async () => {
    const respuesta = await request(app)
      .post('/auth/registro')
      .send({ ...PASAJERO, esAdmin: true });

    expect(respuesta.status).toBe(400);
  });

  it.each([
    ['un email inválido', { email: 'no-es-un-email' }],
    ['una contraseña corta', { contrasena: '1234567' }],
    ['un nombre vacío', { nombre: '   ' }],
  ])('rechaza %s', async (_caso, cambio) => {
    const respuesta = await request(app)
      .post('/auth/registro')
      .send({ ...PASAJERO, ...cambio });

    expect(respuesta.status).toBe(400);
    expect(respuesta.body.error.codigo).toBe('datos_invalidos');
  });

  it('rechaza una patente con formato inválido', async () => {
    const respuesta = await request(app)
      .post('/auth/registro')
      .send({ ...CHOFER, vehiculo: { ...CHOFER.vehiculo, patente: '123' } });

    expect(respuesta.status).toBe(400);
  });

  it('responde 409 si el email ya está registrado, aunque cambien las mayúsculas', async () => {
    await request(app).post('/auth/registro').send(PASAJERO);

    const respuesta = await request(app)
      .post('/auth/registro')
      .send({ ...PASAJERO, email: 'PAULA@yendo.test' });

    expect(respuesta.status).toBe(409);
    expect(respuesta.body.error.codigo).toBe('email_registrado');
  });

  it('responde 409 si la patente ya está registrada', async () => {
    await request(app).post('/auth/registro').send(CHOFER);

    const respuesta = await request(app)
      .post('/auth/registro')
      .send({ ...CHOFER, email: 'otro@yendo.test', vehiculo: { ...CHOFER.vehiculo, patente: 'ab123cd' } });

    expect(respuesta.status).toBe(409);
    expect(respuesta.body.error.codigo).toBe('patente_registrada');
  });
});

describe('POST /auth/login', () => {
  let app: ReturnType<typeof appDePrueba>['app'];

  beforeEach(async () => {
    ({ app } = appDePrueba());
    await request(app).post('/auth/registro').send(PASAJERO);
  });

  it('devuelve un token, su vencimiento y el usuario', async () => {
    const respuesta = await request(app)
      .post('/auth/login')
      .send({ email: PASAJERO.email, contrasena: PASAJERO.contrasena });

    expect(respuesta.status).toBe(200);
    expect(respuesta.body.token).toMatch(/^[\w-]+\.[\w-]+\.[\w-]+$/);
    expect(respuesta.body.expiraEn).toBe('2026-11-06T13:00:00.000Z');
    expect(respuesta.body.usuario.email).toBe(PASAJERO.email);
  });

  it('responde 401 con el mismo mensaje si la contraseña está mal o el email no existe', async () => {
    const malaContrasena = await request(app)
      .post('/auth/login')
      .send({ email: PASAJERO.email, contrasena: 'otra-clave' });
    const sinUsuario = await request(app)
      .post('/auth/login')
      .send({ email: 'nadie@yendo.test', contrasena: 'otra-clave' });

    expect(malaContrasena.status).toBe(401);
    expect(sinUsuario.status).toBe(401);
    expect(sinRequestId(malaContrasena.body)).toEqual(sinRequestId(sinUsuario.body));
  });
});

describe('GET /usuarios/yo', () => {
  it('devuelve al usuario del token', async () => {
    const { app, crearUsuario } = appDePrueba();
    const { usuario, token } = await crearUsuario('pasajero');

    const respuesta = await request(app).get('/usuarios/yo').set('Authorization', `Bearer ${token}`);

    expect(respuesta.status).toBe(200);
    expect(respuesta.body.id).toBe(usuario.id);
  });

  it.each([
    ['sin token', undefined],
    ['con otro esquema', 'Basic dXN1YXJpbzpjbGF2ZQ=='],
    ['con un token inválido', 'Bearer esto-no-es-un-jwt'],
  ])('responde 401 %s', async (_caso, cabecera) => {
    const { app } = appDePrueba();
    const pedido = request(app).get('/usuarios/yo');
    if (cabecera) pedido.set('Authorization', cabecera);

    const respuesta = await pedido;

    expect(respuesta.status).toBe(401);
    expect(respuesta.body.error.codigo).toBe('no_autenticado');
  });

  it('responde 401 cuando el token venció', async () => {
    const { app, deps, crearUsuario } = appDePrueba();
    const { token } = await crearUsuario('pasajero');

    deps.reloj.adelantar(61 * 60_000);
    const respuesta = await request(app).get('/usuarios/yo').set('Authorization', `Bearer ${token}`);

    expect(respuesta.status).toBe(401);
  });
});

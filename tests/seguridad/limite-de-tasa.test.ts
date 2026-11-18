import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { crearApp } from '../../src/app.js';
import type { Usuario } from '../../src/dominio/usuario.js';
import type { LimitesDeTasa } from '../../src/infra/http/seguridad.js';
import { dependenciasDePrueba } from '../ayudantes/dependencias.js';
import { SIN_LIMITES } from '../ayudantes/limites.js';

// Límite de tasa (enunciado 4.5): en el login y en los endpoints costosos, con
// respuesta 429 y encabezados informativos. Cada test arma su propia app, así
// el contador de pedidos no se comparte.

const VENTANA = 60_000;

function limites(cambios: Partial<LimitesDeTasa>): LimitesDeTasa {
  return { ...SIN_LIMITES, ...cambios };
}

// Una app con un pasajero ya creado, para poder loguearse de verdad.
async function appConUsuario(opciones: Parameters<typeof crearApp>[1]) {
  const deps = dependenciasDePrueba();
  const usuario: Usuario = await deps.usuarios.crear({
    email: 'ana@yendo.test',
    nombre: 'Ana',
    passwordHash: await deps.contrasenas.hashear('clave-de-prueba'),
    rol: 'pasajero',
  });
  return { app: crearApp(deps, opciones), usuario };
}

const loginMal = (app: ReturnType<typeof crearApp>) =>
  request(app).post('/auth/login').send({ email: 'ana@yendo.test', contrasena: 'incorrecta' });
const loginBien = (app: ReturnType<typeof crearApp>) =>
  request(app).post('/auth/login').send({ email: 'ana@yendo.test', contrasena: 'clave-de-prueba' });

describe('límite de tasa en el login', () => {
  const LIMITE = { autenticacion: { maxPedidos: 3, ventanaMs: VENTANA } };

  it('pasado el límite responde 429 con el formato de error de la API', async () => {
    const { app } = await appConUsuario({ limites: limites(LIMITE) });

    for (let i = 0; i < 3; i++) expect((await loginMal(app)).status).toBe(401);
    const bloqueado = await loginMal(app);

    expect(bloqueado.status).toBe(429);
    expect(bloqueado.body).toEqual({
      error: { codigo: 'demasiados_pedidos', mensaje: expect.any(String), requestId: expect.any(String) },
    });
  });

  it('el 429 trae los encabezados informativos: RateLimit, RateLimit-Policy y Retry-After', async () => {
    const { app } = await appConUsuario({ limites: limites(LIMITE) });
    for (let i = 0; i < 3; i++) await loginMal(app);

    const bloqueado = await loginMal(app);

    expect(bloqueado.headers['ratelimit']).toMatch(/limit=3, remaining=0, reset=\d+/);
    expect(bloqueado.headers['ratelimit-policy']).toBe(`3;w=${VENTANA / 1000}`);
    expect(Number(bloqueado.headers['retry-after'])).toBeGreaterThan(0);
    expect(Number(bloqueado.headers['retry-after'])).toBeLessThanOrEqual(VENTANA / 1000);
  });

  it('los pedidos que no pasaron el límite informan cuántos quedan', async () => {
    const { app } = await appConUsuario({ limites: limites(LIMITE) });

    const primero = await loginMal(app);
    const segundo = await loginMal(app);

    expect(primero.headers['ratelimit']).toContain('remaining=2');
    expect(segundo.headers['ratelimit']).toContain('remaining=1');
  });

  it('frena la fuerza bruta: aunque después acierte la contraseña, sigue bloqueado', async () => {
    const { app } = await appConUsuario({ limites: limites(LIMITE) });
    for (let i = 0; i < 3; i++) await loginMal(app);

    const conLaCorrecta = await loginBien(app);

    expect(conLaCorrecta.status).toBe(429);
  });

  it('el registro tiene el mismo límite (también cuesta argon2)', async () => {
    const { app } = await appConUsuario({ limites: limites(LIMITE) });
    const registro = (n: number) =>
      request(app)
        .post('/auth/registro')
        .send({ email: `nuevo${n}@yendo.test`, nombre: 'Nuevo', contrasena: 'clave-de-prueba', rol: 'pasajero' });

    for (let i = 0; i < 3; i++) expect((await registro(i)).status).toBe(201);

    expect((await registro(99)).status).toBe(429);
  });

  it('el límite del login no afecta al resto de la API', async () => {
    const { app } = await appConUsuario({ limites: limites(LIMITE) });
    for (let i = 0; i < 4; i++) await loginMal(app);

    const salud = await request(app).get('/health');

    expect(salud.status).toBe(200);
  });

  it('pasada la ventana, se vuelve a aceptar', async () => {
    const { app } = await appConUsuario({ limites: limites({ autenticacion: { maxPedidos: 2, ventanaMs: 300 } }) });
    await loginMal(app);
    await loginMal(app);
    expect((await loginMal(app)).status).toBe(429);

    await new Promise((resolver) => setTimeout(resolver, 350));

    expect((await loginMal(app)).status).toBe(401);
  });

  it('con los límites por defecto, el décimo intento pasa y el siguiente se bloquea', async () => {
    const { app } = await appConUsuario({});

    for (let i = 0; i < 10; i++) expect((await loginMal(app)).status).toBe(401);

    expect((await loginMal(app)).status).toBe(429);
  });
});

describe('el límite es por IP', () => {
  const LIMITE = limites({ autenticacion: { maxPedidos: 3, ventanaMs: VENTANA } });
  const desde = (app: ReturnType<typeof crearApp>, ip: string) =>
    request(app)
      .post('/auth/login')
      .set('X-Forwarded-For', ip)
      .send({ email: 'ana@yendo.test', contrasena: 'incorrecta' });

  it('sin proxy de confianza, falsificar X-Forwarded-For no sirve para evadir el límite', async () => {
    const { app } = await appConUsuario({ limites: LIMITE, proxiesDeConfianza: 0 });

    // Cada intento dice venir de una IP distinta: el atacante espera esquivar el contador.
    for (let i = 1; i <= 3; i++) await desde(app, `10.0.0.${i}`);
    const cuarto = await desde(app, '10.0.0.4');

    expect(cuarto.status).toBe(429);
  });

  it('con un proxy de confianza se cuenta la IP real de cada cliente', async () => {
    const { app } = await appConUsuario({ limites: LIMITE, proxiesDeConfianza: 1 });
    for (let i = 0; i < 3; i++) await desde(app, '10.0.0.1');

    const mismoCliente = await desde(app, '10.0.0.1');
    const otroCliente = await desde(app, '10.0.0.2');

    expect(mismoCliente.status).toBe(429);
    expect(otroCliente.status).toBe(401);
  });
});

describe('límite de tasa en los endpoints costosos', () => {
  const ID = '8d0c6c1e-2b9a-4f43-9a51-6f7f3c1d2e4b';

  async function conSesion() {
    const { app } = await appConUsuario({ limites: limites({ costosos: { maxPedidos: 2, ventanaMs: VENTANA } }) });
    const login = await loginBien(app);
    return { app, token: login.body.token as string };
  }

  it('los POST de /viajes se bloquean pasado el límite', async () => {
    const { app, token } = await conSesion();
    const cancelar = () =>
      request(app).post(`/viajes/${ID}/cancelar`).set('Authorization', `Bearer ${token}`).send({ motivo: 'x' });

    await cancelar();
    await cancelar();
    const tercero = await cancelar();

    expect(tercero.status).toBe(429);
    expect(tercero.body.error.codigo).toBe('demasiados_pedidos');
  });

  it('las consultas (GET) no cuentan para el límite de los costosos', async () => {
    const { app, token } = await conSesion();

    for (let i = 0; i < 5; i++) {
      const respuesta = await request(app).get(`/viajes/${ID}`).set('Authorization', `Bearer ${token}`);

      expect(respuesta.status).toBe(404);
    }
  });
});

describe('límite general', () => {
  it('todas las rutas tienen un tope, también las públicas', async () => {
    const { app } = await appConUsuario({ limites: limites({ general: { maxPedidos: 3, ventanaMs: VENTANA } }) });

    for (let i = 0; i < 3; i++) expect((await request(app).get('/health')).status).toBe(200);

    expect((await request(app).get('/health')).status).toBe(429);
  });

  it('un 429 también queda con requestId y con los encabezados de seguridad', async () => {
    const { app } = await appConUsuario({ limites: limites({ general: { maxPedidos: 1, ventanaMs: VENTANA } }) });
    await request(app).get('/health');

    const bloqueado = await request(app).get('/health');

    expect(bloqueado.status).toBe(429);
    expect(bloqueado.headers['x-request-id']).toBe(bloqueado.body.error.requestId);
    expect(bloqueado.headers['x-content-type-options']).toBe('nosniff');
  });
});

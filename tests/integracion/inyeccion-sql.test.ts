import { randomUUID } from 'node:crypto';
import pg from 'pg';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { crearApp } from '../../src/app.js';
import { crearDependencias, type Dependencias } from '../../src/composicion.js';
import { prepararBase, urlBaseDeTests, vaciarBase } from '../ayudantes/base.js';
import { SIN_LIMITES } from '../ayudantes/limites.js';
import { DESTINO_DE_PRUEBA, ORIGEN_DE_PRUEBA } from '../ayudantes/viajes.js';

// Inyección SQL (#29, enunciado 4.5), contra PostgreSQL real: en memoria no
// hay SQL que inyectar.
//
// La defensa es que ningún dato del pedido entra al texto de una consulta:
// todos van como parámetros ($1, $2...), y PostgreSQL los trata siempre como
// valores, nunca como SQL. (Lo que sí se arma con ${...} en los repositorios
// son constantes: listas de columnas y números de parámetro.) Además, lo que
// tiene un formato (ids, números, emails) se valida antes de llegar a la base.
//
// "No ocurre nada" quiere decir: la respuesta es la misma que con un dato
// cualquiera, el texto se guarda tal cual, no se filtra ningún dato, no hay
// errores 500 y la base queda igual (mismas tablas, mismas filas).

const url = urlBaseDeTests();
const CONTRASENA = 'clave-de-integracion';
const pool = new pg.Pool({ connectionString: url });

// Las cargas típicas: siempre verdadera, comentar el resto, apilar otra
// sentencia, UNION para leer otra tabla y demora (para la inyección a ciegas).
const CARGAS = [
  `' OR '1'='1`,
  `' OR 1=1 --`,
  `admin@yendo.test'--`,
  `'; DROP TABLE usuarios; --`,
  `x'); DELETE FROM viajes; --`,
  `' UNION SELECT id, email, password_hash, rol, nombre, creado_en FROM usuarios --`,
  `'; UPDATE usuarios SET rol = 'admin'; --`,
  `' OR pg_sleep(3) IS NULL --`,
  `1; SELECT pg_sleep(3)`,
];
// Si alguna se ejecutara, pg_sleep(3) haría que la respuesta tarde 3 segundos.
const SIN_DEMORA_MS = 2500;

let deps: Dependencias;
let app: ReturnType<typeof crearApp>;
let tablasAntes: string[];

beforeAll(async () => {
  await prepararBase(pool);
});

beforeEach(async () => {
  await vaciarBase(pool);
  deps = crearDependencias({
    persistencia: 'postgres',
    databaseUrl: url,
    jwtSecreto: 'secreto-de-integracion-de-32-caracteres-o-mas',
    jwtDuracionMinutos: 60,
    nivelLog: 'silent',
  });
  app = crearApp(deps, { limites: SIN_LIMITES });
  tablasAntes = await tablas();
});

afterEach(async () => {
  // Ninguna carga borró ni creó tablas.
  expect(await tablas()).toEqual(tablasAntes);
  await deps.cerrar();
});

afterAll(async () => {
  await pool.end();
});

async function tablas(): Promise<string[]> {
  const { rows } = await pool.query<{ t: string }>(
    `SELECT tablename AS t FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename`,
  );
  return rows.map((r) => r.t);
}

const contar = async (tabla: string) =>
  (await pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${tabla}`)).rows[0]!.n;

interface Sesion {
  id: string;
  token: string;
}

async function registrarPasajero(email: string, nombre = 'Pasajera'): Promise<Sesion> {
  const alta = await request(app).post('/auth/registro').send({ rol: 'pasajero', email, nombre, contrasena: CONTRASENA });
  expect(alta.status, JSON.stringify(alta.body)).toBe(201);
  const login = await request(app).post('/auth/login').send({ email, contrasena: CONTRASENA });
  return { id: login.body.usuario.id, token: login.body.token };
}

async function crearOperador(): Promise<Sesion> {
  const email = 'operador@integracion.test';
  await deps.usuarios.crear({ email, nombre: 'Operador', passwordHash: await deps.contrasenas.hashear(CONTRASENA), rol: 'operador' });
  const login = await request(app).post('/auth/login').send({ email, contrasena: CONTRASENA });
  return { id: login.body.usuario.id, token: login.body.token };
}

async function cronometrar<T>(pedido: () => Promise<T>): Promise<[T, number]> {
  const inicio = performance.now();
  const resultado = await pedido();
  return [resultado, performance.now() - inicio];
}

describe('inyección SQL contra PostgreSQL', () => {
  describe('en el login (la búsqueda del usuario por email)', () => {
    it.each(CARGAS)('email %j: 401 como cualquier credencial incorrecta, sin demora', async (carga) => {
      await registrarPasajero('paula@integracion.test');

      const [respuesta, ms] = await cronometrar(() =>
        request(app).post('/auth/login').send({ email: carga, contrasena: CONTRASENA }),
      );

      expect(respuesta.status).toBe(401);
      expect(respuesta.body.error.codigo).toBe('credenciales_invalidas');
      expect(respuesta.body).not.toHaveProperty('token');
      expect(ms).toBeLessThan(SIN_DEMORA_MS);
    });

    it.each(CARGAS)('contraseña %j con un email que existe: 401', async (carga) => {
      await registrarPasajero('paula@integracion.test');

      const respuesta = await request(app).post('/auth/login').send({ email: 'paula@integracion.test', contrasena: carga });

      expect(respuesta.status).toBe(401);
    });

    it('nadie se volvió admin ni se borró ningún usuario', async () => {
      const pasajera = await registrarPasajero('paula@integracion.test');
      for (const carga of CARGAS) await request(app).post('/auth/login').send({ email: carga, contrasena: carga });

      expect(await contar('usuarios')).toBe(1);
      const yo = await request(app).get('/usuarios/yo').set('Authorization', `Bearer ${pasajera.token}`);
      expect(yo.body.rol).toBe('pasajero');
    });
  });

  describe('en la búsqueda de choferes cercanos (parámetros de la consulta)', () => {
    it.each(CARGAS)('lat, lng, radioMetros o limite con %j: 400, sin llegar a la base', async (carga) => {
      const operador = await crearOperador();
      const valida = { lat: String(ORIGEN_DE_PRUEBA.lat), lng: String(ORIGEN_DE_PRUEBA.lng) };

      for (const campo of ['lat', 'lng', 'radioMetros', 'limite']) {
        const consulta = new URLSearchParams({ ...valida, [campo]: carga });
        const [respuesta, ms] = await cronometrar(() =>
          request(app).get(`/choferes/cercanos?${consulta}`).set('Authorization', `Bearer ${operador.token}`),
        );

        expect(respuesta.status, campo).toBe(400);
        expect(respuesta.body.error.detalles[0].campo).toBe(campo);
        expect(ms).toBeLessThan(SIN_DEMORA_MS);
      }
    });
  });

  describe('en los ids de la ruta', () => {
    it.each(CARGAS)('/viajes/%j: 400, sin llegar a la base', async (carga) => {
      const pasajera = await registrarPasajero('paula@integracion.test');

      const respuesta = await request(app)
        .get(`/viajes/${encodeURIComponent(carga)}`)
        .set('Authorization', `Bearer ${pasajera.token}`);

      expect(respuesta.status).toBe(400);
      expect(respuesta.body.error.detalles[0].campo).toBe('id');
    });
  });

  describe('en el texto libre que se guarda', () => {
    it.each(CARGAS)('un nombre %j se guarda y se devuelve tal cual', async (carga) => {
      const [pasajera, ms] = await cronometrar(() => registrarPasajero('paula@integracion.test', carga));

      expect(ms).toBeLessThan(SIN_DEMORA_MS + 1000);
      const yo = await request(app).get('/usuarios/yo').set('Authorization', `Bearer ${pasajera.token}`);
      expect(yo.body).toMatchObject({ nombre: carga, rol: 'pasajero' });
      const { rows } = await pool.query('SELECT nombre, rol FROM usuarios');
      expect(rows).toEqual([{ nombre: carga, rol: 'pasajero' }]);
    });

    it.each(CARGAS)('un motivo de cancelación %j se guarda tal cual y solo cambia ese viaje', async (carga) => {
      const pasajera = await registrarPasajero('paula@integracion.test');
      const pedir = () =>
        request(app)
          .post('/viajes')
          .set('Authorization', `Bearer ${pasajera.token}`)
          .set('Idempotency-Key', randomUUID())
          .send({ origen: ORIGEN_DE_PRUEBA, destino: DESTINO_DE_PRUEBA });
      const cancelado = (await pedir()).body.id;
      const otro = (await pedir()).body.id;

      const respuesta = await request(app)
        .post(`/viajes/${cancelado}/cancelar`)
        .set('Authorization', `Bearer ${pasajera.token}`)
        .send({ motivo: carga });

      expect(respuesta.status).toBe(200);
      expect(respuesta.body.historial.at(-1).motivo).toBe(carga);
      const { rows } = await pool.query('SELECT id, estado FROM viajes ORDER BY estado');
      expect(rows).toEqual([
        { id: cancelado, estado: 'cancelado_por_pasajero' },
        { id: otro, estado: 'solicitado' },
      ]);
      expect(await contar('usuarios')).toBe(1);
    });

    it('un email con una carga no pasa la validación del formato: 400 y no se crea nada', async () => {
      for (const carga of CARGAS) {
        const respuesta = await request(app)
          .post('/auth/registro')
          .send({ rol: 'pasajero', email: carga, nombre: 'X', contrasena: CONTRASENA });

        expect(respuesta.status, carga).toBe(400);
      }
      expect(await contar('usuarios')).toBe(0);
    });
  });
});

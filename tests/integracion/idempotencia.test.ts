import { randomUUID } from 'node:crypto';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { crearApp } from '../../src/app.js';
import { crearDependencias } from '../../src/composicion.js';
import { migrar } from '../../src/infra/db/migrar.js';
import { SECRETO_TESTS } from '../ayudantes/dependencias.js';
import { SIN_LIMITES } from '../ayudantes/limites.js';
import { DESTINO_DE_PRUEBA, ORIGEN_DE_PRUEBA } from '../ayudantes/viajes.js';

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error('Falta TEST_DATABASE_URL. Copiá .env.example a .env.');

// La carrera de verdad: la app completa contra PostgreSQL, sin repositorios en
// memoria. Lo que impide ejecutar dos veces es la clave primaria de la tabla
// `idempotencia`, no el código de Node.
const CANTIDAD = 50;
const PEDIDO = { origen: ORIGEN_DE_PRUEBA, destino: DESTINO_DE_PRUEBA };

describe('Idempotency-Key contra PostgreSQL', () => {
  const admin = new pg.Pool({ connectionString: url });
  const dependencias = crearDependencias({
    persistencia: 'postgres',
    databaseUrl: url,
    jwtSecreto: SECRETO_TESTS,
    jwtDuracionMinutos: 60,
    nivelLog: 'silent',
  });
  // Sin límite de tasa: este test manda 50 pedidos a la vez desde la misma IP,
  // y lo que se prueba es la idempotencia, no el límite (ver tests/seguridad/).
  const app = crearApp(dependencias, { limites: SIN_LIMITES });
  let pasajeroId: string;
  let token: string;

  beforeAll(async () => {
    const cliente = await admin.connect();
    try {
      await migrar(cliente);
    } finally {
      cliente.release();
    }
    await admin.query('TRUNCATE usuarios CASCADE');

    // Un pasajero de verdad, por la API (con argon2 real).
    const credenciales = { email: 'pasajero@yendo.test', contrasena: 'clave-de-prueba-123' };
    const registro = await request(app)
      .post('/auth/registro')
      .send({ ...credenciales, nombre: 'Paula', rol: 'pasajero' });
    pasajeroId = registro.body.id ?? registro.body.usuario?.id;
    const login = await request(app).post('/auth/login').send(credenciales);
    token = login.body.token;
    pasajeroId = login.body.usuario.id;
  });

  afterAll(async () => {
    await dependencias.cerrar();
    await admin.end();
  });

  function pedir(clave: string, cuerpo: unknown = PEDIDO) {
    return request(app)
      .post('/viajes')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', clave)
      .send(cuerpo as object);
  }

  async function contarViajes(): Promise<number> {
    const { rows } = await admin.query('SELECT count(*)::int AS total FROM viajes WHERE pasajero_id = $1', [pasajeroId]);
    return rows[0].total;
  }

  it(`${CANTIDAD} pedidos simultáneos con la misma clave crean un solo viaje`, async () => {
    const clave = randomUUID();
    const antes = await contarViajes();

    const respuestas = await Promise.all(Array.from({ length: CANTIDAD }, () => pedir(clave)));

    // El dato final: una sola fila en la tabla de viajes.
    expect((await contarViajes()) - antes).toBe(1);

    // Y las respuestas son coherentes: 201 con el mismo viaje, o 409 si el
    // primero todavía no había terminado.
    const exitosas = respuestas.filter((r) => r.status === 201);
    const enProceso = respuestas.filter((r) => r.status === 409);
    expect(exitosas.length + enProceso.length).toBe(CANTIDAD);
    expect(exitosas.length).toBeGreaterThanOrEqual(1);
    expect(new Set(exitosas.map((r) => r.body.id)).size).toBe(1);
    expect(exitosas.filter((r) => r.headers['idempotent-replayed'] === undefined)).toHaveLength(1);
    for (const respuesta of enProceso) expect(respuesta.body.error.codigo).toBe('pedido_en_proceso');
  });

  it('la clave queda guardada como completada, con la respuesta que se dio', async () => {
    const clave = randomUUID();
    const primera = await pedir(clave);

    const { rows } = await admin.query(
      'SELECT estado, respuesta_estado, respuesta_cuerpo FROM idempotencia WHERE usuario_id = $1 AND clave = $2',
      [pasajeroId, clave],
    );

    expect(rows).toHaveLength(1);
    expect(rows[0].estado).toBe('completada');
    expect(rows[0].respuesta_estado).toBe(201);
    expect(rows[0].respuesta_cuerpo).toEqual(primera.body);
  });

  it('50 pedidos simultáneos con claves distintas crean 50 viajes', async () => {
    const antes = await contarViajes();

    const respuestas = await Promise.all(Array.from({ length: CANTIDAD }, () => pedir(randomUUID())));

    expect(respuestas.every((r) => r.status === 201)).toBe(true);
    expect((await contarViajes()) - antes).toBe(CANTIDAD);
  });

  it('un pedido rechazado por la base no deja la clave tomada', async () => {
    const clave = randomUUID();

    const invalido = await pedir(clave, { origen: { lat: 999, lng: 0 }, destino: DESTINO_DE_PRUEBA });
    const reintento = await pedir(clave);

    expect(invalido.status).toBe(400);
    expect(reintento.status).toBe(201);
  });
});

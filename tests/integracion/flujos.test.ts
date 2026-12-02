import { randomUUID } from 'node:crypto';
import pg from 'pg';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { crearApp } from '../../src/app.js';
import { crearDependencias, type Dependencias } from '../../src/composicion.js';
import type { PagosSimulados } from '../../src/infra/memoria/pagos-simulados.js';
import { prepararBase, urlBaseDeTests, vaciarBase } from '../ayudantes/base.js';
import { SIN_LIMITES } from '../ayudantes/limites.js';
import { DESTINO_DE_PRUEBA, ORIGEN_DE_PRUEBA } from '../ayudantes/viajes.js';

// Los flujos principales de punta a punta (#30): por HTTP, con la misma
// composición que arma el servidor (crearDependencias con PostgreSQL), contra
// la base real. Los tests de api prueban lo mismo con los adaptadores en
// memoria; estos prueban que todo junto funciona con la base: el SQL de cada
// repositorio, las transacciones, la outbox y la saga del cobro.
//
// Cada test arranca con la base vacía (vaciarBase) y arma sus usuarios.

const url = urlBaseDeTests();
const CONTRASENA = 'clave-de-integracion';
const SECRETO = 'secreto-de-integracion-de-32-caracteres-o-mas';
// Para las consultas directas a la base: lo que quedó guardado de verdad.
const pool = new pg.Pool({ connectionString: url });

let deps: Dependencias;
let app: ReturnType<typeof crearApp>;

// Como arranca el servidor: misma composición, contraseñas con argon2 y JWT
// reales. Sin límites de tasa: los tests hacen muchos pedidos seguidos.
function arrancarServidor() {
  deps = crearDependencias({
    persistencia: 'postgres',
    databaseUrl: url,
    jwtSecreto: SECRETO,
    jwtDuracionMinutos: 60,
    nivelLog: 'silent',
  });
  app = crearApp(deps, { limites: SIN_LIMITES });
}

beforeAll(async () => {
  await prepararBase(pool);
});

beforeEach(async () => {
  await vaciarBase(pool);
  arrancarServidor();
});

afterEach(async () => {
  await deps.cerrar();
});

afterAll(async () => {
  await pool.end();
});

// --- Formas cortas -----------------------------------------------------------

interface Sesion {
  id: string;
  token: string;
}

const conToken = (sesion: Sesion) => ({ Authorization: `Bearer ${sesion.token}` });
const get = (sesion: Sesion, ruta: string) => request(app).get(ruta).set(conToken(sesion));
const post = (sesion: Sesion, ruta: string, cuerpo?: object) => request(app).post(ruta).set(conToken(sesion)).send(cuerpo);
const put = (sesion: Sesion, ruta: string, cuerpo: object) => request(app).put(ruta).set(conToken(sesion)).send(cuerpo);

async function login(email: string): Promise<Sesion> {
  const respuesta = await request(app).post('/auth/login').send({ email, contrasena: CONTRASENA });
  expect(respuesta.status, `login de ${email}`).toBe(200);
  return { id: respuesta.body.usuario.id, token: respuesta.body.token };
}

async function registrarPasajero(email: string): Promise<Sesion> {
  const respuesta = await request(app)
    .post('/auth/registro')
    .send({ rol: 'pasajero', email, nombre: 'Pasajera', contrasena: CONTRASENA });
  expect(respuesta.status).toBe(201);
  return login(email);
}

async function registrarChofer(email: string, patente: string): Promise<Sesion> {
  const respuesta = await request(app)
    .post('/auth/registro')
    .send({
      rol: 'chofer',
      email,
      nombre: 'Chofer',
      contrasena: CONTRASENA,
      vehiculo: { patente, marca: 'Fiat', modelo: 'Cronos', color: 'Gris' },
    });
  expect(respuesta.status).toBe(201);
  return login(email);
}

// El operador y el admin no se registran por la API: se crean como en el seed.
async function crearPersonal(rol: 'operador' | 'admin'): Promise<Sesion> {
  const email = `${rol}@integracion.test`;
  await deps.usuarios.crear({ email, nombre: rol, passwordHash: await deps.contrasenas.hashear(CONTRASENA), rol });
  return login(email);
}

// Un chofer registrado por la API, habilitado por el admin, disponible y con
// ubicación: listo para recibir viajes.
async function choferListo(admin: Sesion, email: string, patente: string): Promise<Sesion> {
  const chofer = await registrarChofer(email, patente);
  expect((await post(admin, `/choferes/${chofer.id}/habilitar`)).status).toBe(200);
  expect((await put(chofer, `/choferes/${chofer.id}/disponibilidad`, { disponible: true })).status).toBe(200);
  expect((await put(chofer, `/choferes/${chofer.id}/ubicacion`, ORIGEN_DE_PRUEBA)).status).toBe(200);
  return chofer;
}

async function pedirViaje(pasajero: Sesion, clave: string = randomUUID()) {
  return post(pasajero, '/viajes', { origen: ORIGEN_DE_PRUEBA, destino: DESTINO_DE_PRUEBA }).set('Idempotency-Key', clave);
}

async function llevarHastaElFinal(chofer: Sesion, viajeId: string) {
  for (const paso of ['aceptar', 'en-camino', 'iniciar', 'finalizar']) {
    const respuesta = await post(chofer, `/viajes/${viajeId}/${paso}`);
    expect(respuesta.status, `${paso}: ${JSON.stringify(respuesta.body)}`).toBe(200);
  }
}

// La saga del cobro corre con los eventos: una pasada de la outbox cobra y la
// siguiente liquida (o avisa del rechazo). En el servidor lo hace el
// despachador cada 500 ms; acá se llama a mano para no esperar.
async function entregarEventos() {
  await deps.despachador.procesar();
  await deps.despachador.procesar();
}

const consultar = async <T extends pg.QueryResultRow>(sql: string, parametros: unknown[] = []) =>
  (await pool.query<T>(sql, parametros)).rows;

// --- Tests -------------------------------------------------------------------

describe('flujos principales contra PostgreSQL', () => {
  it('cada test arranca con la base vacía y el esquema al día', async () => {
    const tablas = await consultar<{ tabla: string }>(
      `SELECT tablename AS tabla FROM pg_tables
       WHERE schemaname = 'public' AND tablename NOT IN ('migraciones', 'spatial_ref_sys')`,
    );
    expect(tablas.length).toBeGreaterThan(10);
    for (const { tabla } of tablas) {
      const [cuenta] = await consultar<{ filas: number }>(`SELECT count(*)::int AS filas FROM "${tabla}"`);
      expect(cuenta?.filas, tabla).toBe(0);
    }
    expect(await deps.baseLista()).toBe(true);
  });

  it('ciclo completo: registro, habilitación, pedido, viaje, cobro, liquidación, calificaciones e historial', async () => {
    const admin = await crearPersonal('admin');
    const operador = await crearPersonal('operador');
    const pasajero = await registrarPasajero('paula@integracion.test');

    // El chofer se registra solo y queda pendiente hasta que el admin lo habilita.
    const chofer = await registrarChofer('carlos@integracion.test', 'AB123CD');
    const pendientes = await get(admin, '/choferes/pendientes');
    expect(pendientes.body.map((c: { id: string }) => c.id)).toEqual([chofer.id]);
    expect((await post(admin, `/choferes/${chofer.id}/habilitar`)).status).toBe(200);
    expect((await get(admin, '/choferes/pendientes')).body).toEqual([]);

    // Se pone disponible y manda su ubicación: el operador lo encuentra cerca.
    expect((await put(chofer, `/choferes/${chofer.id}/disponibilidad`, { disponible: true })).status).toBe(200);
    expect((await put(chofer, `/choferes/${chofer.id}/ubicacion`, ORIGEN_DE_PRUEBA)).status).toBe(200);
    const cercanos = await get(operador, `/choferes/cercanos?lat=${ORIGEN_DE_PRUEBA.lat}&lng=${ORIGEN_DE_PRUEBA.lng}`);
    expect(cercanos.status).toBe(200);
    expect(cercanos.body).toMatchObject([{ choferId: chofer.id, promedio: null, cantidadCalificaciones: 0 }]);

    // El pasajero estima y pide.
    const estimacion = await post(pasajero, '/viajes/estimar', { origen: ORIGEN_DE_PRUEBA, destino: DESTINO_DE_PRUEBA });
    expect(estimacion.status).toBe(200);
    const pedido = await pedirViaje(pasajero);
    expect(pedido.status).toBe(201);
    expect(pedido.body).toMatchObject({ estado: 'solicitado', pasajeroId: pasajero.id, choferId: null });
    const viajeId: string = pedido.body.id;

    // El chofer lo ve entre los solicitados y lo lleva de punta a punta.
    expect((await get(chofer, '/viajes/solicitados')).body.viajes.map((v: { id: string }) => v.id)).toEqual([viajeId]);
    await llevarHastaElFinal(chofer, viajeId);

    // La saga cobra la tarifa final y liquida al chofer.
    await entregarEventos();
    const viaje = (await get(pasajero, `/viajes/${viajeId}`)).body;
    expect(viaje).toMatchObject({ estado: 'finalizado', choferId: chofer.id });
    expect(viaje.cobro).toEqual({ estado: 'aprobado', montoCentavos: viaje.tarifaFinal.tarifaCentavos });

    // Las dos partes se califican.
    expect((await post(pasajero, `/viajes/${viajeId}/calificacion`, { puntaje: 5 })).status).toBe(201);
    expect((await post(chofer, `/viajes/${viajeId}/calificacion`, { puntaje: 4 })).status).toBe(201);
    await entregarEventos();

    // Los dos lo ven en su historial.
    for (const sesion of [pasajero, chofer]) {
      const historial = await get(sesion, '/viajes/mios');
      expect(historial.body.viajes).toMatchObject([{ id: viajeId, estado: 'finalizado' }]);
    }

    // Lo que quedó en la base.
    expect(await consultar('SELECT estado, chofer_id FROM viajes WHERE id = $1', [viajeId])).toEqual([
      { estado: 'finalizado', chofer_id: chofer.id },
    ]);
    expect(await consultar('SELECT estado, monto_centavos FROM cobros WHERE viaje_id = $1', [viajeId])).toEqual([
      { estado: 'aprobado', monto_centavos: viaje.tarifaFinal.tarifaCentavos },
    ]);
    expect(await consultar('SELECT count(*)::int AS n FROM liquidaciones WHERE viaje_id = $1', [viajeId])).toEqual([{ n: 1 }]);
    expect(await consultar('SELECT usuario_id, cantidad, suma FROM promedios_calificacion ORDER BY suma')).toEqual([
      { usuario_id: pasajero.id, cantidad: 1, suma: 4 },
      { usuario_id: chofer.id, cantidad: 1, suma: 5 },
    ]);
    const tipos = (await consultar<{ tipo: string }>('SELECT DISTINCT tipo FROM eventos_outbox')).map((e) => e.tipo);
    expect(tipos).toEqual(expect.arrayContaining(['ViajeFinalizado', 'CobroAprobado', 'CalificacionRegistrada']));
    // Ningún evento quedó sin entregar ni descartado.
    expect(
      await consultar('SELECT count(*)::int AS n FROM eventos_outbox WHERE publicado_en IS NULL OR descartado_en IS NOT NULL'),
    ).toEqual([{ n: 0 }]);
  });

  it('cancelaciones: el pasajero cancela su pedido y el operador cancela uno en curso, y el chofer queda libre', async () => {
    const admin = await crearPersonal('admin');
    const operador = await crearPersonal('operador');
    const pasajero = await registrarPasajero('paula@integracion.test');
    const chofer = await choferListo(admin, 'carlos@integracion.test', 'AB123CD');

    const primero = (await pedirViaje(pasajero)).body.id;
    const cancelacion = await post(pasajero, `/viajes/${primero}/cancelar`, { motivo: 'Me llevaron' });
    expect(cancelacion.status).toBe(200);
    expect(cancelacion.body.estado).toBe('cancelado_por_pasajero');

    const segundo = (await pedirViaje(pasajero)).body.id;
    expect((await post(chofer, `/viajes/${segundo}/aceptar`)).status).toBe(200);
    const porOperador = await post(operador, `/viajes/${segundo}/cancelar-operador`, {
      motivo: 'El auto se rompió',
      aPedidoDe: 'chofer',
    });
    expect(porOperador.status).toBe(200);
    // A pedido del chofer: queda como cancelado por él.
    expect(porOperador.body.estado).toBe('cancelado_por_chofer');
    expect((await get(operador, '/viajes/activos')).body.viajes).toEqual([]);

    // Liberado: puede aceptar otro.
    const tercero = (await pedirViaje(pasajero)).body.id;
    expect((await post(chofer, `/viajes/${tercero}/aceptar`)).status).toBe(200);

    expect(await consultar('SELECT estado, count(*)::int AS n FROM viajes GROUP BY estado ORDER BY estado')).toEqual([
      { estado: 'asignado', n: 1 },
      { estado: 'cancelado_por_chofer', n: 1 },
      { estado: 'cancelado_por_pasajero', n: 1 },
    ]);
  });

  it('cobro rechazado: el pasajero no puede pedir otro viaje hasta que paga', async () => {
    const admin = await crearPersonal('admin');
    const pasajero = await registrarPasajero('paula@integracion.test');
    const chofer = await choferListo(admin, 'carlos@integracion.test', 'AB123CD');
    const viajeId = (await pedirViaje(pasajero)).body.id;

    (deps.pagos as PagosSimulados).rechazarProximo('Fondos insuficientes');
    await llevarHastaElFinal(chofer, viajeId);
    await entregarEventos();

    expect((await get(pasajero, `/viajes/${viajeId}`)).body.cobro.estado).toBe('rechazado');
    const bloqueado = await pedirViaje(pasajero);
    expect(bloqueado.status).toBe(409);
    expect(bloqueado.body.error.codigo).toBe('pago_pendiente');
    // Sin cobro aprobado, al chofer no se le liquida nada.
    expect(await consultar('SELECT count(*)::int AS n FROM liquidaciones')).toEqual([{ n: 0 }]);

    expect((await post(pasajero, `/viajes/${viajeId}/pagar`)).status).toBe(200);
    await entregarEventos();

    expect((await get(pasajero, `/viajes/${viajeId}`)).body.cobro.estado).toBe('aprobado');
    expect((await pedirViaje(pasajero)).status).toBe(201);
    expect(await consultar('SELECT count(*)::int AS n FROM liquidaciones')).toEqual([{ n: 1 }]);
  });

  it('el reintento con la misma Idempotency-Key no crea otro viaje', async () => {
    const pasajero = await registrarPasajero('paula@integracion.test');
    const clave = randomUUID();

    const primero = await pedirViaje(pasajero, clave);
    const reintento = await pedirViaje(pasajero, clave);

    expect(primero.status).toBe(201);
    expect(reintento.status).toBe(201);
    expect(reintento.body.id).toBe(primero.body.id);
    expect(await consultar('SELECT count(*)::int AS n FROM viajes')).toEqual([{ n: 1 }]);
  });

  it('lo guardado sobrevive a reiniciar el servidor', async () => {
    const pasajero = await registrarPasajero('paula@integracion.test');
    const viajeId = (await pedirViaje(pasajero)).body.id;

    // Otro servidor, con otro pool, sobre la misma base: nada quedó en memoria.
    await deps.cerrar();
    arrancarServidor();

    const deNuevo = await login('paula@integracion.test');
    expect(deNuevo.id).toBe(pasajero.id);
    const viaje = await get(deNuevo, `/viajes/${viajeId}`);
    expect(viaje.status).toBe(200);
    expect(viaje.body).toMatchObject({ id: viajeId, estado: 'solicitado' });
    // El token de antes sigue valiendo: se firmó con el mismo secreto.
    expect((await get(pasajero, '/usuarios/yo')).status).toBe(200);
  });
});

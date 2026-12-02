import { writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import pg from 'pg';
import { RelojSistema } from '../src/infra/reloj-sistema.js';
import { ContrasenasArgon2 } from '../src/infra/seguridad/contrasenas-argon2.js';
import { TokensJwt } from '../src/infra/seguridad/tokens-jwt.js';
import { leerVariable } from './entorno.js';
import { CENTRO, choferAlAzar, MEDIO_LADO_GRADOS, Medicion, mover, type Chofer } from './simulador.js';

// Simulador de carga (#23, #24): cientos de choferes que mandan su ubicación
// cada pocos segundos al servidor real, mientras un operador busca choferes
// cercanos y pasajeros piden viajes que se asignan al chofer más cercano. Al
// final muestra, para cada tipo de pedido, cuántos salieron bien y los tiempos
// de respuesta (p50, p95, p99), y del servidor el lag del event loop y la
// memoria. Es la tarea pesada de 6.6; el informe está en docs/mediciones.md.
//
//   npm run simular -- --choferes 500 --intervalo-ms 2000 --duracion-s 180
//
// Necesita el servidor corriendo con PERSISTENCIA=postgres (los choferes se
// crean directo en la base), con el límite de tasa alto (todos los pedidos
// salen de la misma IP) y con RUTAS_DE_PRUEBA=true para leer sus métricas.

const AYUDA = `Uso: npm run simular -- [opciones]

  --url <url>                     Servidor (por defecto http://localhost:3000)
  --choferes <n>                  Cuántos choferes (500)
  --intervalo-ms <ms>             Cada cuánto manda su ubicación cada uno (2000)
  --duracion-s <s>                Cuánto dura la simulación (180)
  --busquedas-por-segundo <n>     Búsquedas de cercanos del operador por segundo (5)
  --viajes-por-segundo <n>        Viajes que piden los pasajeros por segundo (1)
  --health-por-segundo <n>        Pedidos a /health por segundo, el endpoint liviano (10)
  --json <archivo>                Guarda el resumen en un archivo JSON
  --limpiar                       Borra los choferes simulados y sale`;

const { values: opciones } = parseArgs({
  options: {
    url: { type: 'string', default: 'http://localhost:3000' },
    choferes: { type: 'string', default: '500' },
    'intervalo-ms': { type: 'string', default: '2000' },
    'duracion-s': { type: 'string', default: '180' },
    'busquedas-por-segundo': { type: 'string', default: '5' },
    'viajes-por-segundo': { type: 'string', default: '1' },
    'health-por-segundo': { type: 'string', default: '10' },
    json: { type: 'string' },
    limpiar: { type: 'boolean', default: false },
    ayuda: { type: 'boolean', short: 'h', default: false },
  },
});

if (opciones.ayuda) {
  console.log(AYUDA);
  process.exit(0);
}

function entero(nombre: string, texto: string, minimo: number, maximo: number): number {
  const numero = Number(texto);
  if (!Number.isInteger(numero) || numero < minimo || numero > maximo) {
    console.error(`--${nombre} tiene que ser un entero entre ${minimo} y ${maximo}\n\n${AYUDA}`);
    process.exit(1);
  }
  return numero;
}

const URL_BASE = opciones.url.replace(/\/$/, '');
const CANTIDAD = entero('choferes', opciones.choferes, 1, 5000);
const INTERVALO_MS = entero('intervalo-ms', opciones['intervalo-ms'], 100, 60_000);
const DURACION_S = entero('duracion-s', opciones['duracion-s'], 1, 3600);
const BUSQUEDAS_POR_SEGUNDO = entero('busquedas-por-segundo', opciones['busquedas-por-segundo'], 0, 100);
const VIAJES_POR_SEGUNDO = entero('viajes-por-segundo', opciones['viajes-por-segundo'], 0, 50);
const HEALTH_POR_SEGUNDO = entero('health-por-segundo', opciones['health-por-segundo'], 0, 100);
// Los pasajeros simulados piden de a uno: con 50 alcanza para que nunca haya
// dos pedidos del mismo pasajero a la vez.
const PASAJEROS = 50;
const PREFIJO_PASAJERO = 'sim.pasajero.';

// 30 km/h, una velocidad de ciudad: en cada envío el chofer avanzó esto.
const METROS_POR_ENVIO = (30_000 / 3_600_000) * INTERVALO_MS;
// Los usuarios simulados se reconocen por el email, así se pueden borrar.
const PREFIJO = 'sim.chofer.';
const DOMINIO = '@yendo.test';
const OPERADOR = 'sim.operador@yendo.test';
const CONTRASENA = 'yendo1234';

if (process.env.NODE_ENV === 'production') {
  throw new Error('El simulador crea usuarios con una contraseña conocida: no se corre en producción.');
}

const pool = new pg.Pool({ connectionString: leerVariable('DATABASE_URL'), max: 2 });

if (opciones.limpiar) {
  const simulados = `SELECT id FROM usuarios WHERE email LIKE $1 OR email LIKE $2 OR email = $3`;
  const parametros = [`${PREFIJO}%${DOMINIO}`, `${PREFIJO_PASAJERO}%${DOMINIO}`, OPERADOR];
  // Los viajes y las claves de idempotencia (las de los pasajeros simulados
  // al pedir viajes) no se borran en cascada con el usuario: primero ellos.
  await pool.query(`DELETE FROM idempotencia WHERE usuario_id IN (${simulados})`, parametros);
  await pool.query(
    `DELETE FROM viajes WHERE pasajero_id IN (${simulados}) OR chofer_id IN (${simulados})`,
    parametros,
  );
  const { rowCount } = await pool.query(`DELETE FROM usuarios WHERE id IN (${simulados})`, parametros);
  console.log(`Borrados ${rowCount} usuarios simulados (con sus choferes, vehículos y ubicaciones).`);
  await pool.end();
  process.exit(0);
}

// ---------------------------------------------------------------------------
// Preparación: choferes listos en la base y un token para cada uno
// ---------------------------------------------------------------------------

// Se crean directo en la base, no por la API: el registro tiene un límite de
// 10 cada 15 minutos por IP (es lo que frena la fuerza bruta) y habría que
// habilitarlos uno por uno. Correrlo dos veces reutiliza los mismos.
async function prepararChoferes(): Promise<string[]> {
  const passwordHash = await new ContrasenasArgon2().hashear(CONTRASENA);
  const cliente = await pool.connect();
  try {
    await cliente.query('BEGIN');
    const emails = Array.from({ length: CANTIDAD }, (_, i) => `${PREFIJO}${String(i + 1).padStart(4, '0')}${DOMINIO}`);
    await cliente.query(
      `INSERT INTO usuarios (email, nombre, password_hash, rol)
       SELECT email, 'Chofer simulado ' || n, $2, 'chofer' FROM unnest($1::text[]) WITH ORDINALITY AS e(email, n)
       ON CONFLICT ((lower(email))) DO NOTHING`,
      [emails, passwordHash],
    );
    const { rows } = await cliente.query<{ id: string }>(
      `SELECT u.id FROM unnest($1::text[]) WITH ORDINALITY AS e(email, n)
       JOIN usuarios u ON lower(u.email) = e.email
       ORDER BY e.n`,
      [emails],
    );
    const ids = rows.map((fila) => fila.id);
    // Habilitados y disponibles: listos para trabajar. Si una corrida anterior
    // los dejó en un viaje, la búsqueda igual los deja afuera.
    await cliente.query(
      `INSERT INTO choferes (usuario_id, habilitado, habilitado_en, disponible)
       SELECT id, true, now(), true FROM unnest($1::uuid[]) AS id
       ON CONFLICT (usuario_id) DO UPDATE SET habilitado = true,
         habilitado_en = COALESCE(choferes.habilitado_en, now()), disponible = true`,
      [ids],
    );
    await cliente.query(
      `INSERT INTO vehiculos (chofer_id, patente, marca, modelo, color)
       SELECT id, 'SIM' || lpad(n::text, 4, '0'), 'Simulado', 'Simulado', 'Gris'
       FROM unnest($1::uuid[]) WITH ORDINALITY AS t(id, n)
       ON CONFLICT (chofer_id) DO NOTHING`,
      [ids],
    );
    await cliente.query(
      `INSERT INTO usuarios (email, nombre, password_hash, rol) VALUES ($1, 'Operador simulado', $2, 'operador')
       ON CONFLICT ((lower(email))) DO NOTHING`,
      [OPERADOR, passwordHash],
    );
    const pasajeros = Array.from({ length: PASAJEROS }, (_, i) => `${PREFIJO_PASAJERO}${String(i + 1).padStart(3, '0')}${DOMINIO}`);
    await cliente.query(
      `INSERT INTO usuarios (email, nombre, password_hash, rol)
       SELECT email, 'Pasajero simulado', $2, 'pasajero' FROM unnest($1::text[]) AS email
       ON CONFLICT ((lower(email))) DO NOTHING`,
      [pasajeros, passwordHash],
    );
    // Una corrida anterior cortada a la mitad puede haber dejado viajes
    // abiertos o cobros rechazados: se cierran para arrancar de cero.
    await cliente.query(
      `UPDATE viajes SET estado = 'cancelado_por_pasajero'
       WHERE estado IN ('solicitado', 'asignado', 'chofer_en_camino', 'en_curso')
         AND pasajero_id IN (SELECT id FROM usuarios WHERE email = ANY($1))`,
      [pasajeros],
    );
    await cliente.query('COMMIT');
    return ids;
  } catch (error) {
    await cliente.query('ROLLBACK');
    throw error;
  } finally {
    cliente.release();
  }
}

// Los tokens se firman acá con el mismo secreto que el servidor, en vez de
// hacer login: el login también tiene el límite de 10 cada 15 minutos.
async function firmarTokens(ids: string[]): Promise<{ choferes: string[]; operador: string; pasajeros: string[] }> {
  const minutos = Math.ceil(DURACION_S / 60) + 10;
  const tokens = new TokensJwt(leerVariable('JWT_SECRETO'), minutos, new RelojSistema());
  const { rows } = await pool.query<{ id: string }>('SELECT id FROM usuarios WHERE email = $1', [OPERADOR]);
  const { rows: pasajeros } = await pool.query<{ id: string }>('SELECT id FROM usuarios WHERE email LIKE $1', [
    `${PREFIJO_PASAJERO}%${DOMINIO}`,
  ]);
  return {
    choferes: await Promise.all(ids.map(async (id) => (await tokens.emitir({ usuarioId: id, rol: 'chofer' })).token)),
    operador: (await tokens.emitir({ usuarioId: rows[0]!.id, rol: 'operador' })).token,
    pasajeros: await Promise.all(
      pasajeros.map(async ({ id }) => (await tokens.emitir({ usuarioId: id, rol: 'pasajero' })).token),
    ),
  };
}

// ---------------------------------------------------------------------------
// Pedidos
// ---------------------------------------------------------------------------

const ubicaciones = new Medicion();
const busquedas = new Medicion();
const solicitudes = new Medicion();
const health = new Medicion();
// Desde que el pasajero pide hasta que un chofer acepta. Solo los que se
// asignaron; los que no encontraron chofer se cuentan aparte.
const asignaciones = new Medicion();
let sinChofer = 0;
// Envíos que no salieron porque el anterior del mismo chofer todavía no
// había vuelto: una aplicación real tampoco los apila.
let saltados = 0;
let primer429 = true;

async function medir(medicion: Medicion, pedido: () => Promise<Response>): Promise<number | 'error de red'> {
  const inicio = performance.now();
  let estado: number | 'error de red';
  try {
    const respuesta = await pedido();
    // Leer el cuerpo entero: hasta entonces la respuesta no terminó de llegar.
    await respuesta.arrayBuffer();
    estado = respuesta.status;
  } catch {
    estado = 'error de red';
  }
  medicion.registrar(estado, performance.now() - inicio);
  if (estado === 429 && primer429) {
    primer429 = false;
    console.error(`\n429: el servidor está limitando los pedidos. Arrancalo con LIMITE_GENERAL_MAX=${limiteNecesario()}.`);
  }
  return estado;
}

const enviarUbicacion = (id: string, token: string, chofer: Chofer) =>
  fetch(`${URL_BASE}/choferes/${id}/ubicacion`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(chofer.posicion),
  });

// Busca alrededor de un punto al azar, como si fuera el origen de un viaje.
const buscarCercanos = (token: string) => {
  const lat = CENTRO.lat + (Math.random() * 2 - 1) * MEDIO_LADO_GRADOS;
  const lng = CENTRO.lng + (Math.random() * 2 - 1) * MEDIO_LADO_GRADOS;
  return fetch(`${URL_BASE}/choferes/cercanos?lat=${lat}&lng=${lng}&radioMetros=3000&limite=10`, {
    headers: { Authorization: `Bearer ${token}` },
  });
};

// Un punto al azar dentro de la zona simulada.
const puntoAlAzar = () => ({
  lat: CENTRO.lat + (Math.random() * 2 - 1) * MEDIO_LADO_GRADOS,
  lng: CENTRO.lng + (Math.random() * 2 - 1) * MEDIO_LADO_GRADOS,
});

const conToken = (token: string) => ({ Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' });

// Un viaje entero, como lo vive el sistema: el pasajero lo pide, se buscan los
// choferes cercanos al origen (lo que harían las ofertas, #20) y el primero de
// la lista que acepta se lo queda. Si dos viajes eligen al mismo chofer, el
// segundo recibe 409 (ADR-004) y prueba con el siguiente. Al final el operador
// lo cancela para que el chofer quede libre y la carga sea pareja.
async function viajeCompleto(pasajeroToken: string): Promise<void> {
  const inicio = performance.now();
  const origen = puntoAlAzar();
  const destino = { lat: origen.lat + 0.01, lng: origen.lng + 0.01 };

  let viajeId: string | null = null;
  const estado = await medir(solicitudes, async () => {
    const respuesta = await fetch(`${URL_BASE}/viajes`, {
      method: 'POST',
      headers: { ...conToken(pasajeroToken), 'Idempotency-Key': crypto.randomUUID() },
      body: JSON.stringify({ origen, destino }),
    });
    if (respuesta.status === 201) viajeId = ((await respuesta.clone().json()) as { id: string }).id;
    return respuesta;
  });
  if (estado !== 201 || !viajeId) return;

  try {
    const cercanos = await fetch(
      `${URL_BASE}/choferes/cercanos?lat=${origen.lat}&lng=${origen.lng}&radioMetros=5000&limite=10`,
      { headers: conToken(tokens.operador) },
    );
    const lista = cercanos.ok ? ((await cercanos.json()) as { choferId: string }[]) : [];
    for (const { choferId } of lista) {
      const token = tokenPorChofer.get(choferId);
      if (!token) continue;
      const respuesta = await fetch(`${URL_BASE}/viajes/${viajeId}/aceptar`, { method: 'POST', headers: conToken(token) });
      await respuesta.arrayBuffer();
      if (respuesta.status === 200) {
        asignaciones.registrar(200, performance.now() - inicio);
        return;
      }
    }
    sinChofer++;
  } finally {
    await fetch(`${URL_BASE}/viajes/${viajeId}/cancelar-operador`, {
      method: 'POST',
      headers: conToken(tokens.operador),
      body: JSON.stringify({ motivo: 'Fin de la simulación del viaje', aPedidoDe: 'pasajero' }),
    })
      .then((r) => r.arrayBuffer())
      .catch(() => {});
  }
}

// Las métricas del servidor (rutas de prueba): lag del event loop y memoria.
async function metricasDelServidor(accion: 'reiniciar' | 'leer') {
  const respuesta = await fetch(`${URL_BASE}/pruebas/metricas${accion === 'reiniciar' ? '/reiniciar' : ''}`, {
    method: accion === 'reiniciar' ? 'POST' : 'GET',
  }).catch(() => null);
  if (!respuesta?.ok) return null;
  return accion === 'leer' ? await respuesta.json() : true;
}

// Pedidos por minuto que va a recibir el servidor, con 20% de margen. Los de
// /viajes cuentan además para el límite de "costosos".
function limiteNecesario(): number {
  const porMinuto =
    (CANTIDAD * 60_000) / INTERVALO_MS +
    BUSQUEDAS_POR_SEGUNDO * 60 +
    HEALTH_POR_SEGUNDO * 60 +
    VIAJES_POR_SEGUNDO * 60 * 13;
  return Math.ceil((porMinuto * 1.2) / 100) * 100;
}

// ---------------------------------------------------------------------------
// La simulación
// ---------------------------------------------------------------------------

async function comprobarServidor(): Promise<void> {
  try {
    const respuesta = await fetch(`${URL_BASE}/ready`);
    if (respuesta.ok) return;
    console.error(`${URL_BASE}/ready respondió ${respuesta.status}: el servidor no está listo.`);
  } catch {
    console.error(`No se pudo conectar con ${URL_BASE}. ¿Está corriendo el servidor (npm run dev)?`);
  }
  process.exit(1);
}

await comprobarServidor();
console.log(`Preparando ${CANTIDAD} choferes...`);
const ids = await prepararChoferes();
const tokens = await firmarTokens(ids);
const tokenPorChofer = new Map(ids.map((id, i) => [id, tokens.choferes[i]!]));
const choferes = ids.map(() => choferAlAzar(Math.random));
if (!(await metricasDelServidor('reiniciar'))) {
  console.error('Aviso: no se pueden leer las métricas del servidor. Arrancalo con RUTAS_DE_PRUEBA=true para medir el lag y la memoria.');
}

// Un primer envío antes de largar: si algo está mal configurado (límite de
// tasa, persistencia en memoria, otro secreto de JWT), mejor saberlo ya.
const prueba = await enviarUbicacion(ids[0]!, tokens.choferes[0]!, choferes[0]!);
if (prueba.status !== 200) {
  const cuerpo = await prueba.text();
  console.error(`El primer envío respondió ${prueba.status}: ${cuerpo}`);
  if (prueba.status === 401) console.error('¿El servidor usa el mismo JWT_SECRETO que este .env?');
  if (prueba.status === 404) console.error('¿El servidor corre con PERSISTENCIA=postgres y la misma base?');
  if (prueba.status === 429) console.error(`Arrancá el servidor con LIMITE_GENERAL_MAX=${limiteNecesario()}.`);
  await pool.end();
  process.exit(1);
}

const { rows: antes } = await pool.query<{ total: string }>('SELECT count(*) AS total FROM ubicaciones');
console.log(
  `${CANTIDAD} choferes, uno cada ${INTERVALO_MS} ms (${Math.round((CANTIDAD * 1000) / INTERVALO_MS)} ubicaciones/s),` +
    ` ${BUSQUEDAS_POR_SEGUNDO} búsquedas/s, ${VIAJES_POR_SEGUNDO} viajes/s y ${HEALTH_POR_SEGUNDO} /health por s,` +
    ` durante ${DURACION_S} s. Ctrl+C corta antes.\n`,
);

const temporizadores: NodeJS.Timeout[] = [];
const enVuelo = new Set<Promise<unknown>>();
const seguir = (promesa: Promise<unknown>) => {
  enVuelo.add(promesa);
  void promesa.finally(() => enVuelo.delete(promesa));
};
const inicio = performance.now();

for (const [i, id] of ids.entries()) {
  let esperando = false;
  const enviar = () => {
    if (esperando) {
      saltados++;
      return;
    }
    esperando = true;
    choferes[i] = mover(choferes[i]!, METROS_POR_ENVIO, Math.random);
    seguir(medir(ubicaciones, () => enviarUbicacion(id, tokens.choferes[i]!, choferes[i]!)).finally(() => (esperando = false)));
  };
  // Cada uno arranca en un momento distinto dentro del primer intervalo: así
  // los envíos se reparten parejo y no llegan los 500 juntos cada 2 segundos.
  temporizadores.push(
    setTimeout(() => {
      enviar();
      temporizadores.push(setInterval(enviar, INTERVALO_MS));
    }, Math.random() * INTERVALO_MS),
  );
}

if (VIAJES_POR_SEGUNDO > 0) {
  let siguientePasajero = 0;
  temporizadores.push(
    setInterval(() => {
      const token = tokens.pasajeros[siguientePasajero++ % tokens.pasajeros.length]!;
      seguir(viajeCompleto(token));
    }, 1000 / VIAJES_POR_SEGUNDO),
  );
}

if (HEALTH_POR_SEGUNDO > 0) {
  temporizadores.push(setInterval(() => seguir(medir(health, () => fetch(`${URL_BASE}/health`))), 1000 / HEALTH_POR_SEGUNDO));
}

if (BUSQUEDAS_POR_SEGUNDO > 0) {
  temporizadores.push(setInterval(() => seguir(medir(busquedas, () => buscarCercanos(tokens.operador))), 1000 / BUSQUEDAS_POR_SEGUNDO));
}

const segundos = () => (performance.now() - inicio) / 1000;
temporizadores.push(
  setInterval(() => {
    const r = ubicaciones.resumen(segundos());
    const b = busquedas.resumen(segundos());
    console.log(
      `${Math.round(segundos())} s: ${r.pedidos} ubicaciones (${r.porSegundo}/s, p95 ${r.p95Ms} ms),` +
        ` ${b.pedidos} búsquedas (p95 ${b.p95Ms} ms), ${r.pedidos - r.exitosos + b.pedidos - b.exitosos} errores`,
    );
  }, 10_000),
);

let terminando = false;
async function terminar(): Promise<void> {
  if (terminando) return;
  terminando = true;
  for (const temporizador of temporizadores) clearTimeout(temporizador);
  const duracion = segundos();
  // Se esperan los pedidos que ya salieron, pero no se cuentan en el tiempo.
  await Promise.allSettled([...enVuelo]);

  const { rows: despues } = await pool.query<{ total: string }>('SELECT count(*) AS total FROM ubicaciones');
  const guardadas = Number(despues[0]!.total) - Number(antes[0]!.total);
  await pool.end();
  const servidor = await metricasDelServidor('leer');

  const resumen = {
    fecha: new Date().toISOString(),
    configuracion: {
      url: URL_BASE,
      choferes: CANTIDAD,
      intervaloMs: INTERVALO_MS,
      duracionS: Math.round(duracion),
      busquedasPorSegundo: BUSQUEDAS_POR_SEGUNDO,
      viajesPorSegundo: VIAJES_POR_SEGUNDO,
      healthPorSegundo: HEALTH_POR_SEGUNDO,
    },
    ubicaciones: { ...ubicaciones.resumen(duracion), saltados, guardadasEnLaBase: guardadas },
    busquedas: busquedas.resumen(duracion),
    solicitudes: solicitudes.resumen(duracion),
    asignaciones: { ...asignaciones.resumen(duracion), sinChofer },
    health: health.resumen(duracion),
    servidor,
  };

  console.log(`\nResumen (${Math.round(duracion)} s):`);
  console.table({
    ubicaciones: tabla(resumen.ubicaciones),
    busquedas: tabla(resumen.busquedas),
    'pedir viaje': tabla(resumen.solicitudes),
    'hasta asignación': tabla(resumen.asignaciones),
    '/health': tabla(resumen.health),
  });
  if (sinChofer > 0) console.log(`Viajes sin chofer cerca: ${sinChofer}.`);
  if (servidor) console.log('Servidor:', JSON.stringify(servidor));
  console.log(`Ubicaciones guardadas en la base: ${guardadas} (respuestas 200: ${resumen.ubicaciones.exitosos}).`);
  if (saltados > 0) console.log(`Envíos saltados porque el anterior no había vuelto: ${saltados}.`);
  for (const [nombre, medicion] of Object.entries({
    ubicaciones: resumen.ubicaciones,
    busquedas: resumen.busquedas,
    solicitudes: resumen.solicitudes,
    health: resumen.health,
  })) {
    if (Object.keys(medicion.errores).length > 0) console.log(`Errores en ${nombre}:`, medicion.errores);
  }
  if (opciones.json) {
    await writeFile(opciones.json, `${JSON.stringify(resumen, null, 2)}\n`);
    console.log(`Resumen guardado en ${opciones.json}.`);
  }
}

function tabla(r: ReturnType<Medicion['resumen']>) {
  return {
    pedidos: r.pedidos,
    'por segundo': r.porSegundo,
    exitosos: r.exitosos,
    'p50 (ms)': r.p50Ms,
    'p95 (ms)': r.p95Ms,
    'p99 (ms)': r.p99Ms,
    'máximo (ms)': r.maxMs,
  };
}

process.once('SIGINT', () => void terminar());
setTimeout(() => void terminar(), DURACION_S * 1000);

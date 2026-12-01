import { existsSync } from 'node:fs';

// Revisa desde afuera, como lo vería el grupo atacante, que el entorno
// publicado (#32) esté arriba y configurado para el ataque:
//
//   npm run ataque:verificar                         (http://localhost:8080)
//   npm run ataque:verificar -- http://10.0.0.5:8080 (desde otra máquina)
//
// Hace 7 logins: el límite es 10 por IP cada 15 minutos, así que correrlo dos
// veces seguidas desde la misma IP da 429 en la segunda (y eso también es
// una señal de que el límite está activo).

if (existsSync('.env.ataque')) process.loadEnvFile('.env.ataque');

const base = (process.argv[2] ?? `http://localhost:${process.env.PUERTO_ATAQUE ?? 8080}`).replace(/\/$/, '');
const contrasena = process.env.CONTRASENA_ATACANTE;
if (!contrasena) {
  console.error('Falta CONTRASENA_ATACANTE (en .env.ataque o en el entorno).');
  process.exit(1);
}

const ENTREGADOS = [
  ['pasajero1@ataque.yendo.test', 'pasajero'],
  ['pasajero2@ataque.yendo.test', 'pasajero'],
  ['chofer1@ataque.yendo.test', 'chofer'],
  ['chofer2@ataque.yendo.test', 'chofer'],
  ['chofer.pendiente@ataque.yendo.test', 'chofer'],
  ['operador@ataque.yendo.test', 'operador'],
] as const;

let fallas = 0;
function revisar(descripcion: string, ok: boolean, detalle = '') {
  console.log(`${ok ? 'ok   ' : 'FALLA'} ${descripcion}${!ok && detalle ? `  (${detalle})` : ''}`);
  if (!ok) fallas++;
}

const pedir = (ruta: string, opciones: RequestInit = {}) => fetch(`${base}${ruta}`, opciones);
const login = (email: string, clave: string) =>
  pedir('/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, contrasena: clave }),
  });

console.log(`Entorno: ${base}\n`);

try {
  await pedir('/health');
} catch (error) {
  console.error(`No se pudo conectar: ${(error as Error).message}`);
  process.exit(1);
}

// Disponible.
const salud = await pedir('/health');
revisar('GET /health responde 200', salud.status === 200, `status ${salud.status}`);
const listo = await pedir('/ready');
revisar('GET /ready responde 200 (base y migraciones al día)', listo.status === 200, `status ${listo.status}`);

// Configurado para producción.
for (const ruta of ['/pruebas/error', '/pruebas/lento?ms=10']) {
  const respuesta = await pedir(ruta);
  revisar(`GET ${ruta} da 404 (rutas de prueba apagadas)`, respuesta.status === 404, `status ${respuesta.status}`);
}
revisar('no manda X-Powered-By', !salud.headers.has('x-powered-by'));
revisar('manda X-Content-Type-Options: nosniff', salud.headers.get('x-content-type-options') === 'nosniff');
revisar('manda X-Request-Id', salud.headers.has('x-request-id'));
revisar('manda los encabezados del límite de tasa', salud.headers.has('ratelimit') || salud.headers.has('ratelimit-limit'));

const ajeno = await pedir('/health', { headers: { Origin: 'https://sitio-ajeno.example' } });
revisar('CORS: no habilita orígenes ajenos', !ajeno.headers.has('access-control-allow-origin'));

const inexistente = await pedir('/no-existe');
const cuerpo = await inexistente.text();
revisar('una ruta que no existe da 404 sin detalles internos', inexistente.status === 404 && !/stack|at \w+ \(|node_modules/.test(cuerpo));

// Los usuarios que se entregan funcionan, con el rol esperado.
for (const [email, rol] of ENTREGADOS) {
  const respuesta = await login(email, contrasena);
  if (respuesta.status === 429) {
    revisar(`login ${email}`, false, '429: límite de logins alcanzado, esperá 15 minutos');
    continue;
  }
  const datos = (await respuesta.json()) as { token?: string; usuario?: { rol?: string } };
  revisar(`login ${email} (${rol})`, respuesta.status === 200 && datos.usuario?.rol === rol, `status ${respuesta.status}`);
}

// El admin no comparte la contraseña de los entregados.
const admin = await login('admin@ataque.yendo.test', contrasena);
revisar('el admin NO entra con la contraseña del grupo atacante', admin.status === 401, `status ${admin.status}`);

console.log(fallas === 0 ? '\nTodo en orden.' : `\n${fallas} falla(s).`);
process.exit(fallas === 0 ? 0 : 1);

// Prueba de carga con k6 (docs/pruebas-de-carga.md). k6 GENERA tráfico: simula
// muchas personas usando la API a la vez. Lo que pasa adentro del servidor
// mientras tanto se ve en el tablero de Grafana (docs/observabilidad.md).
//
//   npm run carga               → corre y muestra el resumen en la terminal
//   npm run carga:grafana       → además manda los números de k6 a Grafana Cloud
//
// Corre en Docker (docker-compose.yml, servicio k6): no hace falta instalarlo.
// Necesita el servidor corriendo con los límites de tasa altos: todos los
// pedidos salen de la misma IP y, con los límites normales, casi todos darían
// 429 (ver docs/pruebas-de-carga.md).
//
// Variables (con -e o en docker-compose.yml):
//   API_URL       a qué servidor le pega       (http://host.docker.internal:3000)
//   USUARIOS      cuántos usuarios simultáneos en la meseta (20)
//   DURACION      cuánto dura la meseta        (1m)

import http from 'k6/http';
import { check, group, sleep } from 'k6';

const API = __ENV.API_URL || 'http://host.docker.internal:3000';
const USUARIOS = Number(__ENV.USUARIOS || 20);
const DURACION = __ENV.DURACION || '1m';
const CONTRASENA = 'yendo1234';

// Cuántos usuarios hay a la vez a lo largo de la prueba: suben de a poco,
// se mantienen y bajan. Cada rol tiene su escenario, con su propio peso:
// la mitad son choferes (en la app real mandan su ubicación cada 2 segundos y
// son la mayor parte del tráfico), un 40 % pasajeros y un 10 % operadores.
function rampa(proporcion) {
  const objetivo = Math.max(1, Math.round(USUARIOS * proporcion));
  return [
    { duration: '20s', target: objetivo },
    { duration: DURACION, target: objetivo },
    { duration: '10s', target: 0 },
  ];
}

export const options = {
  scenarios: {
    choferes: { executor: 'ramping-vus', exec: 'chofer', stages: rampa(0.5) },
    pasajeros: { executor: 'ramping-vus', exec: 'pasajero', stages: rampa(0.4) },
    operadores: { executor: 'ramping-vus', exec: 'operador', stages: rampa(0.1) },
  },
  // Las etiquetas que acompañan a cada número. Sin `url`: la búsqueda de
  // cercanos lleva coordenadas al azar en la URL, y cada URL distinta sería una
  // serie nueva en Grafana Cloud (gasta la cuota, igual que en el servidor, ver
  // ADR-011). Cada pedido se agrupa por su `name` ('GET /choferes/cercanos').
  systemTags: ['status', 'method', 'name', 'group', 'check', 'scenario', 'error', 'error_code', 'expected_response'],
  // Las condiciones para que la prueba "pase". Si no se cumplen, k6 termina
  // con código de error y lo marca en rojo en el resumen.
  thresholds: {
    // Menos del 1 % de pedidos fallidos (errores de red o estados 4xx/5xx).
    http_req_failed: ['rate<0.01'],
    // El 95 % de los pedidos en menos de 300 ms, y el 99 % en menos de 1 s.
    http_req_duration: ['p(95)<300', 'p(99)<1000'],
    // Que las respuestas sean las esperadas (los check de abajo).
    checks: ['rate>0.99'],
  },
};

// Corre UNA vez antes de la prueba: inicia sesión con los usuarios del seed y
// reparte los tokens. Son solo 3 logins: el login tiene su propio límite por
// IP (10 cada 15 minutos) y no tiene sentido medirlo en cada iteración, porque
// argon2 es lento a propósito (ADR-003).
export function setup() {
  const sesion = (email) => {
    const respuesta = http.post(`${API}/auth/login`, JSON.stringify({ email, contrasena: CONTRASENA }), {
      headers: { 'Content-Type': 'application/json' },
    });
    if (respuesta.status !== 200) {
      throw new Error(
        `No se pudo iniciar sesión como ${email} (${respuesta.status}). ¿Está corriendo el servidor en ${API} y se cargó el seed (npm run seed)?`,
      );
    }
    const cuerpo = respuesta.json();
    return { token: cuerpo.token, id: cuerpo.usuario.id };
  };

  const chofer = sesion('chofer@yendo.test');
  // El chofer del seed tiene que estar disponible para mandar su ubicación.
  http.put(`${API}/choferes/${chofer.id}/disponibilidad`, JSON.stringify({ disponible: true }), {
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chofer.token}` },
  });

  return {
    pasajero: sesion('pasajero@yendo.test'),
    chofer,
    operador: sesion('operador@yendo.test'),
  };
}

// Un punto al azar en Resistencia: alrededor de la Plaza 25 de Mayo, en un
// cuadrado de unos 6 km de lado.
function puntoAlAzar() {
  return { lat: -27.4514 + (Math.random() - 0.5) * 0.06, lng: -58.9867 + (Math.random() - 0.5) * 0.06 };
}

const conToken = (token) => ({
  headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
});

// Un chofer en la calle: manda su ubicación cada 2 segundos.
export function chofer(datos) {
  const { token, id } = datos.chofer;
  const respuesta = http.put(`${API}/choferes/${id}/ubicacion`, JSON.stringify(puntoAlAzar()), {
    ...conToken(token),
    tags: { name: 'PUT /choferes/:id/ubicacion' },
  });
  check(respuesta, { 'ubicación guardada (200)': (r) => r.status === 200 });
  sleep(2);
}

// Un pasajero que mira cuánto saldría un viaje y revisa su historial.
export function pasajero(datos) {
  const { token } = datos.pasajero;

  group('estimar un viaje', () => {
    const respuesta = http.post(
      `${API}/viajes/estimar`,
      JSON.stringify({ origen: puntoAlAzar(), destino: puntoAlAzar() }),
      { ...conToken(token), tags: { name: 'POST /viajes/estimar' } },
    );
    check(respuesta, {
      'estimación (200)': (r) => r.status === 200,
      'trae la tarifa': (r) => r.status === 200 && r.json('tarifaCentavos') > 0,
    });
  });
  sleep(1 + Math.random() * 2);

  group('ver el historial', () => {
    const respuesta = http.get(`${API}/viajes/mios`, { ...conToken(token), tags: { name: 'GET /viajes/mios' } });
    check(respuesta, { 'historial (200)': (r) => r.status === 200 });
  });
  sleep(1 + Math.random() * 2);
}

// Un operador que busca choferes cerca de un punto y mira el panel de viajes.
export function operador(datos) {
  const { token } = datos.operador;
  const { lat, lng } = puntoAlAzar();

  const cercanos = http.get(`${API}/choferes/cercanos?lat=${lat}&lng=${lng}`, {
    ...conToken(token),
    tags: { name: 'GET /choferes/cercanos' },
  });
  check(cercanos, { 'cercanos (200)': (r) => r.status === 200 });

  const activos = http.get(`${API}/viajes/activos`, { ...conToken(token), tags: { name: 'GET /viajes/activos' } });
  check(activos, { 'panel (200)': (r) => r.status === 200 });
  sleep(3);
}

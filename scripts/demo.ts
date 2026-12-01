// La colección de requests de la demo (enunciado 2.4): recorre un viaje
// completo contra el servidor que está corriendo, con los usuarios del seed,
// y muestra cada pedido con su respuesta. Si algo no da lo esperado, corta y
// sale con código 1.
//
//   npm run dev        (en otra terminal)
//   npm run demo
//
// API_URL cambia el servidor (por defecto http://localhost:3000).

const API = process.env.API_URL ?? 'http://localhost:3000';
const CONTRASENA = 'yendo1234';
// Resistencia: de la Plaza 25 de Mayo a la UNNE (coordenadas aproximadas).
const ORIGEN = { lat: -27.4514, lng: -58.9867 };
const DESTINO = { lat: -27.4664, lng: -58.985 };

interface Respuesta {
  estado: number;
  cuerpo: any; // eslint-disable-line @typescript-eslint/no-explicit-any
}

let paso = 0;

async function pedir(
  descripcion: string,
  ruta: string,
  opciones: { token?: string; metodo?: string; cuerpo?: unknown; clave?: string; esperado?: number } = {},
): Promise<Respuesta> {
  const encabezados: Record<string, string> = {};
  if (opciones.cuerpo !== undefined) encabezados['Content-Type'] = 'application/json';
  if (opciones.token) encabezados.Authorization = `Bearer ${opciones.token}`;
  if (opciones.clave) encabezados['Idempotency-Key'] = opciones.clave;

  const metodo = opciones.metodo ?? 'GET';
  const respuesta = await fetch(API + ruta, {
    method: metodo,
    headers: encabezados,
    body: opciones.cuerpo === undefined ? undefined : JSON.stringify(opciones.cuerpo),
  });
  const texto = await respuesta.text();
  const cuerpo = texto ? JSON.parse(texto) : null;
  const esperado = opciones.esperado ?? (metodo === 'GET' ? 200 : respuesta.status);
  const bien = respuesta.status === esperado;

  paso++;
  console.log(`\n${bien ? '✔' : '✘'} ${paso}. ${descripcion}`);
  console.log(`   ${metodo} ${ruta} → ${respuesta.status}`);
  if (!bien) {
    console.log(`   Se esperaba ${esperado}. Respuesta: ${texto}`);
    process.exit(1);
  }
  return { estado: respuesta.status, cuerpo };
}

const esperar = (ms: number) => new Promise((resolver) => setTimeout(resolver, ms));
const pesos = (centavos: number) => `$${(centavos / 100).toFixed(2)}`;

async function login(email: string) {
  const { cuerpo } = await pedir(`Login de ${email}`, '/auth/login', {
    metodo: 'POST',
    cuerpo: { email, contrasena: CONTRASENA },
    esperado: 200,
  });
  return cuerpo as { token: string; usuario: { id: string } };
}

console.log(`Demo de Yendo contra ${API}`);
await pedir('El servidor está listo', '/ready');

const pasajero = await login('pasajero@yendo.test');
const chofer = await login('chofer@yendo.test');
const operador = await login('operador@yendo.test');

// Si una corrida anterior quedó a medias, el operador cancela lo que siga
// abierto: así la demo se puede correr las veces que haga falta.
const abiertos = await pedir('Panel del operador: viajes en curso', '/viajes/activos', { token: operador.token });
for (const viaje of abiertos.cuerpo.viajes) {
  await pedir('El operador cancela un viaje que quedó abierto', `/viajes/${viaje.id}/cancelar-operador`, {
    token: operador.token,
    metodo: 'POST',
    cuerpo: { motivo: 'Limpieza antes de la demo', aPedidoDe: 'pasajero' },
    esperado: 200,
  });
}

await pedir('El chofer se pone disponible', `/choferes/${chofer.usuario.id}/disponibilidad`, {
  token: chofer.token,
  metodo: 'PUT',
  cuerpo: { disponible: true },
  esperado: 200,
});

const estimacion = await pedir('El pasajero estima el viaje', '/viajes/estimar', {
  token: pasajero.token,
  metodo: 'POST',
  cuerpo: { origen: ORIGEN, destino: DESTINO },
  esperado: 200,
});
console.log(`   ${(estimacion.cuerpo.distanciaMetros / 1000).toFixed(1)} km, ${pesos(estimacion.cuerpo.tarifaCentavos)}`);

// Idempotencia (#18): el mismo pedido dos veces con la misma clave crea un solo viaje.
const clave = crypto.randomUUID();
const pedido = { token: pasajero.token, metodo: 'POST', cuerpo: { origen: ORIGEN, destino: DESTINO }, clave };
const viaje = (await pedir('El pasajero pide el viaje', '/viajes', { ...pedido, esperado: 201 })).cuerpo;
const repetido = await pedir('Lo pide de nuevo con la misma Idempotency-Key (se cortó la red)', '/viajes', {
  ...pedido,
  esperado: 201,
});
console.log(`   Mismo viaje: ${repetido.cuerpo.id === viaje.id ? 'sí' : 'NO'}`);

await pedir('Un chofer que todavía no lo aceptó no puede verlo: 404 (autorización por recurso)', `/viajes/${viaje.id}`, {
  token: chofer.token,
  esperado: 404,
});

await pedir('El chofer ve los viajes que esperan chofer', '/viajes/solicitados', { token: chofer.token });
for (const [ruta, descripcion] of [
  ['aceptar', 'El chofer acepta'],
  ['en-camino', 'Sale a buscar al pasajero'],
  ['iniciar', 'El pasajero subió'],
]) {
  await pedir(descripcion!, `/viajes/${viaje.id}/${ruta}`, { token: chofer.token, metodo: 'POST', esperado: 200 });
}

await pedir('El chofer manda su ubicación', `/choferes/${chofer.usuario.id}/ubicacion`, {
  token: chofer.token,
  metodo: 'PUT',
  cuerpo: ORIGEN,
  esperado: 200,
});
const ahora = Date.now();
await pedir('Manda en lote las que juntó sin señal', `/choferes/${chofer.usuario.id}/ubicaciones`, {
  token: chofer.token,
  metodo: 'POST',
  cuerpo: {
    ubicaciones: [0.33, 0.66, 1].map((t, i) => ({
      lat: ORIGEN.lat + (DESTINO.lat - ORIGEN.lat) * t,
      lng: ORIGEN.lng + (DESTINO.lng - ORIGEN.lng) * t,
      tomadaEn: new Date(ahora + i * 100).toISOString(),
    })),
  },
  esperado: 200,
});

await esperar(1000);
const final = await pedir('El chofer finaliza el viaje', `/viajes/${viaje.id}/finalizar`, {
  token: chofer.token,
  metodo: 'POST',
  esperado: 200,
});
console.log(`   Tarifa final ${pesos(final.cuerpo.tarifaFinal.tarifaCentavos)}: ${final.cuerpo.tarifaFinal.diferencia.explicacion}`);

// La saga del cobro corre en segundo plano (outbox): se le da un momento.
await esperar(2000);
const detalle = await pedir('El pasajero ve el viaje con el cobro', `/viajes/${viaje.id}`, { token: pasajero.token });
console.log(`   Cobro: ${detalle.cuerpo.cobro?.estado ?? 'todavía no'}`);

await pedir('El pasajero califica al chofer', `/viajes/${viaje.id}/calificacion`, {
  token: pasajero.token,
  metodo: 'POST',
  cuerpo: { puntaje: 5 },
  esperado: 201,
});
await pedir('Calificar dos veces da 409', `/viajes/${viaje.id}/calificacion`, {
  token: pasajero.token,
  metodo: 'POST',
  cuerpo: { puntaje: 1 },
  esperado: 409,
});
await pedir('El chofer califica al pasajero', `/viajes/${viaje.id}/calificacion`, {
  token: chofer.token,
  metodo: 'POST',
  cuerpo: { puntaje: 4 },
  esperado: 201,
});
await pedir('Historial del pasajero', '/viajes/mios', { token: pasajero.token });

console.log(`\nDemo completa: ${paso} pedidos, todos con la respuesta esperada.`);

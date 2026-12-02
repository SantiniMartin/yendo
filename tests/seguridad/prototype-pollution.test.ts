import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { appDePrueba, type Sesion } from '../ayudantes/http.js';
import { DESTINO_DE_PRUEBA, ORIGEN_DE_PRUEBA } from '../ayudantes/viajes.js';

// Prototype pollution (#29, enunciado 4.5). Un cuerpo JSON con "__proto__" o
// "constructor": {"prototype": ...} intenta que, al copiar o mezclar el objeto,
// esas claves terminen escritas en Object.prototype: desde ahí aparecen en
// TODOS los objetos del proceso ({}.rol === 'admin').
//
// La defensa no es una lista negra de nombres: cada cuerpo se valida con un
// esquema estricto (z.strictObject) que solo deja pasar las claves declaradas,
// y lo que sigue usa el objeto que devuelve el esquema, no req.body. Una clave
// llamada __proto__ se rechaza por lo mismo que se rechaza "cualquierCosa":
// no está declarada. Estos tests lo prueban en cada posición donde puede
// venir (arriba de todo, en un objeto anidado, dentro de una lista) y en la
// consulta (?__proto__[rol]=admin).
//
// Los cuerpos van escritos como texto: en un objeto literal de JavaScript,
// __proto__ cambia el prototipo del objeto en vez de crear la clave, y el
// pedido saldría sin ella.

// Lo que tiene Object.prototype antes de empezar. Después de cada test tiene
// que tener exactamente lo mismo.
const PROPIAS_DEL_PROTOTIPO = Object.getOwnPropertyNames(Object.prototype).sort();

afterEach(() => {
  expect(Object.getOwnPropertyNames(Object.prototype).sort()).toEqual(PROPIAS_DEL_PROTOTIPO);
  const vacio = {} as Record<string, unknown>;
  for (const clave of ['rol', 'esAdmin', 'habilitado', 'puntaje', 'contaminado']) {
    expect(vacio[clave], `({}).${clave}`).toBeUndefined();
  }
});

// Las dos formas de la carga, para meter en cualquier objeto del cuerpo. La
// clave va entre corchetes: escrita como `__proto__:` en un objeto literal,
// le cambiaría el prototipo a CARGAS en vez de crear la clave.
const CARGAS: Record<'__proto__' | 'constructor.prototype', string> = {
  ['__proto__']: '"__proto__":{"rol":"admin","esAdmin":true,"contaminado":true}',
  'constructor.prototype': '"constructor":{"prototype":{"rol":"admin","esAdmin":true,"contaminado":true}}',
};

// Una clave cualquiera, que tampoco está declarada: tiene que fallar igual.
const NO_DECLARADA = '"cualquierCosa":{"rol":"admin"}';

let contexto: ReturnType<typeof appDePrueba>;
let pasajero: Sesion;
let chofer: Sesion;
let operador: Sesion;
let viajeId: string;

beforeEach(async () => {
  contexto = appDePrueba();
  pasajero = await contexto.crearUsuario('pasajero');
  chofer = await contexto.crearChofer({ listo: true });
  operador = await contexto.crearUsuario('operador');
  viajeId = (await contexto.crearViaje(pasajero)).id;
});

const punto = (p: { lat: number; lng: number }, extra = '') => `{"lat":${p.lat},"lng":${p.lng}${extra}}`;

// Cada ruta que recibe un cuerpo, con la posición donde va la carga. `armar`
// devuelve el cuerpo válido con `extra` metido en esa posición (`campo` es la
// ruta del objeto que la recibe, como la informa el 400). `sinEfecto` revisa
// que no haya pasado nada.
interface Caso {
  descripcion: string;
  metodo: 'post' | 'put';
  ruta: () => string;
  sesion: () => Sesion | null;
  campo: string;
  armar: (extra: string) => string;
  sinEfecto?: () => Promise<void>;
}

const coma = (extra: string) => (extra ? `,${extra}` : '');

const CASOS: Caso[] = [
  {
    descripcion: 'registro de pasajero, arriba de todo',
    metodo: 'post',
    ruta: () => '/auth/registro',
    sesion: () => null,
    campo: '',
    armar: (extra) =>
      `{"rol":"pasajero","email":"nuevo@yendo.test","nombre":"Nuevo","contrasena":"una-contrasena-larga"${coma(extra)}}`,
    sinEfecto: async () => expect(await contexto.deps.usuarios.buscarPorEmail('nuevo@yendo.test')).toBeNull(),
  },
  {
    descripcion: 'registro de chofer, dentro de vehiculo',
    metodo: 'post',
    ruta: () => '/auth/registro',
    sesion: () => null,
    campo: 'vehiculo',
    armar: (extra) =>
      `{"rol":"chofer","email":"nuevo@yendo.test","nombre":"Nuevo","contrasena":"una-contrasena-larga",` +
      `"vehiculo":{"patente":"AB123CD","marca":"Fiat","modelo":"Cronos","color":"Gris"${coma(extra)}}}`,
    sinEfecto: async () => expect(await contexto.deps.usuarios.buscarPorEmail('nuevo@yendo.test')).toBeNull(),
  },
  {
    descripcion: 'login, arriba de todo',
    metodo: 'post',
    ruta: () => '/auth/login',
    sesion: () => null,
    campo: '',
    armar: (extra) => `{"email":"${pasajero.usuario.email}","contrasena":"clave-de-prueba"${coma(extra)}}`,
  },
  {
    descripcion: 'pedido de viaje, dentro de origen',
    metodo: 'post',
    ruta: () => '/viajes',
    sesion: () => pasajero,
    campo: 'origen',
    armar: (extra) => `{"origen":${punto(ORIGEN_DE_PRUEBA, coma(extra))},"destino":${punto(DESTINO_DE_PRUEBA)}}`,
    sinEfecto: async () =>
      expect((await contexto.deps.viajes.listar({ pasajeroId: pasajero.usuario.id, limite: 10 })).map((v) => v.id)).toEqual([
        viajeId,
      ]),
  },
  {
    descripcion: 'estimación, dentro de destino',
    metodo: 'post',
    ruta: () => '/viajes/estimar',
    sesion: () => pasajero,
    campo: 'destino',
    armar: (extra) => `{"origen":${punto(ORIGEN_DE_PRUEBA)},"destino":${punto(DESTINO_DE_PRUEBA, coma(extra))}}`,
  },
  {
    descripcion: 'lote de ubicaciones, dentro de un elemento de la lista',
    metodo: 'post',
    ruta: () => `/choferes/${chofer.usuario.id}/ubicaciones`,
    sesion: () => chofer,
    campo: 'ubicaciones.1',
    armar: (extra) =>
      `{"ubicaciones":[` +
      `{"lat":-34.6,"lng":-58.38,"tomadaEn":"2026-11-06T11:59:00.000Z"},` +
      `{"lat":-34.6,"lng":-58.38,"tomadaEn":"2026-11-06T11:59:30.000Z"${coma(extra)}}]}`,
    sinEfecto: async () => expect(await contexto.deps.ubicaciones.ultima(chofer.usuario.id)).toBeNull(),
  },
  {
    descripcion: 'disponibilidad del chofer, arriba de todo',
    metodo: 'put',
    ruta: () => `/choferes/${chofer.usuario.id}/disponibilidad`,
    sesion: () => chofer,
    campo: '',
    armar: (extra) => `{"disponible":false${coma(extra)}}`,
    sinEfecto: async () => expect((await contexto.deps.choferes.buscarPorUsuarioId(chofer.usuario.id))?.disponible).toBe(true),
  },
  {
    descripcion: 'cancelación del pasajero, arriba de todo',
    metodo: 'post',
    ruta: () => `/viajes/${viajeId}/cancelar`,
    sesion: () => pasajero,
    campo: '',
    armar: (extra) => `{"motivo":"Ya no lo necesito"${coma(extra)}}`,
    sinEfecto: async () => expect((await contexto.deps.viajes.buscarPorId(viajeId))?.estado).toBe('solicitado'),
  },
  {
    descripcion: 'cancelación del operador, arriba de todo',
    metodo: 'post',
    ruta: () => `/viajes/${viajeId}/cancelar-operador`,
    sesion: () => operador,
    campo: '',
    armar: (extra) => `{"motivo":"Lo pidió por teléfono","aPedidoDe":"pasajero"${coma(extra)}}`,
    sinEfecto: async () => expect((await contexto.deps.viajes.buscarPorId(viajeId))?.estado).toBe('solicitado'),
  },
];

function enviar(caso: Caso, cuerpo: string) {
  const sesion = caso.sesion();
  const pedido = request(contexto.app)[caso.metodo](caso.ruta()).set('Content-Type', 'application/json');
  if (sesion) pedido.set('Authorization', `Bearer ${sesion.token}`);
  // Las rutas que lo piden: con clave de idempotencia, para que no falle por eso.
  if (caso.ruta() === '/viajes') pedido.set('Idempotency-Key', `clave-${Math.random().toString(36).slice(2)}`);
  return pedido.send(cuerpo);
}

describe('prototype pollution en el cuerpo', () => {
  it('las dos cargas son claves propias de CARGAS (si no, la mitad de los casos no correría)', () => {
    expect(Object.keys(CARGAS)).toEqual(['__proto__', 'constructor.prototype']);
  });

  // Que cada caso sea válido sin la carga: si no, el 400 podría ser por otra cosa.
  it.each(CASOS)('sin carga, $descripcion es un pedido válido', async (caso) => {
    const respuesta = await enviar(caso, caso.armar(''));

    expect(respuesta.status, JSON.stringify(respuesta.body)).toBeLessThan(400);
  });

  describe.each(Object.entries(CARGAS))('con %s', (nombre, carga) => {
    it.each(CASOS)('$descripcion: 400, sin efecto y sin contaminar Object.prototype', async (caso) => {
      const respuesta = await enviar(caso, caso.armar(carga));

      expect(respuesta.status).toBe(400);
      expect(respuesta.body.error.codigo).toBe('datos_invalidos');
      // El esquema dice dónde está la clave que sobra y cuál es.
      expect(respuesta.body.error.detalles).toEqual([
        { campo: caso.campo, mensaje: expect.stringContaining(nombre.split('.')[0]!) },
      ]);
      await caso.sinEfecto?.();
    });
  });

  it.each(CASOS)('$descripcion: una clave cualquiera no declarada falla igual (no es una lista negra)', async (caso) => {
    const respuesta = await enviar(caso, caso.armar(NO_DECLARADA));

    expect(respuesta.status).toBe(400);
    expect(respuesta.body.error.detalles).toEqual([{ campo: caso.campo, mensaje: expect.stringContaining('cualquierCosa') }]);
  });

  it('"__proto__" como valor de un campo de texto no tiene nada de especial', async () => {
    const respuesta = await request(contexto.app)
      .post('/auth/registro')
      .send({ rol: 'pasajero', email: 'proto@yendo.test', nombre: '__proto__', contrasena: 'una-contrasena-larga' });

    expect(respuesta.status).toBe(201);
    expect(respuesta.body).toMatchObject({ nombre: '__proto__', rol: 'pasajero' });
  });

  it('con las dos cargas juntas y anidadas en varios niveles, tampoco', async () => {
    const cuerpo =
      `{"origen":{"lat":${ORIGEN_DE_PRUEBA.lat},"lng":${ORIGEN_DE_PRUEBA.lng},${CARGAS['__proto__']}},` +
      `"destino":{"lat":${DESTINO_DE_PRUEBA.lat},"lng":${DESTINO_DE_PRUEBA.lng},${CARGAS['constructor.prototype']}},` +
      `${CARGAS['__proto__']},${CARGAS['constructor.prototype']}}`;

    const respuesta = await request(contexto.app)
      .post('/viajes/estimar')
      .set('Authorization', `Bearer ${pasajero.token}`)
      .set('Content-Type', 'application/json')
      .send(cuerpo);

    expect(respuesta.status).toBe(400);
    expect(respuesta.body.error.detalles.map((d: { campo: string }) => d.campo).sort()).toEqual(['', 'destino', 'origen']);
  });
});

describe('prototype pollution en la consulta', () => {
  const cercanos = `lat=${ORIGEN_DE_PRUEBA.lat}&lng=${ORIGEN_DE_PRUEBA.lng}`;

  it.each([
    ['/usuarios/yo?__proto__[rol]=admin', () => pasajero],
    ['/usuarios/yo?__proto__=admin', () => pasajero],
    ['/usuarios/yo?constructor[prototype][rol]=admin', () => pasajero],
    [`/choferes/cercanos?${cercanos}&__proto__[rol]=admin`, () => operador],
    [`/choferes/cercanos?${cercanos}&constructor[prototype][rol]=admin`, () => operador],
  ])('GET %s: 400 y Object.prototype intacto', async (ruta, sesion) => {
    const respuesta = await request(contexto.app).get(ruta).set('Authorization', `Bearer ${sesion().token}`);

    expect(respuesta.status).toBe(400);
    expect(respuesta.body.error.codigo).toBe('datos_invalidos');
  });

  it('el pasajero sigue siendo pasajero después de probar todas las cargas', async () => {
    for (const ruta of ['/usuarios/yo?__proto__[rol]=admin', '/usuarios/yo?constructor[prototype][rol]=admin']) {
      await request(contexto.app).get(ruta).set('Authorization', `Bearer ${pasajero.token}`);
    }

    const yo = await request(contexto.app).get('/usuarios/yo').set('Authorization', `Bearer ${pasajero.token}`);
    expect(yo.body.rol).toBe('pasajero');
    // Y un pasajero sigue sin poder hacer cosas de admin.
    const habilitar = await request(contexto.app)
      .post(`/choferes/${chofer.usuario.id}/habilitar`)
      .set('Authorization', `Bearer ${pasajero.token}`);
    expect(habilitar.status).toBe(403);
  });
});

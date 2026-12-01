import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { crearApp } from '../../src/app.js';
import { appDePrueba } from '../ayudantes/http.js';
import { dependenciasDePrueba } from '../ayudantes/dependencias.js';
import { SIN_LIMITES } from '../ayudantes/limites.js';

// Validación de entrada (enunciado 4.5): toda entrada (cuerpo, parámetros de
// ruta, consulta y encabezados relevantes) se valida con un esquema, y los
// campos no declarados se rechazan en vez de ignorarse.

type Rol = 'pasajero' | 'chofer' | 'operador' | 'admin';

describe('parámetros de ruta', () => {
  // Una ruta de cada tipo, con el rol que pasa los permisos y el cuerpo que
  // acepta: así lo único que falla es el id.
  const RUTAS: [string, string, Rol, object][] = [
    ['GET', '/usuarios/NO-ES-UN-ID', 'pasajero', {}],
    ['GET', '/choferes/NO-ES-UN-ID', 'admin', {}],
    ['POST', '/choferes/NO-ES-UN-ID/habilitar', 'admin', {}],
    ['PUT', '/choferes/NO-ES-UN-ID/disponibilidad', 'chofer', { disponible: true }],
    ['GET', '/viajes/NO-ES-UN-ID', 'pasajero', {}],
    ['POST', '/viajes/NO-ES-UN-ID/aceptar', 'chofer', {}],
    ['POST', '/viajes/NO-ES-UN-ID/cancelar', 'pasajero', { motivo: 'cambié de idea' }],
  ];

  it.each(RUTAS)('%s %s con un id que no es un UUID responde 400', async (metodo, ruta, rol, cuerpo) => {
    const contexto = appDePrueba();
    const sesion = rol === 'chofer' ? await contexto.crearChofer({ listo: true }) : await contexto.crearUsuario(rol);
    const llamar = request(contexto.app)[metodo.toLowerCase() as 'get' | 'post' | 'put'];

    const respuesta = await llamar(ruta).set('Authorization', `Bearer ${sesion.token}`).send(cuerpo);

    expect(respuesta.status).toBe(400);
    expect(respuesta.body.error.codigo).toBe('datos_invalidos');
    expect(respuesta.body.error.detalles[0].campo).toBe('id');
  });

  it('un id con una inyección SQL tampoco llega a la base: se rechaza en el esquema', async () => {
    const contexto = appDePrueba();
    const admin = await contexto.crearUsuario('admin');

    const respuesta = await request(contexto.app)
      .get("/usuarios/1'%20OR%20'1'='1")
      .set('Authorization', `Bearer ${admin.token}`);

    expect(respuesta.status).toBe(400);
  });

  it('un UUID válido que no existe sigue dando 404', async () => {
    const contexto = appDePrueba();
    const admin = await contexto.crearUsuario('admin');

    const respuesta = await request(contexto.app)
      .get('/usuarios/8d0c6c1e-2b9a-4f43-9a51-6f7f3c1d2e4b')
      .set('Authorization', `Bearer ${admin.token}`);

    expect(respuesta.status).toBe(404);
  });
});

describe('parámetros de consulta (?clave=valor)', () => {
  it.each([
    ['GET', '/health?x=1'],
    ['GET', '/ready?debug=true'],
    ['POST', '/auth/login?admin=true'],
    ['POST', '/auth/registro?rol=admin'],
  ])('%s %s: una consulta que la ruta no declara responde 400', async (metodo, ruta) => {
    const { app } = appDePrueba();

    const respuesta = await request(app)[metodo.toLowerCase() as 'get' | 'post'](ruta).send({});

    expect(respuesta.status).toBe(400);
    expect(respuesta.body.error.codigo).toBe('datos_invalidos');
  });

  it('en las rutas autenticadas también se rechaza', async () => {
    const contexto = appDePrueba();
    const pasajero = await contexto.crearUsuario('pasajero');

    const respuesta = await request(contexto.app)
      .get('/usuarios/yo?rol=admin')
      .set('Authorization', `Bearer ${pasajero.token}`);

    expect(respuesta.status).toBe(400);
  });

  it('la ruta que sí declara una consulta rechaza las demás claves', async () => {
    const app = crearApp(dependenciasDePrueba(), { rutasDePrueba: true, limites: SIN_LIMITES });

    const bien = await request(app).get('/pruebas/lento?ms=1');
    const sobra = await request(app).get('/pruebas/lento?ms=1&otra=2');
    const repetida = await request(app).get('/pruebas/lento?ms=1&ms=2');

    expect(bien.status).toBe(200);
    expect(sobra.status).toBe(400);
    expect(repetida.status).toBe(400);
  });
});

describe('cuerpo del pedido', () => {
  it('un campo que no está declarado se rechaza, no se ignora', async () => {
    const { app } = appDePrueba();

    const respuesta = await request(app)
      .post('/auth/registro')
      .send({ email: 'ana@yendo.test', nombre: 'Ana', contrasena: 'clave-de-prueba', rol: 'pasajero', esAdmin: true });

    expect(respuesta.status).toBe(400);
    expect(respuesta.body.error.codigo).toBe('datos_invalidos');
  });

  it('un cuerpo que no es JSON (Content-Type distinto) responde 400', async () => {
    const { app } = appDePrueba();

    const respuesta = await request(app)
      .post('/auth/login')
      .set('Content-Type', 'text/plain')
      .send('email=ana@yendo.test&contrasena=clave');

    expect(respuesta.status).toBe(400);
    expect(respuesta.body.error.codigo).toBe('datos_invalidos');
  });

  it('un cuerpo que no es un objeto (una lista, un texto) responde 400', async () => {
    const { app } = appDePrueba();

    for (const cuerpo of ['[]', '"texto"', '123', 'null']) {
      const respuesta = await request(app).post('/auth/login').set('Content-Type', 'application/json').send(cuerpo);

      expect(respuesta.status, cuerpo).toBe(400);
    }
  });
});

describe('encabezados relevantes', () => {
  it('Authorization con un formato que no es Bearer responde 401', async () => {
    const { app } = appDePrueba();

    for (const valor of ['Bearer', 'Basic YW5hOmNsYXZl', 'token-suelto', 'Bearer  ']) {
      const respuesta = await request(app).get('/usuarios/yo').set('Authorization', valor);

      expect(respuesta.status, valor).toBe(401);
    }
  });

  it('un X-Request-Id que no es seguro se descarta y se genera uno propio', async () => {
    const { app } = appDePrueba();

    const respuesta = await request(app).get('/health').set('X-Request-Id', '<script>alert(1)</script>');

    expect(respuesta.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe('escalada de rol y prototype pollution en el registro', () => {
  const persona = { email: 'nuevo@yendo.test', nombre: 'Nuevo', contrasena: 'una-contrasena-larga' };

  it.each(['admin', 'operador'])('nadie se registra como %s por la API: 400', async (rol) => {
    const { app } = appDePrueba();

    const respuesta = await request(app).post('/auth/registro').send({ ...persona, rol });

    expect(respuesta.status).toBe(400);
  });

  it('un __proto__ en el cuerpo se rechaza y no le cambia el rol a nadie', async () => {
    const { app, deps } = appDePrueba();
    // Escrito como texto: un objeto literal con __proto__ cambiaría su prototipo
    // en vez de mandar el campo.
    const cuerpo = `{"email":"nuevo@yendo.test","nombre":"Nuevo","contrasena":"una-contrasena-larga","rol":"pasajero","__proto__":{"rol":"admin"}}`;

    const respuesta = await request(app).post('/auth/registro').set('Content-Type', 'application/json').send(cuerpo);

    expect(respuesta.status).toBe(400);
    expect(await deps.usuarios.buscarPorEmail('nuevo@yendo.test')).toBeNull();
    expect(({} as { rol?: string }).rol).toBeUndefined();
  });

  it('un campo rol de más en un registro de pasajero no lo hace admin', async () => {
    const { app } = appDePrueba();

    const respuesta = await request(app)
      .post('/auth/registro')
      .send({ ...persona, rol: 'pasajero', esAdmin: true });

    expect(respuesta.status).toBe(400);
  });
});

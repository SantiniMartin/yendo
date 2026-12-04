import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { crearApp } from '../../src/app.js';
import { dependenciasDePrueba } from '../ayudantes/dependencias.js';
import { SIN_LIMITES } from '../ayudantes/limites.js';

// Encabezados de seguridad y CORS (enunciado 4.5): configurados con helmet, y
// CORS restringido a orígenes concretos, no abierto a todos.

const PERMITIDO = 'http://localhost:5173';
const AJENO = 'http://sitio-malicioso.example';

function appCon(origenesCors?: string[]) {
  return crearApp(dependenciasDePrueba(), { limites: SIN_LIMITES, origenesCors });
}

describe('encabezados de seguridad (helmet)', () => {
  it('las respuestas traen los encabezados que le piden al navegador cuidarse', async () => {
    const respuesta = await request(appCon()).get('/health');

    expect(respuesta.headers['x-content-type-options']).toBe('nosniff');
    expect(respuesta.headers['x-frame-options']).toBe('DENY');
    expect(respuesta.headers['strict-transport-security']).toContain('max-age=');
    expect(respuesta.headers['referrer-policy']).toBeDefined();
    expect(respuesta.headers['cross-origin-resource-policy']).toBeDefined();
  });

  it('la CSP de la API no deja cargar ni ejecutar nada: solo devuelve JSON', async () => {
    const respuesta = await request(appCon()).get('/health');
    const csp = respuesta.headers['content-security-policy'] as string;

    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("base-uri 'none'");
    expect(csp).toContain("form-action 'none'");
    // Ninguna fuente permitida, ni siquiera el propio origen.
    expect(csp).not.toContain("'self'");
    expect(csp).not.toContain('unsafe-inline');
  });

  it('la CSP también sale en los errores', async () => {
    const respuesta = await request(appCon()).get('/ruta-que-no-existe');

    expect(respuesta.headers['content-security-policy']).toContain("default-src 'none'");
  });

  it('no avisa que usa Express (sin X-Powered-By)', async () => {
    const respuesta = await request(appCon()).get('/health');

    expect(respuesta.headers['x-powered-by']).toBeUndefined();
  });

  it('también salen en las respuestas de error', async () => {
    const noExiste = await request(appCon()).get('/ruta-que-no-existe');
    const invalido = await request(appCon()).post('/auth/login').send({});

    for (const respuesta of [noExiste, invalido]) {
      expect(respuesta.headers['x-content-type-options']).toBe('nosniff');
      expect(respuesta.headers['x-powered-by']).toBeUndefined();
    }
  });
});

describe('CORS', () => {
  it('un origen de la lista puede llamar a la API', async () => {
    const respuesta = await request(appCon([PERMITIDO])).get('/health').set('Origin', PERMITIDO);

    expect(respuesta.headers['access-control-allow-origin']).toBe(PERMITIDO);
    expect(respuesta.headers['vary']).toContain('Origin');
  });

  it('un origen que no está en la lista no recibe permiso', async () => {
    const respuesta = await request(appCon([PERMITIDO])).get('/health').set('Origin', AJENO);

    expect(respuesta.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('sin lista de orígenes, ninguna página de otro origen tiene permiso', async () => {
    const respuesta = await request(appCon()).get('/health').set('Origin', PERMITIDO);

    expect(respuesta.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('nunca se abre a todos (*), ni con un origen cualquiera', async () => {
    for (const app of [appCon(), appCon([PERMITIDO])]) {
      for (const origen of [PERMITIDO, AJENO, 'null']) {
        const respuesta = await request(app).get('/health').set('Origin', origen);

        expect(respuesta.headers['access-control-allow-origin']).not.toBe('*');
      }
    }
  });

  it('no permite credenciales (cookies): la sesión va en el encabezado Authorization', async () => {
    const respuesta = await request(appCon([PERMITIDO])).get('/health').set('Origin', PERMITIDO);

    expect(respuesta.headers['access-control-allow-credentials']).toBeUndefined();
  });

  it('el chequeo previo (preflight) de un origen permitido acepta Authorization e Idempotency-Key', async () => {
    const respuesta = await request(appCon([PERMITIDO]))
      .options('/viajes')
      .set('Origin', PERMITIDO)
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'authorization,idempotency-key,content-type');

    expect(respuesta.status).toBe(204);
    expect(respuesta.headers['access-control-allow-origin']).toBe(PERMITIDO);
    const permitidos = respuesta.headers['access-control-allow-headers']!.toLowerCase();
    for (const encabezado of ['authorization', 'idempotency-key', 'content-type']) {
      expect(permitidos).toContain(encabezado);
    }
    expect(respuesta.headers['access-control-max-age']).toBe('600');
  });

  it('el chequeo previo de un origen ajeno no recibe permiso', async () => {
    const respuesta = await request(appCon([PERMITIDO]))
      .options('/viajes')
      .set('Origin', AJENO)
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'authorization');

    expect(respuesta.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('el navegador puede leer el requestId de la respuesta', async () => {
    const respuesta = await request(appCon([PERMITIDO])).get('/health').set('Origin', PERMITIDO);

    expect(respuesta.headers['access-control-expose-headers']).toContain('X-Request-Id');
  });
});

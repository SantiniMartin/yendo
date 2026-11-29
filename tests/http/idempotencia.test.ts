import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import type { Distancias } from '../../src/dominio/puertos/distancias.js';
import { PLAZO_EN_PROCESO_MS } from '../../src/dominio/puertos/idempotencia.js';
import { appDePrueba, type Sesion } from '../ayudantes/http.js';
import { DESTINO_DE_PRUEBA, ORIGEN_DE_PRUEBA } from '../ayudantes/viajes.js';

const PEDIDO = { origen: ORIGEN_DE_PRUEBA, destino: DESTINO_DE_PRUEBA };

// Un pasajero y una función para pedirle un viaje con la clave que se quiera.
// `crear` espía el repositorio: cuenta cuántas veces se creó un viaje de verdad.
async function conPasajero() {
  const contexto = appDePrueba();
  const pasajero = await contexto.crearUsuario('pasajero');
  const crear = vi.spyOn(contexto.deps.viajes, 'crear');
  const pedir = (clave: string | undefined, cuerpo: unknown = PEDIDO, sesion: Sesion = pasajero) => {
    const pedido = request(contexto.app).post('/viajes').set('Authorization', `Bearer ${sesion.token}`);
    if (clave !== undefined) pedido.set('Idempotency-Key', clave);
    return pedido.send(cuerpo as object);
  };
  return { ...contexto, pasajero, crear, pedir };
}

describe('Idempotency-Key en POST /viajes', () => {
  // La demostración que pide el enunciado (3.2): la misma petición dos veces y
  // el efecto ocurre una sola vez.
  it('la misma petición dos veces crea un solo viaje y devuelve la misma respuesta', async () => {
    const { crear, pedir } = await conPasajero();
    const clave = randomUUID();

    const primera = await pedir(clave);
    const segunda = await pedir(clave);

    expect(primera.status).toBe(201);
    expect(segunda.status).toBe(201);
    expect(segunda.body).toEqual(primera.body);
    expect(crear).toHaveBeenCalledTimes(1);
  });

  it('la repetición se avisa con el encabezado Idempotent-Replayed; la primera vez, no', async () => {
    const { pedir } = await conPasajero();
    const clave = randomUUID();

    const primera = await pedir(clave);
    const segunda = await pedir(clave);

    expect(primera.headers['idempotent-replayed']).toBeUndefined();
    expect(segunda.headers['idempotent-replayed']).toBe('true');
  });

  it('con claves distintas se crean viajes distintos', async () => {
    const { crear, pedir } = await conPasajero();

    const primero = await pedir(randomUUID());
    const segundo = await pedir(randomUUID());

    expect(primero.body.id).not.toBe(segundo.body.id);
    expect(crear).toHaveBeenCalledTimes(2);
  });

  it('el viaje de la repetición existe una sola vez y se puede ver', async () => {
    const { app, pasajero, pedir } = await conPasajero();
    const clave = randomUUID();

    const primera = await pedir(clave);
    const segunda = await pedir(clave);
    const visto = await request(app).get(`/viajes/${segunda.body.id}`).set('Authorization', `Bearer ${pasajero.token}`);

    expect(segunda.body.id).toBe(primera.body.id);
    expect(visto.status).toBe(200);
  });

  describe('el encabezado', () => {
    it('sin Idempotency-Key responde 400', async () => {
      const { crear, pedir } = await conPasajero();

      const respuesta = await pedir(undefined);

      expect(respuesta.status).toBe(400);
      expect(respuesta.body.error.codigo).toBe('idempotency_key_requerida');
      expect(crear).not.toHaveBeenCalled();
    });

    it('una clave de formato inválido responde 400', async () => {
      const { crear, pedir } = await conPasajero();
      const invalidas = ['corta', 'con espacios en el medio', 'a'.repeat(129), '<script>alert(1)</script>', 'una/barra/x'];

      for (const clave of invalidas) {
        const respuesta = await pedir(clave);

        expect(respuesta.status, clave).toBe(400);
        expect(respuesta.body.error.codigo, clave).toBe('idempotency_key_invalida');
      }
      expect(crear).not.toHaveBeenCalled();
    });
  });

  describe('reutilizar una clave', () => {
    it('con otro pedido responde 422 y no crea nada más', async () => {
      const { crear, pedir } = await conPasajero();
      const clave = randomUUID();
      await pedir(clave);

      const otro = await pedir(clave, { origen: ORIGEN_DE_PRUEBA, destino: { lat: -34.62, lng: -58.45 } });

      expect(otro.status).toBe(422);
      expect(otro.body.error.codigo).toBe('idempotency_key_reutilizada');
      expect(crear).toHaveBeenCalledTimes(1);
    });

    it('la clave es de cada usuario: dos pasajeros con la misma clave crean cada uno su viaje', async () => {
      const { crearUsuario, crear, pedir, pasajero } = await conPasajero();
      const otro = await crearUsuario('pasajero');
      const clave = randomUUID();

      const delPrimero = await pedir(clave, PEDIDO, pasajero);
      const delOtro = await pedir(clave, PEDIDO, otro);

      expect(delOtro.status).toBe(201);
      expect(delOtro.headers['idempotent-replayed']).toBeUndefined();
      expect(delOtro.body.id).not.toBe(delPrimero.body.id);
      expect(delOtro.body.pasajeroId).toBe(otro.usuario.id);
      expect(crear).toHaveBeenCalledTimes(2);
    });
  });

  describe('cuando la operación falla', () => {
    it('un pedido inválido no gasta la clave: se corrige y se reintenta con la misma', async () => {
      const { crear, pedir } = await conPasajero();
      const clave = randomUUID();

      const invalido = await pedir(clave, { origen: { lat: 999, lng: 0 }, destino: DESTINO_DE_PRUEBA });
      const corregido = await pedir(clave, PEDIDO);

      expect(invalido.status).toBe(400);
      expect(corregido.status).toBe(201);
      expect(crear).toHaveBeenCalledTimes(1);
    });

    it('un error del servidor no gasta la clave: al reintentar se ejecuta de nuevo', async () => {
      const { deps, pedir, crear } = await conPasajero();
      const clave = randomUUID();
      const roto: Distancias = {
        entre: vi.fn().mockRejectedValueOnce(new Error('el servicio de mapas no responde')),
      };
      const real = deps.distancias;

      deps.distancias = roto;
      const fallo = await pedir(clave);
      deps.distancias = real;
      const reintento = await pedir(clave);

      expect(fallo.status).toBe(500);
      expect(reintento.status).toBe(201);
      expect(crear).toHaveBeenCalledTimes(1);
    });

    it('solo se guardan las respuestas exitosas: un 403 no se repite', async () => {
      const { crearChofer, pedir } = await conPasajero();
      const chofer = await crearChofer({ listo: true });
      const clave = randomUUID();

      const primera = await pedir(clave, PEDIDO, chofer);
      const segunda = await pedir(clave, PEDIDO, chofer);

      expect(primera.status).toBe(403);
      expect(segunda.status).toBe(403);
      expect(segunda.headers['idempotent-replayed']).toBeUndefined();
    });
  });

  describe('pedidos simultáneos con la misma clave', () => {
    it('solo uno ejecuta: los demás reciben 409 mientras tanto o la misma respuesta después', async () => {
      const { deps, crear, pedir } = await conPasajero();
      // La estimación tarda un poco: así los demás pedidos llegan con el primero
      // todavía en ejecución.
      const lenta = deps.distancias;
      deps.distancias = {
        entre: async (origen, destino) => {
          await new Promise((resolver) => setTimeout(resolver, 50));
          return lenta.entre(origen, destino);
        },
      };
      const clave = randomUUID();

      const respuestas = await Promise.all(Array.from({ length: 50 }, () => pedir(clave)));

      // Lo que importa: se creó un solo viaje.
      expect(crear).toHaveBeenCalledTimes(1);
      const estados = new Set(respuestas.map((r) => r.status));
      expect([...estados].every((estado) => estado === 201 || estado === 409)).toBe(true);
      expect(respuestas.filter((r) => r.status === 201 && r.headers['idempotent-replayed'] === undefined)).toHaveLength(
        1,
      );
      const ids = new Set(respuestas.filter((r) => r.status === 201).map((r) => r.body.id));
      expect(ids.size).toBe(1);
      for (const respuesta of respuestas.filter((r) => r.status === 409)) {
        expect(respuesta.body.error.codigo).toBe('pedido_en_proceso');
      }
    });
  });

  // El caso que ninguna clave puede evitar del todo: el viaje se creó, pero el
  // servidor se cayó antes de guardar la respuesta. La clave queda "en proceso".
  // Mientras no pase el plazo se rechaza (409); pasado el plazo se supone que
  // quien la tenía murió y se retoma, y ahí el viaje se crea de nuevo. Es la
  // limitación conocida: para evitarla del todo, el viaje y la clave tendrían
  // que guardarse en la misma transacción (ver README, sección Idempotencia).
  it('si el servidor se cae antes de guardar la respuesta, la clave se retoma pasado el plazo', async () => {
    const { deps, crear, pedir } = await conPasajero();
    const clave = randomUUID();
    vi.spyOn(deps.idempotencia, 'completar').mockRejectedValueOnce(new Error('se cayó el servidor'));

    const caido = await pedir(clave);
    const pronto = await pedir(clave);
    deps.reloj.adelantar(PLAZO_EN_PROCESO_MS);
    const retomado = await pedir(clave);

    expect(caido.status).toBe(500);
    expect(pronto.status).toBe(409);
    expect(pronto.body.error.codigo).toBe('pedido_en_proceso');
    expect(retomado.status).toBe(201);
    expect(crear).toHaveBeenCalledTimes(2);
  });
});

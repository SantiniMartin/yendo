import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Viaje } from '../../src/dominio/viaje.js';
import { appDePrueba, type Sesion } from '../ayudantes/http.js';

// Historial del pasajero y del chofer, y panel del operador (#27).

describe('historial y panel del operador', () => {
  let contexto: ReturnType<typeof appDePrueba>;
  let pasajero: Sesion;
  let otroPasajero: Sesion;
  let chofer: Sesion;
  let operador: Sesion;
  let viaje: Viaje;

  beforeEach(async () => {
    contexto = appDePrueba();
    pasajero = await contexto.crearUsuario('pasajero');
    otroPasajero = await contexto.crearUsuario('pasajero');
    chofer = await contexto.crearChofer({ listo: true });
    operador = await contexto.crearUsuario('operador');
    viaje = await contexto.crearViaje(pasajero);
  });

  const get = (ruta: string, sesion: Sesion) =>
    request(contexto.app).get(ruta).set('Authorization', `Bearer ${sesion.token}`);
  const post = (ruta: string, sesion: Sesion, cuerpo?: object) =>
    request(contexto.app).post(ruta).set('Authorization', `Bearer ${sesion.token}`).send(cuerpo);
  const ids = (respuesta: request.Response) => respuesta.body.viajes.map((v: { id: string }) => v.id);

  describe('GET /viajes/mios', () => {
    it('el pasajero ve los viajes que pidió, y no los de otro', async () => {
      const ajeno = await contexto.crearViaje(otroPasajero);

      const respuesta = await get('/viajes/mios', pasajero);

      expect(respuesta.status).toBe(200);
      expect(ids(respuesta)).toEqual([viaje.id]);
      expect(ids(await get('/viajes/mios', otroPasajero))).toEqual([ajeno.id]);
    });

    it('el chofer ve los viajes que llevó', async () => {
      expect(ids(await get('/viajes/mios', chofer))).toEqual([]);

      await post(`/viajes/${viaje.id}/aceptar`, chofer);

      expect(ids(await get('/viajes/mios', chofer))).toEqual([viaje.id]);
    });

    it('un operador no tiene historial propio: 403', async () => {
      expect((await get('/viajes/mios', operador)).status).toBe(403);
    });
  });

  describe('GET /viajes/solicitados', () => {
    it('el chofer ve los que esperan chofer; los aceptados ya no', async () => {
      const otro = await contexto.crearViaje(otroPasajero);
      await post(`/viajes/${otro.id}/aceptar`, chofer);

      const respuesta = await get('/viajes/solicitados', chofer);

      expect(respuesta.status).toBe(200);
      expect(ids(respuesta)).toEqual([viaje.id]);
    });

    it('un pasajero no los ve: 403', async () => {
      expect((await get('/viajes/solicitados', pasajero)).status).toBe(403);
    });
  });

  describe('GET /viajes/activos', () => {
    it('el operador ve los viajes que no terminaron', async () => {
      const cancelado = await contexto.crearViaje(otroPasajero);
      await post(`/viajes/${cancelado.id}/cancelar`, otroPasajero, { motivo: 'Ya no' });

      const respuesta = await get('/viajes/activos', operador);

      expect(respuesta.status).toBe(200);
      expect(ids(respuesta)).toEqual([viaje.id]);
    });

    it('un pasajero o un chofer no ven el panel: 403', async () => {
      expect((await get('/viajes/activos', pasajero)).status).toBe(403);
      expect((await get('/viajes/activos', chofer)).status).toBe(403);
    });
  });

  describe('GET /viajes/recientes', () => {
    it('el operador ve los últimos viajes de todos, también los terminados', async () => {
      const cancelado = await contexto.crearViaje(otroPasajero);
      await post(`/viajes/${cancelado.id}/cancelar`, otroPasajero, { motivo: 'Ya no' });

      const respuesta = await get('/viajes/recientes', operador);

      expect(respuesta.status).toBe(200);
      expect(ids(respuesta)).toEqual([cancelado.id, viaje.id]);
    });

    it('un pasajero o un chofer no lo ven: 403', async () => {
      expect((await get('/viajes/recientes', pasajero)).status).toBe(403);
      expect((await get('/viajes/recientes', chofer)).status).toBe(403);
    });
  });

  describe('POST /viajes/:id/cancelar-operador', () => {
    it('cancela a pedido del chofer, con motivo, aunque el viaje esté en curso', async () => {
      for (const paso of ['aceptar', 'en-camino', 'iniciar']) await post(`/viajes/${viaje.id}/${paso}`, chofer);

      const respuesta = await post(`/viajes/${viaje.id}/cancelar-operador`, operador, {
        motivo: 'El auto se rompió',
        aPedidoDe: 'chofer',
      });

      expect(respuesta.status).toBe(200);
      expect(respuesta.body.estado).toBe('cancelado_por_chofer');
      expect(respuesta.body.historial.at(-1)).toMatchObject({ actor: 'operador', motivo: 'El auto se rompió' });
    });

    it('sin motivo o sin a pedido de quién: 400', async () => {
      expect((await post(`/viajes/${viaje.id}/cancelar-operador`, operador, { aPedidoDe: 'pasajero' })).status).toBe(400);
      expect((await post(`/viajes/${viaje.id}/cancelar-operador`, operador, { motivo: 'x' })).status).toBe(400);
    });

    it('un viaje ya terminado: 409', async () => {
      await post(`/viajes/${viaje.id}/cancelar`, pasajero, { motivo: 'Ya no' });

      const respuesta = await post(`/viajes/${viaje.id}/cancelar-operador`, operador, {
        motivo: 'Otra vez',
        aPedidoDe: 'pasajero',
      });

      expect(respuesta.status).toBe(409);
    });

    it('un pasajero no puede usarla: 403', async () => {
      expect(
        (await post(`/viajes/${viaje.id}/cancelar-operador`, pasajero, { motivo: 'x', aPedidoDe: 'chofer' })).status,
      ).toBe(403);
    });
  });
});

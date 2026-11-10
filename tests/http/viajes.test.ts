import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Viaje } from '../../src/dominio/viaje.js';
import { appDePrueba, sinRequestId, type Sesion } from '../ayudantes/http.js';

// Disponibilidad, aceptación y cancelación por HTTP (#16), y el test de
// viaje ajeno por rol que faltaba de #13.

describe('viajes por HTTP', () => {
  let contexto: ReturnType<typeof appDePrueba>;
  let pasajero: Sesion;
  let otroPasajero: Sesion;
  let chofer: Sesion;
  let otroChofer: Sesion;
  let operador: Sesion;
  let admin: Sesion;
  let viaje: Viaje;

  beforeEach(async () => {
    contexto = appDePrueba();
    pasajero = await contexto.crearUsuario('pasajero');
    otroPasajero = await contexto.crearUsuario('pasajero');
    chofer = await contexto.crearChofer({ listo: true });
    otroChofer = await contexto.crearChofer({ listo: true });
    operador = await contexto.crearUsuario('operador');
    admin = await contexto.crearUsuario('admin');
    viaje = await contexto.crearViaje(pasajero);
  });

  const conToken = (sesion: Sesion) => ({ Authorization: `Bearer ${sesion.token}` });
  const get = (ruta: string, sesion: Sesion) => request(contexto.app).get(ruta).set(conToken(sesion));
  const post = (ruta: string, sesion: Sesion, cuerpo?: object) =>
    request(contexto.app).post(ruta).set(conToken(sesion)).send(cuerpo);
  const put = (ruta: string, sesion: Sesion, cuerpo: object) =>
    request(contexto.app).put(ruta).set(conToken(sesion)).send(cuerpo);
  const aceptar = (sesion: Sesion) => post(`/viajes/${viaje.id}/aceptar`, sesion);

  describe('GET /viajes/:id (autorización por recurso, #13)', () => {
    it('el pasajero ve su viaje', async () => {
      const respuesta = await get(`/viajes/${viaje.id}`, pasajero);

      expect(respuesta.status).toBe(200);
      expect(respuesta.body).toMatchObject({ id: viaje.id, estado: 'solicitado', choferId: null });
    });

    it('otro pasajero no lo ve cambiando el id: 404, igual que uno inexistente', async () => {
      const ajeno = await get(`/viajes/${viaje.id}`, otroPasajero);
      const inexistente = await get('/viajes/8d0c6c1e-2b9a-4f43-9a51-6f7f3c1d2e4b', otroPasajero);

      expect(ajeno.status).toBe(404);
      expect(sinRequestId(ajeno.body)).toEqual(sinRequestId(inexistente.body));
    });

    it('un chofer no lo ve hasta que lo acepta; otro chofer nunca', async () => {
      expect((await get(`/viajes/${viaje.id}`, chofer)).status).toBe(404);

      await aceptar(chofer);

      expect((await get(`/viajes/${viaje.id}`, chofer)).status).toBe(200);
      expect((await get(`/viajes/${viaje.id}`, otroChofer)).status).toBe(404);
    });

    it('operador y admin lo ven', async () => {
      expect((await get(`/viajes/${viaje.id}`, operador)).status).toBe(200);
      expect((await get(`/viajes/${viaje.id}`, admin)).status).toBe(200);
    });
  });

  describe('PUT /choferes/:id/disponibilidad', () => {
    it('el chofer cambia su propia disponibilidad', async () => {
      const respuesta = await put(`/choferes/${chofer.usuario.id}/disponibilidad`, chofer, { disponible: false });

      expect(respuesta.status).toBe(200);
      expect(respuesta.body.disponible).toBe(false);
    });

    it('un chofer sin habilitar no se puede poner disponible: 403', async () => {
      const nuevo = await contexto.crearChofer();

      const respuesta = await put(`/choferes/${nuevo.usuario.id}/disponibilidad`, nuevo, { disponible: true });

      expect(respuesta.status).toBe(403);
      expect(respuesta.body.error.codigo).toBe('chofer_no_habilitado');
    });

    it('otro chofer o un pasajero reciben 404; operador y admin, 403', async () => {
      const ruta = `/choferes/${chofer.usuario.id}/disponibilidad`;

      expect((await put(ruta, otroChofer, { disponible: false })).status).toBe(404);
      expect((await put(ruta, pasajero, { disponible: false })).status).toBe(404);
      expect((await put(ruta, operador, { disponible: false })).status).toBe(403);
      expect((await put(ruta, admin, { disponible: false })).status).toBe(403);
    });

    it('rechaza un cuerpo que no es { disponible: boolean }', async () => {
      const ruta = `/choferes/${chofer.usuario.id}/disponibilidad`;

      expect((await put(ruta, chofer, { disponible: 'si' })).status).toBe(400);
      expect((await put(ruta, chofer, { disponible: true, habilitado: true })).status).toBe(400);
    });
  });

  describe('POST /viajes/:id/aceptar', () => {
    it('el chofer acepta y el viaje queda asignado a él', async () => {
      const respuesta = await aceptar(chofer);

      expect(respuesta.status).toBe(200);
      expect(respuesta.body).toMatchObject({ estado: 'asignado', choferId: chofer.usuario.id });
      expect(respuesta.body.historial).toEqual([
        { desde: 'solicitado', hacia: 'asignado', actor: 'chofer', fecha: '2026-11-06T12:00:00.000Z', motivo: null },
      ]);
    });

    it('el segundo chofer recibe 409 viaje_no_disponible', async () => {
      await aceptar(chofer);

      const respuesta = await aceptar(otroChofer);

      expect(respuesta.status).toBe(409);
      expect(respuesta.body.error.codigo).toBe('viaje_no_disponible');
    });

    it('dos aceptaciones simultáneas: una 200 y otra 409', async () => {
      const respuestas = await Promise.all([aceptar(chofer), aceptar(otroChofer)]);

      expect(respuestas.map((r) => r.status).sort()).toEqual([200, 409]);
    });

    it('un chofer con un viaje activo recibe 409 chofer_no_disponible', async () => {
      const otroViaje = await contexto.crearViaje(otroPasajero);
      await aceptar(chofer);

      const respuesta = await post(`/viajes/${otroViaje.id}/aceptar`, chofer);

      expect(respuesta.status).toBe(409);
      expect(respuesta.body.error.codigo).toBe('chofer_no_disponible');
    });

    it('un chofer no disponible recibe 409', async () => {
      await put(`/choferes/${chofer.usuario.id}/disponibilidad`, chofer, { disponible: false });

      expect((await aceptar(chofer)).status).toBe(409);
    });

    it('un chofer sin habilitar recibe 403', async () => {
      const nuevo = await contexto.crearChofer();

      expect((await aceptar(nuevo)).status).toBe(403);
    });

    it.each(['pasajero', 'operador', 'admin'] as const)('un %s no puede aceptar: 403', async (rol) => {
      const sesiones = { pasajero: () => pasajero, operador: () => operador, admin: () => admin };

      expect((await aceptar(sesiones[rol]())).status).toBe(403);
    });

    it('un viaje que no existe da 404', async () => {
      expect((await post('/viajes/8d0c6c1e-2b9a-4f43-9a51-6f7f3c1d2e4b/aceptar', chofer)).status).toBe(404);
    });
  });

  describe('POST /viajes/:id/cancelar', () => {
    const cancelar = (sesion: Sesion, cuerpo: object = { motivo: 'Ya no lo necesito' }) =>
      post(`/viajes/${viaje.id}/cancelar`, sesion, cuerpo);

    it('el pasajero cancela su viaje solicitado', async () => {
      const respuesta = await cancelar(pasajero);

      expect(respuesta.status).toBe(200);
      expect(respuesta.body.estado).toBe('cancelado_por_pasajero');
      expect(respuesta.body.historial[0].motivo).toBe('Ya no lo necesito');
    });

    it('después de cancelado, ningún chofer lo puede aceptar', async () => {
      await cancelar(pasajero);

      expect((await aceptar(chofer)).status).toBe(409);
    });

    it('si lo cancela ya asignado, el chofer queda libre para otro viaje', async () => {
      const otroViaje = await contexto.crearViaje(otroPasajero);
      await aceptar(chofer);

      await cancelar(pasajero);

      expect((await post(`/viajes/${otroViaje.id}/aceptar`, chofer)).status).toBe(200);
    });

    it('cancelar y aceptar a la vez termina en uno de los dos resultados definidos', async () => {
      const [cancelacion, aceptacion] = await Promise.all([cancelar(pasajero), aceptar(chofer)]);

      expect(cancelacion.status).toBe(200);
      const final = (await get(`/viajes/${viaje.id}`, pasajero)).body;
      expect(final.estado).toBe('cancelado_por_pasajero');
      if (aceptacion.status === 200) {
        // Aceptó primero: el viaje se canceló ya asignado.
        expect(final.historial.map((c: { hacia: string }) => c.hacia)).toEqual(['asignado', 'cancelado_por_pasajero']);
      } else {
        // Canceló primero: la aceptación llegó tarde.
        expect(aceptacion.status).toBe(409);
        expect(final.choferId).toBeNull();
      }
    });

    it('sin motivo responde 400', async () => {
      expect((await cancelar(pasajero, {})).status).toBe(400);
      expect((await cancelar(pasajero, { motivo: '   ' })).status).toBe(400);
    });

    it('otro pasajero no puede cancelarlo: 404', async () => {
      expect((await cancelar(otroPasajero)).status).toBe(404);
      expect((await get(`/viajes/${viaje.id}`, pasajero)).body.estado).toBe('solicitado');
    });

    it('cancelar dos veces responde 409', async () => {
      await cancelar(pasajero);

      const respuesta = await cancelar(pasajero);

      expect(respuesta.status).toBe(409);
      expect(respuesta.body.error.codigo).toBe('transicion_invalida');
    });

    it.each(['chofer', 'operador', 'admin'] as const)('un %s no cancela como pasajero: 403', async (rol) => {
      const sesiones = { chofer: () => chofer, operador: () => operador, admin: () => admin };

      expect((await cancelar(sesiones[rol]())).status).toBe(403);
    });
  });
});

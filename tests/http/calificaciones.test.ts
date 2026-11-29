import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Viaje } from '../../src/dominio/viaje.js';
import { appDePrueba, CONTRASENA, sinRequestId, type Sesion } from '../ayudantes/http.js';

// La calificación mutua por HTTP (variante F, #25).

describe('POST /viajes/:id/calificacion', () => {
  let contexto: ReturnType<typeof appDePrueba>;
  let pasajero: Sesion;
  let chofer: Sesion;
  let otroPasajero: Sesion;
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

  const post = (ruta: string, sesion: Sesion, cuerpo?: object) =>
    request(contexto.app).post(`/viajes/${viaje.id}/${ruta}`).set('Authorization', `Bearer ${sesion.token}`).send(cuerpo);
  const calificar = (sesion: Sesion, puntaje: unknown = 5) => post('calificacion', sesion, { puntaje });

  async function llevarHastaElFinal() {
    for (const paso of ['aceptar', 'en-camino', 'iniciar', 'finalizar']) {
      const respuesta = await post(paso, chofer);
      if (respuesta.status !== 200) throw new Error(`${paso} falló: ${JSON.stringify(respuesta.body)}`);
    }
  }

  describe('con el viaje finalizado', () => {
    beforeEach(llevarHastaElFinal);

    it('el pasajero califica al chofer: 201, sin los ids de quién califica a quién', async () => {
      const respuesta = await calificar(pasajero, 5);

      expect(respuesta.status).toBe(201);
      expect(respuesta.body).toEqual({
        viajeId: viaje.id,
        parte: 'pasajero',
        puntaje: 5,
        creadaEn: '2026-11-06T12:00:00.000Z',
      });
    });

    it('el chofer califica al pasajero', async () => {
      const respuesta = await calificar(chofer, 4);

      expect(respuesta.status).toBe(201);
      expect(respuesta.body.parte).toBe('chofer');
    });

    it('calificar dos veces: la segunda da 409 calificacion_duplicada', async () => {
      await calificar(pasajero, 5);

      const segunda = await calificar(pasajero, 1);

      expect(segunda.status).toBe(409);
      expect(segunda.body.error.codigo).toBe('calificacion_duplicada');
    });

    it('doble click: dos envíos a la vez, uno 201 y otro 409', async () => {
      const respuestas = await Promise.all([calificar(pasajero), calificar(pasajero)]);

      expect(respuestas.map((r) => r.status).sort()).toEqual([201, 409]);
    });

    it('pasado el plazo, 409 fuera_de_ventana', async () => {
      contexto.deps.reloj.adelantar(25 * 3_600_000);
      // El token dura una hora: pasadas 25, hay que volver a iniciar sesión.
      const login = await request(contexto.app)
        .post('/auth/login')
        .send({ email: pasajero.usuario.email, contrasena: CONTRASENA });

      const respuesta = await calificar({ ...pasajero, token: login.body.token });

      expect(respuesta.status).toBe(409);
      expect(respuesta.body.error.codigo).toBe('fuera_de_ventana');
    });

    it('otro pasajero no lo puede calificar: 404, igual que un viaje inexistente', async () => {
      const ajeno = await calificar(otroPasajero);
      const inexistente = await request(contexto.app)
        .post('/viajes/8d0c6c1e-2b9a-4f43-9a51-6f7f3c1d2e4b/calificacion')
        .set('Authorization', `Bearer ${otroPasajero.token}`)
        .send({ puntaje: 5 });

      expect(ajeno.status).toBe(404);
      expect(sinRequestId(ajeno.body)).toEqual(sinRequestId(inexistente.body));
    });

    it('un operador no califica: 403', async () => {
      expect((await calificar(operador)).status).toBe(403);
    });

    it.each([0, 6, 3.5, '5', null])('rechaza el puntaje %s: 400', async (puntaje) => {
      expect((await calificar(pasajero, puntaje)).status).toBe(400);
    });

    it('rechaza campos de más, como quién es el calificado', async () => {
      const respuesta = await post('calificacion', pasajero, { puntaje: 5, calificadoId: otroPasajero.usuario.id });

      expect(respuesta.status).toBe(400);
    });
  });

  it('un viaje que no se hizo no se califica: 409 viaje_no_calificable', async () => {
    await post('aceptar', chofer);

    const respuesta = await calificar(pasajero);

    expect(respuesta.status).toBe(409);
    expect(respuesta.body.error.codigo).toBe('viaje_no_calificable');
  });

  it('un viaje cancelado tampoco', async () => {
    await post('aceptar', chofer);
    await post('cancelar', pasajero, { motivo: 'Me demoré' });

    expect((await calificar(pasajero)).body.error.codigo).toBe('viaje_no_calificable');
  });
});

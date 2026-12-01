import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Viaje } from '../../src/dominio/viaje.js';
import { appDePrueba, type Sesion } from '../ayudantes/http.js';
import { DESTINO_DE_PRUEBA, ORIGEN_DE_PRUEBA } from '../ayudantes/viajes.js';

// La saga del cobro por HTTP (#27): el pasajero ve el estado del cobro en su
// viaje, no puede pedir otro si debe uno, y lo paga con POST /viajes/:id/pagar.

describe('cobro del viaje por HTTP', () => {
  let contexto: ReturnType<typeof appDePrueba>;
  let pasajero: Sesion;
  let chofer: Sesion;
  let viaje: Viaje;

  beforeEach(async () => {
    contexto = appDePrueba();
    pasajero = await contexto.crearUsuario('pasajero');
    chofer = await contexto.crearChofer({ listo: true });
    viaje = await contexto.crearViaje(pasajero);
  });

  const post = (ruta: string, sesion: Sesion, cuerpo?: object) =>
    request(contexto.app).post(ruta).set('Authorization', `Bearer ${sesion.token}`).send(cuerpo);
  const verViaje = (sesion: Sesion) =>
    request(contexto.app).get(`/viajes/${viaje.id}`).set('Authorization', `Bearer ${sesion.token}`);
  const pedirOtro = () =>
    post('/viajes', pasajero, { origen: ORIGEN_DE_PRUEBA, destino: DESTINO_DE_PRUEBA }).set(
      'Idempotency-Key',
      `otro-viaje-${Math.random().toString(36).slice(2)}`,
    );

  // Lleva el viaje hasta el final y deja que la saga corra (dos pasadas de la
  // outbox: cobrar, y después liquidar o avisar).
  async function finalizarYCobrar() {
    for (const paso of ['aceptar', 'en-camino', 'iniciar', 'finalizar']) await post(`/viajes/${viaje.id}/${paso}`, chofer);
    await contexto.deps.despachador.procesar();
    await contexto.deps.despachador.procesar();
  }

  it('antes de finalizar, el viaje no tiene cobro', async () => {
    expect((await verViaje(pasajero)).body.cobro).toBeNull();
  });

  it('al finalizar se cobra la tarifa final, y el pasajero y el chofer lo ven', async () => {
    await finalizarYCobrar();

    const comoPasajero = (await verViaje(pasajero)).body;
    expect(comoPasajero.cobro).toEqual({ estado: 'aprobado', montoCentavos: comoPasajero.tarifaFinal.tarifaCentavos });
    expect((await verViaje(chofer)).body.cobro.estado).toBe('aprobado');
  });

  describe('si el cobro se rechaza', () => {
    beforeEach(async () => {
      contexto.deps.pagos.rechazarProximo('Fondos insuficientes');
      await finalizarYCobrar();
    });

    it('el viaje lo muestra rechazado, sin el motivo (ese le llega al pasajero en su aviso)', async () => {
      expect((await verViaje(pasajero)).body.cobro).toEqual({ estado: 'rechazado', montoCentavos: expect.any(Number) });
    });

    it('el pasajero no puede pedir otro viaje: 409 pago_pendiente', async () => {
      const respuesta = await pedirOtro();

      expect(respuesta.status).toBe(409);
      expect(respuesta.body.error.codigo).toBe('pago_pendiente');
    });

    it('lo paga y vuelve a poder pedir viajes', async () => {
      const pago = await post(`/viajes/${viaje.id}/pagar`, pasajero);

      expect(pago.status).toBe(200);
      expect(pago.body).toEqual({ estado: 'aprobado', motivo: null });
      expect((await verViaje(pasajero)).body.cobro.estado).toBe('aprobado');
      expect((await pedirOtro()).status).toBe(201);
    });

    it('si el pago también se rechaza, responde el motivo y sigue debiendo', async () => {
      contexto.deps.pagos.rechazarProximo('Tarjeta vencida');

      const pago = await post(`/viajes/${viaje.id}/pagar`, pasajero);

      expect(pago.body).toEqual({ estado: 'rechazado', motivo: 'Tarjeta vencida' });
      expect((await pedirOtro()).status).toBe(409);
    });

    it('el reintento del pago con la misma clave no cobra dos veces', async () => {
      const pagar = () => post(`/viajes/${viaje.id}/pagar`, pasajero).set('Idempotency-Key', 'pagar-viaje-1234');

      const primero = await pagar();
      const reintento = await pagar();

      expect(reintento.status).toBe(200);
      expect(reintento.headers['idempotent-replayed']).toBe('true');
      expect(reintento.body).toEqual(primero.body);
      expect(contexto.deps.pagos.cobrados).toHaveLength(1);
    });

    it('el chofer no puede pagar por el pasajero: 403', async () => {
      expect((await post(`/viajes/${viaje.id}/pagar`, chofer)).status).toBe(403);
    });
  });

  it('pagar un viaje sin deuda responde 409 sin_pago_pendiente', async () => {
    await finalizarYCobrar();

    const respuesta = await post(`/viajes/${viaje.id}/pagar`, pasajero);

    expect(respuesta.status).toBe(409);
    expect(respuesta.body.error.codigo).toBe('sin_pago_pendiente');
  });

  it('otro pasajero no puede pagar este viaje: 404', async () => {
    const otro = await contexto.crearUsuario('pasajero');

    expect((await post(`/viajes/${viaje.id}/pagar`, otro)).status).toBe(404);
  });
});

import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { PARAMETROS_TARIFA_POR_DEFECTO } from '../../src/dominio/tarifa.js';
import { appDePrueba, type Sesion } from '../ayudantes/http.js';
import { DESTINO_DE_PRUEBA, ORIGEN_DE_PRUEBA } from '../ayudantes/viajes.js';

const PEDIDO = { origen: ORIGEN_DE_PRUEBA, destino: DESTINO_DE_PRUEBA };

describe('POST /viajes (pedir un viaje)', () => {
  async function conPasajero() {
    const contexto = appDePrueba();
    const pasajero = await contexto.crearUsuario('pasajero');
    const pedir = (cuerpo: unknown, sesion: Sesion = pasajero) =>
      request(contexto.app)
        .post('/viajes')
        .set('Authorization', `Bearer ${sesion.token}`)
        .set('Idempotency-Key', randomUUID())
        .send(cuerpo as object);
    const estimar = (cuerpo: unknown, sesion: Sesion = pasajero) =>
      request(contexto.app).post('/viajes/estimar').set('Authorization', `Bearer ${sesion.token}`).send(cuerpo as object);
    return { ...contexto, pasajero, pedir, estimar };
  }

  it('crea el viaje solicitado, con el pasajero del token y la tarifa estimada', async () => {
    const { pasajero, pedir } = await conPasajero();

    const respuesta = await pedir(PEDIDO);

    expect(respuesta.status).toBe(201);
    expect(respuesta.body).toMatchObject({
      pasajeroId: pasajero.usuario.id,
      choferId: null,
      estado: 'solicitado',
      origen: ORIGEN_DE_PRUEBA,
      destino: DESTINO_DE_PRUEBA,
      historial: [],
    });
    // Del Obelisco a UTN FRBA son unos 3 km en línea recta. La cuenta exacta
    // está en los tests de dominio; acá se mira que llegue entera y coherente.
    const { distanciaMetros, duracionSegundos, tarifaCentavos } = respuesta.body.estimacion;
    expect(distanciaMetros).toBeGreaterThan(2500);
    expect(distanciaMetros).toBeLessThan(4000);
    expect(duracionSegundos).toBeGreaterThan(0);
    expect(tarifaCentavos).toBeGreaterThanOrEqual(PARAMETROS_TARIFA_POR_DEFECTO.minimaCentavos);
    expect(Number.isInteger(tarifaCentavos)).toBe(true);
  });

  it('el pasajero puede ver después su viaje, con la misma estimación', async () => {
    const { app, pasajero, pedir } = await conPasajero();
    const pedido = await pedir(PEDIDO);

    const visto = await request(app).get(`/viajes/${pedido.body.id}`).set('Authorization', `Bearer ${pasajero.token}`);

    expect(visto.status).toBe(200);
    expect(visto.body.estimacion).toEqual(pedido.body.estimacion);
  });

  it('el precio no lo elige el cliente: un campo de tarifa o de pasajero en el pedido se rechaza', async () => {
    const { pedir } = await conPasajero();

    for (const extra of [{ tarifaCentavos: 1 }, { pasajeroId: 'otro' }, { estimacion: { tarifaCentavos: 1 } }]) {
      const respuesta = await pedir({ ...PEDIDO, ...extra });

      expect(respuesta.status, JSON.stringify(extra)).toBe(400);
      expect(respuesta.body.error.codigo).toBe('datos_invalidos');
    }
  });

  it('solo los pasajeros piden viajes', async () => {
    const { crearUsuario, crearChofer, pedir } = await conPasajero();
    const quienes = [await crearChofer({ listo: true }), await crearUsuario('operador'), await crearUsuario('admin')];

    for (const sesion of quienes) {
      const respuesta = await pedir(PEDIDO, sesion);

      expect(respuesta.status, sesion.usuario.rol).toBe(403);
      expect(respuesta.body.error.codigo).toBe('sin_permiso');
    }
  });

  it('sin token responde 401', async () => {
    const { app } = await conPasajero();

    const respuesta = await request(app).post('/viajes').set('Idempotency-Key', randomUUID()).send(PEDIDO);

    expect(respuesta.status).toBe(401);
  });

  it('rechaza coordenadas fuera de rango, mal escritas o incompletas', async () => {
    const { pedir } = await conPasajero();
    const invalidos = [
      { origen: { lat: 91, lng: 0 }, destino: DESTINO_DE_PRUEBA },
      { origen: { lat: -91, lng: 0 }, destino: DESTINO_DE_PRUEBA },
      { origen: ORIGEN_DE_PRUEBA, destino: { lat: 0, lng: 181 } },
      { origen: ORIGEN_DE_PRUEBA, destino: { lat: 0, lng: -181 } },
      { origen: { lat: '-34.6', lng: '-58.4' }, destino: DESTINO_DE_PRUEBA },
      { origen: { lat: null, lng: -58.4 }, destino: DESTINO_DE_PRUEBA },
      { origen: { lat: -34.6 }, destino: DESTINO_DE_PRUEBA },
      { origen: ORIGEN_DE_PRUEBA },
      { origen: { ...ORIGEN_DE_PRUEBA, altura: 5 }, destino: DESTINO_DE_PRUEBA },
      {},
    ];

    for (const cuerpo of invalidos) {
      const respuesta = await pedir(cuerpo);

      expect(respuesta.status, JSON.stringify(cuerpo)).toBe(400);
      expect(respuesta.body.error.codigo).toBe('datos_invalidos');
    }
  });

  it('rechaza un viaje del mismo punto al mismo punto', async () => {
    const { pedir } = await conPasajero();

    const respuesta = await pedir({ origen: ORIGEN_DE_PRUEBA, destino: ORIGEN_DE_PRUEBA });

    expect(respuesta.status).toBe(400);
    expect(respuesta.body.error.codigo).toBe('viaje_sin_distancia');
  });

  it('rechaza un viaje que supera la distancia máxima (Buenos Aires a Córdoba)', async () => {
    const { pedir } = await conPasajero();

    const respuesta = await pedir({ origen: ORIGEN_DE_PRUEBA, destino: { lat: -31.4201, lng: -64.1888 } });

    expect(respuesta.status).toBe(400);
    expect(respuesta.body.error.codigo).toBe('viaje_demasiado_largo');
    expect(respuesta.body.error.mensaje).toContain('el máximo permitido es 100 km');
  });
});

describe('POST /viajes/estimar', () => {
  it('da la misma estimación que después queda en el viaje pedido', async () => {
    const contexto = appDePrueba();
    const pasajero = await contexto.crearUsuario('pasajero');
    const autorizacion = `Bearer ${pasajero.token}`;

    const estimada = await request(contexto.app).post('/viajes/estimar').set('Authorization', autorizacion).send(PEDIDO);
    const pedido = await request(contexto.app)
      .post('/viajes')
      .set('Authorization', autorizacion)
      .set('Idempotency-Key', randomUUID())
      .send(PEDIDO);

    expect(estimada.status).toBe(200);
    expect(estimada.body).toEqual(pedido.body.estimacion);
  });

  it('solo la piden los pasajeros, y con los mismos datos válidos que el pedido', async () => {
    const contexto = appDePrueba();
    const chofer = await contexto.crearChofer({ listo: true });
    const pasajero = await contexto.crearUsuario('pasajero');

    const comoChofer = await request(contexto.app)
      .post('/viajes/estimar')
      .set('Authorization', `Bearer ${chofer.token}`)
      .send(PEDIDO);
    const invalida = await request(contexto.app)
      .post('/viajes/estimar')
      .set('Authorization', `Bearer ${pasajero.token}`)
      .send({ origen: ORIGEN_DE_PRUEBA });

    expect(comoChofer.status).toBe(403);
    expect(invalida.status).toBe(400);
  });
});

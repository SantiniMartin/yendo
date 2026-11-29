import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Viaje } from '../../src/dominio/viaje.js';
import { appDePrueba, type Sesion } from '../ayudantes/http.js';
import { ORIGEN_DE_PRUEBA } from '../ayudantes/viajes.js';

// El chofer lleva el viaje por HTTP hasta el final (#27): en camino, en curso
// y finalizado, con la tarifa final y su diferencia explicada.

describe('llevar el viaje hasta el final por HTTP', () => {
  let contexto: ReturnType<typeof appDePrueba>;
  let pasajero: Sesion;
  let chofer: Sesion;
  let otroChofer: Sesion;
  let operador: Sesion;
  let viaje: Viaje;

  beforeEach(async () => {
    contexto = appDePrueba();
    pasajero = await contexto.crearUsuario('pasajero');
    chofer = await contexto.crearChofer({ listo: true });
    otroChofer = await contexto.crearChofer({ listo: true });
    operador = await contexto.crearUsuario('operador');
    viaje = await contexto.crearViaje(pasajero);
  });

  const post = (paso: string, sesion: Sesion) =>
    request(contexto.app).post(`/viajes/${viaje.id}/${paso}`).set('Authorization', `Bearer ${sesion.token}`);
  const minutos = (n: number) => contexto.deps.reloj.adelantar(n * 60_000);

  it('el chofer asignado lo lleva de punta a punta', async () => {
    await post('aceptar', chofer);

    const enCamino = await post('en-camino', chofer);
    expect(enCamino.status).toBe(200);
    expect(enCamino.body.estado).toBe('chofer_en_camino');

    minutos(4);
    const enCurso = await post('iniciar', chofer);
    expect(enCurso.status).toBe(200);
    expect(enCurso.body).toMatchObject({ estado: 'en_curso', tarifaFinal: null });

    minutos(12);
    const finalizado = await post('finalizar', chofer);
    expect(finalizado.status).toBe(200);
    expect(finalizado.body.estado).toBe('finalizado');
    expect(finalizado.body.historial.map((c: { hacia: string }) => c.hacia)).toEqual([
      'asignado',
      'chofer_en_camino',
      'en_curso',
      'finalizado',
    ]);
  });

  it('la respuesta trae la tarifa final al lado de la estimación, con la diferencia explicada', async () => {
    await post('aceptar', chofer);
    await post('en-camino', chofer);
    await post('iniciar', chofer);
    // El chofer manda dos ubicaciones durante el viaje, como el simulador.
    const ubicacion = (lat: number) =>
      request(contexto.app)
        .put(`/choferes/${chofer.usuario.id}/ubicacion`)
        .set('Authorization', `Bearer ${chofer.token}`)
        .send({ lat, lng: ORIGEN_DE_PRUEBA.lng });
    expect((await ubicacion(ORIGEN_DE_PRUEBA.lat)).status).toBe(200);
    minutos(15);
    await ubicacion(ORIGEN_DE_PRUEBA.lat + 0.05);

    const { body } = await post('finalizar', chofer);

    // 0,05 grados de latitud son unos 5,6 km, y el viaje duró 15 min.
    expect(body.tarifaFinal.duracionSegundos).toBe(900);
    expect(body.tarifaFinal.distanciaMetros).toBeGreaterThan(5500);
    expect(body.tarifaFinal.distanciaMetros).toBeLessThan(5600);
    expect(body.tarifaFinal.diferencia.centavos).toBe(body.tarifaFinal.tarifaCentavos - body.estimacion.tarifaCentavos);
    expect(body.tarifaFinal.diferencia.explicacion).toMatch(/^Costó \$[\d,]+ más que la estimación: /);
  });

  it('pasos fuera de orden responden 409 transicion_invalida', async () => {
    await post('aceptar', chofer);

    const sinSalir = await post('iniciar', chofer);
    expect(sinSalir.status).toBe(409);
    expect(sinSalir.body.error.codigo).toBe('transicion_invalida');

    await post('en-camino', chofer);
    expect((await post('finalizar', chofer)).status).toBe(409);
  });

  it('finalizar dos veces: la segunda responde 409 y el historial tiene un solo final', async () => {
    await post('aceptar', chofer);
    await post('en-camino', chofer);
    await post('iniciar', chofer);

    const respuestas = await Promise.all([post('finalizar', chofer), post('finalizar', chofer)]);

    expect(respuestas.map((r) => r.status).sort()).toEqual([200, 409]);
    const final = await contexto.deps.viajes.buscarPorId(viaje.id);
    expect(final?.historial.filter((c) => c.hacia === 'finalizado')).toHaveLength(1);
  });

  it('otro chofer recibe 404, como si el viaje no existiera', async () => {
    await post('aceptar', chofer);

    expect((await post('en-camino', otroChofer)).status).toBe(404);
  });

  it.each(['en-camino', 'iniciar', 'finalizar'])('un pasajero o un operador no pueden usar /%s: 403', async (paso) => {
    await post('aceptar', chofer);

    expect((await post(paso, pasajero)).status).toBe(403);
    expect((await post(paso, operador)).status).toBe(403);
  });
});

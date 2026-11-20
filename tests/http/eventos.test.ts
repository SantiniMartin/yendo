import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { appDePrueba, type Sesion } from '../ayudantes/http.js';

// De punta a punta (#41): lo que se hace por la API deja eventos en la outbox,
// el despachador los entrega y el consumidor de notificaciones avisa, una sola
// vez aunque el mismo evento llegue dos veces.

describe('eventos de los viajes', () => {
  let contexto: ReturnType<typeof appDePrueba>;
  let pasajero: Sesion;
  let chofer: Sesion;

  beforeEach(async () => {
    contexto = appDePrueba();
    pasajero = await contexto.crearUsuario('pasajero');
    chofer = await contexto.crearChofer({ listo: true });
  });

  const post = (ruta: string, sesion: Sesion, cuerpo?: object) =>
    request(contexto.app).post(ruta).set('Authorization', `Bearer ${sesion.token}`).send(cuerpo);

  it('cuando el chofer acepta, el pasajero recibe el aviso después de que se despachan los eventos', async () => {
    const viaje = await contexto.crearViaje(pasajero);
    await post(`/viajes/${viaje.id}/aceptar`, chofer).expect(200);

    // Hasta que el despachador pasa, nadie se enteró.
    expect(contexto.deps.notificador.para(pasajero.usuario.id)).toEqual([]);

    expect(await contexto.deps.despachador.procesar()).toBe(2);
    expect(contexto.deps.notificador.para(pasajero.usuario.id)).toEqual([
      { destinatarioId: pasajero.usuario.id, tipo: 'viaje-aceptado', datos: { viajeId: viaje.id, choferId: chofer.usuario.id } },
    ]);
  });

  it('cuando el pasajero cancela un viaje aceptado, el chofer recibe el aviso con el motivo', async () => {
    const viaje = await contexto.crearViaje(pasajero);
    await post(`/viajes/${viaje.id}/aceptar`, chofer).expect(200);
    await post(`/viajes/${viaje.id}/cancelar`, pasajero, { motivo: 'Cambié de planes' }).expect(200);

    await contexto.deps.despachador.procesar();

    expect(contexto.deps.notificador.para(chofer.usuario.id)).toEqual([
      { destinatarioId: chofer.usuario.id, tipo: 'viaje-cancelado', datos: { viajeId: viaje.id, motivo: 'Cambié de planes' } },
    ]);
  });

  it('un pedido rechazado no deja evento: un segundo chofer que llega tarde no genera un aviso', async () => {
    const otroChofer = await contexto.crearChofer({ listo: true });
    const viaje = await contexto.crearViaje(pasajero);
    await post(`/viajes/${viaje.id}/aceptar`, chofer).expect(200);
    await post(`/viajes/${viaje.id}/aceptar`, otroChofer).expect(409);

    await contexto.deps.despachador.procesar();

    expect(contexto.deps.outbox.todos().map((e) => e.tipo)).toEqual(['ViajeSolicitado', 'ViajeAsignado']);
    expect(contexto.deps.notificador.para(pasajero.usuario.id)).toHaveLength(1);
  });

  it('el mismo evento entregado dos veces produce un solo aviso', async () => {
    const viaje = await contexto.crearViaje(pasajero);
    await post(`/viajes/${viaje.id}/aceptar`, chofer).expect(200);
    const asignado = contexto.deps.outbox.todos().find((e) => e.tipo === 'ViajeAsignado')!;

    // Como si el proceso se hubiera caído entre entregarlo y marcarlo: la
    // outbox lo entrega y después llega otra vez.
    await contexto.deps.despachador.procesar();
    await contexto.deps.eventos.publicar(asignado);
    await contexto.deps.eventos.publicar(asignado);

    expect(contexto.deps.notificador.para(pasajero.usuario.id)).toHaveLength(1);
  });
});

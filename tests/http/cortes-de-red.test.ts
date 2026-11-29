import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Viaje } from '../../src/dominio/viaje.js';
import { appDePrueba, type Sesion } from '../ayudantes/http.js';
import { ORIGEN_DE_PRUEBA } from '../ayudantes/viajes.js';

// Qué pasa cuando se corta la conexión: el cliente reintenta con la misma
// Idempotency-Key y recibe la misma respuesta, y el chofer que estuvo sin
// señal manda sus ubicaciones juntas al volver.

describe('reintentos después de un corte de red', () => {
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

  const post = (paso: string, sesion: Sesion, clave?: string, cuerpo?: object) => {
    const pedido = request(contexto.app).post(`/viajes/${viaje.id}/${paso}`).set('Authorization', `Bearer ${sesion.token}`);
    if (clave) pedido.set('Idempotency-Key', clave);
    return pedido.send(cuerpo);
  };

  describe('aceptar', () => {
    it('sin clave, el chofer que reintenta recibe 409 aunque el viaje sea suyo', async () => {
      await post('aceptar', chofer);

      expect((await post('aceptar', chofer)).status).toBe(409);
    });

    it('con la misma clave, el reintento recibe el mismo 200 y no se asigna dos veces', async () => {
      const primero = await post('aceptar', chofer, 'aceptar-viaje-1');
      const reintento = await post('aceptar', chofer, 'aceptar-viaje-1');

      expect(primero.status).toBe(200);
      expect(reintento.status).toBe(200);
      expect(reintento.headers['idempotent-replayed']).toBe('true');
      expect(reintento.body).toEqual(primero.body);
      const final = await contexto.deps.viajes.buscarPorId(viaje.id);
      expect(final?.historial.filter((c) => c.hacia === 'asignado')).toHaveLength(1);
    });

    it('la misma clave en otra ruta es otro pedido: 422', async () => {
      await post('aceptar', chofer, 'clave-reusada-1');

      expect((await post('en-camino', chofer, 'clave-reusada-1')).status).toBe(422);
    });

    it('una clave con caracteres raros se rechaza: 400', async () => {
      expect((await post('aceptar', chofer, 'no válida!')).status).toBe(400);
    });

    it('un pasajero recibe 403 aunque mande clave', async () => {
      expect((await post('aceptar', pasajero, 'clave-del-pasajero')).status).toBe(403);
    });
  });

  describe('llevar el viaje', () => {
    beforeEach(async () => {
      await post('aceptar', chofer);
    });

    it('cada paso reintentado con su clave responde lo mismo', async () => {
      for (const paso of ['en-camino', 'iniciar', 'finalizar']) {
        const primero = await post(paso, chofer, `${paso}-1234`);
        const reintento = await post(paso, chofer, `${paso}-1234`);

        expect(primero.status).toBe(200);
        expect(reintento.status).toBe(200);
        expect(reintento.body).toEqual(primero.body);
      }
      const final = await contexto.deps.viajes.buscarPorId(viaje.id);
      expect(final?.historial.map((c) => c.hacia)).toEqual(['asignado', 'chofer_en_camino', 'en_curso', 'finalizado']);
    });

    it('calificar: el reintento con la clave recibe el mismo 201; otro puntaje con la misma clave, 422', async () => {
      for (const paso of ['en-camino', 'iniciar', 'finalizar']) await post(paso, chofer);

      const primero = await post('calificacion', pasajero, 'calificar-1234', { puntaje: 5 });
      const reintento = await post('calificacion', pasajero, 'calificar-1234', { puntaje: 5 });
      const cambiado = await post('calificacion', pasajero, 'calificar-1234', { puntaje: 1 });

      expect(primero.status).toBe(201);
      expect(reintento.status).toBe(201);
      expect(reintento.body).toEqual(primero.body);
      expect(cambiado.status).toBe(422);
    });
  });
});

describe('POST /choferes/:id/ubicaciones (lote después de estar sin señal)', () => {
  let contexto: ReturnType<typeof appDePrueba>;
  let chofer: Sesion;

  beforeEach(async () => {
    contexto = appDePrueba();
    chofer = await contexto.crearChofer({ listo: true });
  });

  const hace = (minutos: number) => new Date(contexto.deps.reloj.ahora().getTime() - minutos * 60_000).toISOString();
  const alNorte = (grados: number, tomadaEn: string) => ({
    lat: ORIGEN_DE_PRUEBA.lat + grados,
    lng: ORIGEN_DE_PRUEBA.lng,
    tomadaEn,
  });
  const enviar = (sesion: Sesion, cuerpo: object, choferId = chofer.usuario.id) =>
    request(contexto.app)
      .post(`/choferes/${choferId}/ubicaciones`)
      .set('Authorization', `Bearer ${sesion.token}`)
      .send(cuerpo);

  it('guarda las ubicaciones con la hora en que se tomaron', async () => {
    const respuesta = await enviar(chofer, {
      ubicaciones: [alNorte(0.002, hace(1)), alNorte(0, hace(3)), alNorte(0.001, hace(2))],
    });

    expect(respuesta.status).toBe(200);
    expect(respuesta.body).toEqual({ recibidas: 3, guardadas: 3, descartadas: 0 });
    // La última posición es la tomada más recientemente, no la última del lote.
    const ultima = await contexto.deps.ubicaciones.ultima(chofer.usuario.id);
    expect(ultima?.registradaEn.toISOString()).toBe(hace(1));
    expect(ultima?.punto.lat).toBeCloseTo(ORIGEN_DE_PRUEBA.lat + 0.002);
  });

  it('descarta las de hace más de 15 minutos', async () => {
    const respuesta = await enviar(chofer, { ubicaciones: [alNorte(0, hace(20)), alNorte(0.001, hace(5))] });

    expect(respuesta.body).toEqual({ recibidas: 2, guardadas: 1, descartadas: 1 });
  });

  it('una hora del futuro (reloj del teléfono adelantado) se cambia por la del servidor', async () => {
    await enviar(chofer, { ubicaciones: [alNorte(0, hace(-60))] });

    const ultima = await contexto.deps.ubicaciones.ultima(chofer.usuario.id);
    expect(ultima?.registradaEn).toEqual(contexto.deps.reloj.ahora());
  });

  it('las ubicaciones del lote cuentan para la distancia de la tarifa final', async () => {
    const pasajero = await contexto.crearUsuario('pasajero');
    const viaje = await contexto.crearViaje(pasajero);
    const paso = (nombre: string) =>
      request(contexto.app).post(`/viajes/${viaje.id}/${nombre}`).set('Authorization', `Bearer ${chofer.token}`);
    await paso('aceptar');
    await paso('en-camino');
    await paso('iniciar');
    // El viaje dura 10 minutos sin señal; al final el teléfono manda todo junto.
    contexto.deps.reloj.adelantar(10 * 60_000);
    await enviar(chofer, { ubicaciones: [alNorte(0, hace(10)), alNorte(0.02, hace(5)), alNorte(0.04, hace(0))] });

    const { body } = await paso('finalizar');

    // 0,04 grados de latitud son unos 4,45 km.
    expect(body.tarifaFinal.distanciaMetros).toBeGreaterThan(4400);
    expect(body.tarifaFinal.distanciaMetros).toBeLessThan(4500);
  });

  it.each([
    ['vacío', { ubicaciones: [] }],
    ['de más de 100', { ubicaciones: Array.from({ length: 101 }, () => alNorte(0, new Date().toISOString())) }],
    ['sin hora', { ubicaciones: [{ lat: -34.6, lng: -58.38 }] }],
    ['con una hora que no es fecha', { ubicaciones: [{ lat: -34.6, lng: -58.38, tomadaEn: 'ayer' }] }],
  ])('rechaza un lote %s: 400', async (_nombre, cuerpo) => {
    expect((await enviar(chofer, cuerpo)).status).toBe(400);
  });

  it('otro chofer no puede mandar ubicaciones por él: 404; un operador, 403', async () => {
    const otro = await contexto.crearChofer({ listo: true });
    const operador = await contexto.crearUsuario('operador');
    const cuerpo = { ubicaciones: [alNorte(0, hace(1))] };

    expect((await enviar(otro, cuerpo)).status).toBe(404);
    expect((await enviar(operador, cuerpo)).status).toBe(403);
  });
});

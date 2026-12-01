import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { appDePrueba, sinRequestId, type Sesion } from '../ayudantes/http.js';

// Variante F por HTTP (#26): el promedio del chofer cambia el orden de los
// candidatos, y ningún endpoint deja saber quién puso cada calificación.

// El Obelisco, y puntos hacia el norte: 0,001 grados de latitud son unos 111 m.
const OBELISCO = { lat: -34.6037, lng: -58.3816 };
const alNorte = (grados: number) => ({ lat: OBELISCO.lat + grados, lng: OBELISCO.lng });
const cerca = `lat=${OBELISCO.lat}&lng=${OBELISCO.lng}`;

// Todas las claves de un JSON, a cualquier profundidad.
function claves(valor: unknown): string[] {
  if (Array.isArray(valor)) return valor.flatMap(claves);
  if (valor && typeof valor === 'object') {
    return Object.entries(valor).flatMap(([clave, hijo]) => [clave, ...claves(hijo)]);
  }
  return [];
}

describe('promedio del chofer y anonimato', () => {
  let contexto: ReturnType<typeof appDePrueba>;
  let pasajero: Sesion;
  let choferCerca: Sesion;
  let choferMasLejos: Sesion;
  let operador: Sesion;

  beforeEach(async () => {
    contexto = appDePrueba();
    pasajero = await contexto.crearUsuario('pasajero');
    choferCerca = await contexto.crearChofer({ listo: true });
    choferMasLejos = await contexto.crearChofer({ listo: true });
    operador = await contexto.crearUsuario('operador');
  });

  const conToken = (sesion: Sesion) => ({ Authorization: `Bearer ${sesion.token}` });
  const get = (sesion: Sesion, ruta: string) => request(contexto.app).get(ruta).set(conToken(sesion));
  const post = (sesion: Sesion, ruta: string, cuerpo?: object) =>
    request(contexto.app).post(ruta).set(conToken(sesion)).send(cuerpo);
  const enviarUbicacion = (chofer: Sesion, punto: object) =>
    request(contexto.app).put(`/choferes/${chofer.usuario.id}/ubicacion`).set(conToken(chofer)).send(punto);

  // Un viaje de punta a punta con ese chofer. Devuelve el id.
  async function viajeTerminado(chofer: Sesion): Promise<string> {
    const viaje = await contexto.crearViaje(pasajero);
    for (const paso of ['aceptar', 'en-camino', 'iniciar', 'finalizar']) {
      const respuesta = await post(chofer, `/viajes/${viaje.id}/${paso}`);
      if (respuesta.status !== 200) throw new Error(`${paso} falló: ${JSON.stringify(respuesta.body)}`);
    }
    return viaje.id;
  }

  async function calificar(sesion: Sesion, viajeId: string, puntaje: number) {
    const respuesta = await post(sesion, `/viajes/${viajeId}/calificacion`, { puntaje });
    if (respuesta.status !== 201) throw new Error(`calificar falló: ${JSON.stringify(respuesta.body)}`);
  }

  describe('orden de los candidatos', () => {
    it('en la misma franja de distancia, el chofer mal calificado baja aunque esté más cerca', async () => {
      for (const puntaje of [1, 2, 1]) await calificar(pasajero, await viajeTerminado(choferCerca), puntaje);
      // Los dos dentro de los primeros 500 m.
      await enviarUbicacion(choferCerca, alNorte(0.001));
      await enviarUbicacion(choferMasLejos, alNorte(0.004));

      const respuesta = await get(operador, `/choferes/cercanos?${cerca}`);

      expect(respuesta.status).toBe(200);
      expect(respuesta.body.map((c: { choferId: string }) => c.choferId)).toEqual([
        choferMasLejos.usuario.id,
        choferCerca.usuario.id,
      ]);
      expect(respuesta.body[1]).toMatchObject({ promedio: 1.33, cantidadCalificaciones: 3 });
      expect(respuesta.body[0]).toMatchObject({ promedio: null, cantidadCalificaciones: 0 });
    });

    it('en franjas distintas manda la distancia, aunque el más cercano esté mal calificado', async () => {
      for (const puntaje of [1, 1, 1]) await calificar(pasajero, await viajeTerminado(choferCerca), puntaje);
      await enviarUbicacion(choferCerca, alNorte(0.001));
      // Unos 1100 m: dos franjas más allá.
      await enviarUbicacion(choferMasLejos, alNorte(0.01));

      const respuesta = await get(operador, `/choferes/cercanos?${cerca}`);

      expect(respuesta.body.map((c: { choferId: string }) => c.choferId)).toEqual([
        choferCerca.usuario.id,
        choferMasLejos.usuario.id,
      ]);
    });

    it('el corte de limite se hace después de ordenar', async () => {
      for (const puntaje of [1, 1]) await calificar(pasajero, await viajeTerminado(choferCerca), puntaje);
      await enviarUbicacion(choferCerca, alNorte(0.001));
      await enviarUbicacion(choferMasLejos, alNorte(0.002));

      const respuesta = await get(operador, `/choferes/cercanos?${cerca}&limite=1`);

      expect(respuesta.body.map((c: { choferId: string }) => c.choferId)).toEqual([choferMasLejos.usuario.id]);
    });
  });

  describe('anonimato: nadie puede saber quién puso cada calificación', () => {
    let viajeId: string;

    beforeEach(async () => {
      viajeId = await viajeTerminado(choferCerca);
    });

    // Lo que cada parte puede consultar sobre sí misma y sobre el viaje.
    const vistasDe = (sesion: Sesion) => [
      `/viajes/${viajeId}`,
      `/choferes/${choferCerca.usuario.id}`,
      `/usuarios/yo`,
      `/usuarios/${sesion.usuario.id}`,
    ];

    async function fotoDe(sesion: Sesion) {
      const foto: Record<string, { status: number; body: unknown }> = {};
      for (const ruta of vistasDe(sesion)) {
        const { status, body } = await get(sesion, ruta);
        // El requestId de un error cambia en cada pedido: no es parte de lo que se ve.
        foto[ruta] = { status, body: body.error ? sinRequestId(body) : body };
      }
      return foto;
    }

    it('el chofer ve exactamente lo mismo antes y después de que el pasajero lo califique', async () => {
      const antes = await fotoDe(choferCerca);

      await calificar(pasajero, viajeId, 1);

      expect(await fotoDe(choferCerca)).toEqual(antes);
    });

    it('el pasajero ve exactamente lo mismo antes y después de que el chofer lo califique', async () => {
      const antes = await fotoDe(pasajero);

      await calificar(choferCerca, viajeId, 2);

      expect(await fotoDe(pasajero)).toEqual(antes);
    });

    it('ninguna respuesta que ven el pasajero o el chofer trae puntajes ni promedios', async () => {
      await calificar(pasajero, viajeId, 4);
      await calificar(choferCerca, viajeId, 5);

      for (const sesion of [pasajero, choferCerca]) {
        for (const [ruta, { body }] of Object.entries(await fotoDe(sesion))) {
          const sospechosas = claves(body).filter((clave) => /puntaje|promedio|calific/i.test(clave));
          expect(sospechosas, `${ruta} visto por ${sesion.usuario.rol}`).toEqual([]);
        }
      }
    });

    it('no hay ninguna ruta para leer calificaciones', async () => {
      await calificar(pasajero, viajeId, 3);

      for (const ruta of [
        `/viajes/${viajeId}/calificacion`,
        `/viajes/${viajeId}/calificaciones`,
        `/choferes/${choferCerca.usuario.id}/calificaciones`,
        `/usuarios/${choferCerca.usuario.id}/calificaciones`,
        `/calificaciones`,
      ]) {
        for (const sesion of [choferCerca, operador]) {
          expect((await get(sesion, ruta)).status, `GET ${ruta}`).toBe(404);
        }
      }
    });

    it('el promedio solo lo ve el personal, y sin saber quién calificó', async () => {
      await calificar(pasajero, viajeId, 4);
      await enviarUbicacion(choferCerca, alNorte(0.001));

      for (const sesion of [pasajero, choferCerca]) {
        expect((await get(sesion, `/choferes/cercanos?${cerca}`)).status).toBe(403);
      }
      const respuesta = await get(operador, `/choferes/cercanos?${cerca}`);
      expect(Object.keys(respuesta.body[0]).sort()).toEqual([
        'cantidadCalificaciones',
        'choferId',
        'distanciaMetros',
        'lat',
        'lng',
        'promedio',
        'registradaEn',
      ]);
      expect(JSON.stringify(respuesta.body)).not.toContain(pasajero.usuario.id);
    });
  });
});

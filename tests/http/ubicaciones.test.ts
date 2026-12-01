import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { ANTIGUEDAD_MAXIMA_UBICACION_MS, RADIO_MAXIMO_METROS } from '../../src/dominio/ubicacion.js';
import { appDePrueba, sinRequestId, type Sesion } from '../ayudantes/http.js';

// Envío de ubicaciones y búsqueda de choferes cercanos por HTTP (#19).

// El Obelisco, y puntos hacia el norte: 0,001 grados de latitud son unos 111 m.
const OBELISCO = { lat: -34.6037, lng: -58.3816 };
const alNorte = (grados: number) => ({ lat: OBELISCO.lat + grados, lng: OBELISCO.lng });

describe('ubicaciones por HTTP', () => {
  let contexto: ReturnType<typeof appDePrueba>;
  let chofer: Sesion;
  let otroChofer: Sesion;
  let pasajero: Sesion;
  let operador: Sesion;
  let admin: Sesion;

  beforeEach(async () => {
    contexto = appDePrueba();
    chofer = await contexto.crearChofer({ listo: true });
    otroChofer = await contexto.crearChofer({ listo: true });
    pasajero = await contexto.crearUsuario('pasajero');
    operador = await contexto.crearUsuario('operador');
    admin = await contexto.crearUsuario('admin');
  });

  const conToken = (sesion: Sesion) => ({ Authorization: `Bearer ${sesion.token}` });
  const enviar = (sesion: Sesion, cuerpo: object, choferId = sesion.usuario.id) =>
    request(contexto.app).put(`/choferes/${choferId}/ubicacion`).set(conToken(sesion)).send(cuerpo);
  const buscar = (sesion: Sesion, consulta: string) =>
    request(contexto.app).get(`/choferes/cercanos?${consulta}`).set(conToken(sesion));
  const cerca = `lat=${OBELISCO.lat}&lng=${OBELISCO.lng}`;

  describe('PUT /choferes/:id/ubicacion', () => {
    it('el chofer manda su ubicación y la fecha la pone el servidor', async () => {
      const respuesta = await enviar(chofer, OBELISCO);

      expect(respuesta.status).toBe(200);
      expect(respuesta.body).toEqual({
        choferId: chofer.usuario.id,
        ...OBELISCO,
        registradaEn: contexto.deps.reloj.ahora().toISOString(),
      });
      expect(await contexto.deps.ubicaciones.ultima(chofer.usuario.id)).toMatchObject({ punto: OBELISCO });
    });

    it('el cliente no puede elegir la fecha: un campo de más se rechaza', async () => {
      const respuesta = await enviar(chofer, { ...OBELISCO, registradaEn: '2030-01-01T00:00:00Z' });

      expect(respuesta.status).toBe(400);
      expect(respuesta.body.error.codigo).toBe('datos_invalidos');
    });

    it.each([
      ['sin lng', { lat: OBELISCO.lat }],
      ['latitud fuera de rango', { lat: 91, lng: 0 }],
      ['longitud fuera de rango', { lat: 0, lng: -181 }],
      ['coordenadas como texto', { lat: '-34.6', lng: '-58.38' }],
    ])('rechaza una ubicación inválida: %s', async (_caso, cuerpo) => {
      expect((await enviar(chofer, cuerpo)).status).toBe(400);
    });

    it('un chofer que todavía no fue habilitado no la puede mandar', async () => {
      const nuevo = await contexto.crearChofer();

      const respuesta = await enviar(nuevo, OBELISCO);

      expect(respuesta.status).toBe(403);
      expect(respuesta.body.error.codigo).toBe('chofer_no_habilitado');
    });

    it('un chofer que no está disponible no la manda: no está trabajando', async () => {
      await contexto.deps.choferes.cambiarDisponibilidad(chofer.usuario.id, false);

      const respuesta = await enviar(chofer, OBELISCO);

      expect(respuesta.status).toBe(409);
      expect(respuesta.body.error.codigo).toBe('chofer_no_disponible');
      expect(await contexto.deps.ubicaciones.ultima(chofer.usuario.id)).toBeNull();
    });

    it('nadie manda la ubicación de otro chofer: 404, igual que un chofer que no existe', async () => {
      const ajeno = await enviar(otroChofer, OBELISCO, chofer.usuario.id);
      const inexistente = await enviar(otroChofer, OBELISCO, '8d0c6c1e-2b9a-4f43-9a51-6f7f3c1d2e4b');

      expect(ajeno.status).toBe(404);
      expect(sinRequestId(ajeno.body)).toEqual(sinRequestId(inexistente.body));
      expect((await enviar(pasajero, OBELISCO, chofer.usuario.id)).status).toBe(404);
      expect(await contexto.deps.ubicaciones.ultima(chofer.usuario.id)).toBeNull();
    });

    it('el personal ve al chofer, pero no manda su ubicación por él: 403', async () => {
      for (const sesion of [operador, admin]) {
        const respuesta = await enviar(sesion, OBELISCO, chofer.usuario.id);

        expect(respuesta.status).toBe(403);
        expect(respuesta.body.error.codigo).toBe('sin_permiso');
      }
    });

    it('sin token: 401', async () => {
      const respuesta = await request(contexto.app).put(`/choferes/${chofer.usuario.id}/ubicacion`).send(OBELISCO);

      expect(respuesta.status).toBe(401);
    });

    it('rechaza parámetros de consulta y un id mal formado', async () => {
      const conConsulta = await request(contexto.app)
        .put(`/choferes/${chofer.usuario.id}/ubicacion?lat=0`)
        .set(conToken(chofer))
        .send(OBELISCO);

      expect(conConsulta.status).toBe(400);
      expect((await enviar(chofer, OBELISCO, 'no-es-un-uuid')).status).toBe(400);
    });
  });

  describe('GET /choferes/cercanos', () => {
    it('el operador ve los choferes dentro del radio, del más cercano al más lejano', async () => {
      await enviar(chofer, alNorte(0.009));
      await enviar(otroChofer, alNorte(0.0045));

      const respuesta = await buscar(operador, cerca);

      expect(respuesta.status).toBe(200);
      expect(respuesta.body).toEqual([
        {
          choferId: otroChofer.usuario.id,
          ...alNorte(0.0045),
          registradaEn: contexto.deps.reloj.ahora().toISOString(),
          distanciaMetros: 500,
          // Sin calificaciones todavía (#26).
          promedio: null,
          cantidadCalificaciones: 0,
        },
        {
          choferId: chofer.usuario.id,
          ...alNorte(0.009),
          registradaEn: contexto.deps.reloj.ahora().toISOString(),
          distanciaMetros: 1001,
          promedio: null,
          cantidadCalificaciones: 0,
        },
      ]);
    });

    it('por defecto busca a 3 km; con radioMetros, más lejos', async () => {
      await enviar(chofer, alNorte(0.045));

      expect((await buscar(operador, cerca)).body).toEqual([]);
      expect((await buscar(operador, `${cerca}&radioMetros=6000`)).body).toHaveLength(1);
    });

    it('limite corta la lista', async () => {
      await enviar(chofer, alNorte(0.001));
      await enviar(otroChofer, alNorte(0.002));

      const respuesta = await buscar(admin, `${cerca}&limite=1`);

      expect(respuesta.body.map((c: { choferId: string }) => c.choferId)).toEqual([chofer.usuario.id]);
    });

    it('deja afuera a los que hace más de dos minutos que no mandan su ubicación', async () => {
      await enviar(chofer, alNorte(0.001));
      contexto.deps.reloj.adelantar(ANTIGUEDAD_MAXIMA_UBICACION_MS - 1000);
      await enviar(otroChofer, alNorte(0.002));
      contexto.deps.reloj.adelantar(2000);

      const respuesta = await buscar(operador, cerca);

      expect(respuesta.body.map((c: { choferId: string }) => c.choferId)).toEqual([otroChofer.usuario.id]);
    });

    it('deja afuera al chofer que aceptó un viaje', async () => {
      await enviar(chofer, alNorte(0.001));
      await enviar(otroChofer, alNorte(0.002));
      const viaje = await contexto.crearViaje(pasajero);

      await request(contexto.app).post(`/viajes/${viaje.id}/aceptar`).set(conToken(chofer)).expect(200);
      // Sigue mandando su ubicación durante el viaje (la usa el seguimiento, #21).
      expect((await enviar(chofer, alNorte(0.001))).status).toBe(200);

      const respuesta = await buscar(operador, cerca);
      expect(respuesta.body.map((c: { choferId: string }) => c.choferId)).toEqual([otroChofer.usuario.id]);
    });

    it('pasajeros y choferes no ven dónde están los choferes: 403', async () => {
      await enviar(chofer, alNorte(0.001));

      for (const sesion of [pasajero, chofer]) {
        const respuesta = await buscar(sesion, cerca);

        expect(respuesta.status).toBe(403);
        expect(respuesta.body.error.codigo).toBe('sin_permiso');
      }
    });

    it.each([
      ['sin lat', `lng=${OBELISCO.lng}`],
      ['lat que no es un número', `lat=norte&lng=${OBELISCO.lng}`],
      ['lat repetida', `${cerca}&lat=0`],
      ['radio por encima del máximo', `${cerca}&radioMetros=${RADIO_MAXIMO_METROS + 1}`],
      ['radio cero', `${cerca}&radioMetros=0`],
      ['radio con decimales', `${cerca}&radioMetros=10.5`],
      ['limite por encima del máximo', `${cerca}&limite=51`],
      ['un parámetro que no existe', `${cerca}&chofer=todos`],
    ])('rechaza una búsqueda inválida: %s', async (_caso, consulta) => {
      const respuesta = await buscar(operador, consulta);

      expect(respuesta.status).toBe(400);
      expect(respuesta.body.error.codigo).toBe('datos_invalidos');
    });

    it('las demás rutas de /choferes siguen rechazando parámetros de consulta', async () => {
      const respuesta = await request(contexto.app).get('/choferes/pendientes?lat=0').set(conToken(admin));

      expect(respuesta.status).toBe(400);
    });
  });
});

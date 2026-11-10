import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { appDePrueba, sinRequestId, type Sesion } from '../ayudantes/http.js';

// Autorización por recurso (#13), probada de punta a punta por HTTP y con
// un test por rol. "Ajeno" es cambiar el id de la URL por el de otro usuario.
// Para recursos de otro se responde 404 (no 403): así no se puede averiguar
// qué ids existen probando.

describe('autorización por recurso', () => {
  let contexto: ReturnType<typeof appDePrueba>;
  let pasajero: Sesion;
  let otroPasajero: Sesion;
  let chofer: Sesion;
  let otroChofer: Sesion;
  let operador: Sesion;
  let admin: Sesion;

  beforeEach(async () => {
    contexto = appDePrueba();
    pasajero = await contexto.crearUsuario('pasajero');
    otroPasajero = await contexto.crearUsuario('pasajero');
    chofer = await contexto.crearChofer();
    otroChofer = await contexto.crearChofer();
    operador = await contexto.crearUsuario('operador');
    admin = await contexto.crearUsuario('admin');
  });

  const get = (ruta: string, sesion: Sesion) =>
    request(contexto.app).get(ruta).set('Authorization', `Bearer ${sesion.token}`);
  const post = (ruta: string, sesion: Sesion) =>
    request(contexto.app).post(ruta).set('Authorization', `Bearer ${sesion.token}`);

  describe('pasajero', () => {
    it('ve sus propios datos', async () => {
      expect((await get(`/usuarios/${pasajero.usuario.id}`, pasajero)).status).toBe(200);
    });

    it('no ve los datos de otro pasajero cambiando el id: 404', async () => {
      const respuesta = await get(`/usuarios/${otroPasajero.usuario.id}`, pasajero);

      expect(respuesta.status).toBe(404);
      expect(JSON.stringify(respuesta.body)).not.toContain(otroPasajero.usuario.email);
    });

    it('no ve los datos de un chofer: 404', async () => {
      expect((await get(`/choferes/${chofer.usuario.id}`, pasajero)).status).toBe(404);
    });

    it('recibe la misma respuesta para un usuario ajeno que para uno inexistente', async () => {
      const ajeno = await get(`/usuarios/${otroPasajero.usuario.id}`, pasajero);
      const inexistente = await get('/usuarios/8d0c6c1e-2b9a-4f43-9a51-6f7f3c1d2e4b', pasajero);

      expect(ajeno.status).toBe(inexistente.status);
      expect(sinRequestId(ajeno.body)).toEqual(sinRequestId(inexistente.body));
    });

    it('no puede habilitar choferes ni ver los pendientes: 403', async () => {
      expect((await post(`/choferes/${chofer.usuario.id}/habilitar`, pasajero)).status).toBe(403);
      expect((await get('/choferes/pendientes', pasajero)).status).toBe(403);
    });
  });

  describe('chofer', () => {
    it('ve sus propios datos y su vehículo', async () => {
      const respuesta = await get(`/choferes/${chofer.usuario.id}`, chofer);

      expect(respuesta.status).toBe(200);
      expect(respuesta.body.vehiculo.patente).toBeDefined();
    });

    it('no ve los datos de otro chofer cambiando el id: 404', async () => {
      expect((await get(`/choferes/${otroChofer.usuario.id}`, chofer)).status).toBe(404);
      expect((await get(`/usuarios/${otroChofer.usuario.id}`, chofer)).status).toBe(404);
    });

    it('no ve los datos de un pasajero: 404', async () => {
      expect((await get(`/usuarios/${pasajero.usuario.id}`, chofer)).status).toBe(404);
    });

    it('no puede habilitarse a sí mismo: 403', async () => {
      expect((await post(`/choferes/${chofer.usuario.id}/habilitar`, chofer)).status).toBe(403);
    });
  });

  describe('operador', () => {
    it('ve los datos de cualquier usuario y chofer', async () => {
      expect((await get(`/usuarios/${pasajero.usuario.id}`, operador)).status).toBe(200);
      expect((await get(`/choferes/${chofer.usuario.id}`, operador)).status).toBe(200);
    });

    it('no puede habilitar choferes ni ver los pendientes: 403', async () => {
      expect((await post(`/choferes/${chofer.usuario.id}/habilitar`, operador)).status).toBe(403);
      expect((await get('/choferes/pendientes', operador)).status).toBe(403);
    });
  });

  describe('admin', () => {
    it('ve los datos de cualquier usuario y chofer', async () => {
      expect((await get(`/usuarios/${pasajero.usuario.id}`, admin)).status).toBe(200);
      expect((await get(`/choferes/${chofer.usuario.id}`, admin)).status).toBe(200);
    });

    it('lista los choferes pendientes y los habilita', async () => {
      const pendientes = await get('/choferes/pendientes', admin);
      expect(pendientes.status).toBe(200);
      expect(pendientes.body.map((c: { id: string }) => c.id)).toEqual([chofer.usuario.id, otroChofer.usuario.id]);

      const habilitado = await post(`/choferes/${chofer.usuario.id}/habilitar`, admin);
      expect(habilitado.status).toBe(200);
      expect(habilitado.body).toMatchObject({ habilitado: true, habilitadoEn: '2026-11-06T12:00:00.000Z' });

      const restantes = await get('/choferes/pendientes', admin);
      expect(restantes.body.map((c: { id: string }) => c.id)).toEqual([otroChofer.usuario.id]);
    });

    it('habilitar a alguien que no es chofer responde 404', async () => {
      expect((await post(`/choferes/${pasajero.usuario.id}/habilitar`, admin)).status).toBe(404);
    });
  });

  it('el rol sale de la base: si un admin pasa a pasajero, pierde el permiso aunque su token diga admin', async () => {
    // Se simula el cambio de rol reemplazando al usuario en el repositorio.
    const usuarios = contexto.deps.usuarios;
    const original = usuarios.buscarPorId.bind(usuarios);
    usuarios.buscarPorId = async (id) => {
      const usuario = await original(id);
      return usuario && id === admin.usuario.id ? { ...usuario, rol: 'pasajero' } : usuario;
    };

    expect((await get('/choferes/pendientes', admin)).status).toBe(403);
  });
});

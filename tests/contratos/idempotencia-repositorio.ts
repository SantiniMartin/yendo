import { beforeEach, describe, expect, it } from 'vitest';
import {
  PLAZO_EN_PROCESO_MS,
  type IdempotenciaRepositorio,
  type RespuestaGuardada,
} from '../../src/dominio/puertos/idempotencia.js';
import type { UsuarioRepositorio } from '../../src/dominio/puertos/usuarios.js';

export interface RepositoriosIdempotencia {
  idempotencia: IdempotenciaRepositorio;
  usuarios: UsuarioRepositorio;
}

// Contrato de IdempotenciaRepositorio: lo corren la versión en memoria y la de
// PostgreSQL. La carrera de verdad (varias conexiones a la vez) está en
// tests/integracion/idempotencia.test.ts.
export function probarContratoIdempotenciaRepositorio(nombre: string, crear: () => Promise<RepositoriosIdempotencia>) {
  const AHORA = new Date('2026-11-18T15:00:00Z');
  const CLAVE = 'clave-de-prueba-1';
  const RESPUESTA: RespuestaGuardada = { estado: 201, cuerpo: { id: 'v1', estimacion: { tarifaCentavos: 330_000 } } };

  describe(`IdempotenciaRepositorio (${nombre})`, () => {
    let repos: RepositoriosIdempotencia;
    let usuarioId: string;
    let otroUsuarioId: string;

    beforeEach(async () => {
      repos = await crear();
      const nuevo = (email: string) =>
        repos.usuarios.crear({ email, nombre: 'Prueba', passwordHash: 'h', rol: 'pasajero' }).then((u) => u.id);
      usuarioId = await nuevo('ana@yendo.test');
      otroUsuarioId = await nuevo('beto@yendo.test');
    });

    it('la primera vez que llega una clave es nueva', async () => {
      expect(await repos.idempotencia.reservar(usuarioId, CLAVE, 'huella-1', AHORA)).toEqual({ tipo: 'nueva' });
    });

    it('si llega de nuevo mientras se ejecuta, está en proceso', async () => {
      await repos.idempotencia.reservar(usuarioId, CLAVE, 'huella-1', AHORA);

      expect(await repos.idempotencia.reservar(usuarioId, CLAVE, 'huella-1', AHORA)).toEqual({ tipo: 'en_proceso' });
    });

    it('una vez completada, devuelve la respuesta guardada', async () => {
      await repos.idempotencia.reservar(usuarioId, CLAVE, 'huella-1', AHORA);
      await repos.idempotencia.completar(usuarioId, CLAVE, RESPUESTA);

      const repetida = await repos.idempotencia.reservar(usuarioId, CLAVE, 'huella-1', AHORA);

      expect(repetida).toEqual({ tipo: 'completada', respuesta: RESPUESTA });
    });

    it('la misma clave con otro pedido (otra huella) se detecta', async () => {
      await repos.idempotencia.reservar(usuarioId, CLAVE, 'huella-1', AHORA);

      expect(await repos.idempotencia.reservar(usuarioId, CLAVE, 'huella-2', AHORA)).toEqual({ tipo: 'otra_huella' });
    });

    it('también se detecta la otra huella cuando el primer pedido ya terminó', async () => {
      await repos.idempotencia.reservar(usuarioId, CLAVE, 'huella-1', AHORA);
      await repos.idempotencia.completar(usuarioId, CLAVE, RESPUESTA);

      expect(await repos.idempotencia.reservar(usuarioId, CLAVE, 'huella-2', AHORA)).toEqual({ tipo: 'otra_huella' });
    });

    it('liberar deja la clave libre para volver a intentar', async () => {
      await repos.idempotencia.reservar(usuarioId, CLAVE, 'huella-1', AHORA);

      await repos.idempotencia.liberar(usuarioId, CLAVE);

      expect(await repos.idempotencia.reservar(usuarioId, CLAVE, 'huella-1', AHORA)).toEqual({ tipo: 'nueva' });
    });

    it('la clave es por usuario: otro usuario puede usar la misma sin ver la respuesta', async () => {
      await repos.idempotencia.reservar(usuarioId, CLAVE, 'huella-1', AHORA);
      await repos.idempotencia.completar(usuarioId, CLAVE, RESPUESTA);

      expect(await repos.idempotencia.reservar(otroUsuarioId, CLAVE, 'huella-1', AHORA)).toEqual({ tipo: 'nueva' });
    });

    it('una clave que quedó en proceso demasiado tiempo (el servidor se cayó) se puede tomar', async () => {
      await repos.idempotencia.reservar(usuarioId, CLAVE, 'huella-1', AHORA);
      const despues = new Date(AHORA.getTime() + PLAZO_EN_PROCESO_MS);

      expect(await repos.idempotencia.reservar(usuarioId, CLAVE, 'huella-1', despues)).toEqual({ tipo: 'nueva' });
    });

    it('si se la tomó hace poco, la clave sigue en proceso para los demás', async () => {
      await repos.idempotencia.reservar(usuarioId, CLAVE, 'huella-1', AHORA);
      const despues = new Date(AHORA.getTime() + PLAZO_EN_PROCESO_MS);
      await repos.idempotencia.reservar(usuarioId, CLAVE, 'huella-1', despues);

      expect(await repos.idempotencia.reservar(usuarioId, CLAVE, 'huella-1', despues)).toEqual({ tipo: 'en_proceso' });
    });

    it('guarda cualquier forma de cuerpo, también una lista', async () => {
      const lista: RespuestaGuardada = { estado: 200, cuerpo: [{ a: 1 }, { b: [2, 3] }] };
      await repos.idempotencia.reservar(usuarioId, CLAVE, 'huella-1', AHORA);
      await repos.idempotencia.completar(usuarioId, CLAVE, lista);

      expect(await repos.idempotencia.reservar(usuarioId, CLAVE, 'huella-1', AHORA)).toEqual({
        tipo: 'completada',
        respuesta: lista,
      });
    });
  });
}

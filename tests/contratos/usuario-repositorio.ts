import { beforeEach, describe, expect, it } from 'vitest';
import {
  EmailYaRegistrado,
  type NuevoUsuario,
  type UsuarioRepositorio,
} from '../../src/dominio/puertos/usuarios.js';

// Tests de contrato: cada implementación de UsuarioRepositorio (en memoria,
// PostgreSQL) corre este mismo conjunto. Si las dos lo pasan, los tests que
// usan la versión en memoria valen también para la de PostgreSQL.
export function probarContratoUsuarioRepositorio(
  nombre: string,
  // Devuelve un repositorio vacío para cada test.
  crearRepositorio: () => Promise<UsuarioRepositorio>,
) {
  const ana: NuevoUsuario = {
    email: 'ana@yendo.test',
    nombre: 'Ana',
    passwordHash: 'hash-de-ana',
    rol: 'pasajero',
  };

  describe(`UsuarioRepositorio (${nombre})`, () => {
    let repositorio: UsuarioRepositorio;

    beforeEach(async () => {
      repositorio = await crearRepositorio();
    });

    it('crea un usuario con id y fecha de alta', async () => {
      const creado = await repositorio.crear(ana);

      expect(creado).toMatchObject(ana);
      expect(creado.id).toMatch(/^[0-9a-f-]{36}$/);
      expect(creado.creadoEn).toBeInstanceOf(Date);
    });

    it('lo encuentra por id y por email', async () => {
      const creado = await repositorio.crear(ana);

      expect(await repositorio.buscarPorId(creado.id)).toEqual(creado);
      expect(await repositorio.buscarPorEmail('ana@yendo.test')).toEqual(creado);
    });

    it('busca por email sin distinguir mayúsculas', async () => {
      const creado = await repositorio.crear(ana);

      expect(await repositorio.buscarPorEmail('ANA@Yendo.Test')).toEqual(creado);
    });

    it('devuelve null si no existe', async () => {
      expect(await repositorio.buscarPorEmail('nadie@yendo.test')).toBeNull();
      expect(await repositorio.buscarPorId('8d0c6c1e-2b9a-4f43-9a51-6f7f3c1d2e4b')).toBeNull();
    });

    it('devuelve null para un id que no es un UUID', async () => {
      expect(await repositorio.buscarPorId('no-es-un-uuid')).toBeNull();
    });

    it('rechaza un email repetido, aunque cambien las mayúsculas', async () => {
      await repositorio.crear(ana);

      await expect(repositorio.crear({ ...ana, email: 'Ana@Yendo.test' })).rejects.toBeInstanceOf(
        EmailYaRegistrado,
      );
    });

    it('no se ve afectado si se modifica el objeto devuelto', async () => {
      const creado = await repositorio.crear(ana);
      creado.nombre = 'Otro nombre';

      expect((await repositorio.buscarPorId(creado.id))?.nombre).toBe('Ana');
    });
  });
}

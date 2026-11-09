import { beforeEach, describe, expect, it } from 'vitest';
import type { Vehiculo } from '../../src/dominio/chofer.js';
import { ChoferNoHabilitado } from '../../src/dominio/chofer.js';
import { PatenteYaRegistrada, type ChoferRepositorio } from '../../src/dominio/puertos/choferes.js';
import { EmailYaRegistrado, type NuevoUsuario, type UsuarioRepositorio } from '../../src/dominio/puertos/usuarios.js';

// Contrato de ChoferRepositorio: lo corren la versión en memoria y la de
// PostgreSQL. Recibe también el repositorio de usuarios, porque los dos
// comparten el email único.
export function probarContratoChoferRepositorio(
  nombre: string,
  crear: () => Promise<{ choferes: ChoferRepositorio; usuarios: UsuarioRepositorio }>,
) {
  const carlos: NuevoUsuario = { email: 'carlos@yendo.test', nombre: 'Carlos', passwordHash: 'h', rol: 'chofer' };
  const etios: Vehiculo = { patente: 'AB123CD', marca: 'Toyota', modelo: 'Etios', color: 'Blanco' };
  const FECHA = new Date('2026-11-06T15:00:00Z');

  describe(`ChoferRepositorio (${nombre})`, () => {
    let choferes: ChoferRepositorio;
    let usuarios: UsuarioRepositorio;

    beforeEach(async () => {
      ({ choferes, usuarios } = await crear());
    });

    it('registra al chofer sin habilitar, con su vehículo', async () => {
      const chofer = await choferes.registrar(carlos, etios);

      expect(chofer.usuario).toMatchObject(carlos);
      expect(chofer.vehiculo).toEqual(etios);
      expect(chofer.habilitado).toBe(false);
      expect(chofer.habilitadoEn).toBeNull();
      expect(chofer.disponible).toBe(false);
    });

    it('el chofer registrado es también un usuario', async () => {
      const chofer = await choferes.registrar(carlos, etios);

      expect(await usuarios.buscarPorEmail('carlos@yendo.test')).toEqual(chofer.usuario);
    });

    it('lo encuentra por el id de usuario', async () => {
      const chofer = await choferes.registrar(carlos, etios);

      expect(await choferes.buscarPorUsuarioId(chofer.usuario.id)).toEqual(chofer);
    });

    it('devuelve null para un usuario que no es chofer o un id inválido', async () => {
      const pasajero = await usuarios.crear({ ...carlos, email: 'paula@yendo.test', rol: 'pasajero' });

      expect(await choferes.buscarPorUsuarioId(pasajero.id)).toBeNull();
      expect(await choferes.buscarPorUsuarioId('no-es-un-uuid')).toBeNull();
    });

    it('rechaza un email que ya usa otro usuario', async () => {
      await usuarios.crear({ ...carlos, rol: 'pasajero' });

      await expect(choferes.registrar(carlos, etios)).rejects.toBeInstanceOf(EmailYaRegistrado);
    });

    it('rechaza una patente repetida sin dejar un usuario suelto', async () => {
      await choferes.registrar(carlos, etios);
      const otro = { ...carlos, email: 'otro@yendo.test' };

      await expect(choferes.registrar(otro, { ...etios, patente: 'ab123cd' })).rejects.toBeInstanceOf(
        PatenteYaRegistrada,
      );
      expect(await usuarios.buscarPorEmail('otro@yendo.test')).toBeNull();
    });

    it('lista solo los pendientes de habilitación', async () => {
      const pendiente = await choferes.registrar(carlos, etios);
      const habilitado = await choferes.registrar(
        { ...carlos, email: 'hugo@yendo.test' },
        { ...etios, patente: 'AC456EF' },
      );
      await choferes.habilitar(habilitado.usuario.id, FECHA);

      expect((await choferes.listarPendientes()).map((c) => c.usuario.id)).toEqual([pendiente.usuario.id]);
    });

    it('habilita con fecha, y habilitar de nuevo conserva la fecha original', async () => {
      const { usuario } = await choferes.registrar(carlos, etios);

      const primera = await choferes.habilitar(usuario.id, FECHA);
      const segunda = await choferes.habilitar(usuario.id, new Date('2026-12-01T00:00:00Z'));

      expect(primera).toMatchObject({ habilitado: true, habilitadoEn: FECHA });
      expect(segunda?.habilitadoEn).toEqual(FECHA);
    });

    it('habilitar a alguien que no es chofer devuelve null', async () => {
      const pasajero = await usuarios.crear({ ...carlos, rol: 'pasajero' });

      expect(await choferes.habilitar(pasajero.id, FECHA)).toBeNull();
      expect(await choferes.habilitar('no-es-un-uuid', FECHA)).toBeNull();
    });

    it('un chofer habilitado se pone disponible y vuelve a no disponible', async () => {
      const { usuario } = await choferes.registrar(carlos, etios);
      await choferes.habilitar(usuario.id, FECHA);

      expect((await choferes.cambiarDisponibilidad(usuario.id, true))?.disponible).toBe(true);
      expect((await choferes.cambiarDisponibilidad(usuario.id, false))?.disponible).toBe(false);
      expect((await choferes.buscarPorUsuarioId(usuario.id))?.disponible).toBe(false);
    });

    it('un chofer sin habilitar no se puede poner disponible', async () => {
      const { usuario } = await choferes.registrar(carlos, etios);

      await expect(choferes.cambiarDisponibilidad(usuario.id, true)).rejects.toBeInstanceOf(ChoferNoHabilitado);
      expect((await choferes.buscarPorUsuarioId(usuario.id))?.disponible).toBe(false);
    });

    it('cambiar la disponibilidad de alguien que no es chofer devuelve null', async () => {
      const pasajero = await usuarios.crear({ ...carlos, rol: 'pasajero' });

      expect(await choferes.cambiarDisponibilidad(pasajero.id, false)).toBeNull();
      expect(await choferes.cambiarDisponibilidad('no-es-un-uuid', false)).toBeNull();
    });
  });
}

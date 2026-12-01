import { beforeEach, describe, expect, it } from 'vitest';
import { calcularLiquidacion, type CobroRegistrado } from '../../src/dominio/cobro.js';
import type { Evento } from '../../src/dominio/eventos.js';
import type { ChoferRepositorio } from '../../src/dominio/puertos/choferes.js';
import type { CobroRepositorio } from '../../src/dominio/puertos/cobros.js';
import type { Outbox } from '../../src/dominio/puertos/eventos.js';
import type { UsuarioRepositorio } from '../../src/dominio/puertos/usuarios.js';
import type { ViajeRepositorio } from '../../src/dominio/puertos/viajes.js';
import { ESTIMACION_DE_PRUEBA } from '../ayudantes/viajes.js';

export interface RepositoriosCobros {
  cobros: CobroRepositorio;
  outbox: Outbox;
  viajes: ViajeRepositorio;
  choferes: ChoferRepositorio;
  usuarios: UsuarioRepositorio;
}

// Contrato de CobroRepositorio (#27): lo corren la versión en memoria y la de
// PostgreSQL. Las carreras simulan dos instancias del servidor procesando el
// mismo evento, o dos pagos del pasajero a la vez.
export function probarContratoCobroRepositorio(nombre: string, crear: () => Promise<RepositoriosCobros>) {
  const FECHA = new Date('2026-12-01T15:00:00Z');

  describe(`CobroRepositorio (${nombre})`, () => {
    let repos: RepositoriosCobros;
    let viajeId: string;
    let pasajeroId: string;
    let choferId: string;

    beforeEach(async () => {
      repos = await crear();
      pasajeroId = (
        await repos.usuarios.crear({ email: 'paula@yendo.test', nombre: 'Paula', passwordHash: 'h', rol: 'pasajero' })
      ).id;
      const { usuario } = await repos.choferes.registrar(
        { email: 'carlos@yendo.test', nombre: 'Carlos', passwordHash: 'h', rol: 'chofer' },
        { patente: 'AD123FG', marca: 'Fiat', modelo: 'Cronos', color: 'Gris' },
      );
      choferId = usuario.id;
      await repos.choferes.habilitar(choferId, FECHA);
      await repos.choferes.cambiarDisponibilidad(choferId, true);
      const viaje = await repos.viajes.crear({
        pasajeroId,
        origen: { lat: -34.6037, lng: -58.3816 },
        destino: { lat: -34.5986, lng: -58.4202 },
        estimacion: ESTIMACION_DE_PRUEBA,
        solicitadoEn: FECHA,
      });
      viajeId = viaje.id;
      await repos.viajes.aceptar(viajeId, choferId, FECHA);
      await repos.viajes.cambiarEstado(viajeId, { hacia: 'chofer_en_camino', actor: 'chofer', fecha: FECHA });
      await repos.viajes.cambiarEstado(viajeId, { hacia: 'en_curso', actor: 'chofer', fecha: FECHA });
      await repos.viajes.finalizar(viajeId, ESTIMACION_DE_PRUEBA, FECHA);
    });

    const cobro = (cambios: Partial<CobroRegistrado> = {}): CobroRegistrado => ({
      viajeId,
      pasajeroId,
      choferId,
      montoCentavos: 330_000,
      estado: 'aprobado',
      operacionId: 'op-1',
      motivo: null,
      intentos: 1,
      registradoEn: FECHA,
      ...cambios,
    });
    const rechazado = () => cobro({ estado: 'rechazado', operacionId: null, motivo: 'Fondos insuficientes' });

    async function eventosDeCobro(): Promise<Evento[]> {
      const entregados: Evento[] = [];
      await repos.outbox.despachar(100, async (evento) => void entregados.push(evento), FECHA);
      return entregados.filter((e) => e.tipo === 'CobroAprobado' || e.tipo === 'CobroRechazado');
    }

    it('guarda el cobro con su evento y lo devuelve igual', async () => {
      expect(await repos.cobros.registrar(cobro())).toBe(true);

      expect(await repos.cobros.buscarPorViaje(viajeId)).toEqual(cobro());
      const eventos = await eventosDeCobro();
      expect(eventos.map((e) => e.tipo)).toEqual(['CobroAprobado']);
      expect(eventos[0]!.datos).toEqual({ viajeId, pasajeroId, choferId, montoCentavos: 330_000, operacionId: 'op-1' });
    });

    it('un viaje sin cobro da null', async () => {
      expect(await repos.cobros.buscarPorViaje(viajeId)).toBeNull();
      expect(await repos.cobros.buscarPorViaje('no-es-un-uuid')).toBeNull();
    });

    it('un segundo cobro del mismo viaje no se guarda ni deja evento', async () => {
      await repos.cobros.registrar(cobro());

      expect(await repos.cobros.registrar(rechazado())).toBe(false);
      expect((await repos.cobros.buscarPorViaje(viajeId))?.estado).toBe('aprobado');
      expect(await eventosDeCobro()).toHaveLength(1);
    });

    it('cinco registros a la vez (instancias distintas): entra uno solo', async () => {
      const resultados = await Promise.all(Array.from({ length: 5 }, () => repos.cobros.registrar(cobro())));

      expect(resultados.filter(Boolean)).toHaveLength(1);
      expect(await eventosDeCobro()).toHaveLength(1);
    });

    it('un rechazo deja al pasajero con un pago pendiente y su evento', async () => {
      await repos.cobros.registrar(rechazado());

      expect(await repos.cobros.tienePagoPendiente(pasajeroId)).toBe(true);
      expect(await repos.cobros.tienePagoPendiente(choferId)).toBe(false);
      expect((await eventosDeCobro()).map((e) => e.tipo)).toEqual(['CobroRechazado']);
    });

    it('pagar el rechazado lo aprueba y emite CobroAprobado; dos pagos a la vez, uno solo', async () => {
      await repos.cobros.registrar(rechazado());

      const resultados = await Promise.all([
        repos.cobros.aprobarReintento(viajeId, 'op-2', 2, FECHA),
        repos.cobros.aprobarReintento(viajeId, 'op-2', 2, FECHA),
      ]);

      expect(resultados.filter(Boolean)).toHaveLength(1);
      expect(await repos.cobros.buscarPorViaje(viajeId)).toMatchObject({
        estado: 'aprobado',
        operacionId: 'op-2',
        motivo: null,
        intentos: 2,
      });
      expect(await repos.cobros.tienePagoPendiente(pasajeroId)).toBe(false);
      expect((await eventosDeCobro()).map((e) => e.tipo)).toEqual(['CobroRechazado', 'CobroAprobado']);
    });

    it('no aprueba un cobro que no estaba rechazado', async () => {
      await repos.cobros.registrar(cobro());

      expect(await repos.cobros.aprobarReintento(viajeId, 'op-2', 2, FECHA)).toBe(false);
    });

    it('liquida una sola vez, aunque se pida varias veces a la vez', async () => {
      await repos.cobros.registrar(cobro());
      const liquidacion = calcularLiquidacion({ viajeId, choferId, montoCentavos: 330_000 }, FECHA);

      const resultados = await Promise.all([
        repos.cobros.liquidar(liquidacion),
        repos.cobros.liquidar(liquidacion),
        repos.cobros.liquidar(liquidacion),
      ]);

      expect(resultados.filter(Boolean)).toHaveLength(1);
      expect(await repos.cobros.buscarLiquidacion(viajeId)).toEqual(liquidacion);
    });
  });
}

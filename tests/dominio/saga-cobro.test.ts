import { describe, expect, it } from 'vitest';
import { calcularLiquidacion, claveDeCobro, CobroNoRechazado, PagoPendiente } from '../../src/dominio/cobro.js';
import type { Evento } from '../../src/dominio/eventos.js';
import { solicitarViaje } from '../../src/dominio/operaciones-viaje.js';
import { ViajeNoEncontrado } from '../../src/dominio/puertos/viajes.js';
import { cobrarAlFinalizar, pagarViaje } from '../../src/dominio/saga-cobro.js';
import { dependenciasDePrueba } from '../ayudantes/dependencias.js';
import { DESTINO_DE_PRUEBA, ESTIMACION_DE_PRUEBA, ORIGEN_DE_PRUEBA } from '../ayudantes/viajes.js';

// La saga del cierre del viaje (#27): finalizar → cobrar → liquidar, con su
// compensación si el cobro se rechaza. Todo en memoria; despachar() hace una
// pasada de la outbox, como haría el servidor cada medio segundo.

describe('calcularLiquidacion', () => {
  it('el chofer cobra el 80% y la plataforma el 20%', () => {
    const fecha = new Date('2026-12-01T12:00:00Z');

    expect(calcularLiquidacion({ viajeId: 'v1', choferId: 'c1', montoCentavos: 100_000 }, fecha)).toEqual({
      viajeId: 'v1',
      choferId: 'c1',
      montoCentavos: 80_000,
      comisionCentavos: 20_000,
      registradaEn: fecha,
    });
  });

  it('con centavos que no dividen exacto, las dos partes suman lo cobrado', () => {
    const { montoCentavos, comisionCentavos } = calcularLiquidacion(
      { viajeId: 'v1', choferId: 'c1', montoCentavos: 264_333 },
      new Date(),
    );

    expect(comisionCentavos).toBe(52_867);
    expect(montoCentavos + comisionCentavos).toBe(264_333);
  });
});

describe('saga del cobro', () => {
  // Un viaje llevado de punta a punta y finalizado: su ViajeFinalizado queda
  // en la outbox, todavía sin entregar.
  async function viajeFinalizado() {
    const deps = dependenciasDePrueba();
    const pasajero = await deps.usuarios.crear({ email: 'p@yendo.test', nombre: 'P', passwordHash: 'h', rol: 'pasajero' });
    const { usuario: chofer } = await deps.choferes.registrar(
      { email: 'c@yendo.test', nombre: 'C', passwordHash: 'h', rol: 'chofer' },
      { patente: 'AA111BB', marca: 'Fiat', modelo: 'Cronos', color: 'Gris' },
    );
    await deps.choferes.habilitar(chofer.id, deps.reloj.ahora());
    await deps.choferes.cambiarDisponibilidad(chofer.id, true);
    const ahora = deps.reloj.ahora();
    const viaje = await deps.viajes.crear({
      pasajeroId: pasajero.id,
      origen: ORIGEN_DE_PRUEBA,
      destino: DESTINO_DE_PRUEBA,
      estimacion: ESTIMACION_DE_PRUEBA,
      solicitadoEn: ahora,
    });
    await deps.viajes.aceptar(viaje.id, chofer.id, ahora);
    await deps.viajes.cambiarEstado(viaje.id, { hacia: 'chofer_en_camino', actor: 'chofer', fecha: ahora });
    await deps.viajes.cambiarEstado(viaje.id, { hacia: 'en_curso', actor: 'chofer', fecha: ahora });
    await deps.viajes.finalizar(viaje.id, { metros: 3000, segundos: 600, tarifaCentavos: 250_000 }, ahora);
    const despachar = async () => {
      // Dos pasadas: la primera cobra, la segunda entrega el resultado del cobro.
      await deps.despachador.procesar();
      await deps.despachador.procesar();
    };
    return { deps, viajeId: viaje.id, pasajeroId: pasajero.id, choferId: chofer.id, despachar };
  }

  it('al finalizar se cobra la tarifa final y se le liquida al chofer', async () => {
    const { deps, viajeId, pasajeroId, choferId, despachar } = await viajeFinalizado();

    await despachar();

    expect(await deps.cobros.buscarPorViaje(viajeId)).toMatchObject({
      estado: 'aprobado',
      montoCentavos: 250_000,
      intentos: 1,
    });
    expect(await deps.cobros.buscarLiquidacion(viajeId)).toMatchObject({
      choferId,
      montoCentavos: 200_000,
      comisionCentavos: 50_000,
    });
    expect(deps.pagos.cobrados).toEqual([
      { viajeId, pasajeroId, montoCentavos: 250_000, clave: claveDeCobro(viajeId, 1) },
    ]);
    expect(deps.notificador.para(pasajeroId).map((n) => n.tipo)).toContain('pago-aprobado');
    expect(deps.notificador.para(choferId).map((n) => n.tipo)).toContain('viaje-liquidado');
  });

  it('si el evento llega dos veces, se cobra una sola', async () => {
    const { deps, viajeId } = await viajeFinalizado();
    const [finalizado] = deps.outbox.todos().filter((e): e is Evento => e.tipo === 'ViajeFinalizado');
    const cobrar = cobrarAlFinalizar(deps);

    await cobrar(finalizado!);
    await cobrar(finalizado!);

    expect(deps.pagos.cobrados).toHaveLength(1);
    expect(deps.outbox.todos().filter((e) => e.tipo === 'CobroAprobado')).toHaveLength(1);
    expect((await deps.cobros.buscarPorViaje(viajeId))?.estado).toBe('aprobado');
  });

  it('si el proveedor no contesta, el evento queda pendiente y se reintenta', async () => {
    const { deps, viajeId, despachar } = await viajeFinalizado();
    deps.pagos.fallarProximos(1);

    await deps.despachador.procesar();
    expect(await deps.cobros.buscarPorViaje(viajeId)).toBeNull();

    await despachar();
    expect((await deps.cobros.buscarPorViaje(viajeId))?.estado).toBe('aprobado');
    expect(deps.pagos.cobrados).toHaveLength(1);
  });

  it('si el proveedor cobró pero la respuesta se perdió, el reintento no cobra de nuevo', async () => {
    const { deps, viajeId, despachar } = await viajeFinalizado();
    deps.pagos.perderProximaRespuesta();

    await deps.despachador.procesar();
    await despachar();

    // Dos pedidos al proveedor con la misma clave, un solo cobro de verdad.
    expect(deps.pagos.intentos).toHaveLength(2);
    expect(new Set(deps.pagos.intentos.map((c) => c.clave)).size).toBe(1);
    expect(deps.pagos.cobrados).toHaveLength(1);
    expect((await deps.cobros.buscarPorViaje(viajeId))?.estado).toBe('aprobado');
  });

  describe('compensación: el cobro se rechaza', () => {
    async function rechazado() {
      const contexto = await viajeFinalizado();
      contexto.deps.pagos.rechazarProximo('Fondos insuficientes');
      await contexto.despachar();
      return contexto;
    }

    it('queda rechazado, no se liquida al chofer y se le avisa al pasajero', async () => {
      const { deps, viajeId, pasajeroId } = await rechazado();

      expect(await deps.cobros.buscarPorViaje(viajeId)).toMatchObject({
        estado: 'rechazado',
        motivo: 'Fondos insuficientes',
      });
      expect(await deps.cobros.buscarLiquidacion(viajeId)).toBeNull();
      expect(deps.notificador.para(pasajeroId)).toContainEqual({
        destinatarioId: pasajeroId,
        tipo: 'pago-rechazado',
        datos: { viajeId, motivo: 'Fondos insuficientes' },
      });
    });

    it('el pasajero no puede pedir otro viaje hasta pagar', async () => {
      const { deps, pasajeroId } = await rechazado();

      await expect(solicitarViaje(deps, pasajeroId, ORIGEN_DE_PRUEBA, DESTINO_DE_PRUEBA)).rejects.toBeInstanceOf(
        PagoPendiente,
      );
    });

    it('cuando paga, la saga sigue: se liquida al chofer y puede volver a pedir', async () => {
      const { deps, viajeId, pasajeroId, despachar } = await rechazado();

      expect(await pagarViaje(deps, pasajeroId, viajeId)).toEqual({ estado: 'aprobado', motivo: null });
      await despachar();

      expect(await deps.cobros.buscarPorViaje(viajeId)).toMatchObject({ estado: 'aprobado', intentos: 2 });
      expect(await deps.cobros.buscarLiquidacion(viajeId)).not.toBeNull();
      expect((await solicitarViaje(deps, pasajeroId, ORIGEN_DE_PRUEBA, DESTINO_DE_PRUEBA)).estado).toBe('solicitado');
    });

    it('el nuevo intento usa otra clave: si no, el proveedor devolvería el mismo rechazo', async () => {
      const { deps, viajeId, pasajeroId } = await rechazado();

      await pagarViaje(deps, pasajeroId, viajeId);

      expect(deps.pagos.intentos.map((c) => c.clave)).toEqual([claveDeCobro(viajeId, 1), claveDeCobro(viajeId, 2)]);
    });

    it('si el pago se vuelve a rechazar, sigue debiendo', async () => {
      const { deps, viajeId, pasajeroId } = await rechazado();
      deps.pagos.rechazarProximo('Tarjeta vencida');

      expect(await pagarViaje(deps, pasajeroId, viajeId)).toEqual({ estado: 'rechazado', motivo: 'Tarjeta vencida' });
      expect(await deps.cobros.tienePagoPendiente(pasajeroId)).toBe(true);
    });

    it('dos pagos a la vez: un solo cobro y una sola liquidación', async () => {
      const { deps, viajeId, pasajeroId, despachar } = await rechazado();

      await Promise.all([pagarViaje(deps, pasajeroId, viajeId), pagarViaje(deps, pasajeroId, viajeId)]);
      await despachar();

      expect(deps.pagos.cobrados).toHaveLength(1);
      expect(deps.outbox.todos().filter((e) => e.tipo === 'CobroAprobado')).toHaveLength(1);
    });
  });

  it('no se puede pagar un viaje que no tiene un cobro rechazado, ni uno ajeno', async () => {
    const { deps, viajeId, pasajeroId, despachar } = await viajeFinalizado();
    await despachar();

    await expect(pagarViaje(deps, pasajeroId, viajeId)).rejects.toBeInstanceOf(CobroNoRechazado);
    await expect(pagarViaje(deps, 'otro', viajeId)).rejects.toBeInstanceOf(ViajeNoEncontrado);
  });
});

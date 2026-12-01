import { beforeEach, describe, expect, it } from 'vitest';
import type { Evento } from '../../src/dominio/eventos.js';
import type { ChoferRepositorio } from '../../src/dominio/puertos/choferes.js';
import { MAX_INTENTOS, type Outbox } from '../../src/dominio/puertos/eventos.js';
import type { UsuarioRepositorio } from '../../src/dominio/puertos/usuarios.js';
import type { NuevoViaje, ViajeRepositorio } from '../../src/dominio/puertos/viajes.js';
import { ViajeNoDisponible } from '../../src/dominio/viaje.js';
import { ESTIMACION_DE_PRUEBA } from '../ayudantes/viajes.js';

export interface RepositoriosOutbox {
  outbox: Outbox;
  viajes: ViajeRepositorio;
  choferes: ChoferRepositorio;
  usuarios: UsuarioRepositorio;
}

// Contrato de la outbox (#41): lo corren la versión en memoria y la de
// PostgreSQL. Los eventos se generan como en la aplicación, a través del
// repositorio de viajes: así se prueba también que cada cambio deja su evento.
export function probarContratoOutbox(nombre: string, crear: () => Promise<RepositoriosOutbox>) {
  const FECHA = new Date('2026-11-20T15:00:00Z');
  const ENTREGA = new Date('2026-11-20T15:00:01Z');

  describe(`Outbox (${nombre})`, () => {
    let repos: RepositoriosOutbox;
    let pedido: NuevoViaje;
    let siguiente = 0;

    beforeEach(async () => {
      repos = await crear();
      const pasajero = await repos.usuarios.crear({
        email: 'paula@yendo.test',
        nombre: 'Paula',
        passwordHash: 'h',
        rol: 'pasajero',
      });
      pedido = {
        pasajeroId: pasajero.id,
        origen: { lat: -34.6037, lng: -58.3816 },
        destino: { lat: -34.5986, lng: -58.4202 },
        estimacion: ESTIMACION_DE_PRUEBA,
        solicitadoEn: FECHA,
      };
    });

    async function choferListo(): Promise<string> {
      const numero = ++siguiente;
      const { usuario } = await repos.choferes.registrar(
        { email: `chofer${numero}@yendo.test`, nombre: `Chofer ${numero}`, passwordHash: 'h', rol: 'chofer' },
        { patente: `AA${String(numero).padStart(3, '0')}BB`, marca: 'Fiat', modelo: 'Cronos', color: 'Gris' },
      );
      await repos.choferes.habilitar(usuario.id, FECHA);
      await repos.choferes.cambiarDisponibilidad(usuario.id, true);
      return usuario.id;
    }

    // Entrega todo lo pendiente y devuelve lo entregado, en orden.
    async function entregarTodo(limite = 100): Promise<Evento[]> {
      const entregados: Evento[] = [];
      await repos.outbox.despachar(limite, async (evento) => void entregados.push(evento), ENTREGA);
      return entregados;
    }

    it('crear un viaje deja su ViajeSolicitado, con un id y la fecha de la solicitud', async () => {
      const viaje = await repos.viajes.crear(pedido);

      const [evento, ...otros] = await entregarTodo();

      expect(otros).toEqual([]);
      expect(evento).toEqual({
        id: expect.any(String),
        tipo: 'ViajeSolicitado',
        ocurridoEn: FECHA,
        datos: {
          viajeId: viaje.id,
          pasajeroId: pedido.pasajeroId,
          origen: pedido.origen,
          destino: pedido.destino,
          tarifaEstimadaCentavos: ESTIMACION_DE_PRUEBA.tarifaCentavos,
        },
      });
    });

    it('cada cambio deja su evento, y se entregan en el orden en que pasaron', async () => {
      const chofer = await choferListo();
      const viaje = await repos.viajes.crear(pedido);
      await repos.viajes.aceptar(viaje.id, chofer, FECHA);
      await repos.viajes.cambiarEstado(viaje.id, {
        hacia: 'cancelado_por_pasajero',
        actor: 'pasajero',
        fecha: FECHA,
        motivo: 'Me llevaron',
      });

      const entregados = await entregarTodo();

      expect(entregados.map((e) => e.tipo)).toEqual(['ViajeSolicitado', 'ViajeAsignado', 'ViajeCancelado']);
      expect(entregados[1]!.datos).toEqual({ viajeId: viaje.id, pasajeroId: pedido.pasajeroId, choferId: chofer });
      expect(new Set(entregados.map((e) => e.id)).size).toBe(3);
    });

    it('un cambio rechazado no deja evento: el evento va con el cambio o no va', async () => {
      const [primero, segundo] = [await choferListo(), await choferListo()];
      const viaje = await repos.viajes.crear(pedido);
      await repos.viajes.aceptar(viaje.id, primero, FECHA);

      await expect(repos.viajes.aceptar(viaje.id, segundo, FECHA)).rejects.toBeInstanceOf(ViajeNoDisponible);

      const asignados = (await entregarTodo()).filter((e) => e.tipo === 'ViajeAsignado');
      expect(asignados.map((e) => e.datos)).toEqual([expect.objectContaining({ choferId: primero })]);
    });

    it('un evento entregado no se vuelve a entregar', async () => {
      await repos.viajes.crear(pedido);

      expect(await entregarTodo()).toHaveLength(1);
      expect(await entregarTodo()).toEqual([]);
    });

    it('entrega como mucho `limite` por vez, los más viejos primero', async () => {
      const viajes = [await repos.viajes.crear(pedido), await repos.viajes.crear(pedido), await repos.viajes.crear(pedido)];

      const primeros = await entregarTodo(2);
      const resto = await entregarTodo(2);

      expect([...primeros, ...resto].map((e) => (e.datos as { viajeId: string }).viajeId)).toEqual(viajes.map((v) => v.id));
      expect(primeros).toHaveLength(2);
    });

    it('si la entrega falla, el evento sigue pendiente y los que vienen atrás esperan', async () => {
      const [primero, segundo] = [await repos.viajes.crear(pedido), await repos.viajes.crear(pedido)];

      const resultado = await repos.outbox.despachar(
        10,
        async () => {
          throw new Error('el consumidor no contesta');
        },
        ENTREGA,
      );

      expect(resultado).toEqual({
        entregados: 0,
        fallido: { id: expect.any(String), tipo: 'ViajeSolicitado', error: 'el consumidor no contesta', descartado: false },
      });
      const reintento = await entregarTodo();
      expect(reintento.map((e) => (e.datos as { viajeId: string }).viajeId)).toEqual([primero.id, segundo.id]);
      expect(reintento[0]!.id).toBe(resultado.fallido!.id);
    });

    it('si falla a la mitad del lote, quedan entregados los anteriores', async () => {
      await repos.viajes.crear(pedido);
      await repos.viajes.crear(pedido);
      let llamadas = 0;

      const resultado = await repos.outbox.despachar(
        10,
        async () => {
          if (++llamadas === 2) throw new Error('falla el segundo');
        },
        ENTREGA,
      );

      expect(resultado.entregados).toBe(1);
      expect(await entregarTodo()).toHaveLength(1);
    });

    it(`después de ${MAX_INTENTOS} intentos fallidos lo descarta y siguen los demás`, async () => {
      await repos.viajes.crear(pedido);
      const segundo = await repos.viajes.crear(pedido);
      const fallar = async () => {
        throw new Error('siempre falla');
      };

      for (let intento = 1; intento < MAX_INTENTOS; intento++) {
        expect((await repos.outbox.despachar(10, fallar, ENTREGA)).fallido?.descartado).toBe(false);
      }
      expect((await repos.outbox.despachar(10, fallar, ENTREGA)).fallido?.descartado).toBe(true);

      const restantes = await entregarTodo();
      expect(restantes.map((e) => (e.datos as { viajeId: string }).viajeId)).toEqual([segundo.id]);
    });

    it('sin eventos pendientes no entrega nada', async () => {
      expect(await repos.outbox.despachar(10, async () => {}, ENTREGA)).toEqual({ entregados: 0 });
    });

    describe('delViaje (#21: lo que se perdió el seguimiento)', () => {
      // Un viaje con tres eventos (solicitado, asignado, en camino) y otro viaje
      // aparte, para ver que no se mezclan.
      async function dosViajes() {
        const chofer = await choferListo();
        const viaje = await repos.viajes.crear(pedido);
        const otro = await repos.viajes.crear(pedido);
        await repos.viajes.aceptar(viaje.id, chofer, FECHA);
        await repos.viajes.cambiarEstado(viaje.id, { hacia: 'chofer_en_camino', actor: 'chofer', fecha: FECHA });
        return { viaje, otro };
      }

      it('devuelve los eventos del viaje en orden, entregados o no', async () => {
        const { viaje } = await dosViajes();
        await entregarTodo(2);

        const eventos = await repos.outbox.delViaje(viaje.id, null);

        expect(eventos.map((e) => e.tipo)).toEqual(['ViajeSolicitado', 'ViajeAsignado', 'ChoferEnCamino']);
        expect(eventos.every((e) => e.datos.viajeId === viaje.id)).toBe(true);
      });

      it('con despuesDe, solo los que vinieron después de ese', async () => {
        const { viaje } = await dosViajes();
        const [, asignado] = await repos.outbox.delViaje(viaje.id, null);

        const despues = await repos.outbox.delViaje(viaje.id, asignado!.id);

        expect(despues.map((e) => e.tipo)).toEqual(['ChoferEnCamino']);
      });

      it('con el id del último, no hay nada nuevo', async () => {
        const { viaje } = await dosViajes();
        const ultimo = (await repos.outbox.delViaje(viaje.id, null)).at(-1)!;

        expect(await repos.outbox.delViaje(viaje.id, ultimo.id)).toEqual([]);
      });

      it('con un id que no existe o que es de otro viaje, los devuelve todos', async () => {
        const { viaje, otro } = await dosViajes();
        const [deOtro] = await repos.outbox.delViaje(otro.id, null);

        expect(await repos.outbox.delViaje(viaje.id, '8d0c6c1e-2b9a-4f43-9a51-6f7f3c1d2e4b')).toHaveLength(3);
        expect(await repos.outbox.delViaje(viaje.id, 'no-es-un-uuid')).toHaveLength(3);
        expect(await repos.outbox.delViaje(viaje.id, deOtro!.id)).toHaveLength(3);
      });
    });
  });
}

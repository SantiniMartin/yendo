import { beforeEach, describe, expect, it } from 'vitest';
import { ChoferNoDisponible, ChoferNoHabilitado } from '../../src/dominio/chofer.js';
import type { ChoferRepositorio } from '../../src/dominio/puertos/choferes.js';
import type { UsuarioRepositorio } from '../../src/dominio/puertos/usuarios.js';
import {
  AsignarSinAceptar,
  FinalizarSinTarifa,
  ViajeNoEncontrado,
  type NuevoViaje,
  type ViajeRepositorio,
} from '../../src/dominio/puertos/viajes.js';
import { MotivoObligatorio, TransicionInvalida, ViajeNoDisponible } from '../../src/dominio/viaje.js';

import { ESTIMACION_DE_PRUEBA } from '../ayudantes/viajes.js';

export interface RepositoriosViajes {
  viajes: ViajeRepositorio;
  choferes: ChoferRepositorio;
  usuarios: UsuarioRepositorio;
}

// Contrato de ViajeRepositorio: lo corren la versión en memoria y la de
// PostgreSQL. Las carreras de verdad (varias conexiones a la vez) están en
// tests/integracion/concurrencia.test.ts (#17).
export function probarContratoViajeRepositorio(nombre: string, crear: () => Promise<RepositoriosViajes>) {
  const FECHA = new Date('2026-11-09T15:00:00Z');
  const ID_INEXISTENTE = '8d0c6c1e-2b9a-4f43-9a51-6f7f3c1d2e4b';

  describe(`ViajeRepositorio (${nombre})`, () => {
    let repos: RepositoriosViajes;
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

    async function chofer({ habilitado = true, disponible = true } = {}): Promise<string> {
      const numero = ++siguiente;
      const { usuario } = await repos.choferes.registrar(
        { email: `chofer${numero}@yendo.test`, nombre: `Chofer ${numero}`, passwordHash: 'h', rol: 'chofer' },
        { patente: `AA${String(numero).padStart(3, '0')}BB`, marca: 'Fiat', modelo: 'Cronos', color: 'Gris' },
      );
      if (habilitado) await repos.choferes.habilitar(usuario.id, FECHA);
      if (disponible) await repos.choferes.cambiarDisponibilidad(usuario.id, true);
      return usuario.id;
    }

    describe('crear y buscar', () => {
      it('crea el viaje solicitado, sin chofer y sin historial', async () => {
        const viaje = await repos.viajes.crear(pedido);
        // La fecha de la solicitud no es parte del viaje: va en su evento (#41).
        const { pasajeroId, origen, destino, estimacion } = pedido;

        expect(viaje).toMatchObject({ pasajeroId, origen, destino, estimacion, choferId: null, estado: 'solicitado' });
        expect(viaje.historial).toEqual([]);
        expect(await repos.viajes.buscarPorId(viaje.id)).toEqual(viaje);
      });

      it('guarda la estimación y la devuelve igual al buscar el viaje', async () => {
        const viaje = await repos.viajes.crear(pedido);

        expect(viaje.estimacion).toEqual(pedido.estimacion);
        expect((await repos.viajes.buscarPorId(viaje.id))?.estimacion).toEqual(pedido.estimacion);
      });

      it('devuelve null para un id que no existe o no es válido', async () => {
        expect(await repos.viajes.buscarPorId(ID_INEXISTENTE)).toBeNull();
        expect(await repos.viajes.buscarPorId('no-es-un-uuid')).toBeNull();
      });
    });

    describe('aceptar', () => {
      it('asigna el chofer y deja el cambio en el historial', async () => {
        const { id } = await repos.viajes.crear(pedido);
        const choferId = await chofer();

        const aceptado = await repos.viajes.aceptar(id, choferId, FECHA);

        expect(aceptado).toMatchObject({ estado: 'asignado', choferId });
        expect(aceptado.historial).toEqual([
          { desde: 'solicitado', hacia: 'asignado', actor: 'chofer', fecha: FECHA, motivo: null },
        ]);
        expect(await repos.viajes.buscarPorId(id)).toEqual(aceptado);
      });

      it('rechaza un viaje que no existe', async () => {
        const choferId = await chofer();

        await expect(repos.viajes.aceptar(ID_INEXISTENTE, choferId, FECHA)).rejects.toBeInstanceOf(ViajeNoEncontrado);
        await expect(repos.viajes.aceptar('no-es-un-uuid', choferId, FECHA)).rejects.toBeInstanceOf(
          ViajeNoEncontrado,
        );
      });

      it('el segundo chofer recibe ViajeNoDisponible y el viaje sigue con el primero', async () => {
        const { id } = await repos.viajes.crear(pedido);
        const primero = await chofer();
        const segundo = await chofer();
        await repos.viajes.aceptar(id, primero, FECHA);

        await expect(repos.viajes.aceptar(id, segundo, FECHA)).rejects.toBeInstanceOf(ViajeNoDisponible);
        expect((await repos.viajes.buscarPorId(id))?.choferId).toBe(primero);
      });

      it('rechaza un viaje cancelado', async () => {
        const { id } = await repos.viajes.crear(pedido);
        await repos.viajes.cambiarEstado(id, {
          hacia: 'cancelado_por_pasajero',
          actor: 'pasajero',
          fecha: FECHA,
          motivo: 'Ya no lo necesito',
        });

        await expect(repos.viajes.aceptar(id, await chofer(), FECHA)).rejects.toBeInstanceOf(ViajeNoDisponible);
      });

      it('rechaza un chofer sin habilitar o que no es chofer', async () => {
        const { id } = await repos.viajes.crear(pedido);

        await expect(
          repos.viajes.aceptar(id, await chofer({ habilitado: false, disponible: false }), FECHA),
        ).rejects.toBeInstanceOf(ChoferNoHabilitado);
        await expect(repos.viajes.aceptar(id, pedido.pasajeroId, FECHA)).rejects.toBeInstanceOf(ChoferNoHabilitado);
        expect((await repos.viajes.buscarPorId(id))?.estado).toBe('solicitado');
      });

      it('rechaza un chofer que no está disponible', async () => {
        const { id } = await repos.viajes.crear(pedido);

        await expect(repos.viajes.aceptar(id, await chofer({ disponible: false }), FECHA)).rejects.toBeInstanceOf(
          ChoferNoDisponible,
        );
      });

      it('un chofer con un viaje activo no puede aceptar otro', async () => {
        const primero = await repos.viajes.crear(pedido);
        const segundo = await repos.viajes.crear(pedido);
        const choferId = await chofer();
        await repos.viajes.aceptar(primero.id, choferId, FECHA);

        await expect(repos.viajes.aceptar(segundo.id, choferId, FECHA)).rejects.toBeInstanceOf(ChoferNoDisponible);
        expect((await repos.viajes.buscarPorId(segundo.id))?.estado).toBe('solicitado');
      });

      it('cuando su viaje se cancela, el chofer queda libre para aceptar otro', async () => {
        const primero = await repos.viajes.crear(pedido);
        const segundo = await repos.viajes.crear(pedido);
        const choferId = await chofer();
        await repos.viajes.aceptar(primero.id, choferId, FECHA);
        await repos.viajes.cambiarEstado(primero.id, {
          hacia: 'cancelado_por_pasajero',
          actor: 'pasajero',
          fecha: FECHA,
          motivo: 'Se demoraba',
        });

        expect((await repos.viajes.aceptar(segundo.id, choferId, FECHA)).choferId).toBe(choferId);
      });

      it('de muchas aceptaciones simultáneas del mismo viaje, gana una sola', async () => {
        const { id } = await repos.viajes.crear(pedido);
        const choferes = await Promise.all(Array.from({ length: 5 }, () => chofer()));

        const resultados = await Promise.allSettled(choferes.map((c) => repos.viajes.aceptar(id, c, FECHA)));

        const ganadores = resultados.filter((r) => r.status === 'fulfilled');
        expect(ganadores).toHaveLength(1);
        for (const r of resultados) {
          if (r.status === 'rejected') expect(r.reason).toBeInstanceOf(ViajeNoDisponible);
        }
        expect((await repos.viajes.buscarPorId(id))?.historial).toHaveLength(1);
      });
    });

    describe('cambiarEstado', () => {
      it('cancela con motivo y conserva el chofer en el historial', async () => {
        const { id } = await repos.viajes.crear(pedido);
        const choferId = await chofer();
        await repos.viajes.aceptar(id, choferId, FECHA);

        const cancelado = await repos.viajes.cambiarEstado(id, {
          hacia: 'cancelado_por_pasajero',
          actor: 'pasajero',
          fecha: FECHA,
          motivo: 'Se demoraba',
        });

        expect(cancelado).toMatchObject({ estado: 'cancelado_por_pasajero', choferId });
        expect(cancelado.historial.map((c) => c.hacia)).toEqual(['asignado', 'cancelado_por_pasajero']);
        expect(await repos.viajes.buscarPorId(id)).toEqual(cancelado);
      });

      it('un cambio inválido no toca nada', async () => {
        const viaje = await repos.viajes.crear(pedido);

        await expect(
          repos.viajes.cambiarEstado(viaje.id, { hacia: 'en_curso', actor: 'chofer', fecha: FECHA }),
        ).rejects.toBeInstanceOf(TransicionInvalida);
        await expect(
          repos.viajes.cambiarEstado(viaje.id, { hacia: 'cancelado_por_pasajero', actor: 'pasajero', fecha: FECHA }),
        ).rejects.toBeInstanceOf(MotivoObligatorio);
        expect(await repos.viajes.buscarPorId(viaje.id)).toEqual(viaje);
      });

      it('no sirve para asignar: eso es aceptar()', async () => {
        const { id } = await repos.viajes.crear(pedido);

        await expect(
          repos.viajes.cambiarEstado(id, { hacia: 'asignado', actor: 'chofer', fecha: FECHA }),
        ).rejects.toBeInstanceOf(AsignarSinAceptar);
      });

      it('rechaza un viaje que no existe', async () => {
        await expect(
          repos.viajes.cambiarEstado(ID_INEXISTENTE, { hacia: 'en_curso', actor: 'chofer', fecha: FECHA }),
        ).rejects.toBeInstanceOf(ViajeNoEncontrado);
      });

      it('no sirve para finalizar: eso es finalizar(), que guarda la tarifa final', async () => {
        const { id } = await repos.viajes.crear(pedido);

        await expect(
          repos.viajes.cambiarEstado(id, { hacia: 'finalizado', actor: 'chofer', fecha: FECHA }),
        ).rejects.toBeInstanceOf(FinalizarSinTarifa);
      });
    });

    describe('finalizar (#27)', () => {
      const FIN = new Date('2026-11-09T15:20:00Z');
      const TARIFA_FINAL = { metros: 4100, segundos: 900, tarifaCentavos: 343_500 };

      // Un viaje aceptado, con el chofer en camino y el pasajero arriba.
      async function viajeEnCurso(): Promise<{ id: string; choferId: string }> {
        const { id } = await repos.viajes.crear(pedido);
        const choferId = await chofer();
        await repos.viajes.aceptar(id, choferId, FECHA);
        await repos.viajes.cambiarEstado(id, { hacia: 'chofer_en_camino', actor: 'chofer', fecha: FECHA });
        await repos.viajes.cambiarEstado(id, { hacia: 'en_curso', actor: 'chofer', fecha: FECHA });
        return { id, choferId };
      }

      it('finaliza el viaje y guarda la tarifa final junto a la estimación', async () => {
        const { id } = await viajeEnCurso();

        const finalizado = await repos.viajes.finalizar(id, TARIFA_FINAL, FIN);

        expect(finalizado).toMatchObject({ estado: 'finalizado', tarifaFinal: TARIFA_FINAL });
        expect(finalizado.estimacion).toEqual(pedido.estimacion);
        expect(finalizado.historial.at(-1)).toEqual({
          desde: 'en_curso',
          hacia: 'finalizado',
          actor: 'chofer',
          fecha: FIN,
          motivo: null,
        });
        expect(await repos.viajes.buscarPorId(id)).toEqual(finalizado);
      });

      it('un viaje sin finalizar no tiene tarifa final', async () => {
        const { id } = await viajeEnCurso();

        expect((await repos.viajes.buscarPorId(id))?.tarifaFinal).toBeNull();
      });

      it('un viaje que no está en curso no se finaliza, y no cambia nada', async () => {
        const { id } = await repos.viajes.crear(pedido);
        await repos.viajes.aceptar(id, await chofer(), FECHA);
        const antes = await repos.viajes.buscarPorId(id);

        await expect(repos.viajes.finalizar(id, TARIFA_FINAL, FIN)).rejects.toBeInstanceOf(TransicionInvalida);
        expect(await repos.viajes.buscarPorId(id)).toEqual(antes);
      });

      it('dos finalizaciones a la vez: una sola queda en el historial', async () => {
        const { id } = await viajeEnCurso();

        const resultados = await Promise.allSettled([
          repos.viajes.finalizar(id, TARIFA_FINAL, FIN),
          repos.viajes.finalizar(id, TARIFA_FINAL, FIN),
        ]);

        expect(resultados.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
        const rechazo = resultados.find((r) => r.status === 'rejected');
        expect(rechazo?.reason).toBeInstanceOf(TransicionInvalida);
        const final = await repos.viajes.buscarPorId(id);
        expect(final?.historial.filter((c) => c.hacia === 'finalizado')).toHaveLength(1);
      });

      it('al finalizar, el chofer queda libre para aceptar otro viaje', async () => {
        const { id, choferId } = await viajeEnCurso();
        const otro = await repos.viajes.crear(pedido);

        await repos.viajes.finalizar(id, TARIFA_FINAL, FIN);

        expect((await repos.viajes.aceptar(otro.id, choferId, FIN)).choferId).toBe(choferId);
      });

      it('rechaza un viaje que no existe', async () => {
        await expect(repos.viajes.finalizar(ID_INEXISTENTE, TARIFA_FINAL, FIN)).rejects.toBeInstanceOf(
          ViajeNoEncontrado,
        );
        await expect(repos.viajes.finalizar('no-es-un-uuid', TARIFA_FINAL, FIN)).rejects.toBeInstanceOf(
          ViajeNoEncontrado,
        );
      });
    });

    describe('listar (#27: historial y panel)', () => {
      // Cada viaje con su propia hora, así el orden no depende de un empate.
      const aLas = (minuto: number) => ({ ...pedido, solicitadoEn: new Date(FECHA.getTime() + minuto * 60_000) });

      it('los del pasajero, del más nuevo al más viejo, con su historial', async () => {
        const viejo = await repos.viajes.crear(aLas(0));
        const nuevo = await repos.viajes.crear(aLas(5));
        await repos.viajes.aceptar(nuevo.id, await chofer(), FECHA);

        const viajes = await repos.viajes.listar({ pasajeroId: pedido.pasajeroId, limite: 10 });

        expect(viajes.map((v) => v.id)).toEqual([nuevo.id, viejo.id]);
        expect(viajes[0]!.historial.map((c) => c.hacia)).toEqual(['asignado']);
        expect(viajes[1]!.historial).toEqual([]);
      });

      it('los del chofer: solo los que llevó él', async () => {
        const suyo = await repos.viajes.crear(aLas(0));
        const ajeno = await repos.viajes.crear(aLas(1));
        const choferId = await chofer();
        await repos.viajes.aceptar(suyo.id, choferId, FECHA);
        await repos.viajes.aceptar(ajeno.id, await chofer(), FECHA);

        expect((await repos.viajes.listar({ choferId, limite: 10 })).map((v) => v.id)).toEqual([suyo.id]);
      });

      it('solo los que no terminaron', async () => {
        const enCurso = await repos.viajes.crear(aLas(0));
        const cancelado = await repos.viajes.crear(aLas(1));
        await repos.viajes.cambiarEstado(cancelado.id, {
          hacia: 'cancelado_por_pasajero',
          actor: 'pasajero',
          fecha: FECHA,
          motivo: 'Ya no',
        });

        expect((await repos.viajes.listar({ soloEnCurso: true, limite: 10 })).map((v) => v.id)).toEqual([enCurso.id]);
      });

      it('respeta el límite y un id inválido no trae nada', async () => {
        for (let i = 0; i < 3; i++) await repos.viajes.crear(aLas(i));

        expect(await repos.viajes.listar({ pasajeroId: pedido.pasajeroId, limite: 2 })).toHaveLength(2);
        expect(await repos.viajes.listar({ pasajeroId: 'no-es-un-uuid', limite: 10 })).toEqual([]);
      });
    });
  });
}

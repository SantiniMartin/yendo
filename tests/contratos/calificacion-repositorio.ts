import { beforeEach, describe, expect, it } from 'vitest';
import { CalificacionDuplicada, type Calificacion } from '../../src/dominio/calificacion.js';
import type { Evento } from '../../src/dominio/eventos.js';
import type { CalificacionRepositorio } from '../../src/dominio/puertos/calificaciones.js';
import type { ChoferRepositorio } from '../../src/dominio/puertos/choferes.js';
import type { Outbox } from '../../src/dominio/puertos/eventos.js';
import type { UsuarioRepositorio } from '../../src/dominio/puertos/usuarios.js';
import type { ViajeRepositorio } from '../../src/dominio/puertos/viajes.js';
import { ESTIMACION_DE_PRUEBA } from '../ayudantes/viajes.js';

export interface RepositoriosCalificaciones {
  calificaciones: CalificacionRepositorio;
  outbox: Outbox;
  viajes: ViajeRepositorio;
  choferes: ChoferRepositorio;
  usuarios: UsuarioRepositorio;
}

// Contrato de CalificacionRepositorio (#25, #26): lo corren la versión en
// memoria y la de PostgreSQL. En PostgreSQL, las carreras se prueban de
// verdad: cada registrar() usa su propia conexión del pool. En el doble click
// los dos INSERT compiten por la restricción UNIQUE; en el promedio, varias
// transacciones suman a la misma fila a la vez.
export function probarContratoCalificacionRepositorio(
  nombre: string,
  crear: () => Promise<RepositoriosCalificaciones>,
) {
  const FECHA = new Date('2026-11-29T15:00:00Z');

  describe(`CalificacionRepositorio (${nombre})`, () => {
    let repos: RepositoriosCalificaciones;
    let viajeId: string;
    let pasajeroId: string;
    let choferId: string;

    // Un viaje de punta a punta: la base exige que exista (clave foránea).
    beforeEach(async () => {
      repos = await crear();
      pasajeroId = (
        await repos.usuarios.crear({ email: 'paula@yendo.test', nombre: 'Paula', passwordHash: 'h', rol: 'pasajero' })
      ).id;
      const { usuario } = await repos.choferes.registrar(
        { email: 'carlos@yendo.test', nombre: 'Carlos', passwordHash: 'h', rol: 'chofer' },
        { patente: 'AC123DE', marca: 'Fiat', modelo: 'Cronos', color: 'Gris' },
      );
      choferId = usuario.id;
      await repos.choferes.habilitar(choferId, FECHA);
      await repos.choferes.cambiarDisponibilidad(choferId, true);
      viajeId = await viajeFinalizado();
    });

    // Un viaje de pasajeroId con choferId, de punta a punta. El chofer puede
    // hacer otro apenas termina el anterior.
    async function viajeFinalizado(): Promise<string> {
      const viaje = await repos.viajes.crear({
        pasajeroId,
        origen: { lat: -34.6037, lng: -58.3816 },
        destino: { lat: -34.5986, lng: -58.4202 },
        estimacion: ESTIMACION_DE_PRUEBA,
        solicitadoEn: FECHA,
      });
      await repos.viajes.aceptar(viaje.id, choferId, FECHA);
      await repos.viajes.cambiarEstado(viaje.id, { hacia: 'chofer_en_camino', actor: 'chofer', fecha: FECHA });
      await repos.viajes.cambiarEstado(viaje.id, { hacia: 'en_curso', actor: 'chofer', fecha: FECHA });
      await repos.viajes.finalizar(viaje.id, ESTIMACION_DE_PRUEBA, FECHA);
      return viaje.id;
    }

    const delPasajero = (puntaje = 5, viaje = viajeId): Calificacion => ({
      viajeId: viaje,
      parte: 'pasajero',
      calificadorId: pasajeroId,
      calificadoId: choferId,
      puntaje,
      creadaEn: FECHA,
    });
    const delChofer = (puntaje = 4): Calificacion => ({
      viajeId,
      parte: 'chofer',
      calificadorId: choferId,
      calificadoId: pasajeroId,
      puntaje,
      creadaEn: FECHA,
    });

    // Los eventos de calificación que quedaron en la outbox.
    async function eventosDeCalificacion(): Promise<Evento[]> {
      const entregados: Evento[] = [];
      await repos.outbox.despachar(100, async (evento) => void entregados.push(evento), FECHA);
      return entregados.filter((e) => e.tipo === 'CalificacionRegistrada');
    }

    it('guarda la calificación y la devuelve igual', async () => {
      expect(await repos.calificaciones.registrar(delPasajero())).toEqual(delPasajero());
    });

    it('cada parte califica una vez: pasajero y chofer pueden calificar el mismo viaje', async () => {
      await repos.calificaciones.registrar(delPasajero());

      expect(await repos.calificaciones.registrar(delChofer())).toEqual(delChofer());
    });

    it('la misma parte no califica dos veces, aunque cambie el puntaje', async () => {
      await repos.calificaciones.registrar(delPasajero(5));

      await expect(repos.calificaciones.registrar(delPasajero(1))).rejects.toBeInstanceOf(CalificacionDuplicada);
    });

    it('deja el evento CalificacionRegistrada en la outbox, en el mismo paso', async () => {
      await repos.calificaciones.registrar(delPasajero(5));

      const eventos = await eventosDeCalificacion();
      expect(eventos).toHaveLength(1);
      expect(eventos[0]).toMatchObject({
        tipo: 'CalificacionRegistrada',
        datos: { viajeId, calificadorId: pasajeroId, calificadoId: choferId, puntaje: 5 },
      });
    });

    it('si es duplicada, no deja un segundo evento', async () => {
      await repos.calificaciones.registrar(delPasajero());
      await repos.calificaciones.registrar(delPasajero()).catch(() => {});

      expect(await eventosDeCalificacion()).toHaveLength(1);
    });

    it('doble click: dos envíos iguales a la vez guardan uno solo', async () => {
      const resultados = await Promise.allSettled([
        repos.calificaciones.registrar(delPasajero()),
        repos.calificaciones.registrar(delPasajero()),
      ]);

      expect(resultados.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      const rechazo = resultados.find((r) => r.status === 'rejected');
      expect(rechazo?.reason).toBeInstanceOf(CalificacionDuplicada);
      expect(await eventosDeCalificacion()).toHaveLength(1);
    });

    it('diez envíos iguales a la vez: uno guardado y nueve duplicados', async () => {
      const resultados = await Promise.allSettled(
        Array.from({ length: 10 }, () => repos.calificaciones.registrar(delPasajero())),
      );

      expect(resultados.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      for (const r of resultados) {
        if (r.status === 'rejected') expect(r.reason).toBeInstanceOf(CalificacionDuplicada);
      }
      expect(await eventosDeCalificacion()).toHaveLength(1);
    });

    describe('promedio (#26)', () => {
      const resumenDe = async (usuarioId: string) => (await repos.calificaciones.resumenes([usuarioId])).get(usuarioId);

      it('sin calificaciones, el usuario no aparece en los resúmenes', async () => {
        expect(await repos.calificaciones.resumenes([choferId, pasajeroId])).toEqual(new Map());
      });

      it('la calificación suma al promedio del calificado, no al del que califica', async () => {
        await repos.calificaciones.registrar(delPasajero(4));

        expect(await resumenDe(choferId)).toEqual({ cantidad: 1, suma: 4 });
        expect(await resumenDe(pasajeroId)).toBeUndefined();
      });

      it('cada parte suma al promedio del otro', async () => {
        await repos.calificaciones.registrar(delPasajero(5));
        await repos.calificaciones.registrar(delChofer(3));

        expect(await repos.calificaciones.resumenes([choferId, pasajeroId])).toEqual(
          new Map([
            [choferId, { cantidad: 1, suma: 5 }],
            [pasajeroId, { cantidad: 1, suma: 3 }],
          ]),
        );
      });

      it('una calificación duplicada no cuenta dos veces', async () => {
        await repos.calificaciones.registrar(delPasajero(5));
        await repos.calificaciones.registrar(delPasajero(1)).catch(() => {});

        expect(await resumenDe(choferId)).toEqual({ cantidad: 1, suma: 5 });
      });

      it('ids desconocidos o mal formados no aparecen y no rompen', async () => {
        await repos.calificaciones.registrar(delPasajero(5));

        const resumenes = await repos.calificaciones.resumenes([
          choferId,
          '8d0c6c1e-2b9a-4f43-9a51-6f7f3c1d2e4b',
          'no-es-un-uuid',
        ]);

        expect([...resumenes.keys()]).toEqual([choferId]);
      });

      // El test de carrera del recálculo. Diez viajes del mismo chofer
      // calificados a la vez: si el promedio se leyera, se calculara en la
      // aplicación y se escribiera, varias transacciones leerían el mismo valor
      // y las últimas pisarían a las primeras (cantidad < 10). Además cada
      // calificación llega dos veces (doble click): las repetidas no cuentan.
      it('carrera: diez calificaciones distintas al mismo chofer a la vez, cada una dos veces, cuentan las diez', async () => {
        const viajes = [viajeId];
        for (let i = 1; i < 10; i++) viajes.push(await viajeFinalizado());
        const puntajes = [5, 4, 3, 2, 1, 5, 4, 3, 2, 1];

        const resultados = await Promise.allSettled(
          viajes.flatMap((viaje, i) => [
            repos.calificaciones.registrar(delPasajero(puntajes[i], viaje)),
            repos.calificaciones.registrar(delPasajero(puntajes[i], viaje)),
          ]),
        );

        expect(resultados.filter((r) => r.status === 'fulfilled')).toHaveLength(10);
        for (const r of resultados) {
          if (r.status === 'rejected') expect(r.reason).toBeInstanceOf(CalificacionDuplicada);
        }
        expect(await resumenDe(choferId)).toEqual({ cantidad: 10, suma: 30 });
        expect(await eventosDeCalificacion()).toHaveLength(10);
      });
    });
  });
}

import { setTimeout as esperar } from 'node:timers/promises';
import { describe, expect, it } from 'vitest';
import type { Evento } from '../../src/dominio/eventos.js';
import { MAX_INTENTOS, type Outbox } from '../../src/dominio/puertos/eventos.js';
import { DespachadorOutbox } from '../../src/infra/eventos/despachador-outbox.js';
import { PublicadorEventosMemoria } from '../../src/infra/eventos/publicador-memoria.js';
import { OutboxMemoria } from '../../src/infra/memoria/outbox-memoria.js';
import { RelojFijo } from '../../src/infra/memoria/reloj-fijo.js';
import { crearRegistro } from '../../src/infra/registro.js';
import type { LineaDeLog } from '../ayudantes/registro.js';

// El proceso que entrega los eventos de la outbox (#41).

const FECHA = new Date('2026-11-20T15:00:00Z');

function armar(outbox: Outbox = new OutboxMemoria(), opciones = {}) {
  const lineas: LineaDeLog[] = [];
  const registro = crearRegistro('info', { write: (linea: string) => void lineas.push(JSON.parse(linea)) });
  const publicador = new PublicadorEventosMemoria();
  const recibidos: Evento[] = [];
  publicador.suscribir('*', async (evento) => void recibidos.push(evento));
  const despachador = new DespachadorOutbox(outbox, publicador, new RelojFijo(FECHA), registro, opciones);
  return { despachador, publicador, recibidos, lineas };
}

function agregarEventos(outbox: OutboxMemoria, cantidad: number): void {
  for (let i = 0; i < cantidad; i++) {
    outbox.agregar({
      tipo: 'ViajeFinalizado',
      ocurridoEn: FECHA,
      datos: { viajeId: `v${i}`, pasajeroId: 'p', choferId: 'c', tarifaFinalCentavos: 330_000 },
    });
  }
}

describe('DespachadorOutbox', () => {
  it('procesar() entrega los pendientes a los suscriptores y devuelve cuántos', async () => {
    const outbox = new OutboxMemoria();
    agregarEventos(outbox, 3);
    const { despachador, recibidos } = armar(outbox);

    expect(await despachador.procesar()).toBe(3);
    expect(recibidos.map((e) => (e.datos as { viajeId: string }).viajeId)).toEqual(['v0', 'v1', 'v2']);
    expect(await despachador.procesar()).toBe(0);
  });

  it('solo le entrega a cada suscriptor los tipos que pidió', async () => {
    const outbox = new OutboxMemoria();
    agregarEventos(outbox, 1);
    outbox.agregar({ tipo: 'ViajeAsignado', ocurridoEn: FECHA, datos: { viajeId: 'v9', pasajeroId: 'p', choferId: 'c' } });
    const { despachador, publicador } = armar(outbox);
    const asignados: string[] = [];
    publicador.suscribir('ViajeAsignado', async (evento) => void asignados.push(evento.id));

    await despachador.procesar();

    expect(asignados).toHaveLength(1);
  });

  it('si un suscriptor falla, lo registra y el evento queda para la próxima pasada', async () => {
    const outbox = new OutboxMemoria();
    agregarEventos(outbox, 1);
    const { despachador, publicador, lineas } = armar(outbox);
    let fallar = true;
    publicador.suscribir('*', async () => {
      if (fallar) throw new Error('no contesta');
    });

    expect(await despachador.procesar()).toBe(0);
    expect(lineas.at(-1)).toMatchObject({
      level: 'error',
      tipo: 'ViajeFinalizado',
      mensaje: 'no contesta',
      descartado: false,
      msg: 'no se pudo entregar un evento: se reintenta en la próxima pasada',
    });

    fallar = false;
    expect(await despachador.procesar()).toBe(1);
  });

  it(`registra cuando un evento se descarta después de ${MAX_INTENTOS} intentos`, async () => {
    const outbox = new OutboxMemoria();
    agregarEventos(outbox, 1);
    const { despachador, publicador, lineas } = armar(outbox);
    publicador.suscribir('*', async () => {
      throw new Error('siempre falla');
    });

    for (let i = 0; i < MAX_INTENTOS; i++) await despachador.procesar();

    expect(lineas.at(-1)).toMatchObject({ descartado: true, msg: 'un evento falló demasiadas veces y se descartó' });
  });

  it('si la outbox no se puede leer, no lanza: lo registra', async () => {
    const rota: Outbox = {
      despachar: async () => {
        throw new Error('connection refused');
      },
      delViaje: async () => [],
    };
    const { despachador, lineas } = armar(rota);

    expect(await despachador.procesar()).toBe(0);
    expect(lineas.at(-1)).toMatchObject({ level: 'error', msg: 'no se pudo leer la outbox' });
  });

  it('iniciado, entrega solo los eventos que van llegando', async () => {
    const outbox = new OutboxMemoria();
    const { despachador, recibidos } = armar(outbox, { intervaloMs: 10 });

    despachador.iniciar();
    agregarEventos(outbox, 2);
    await esperar(60);
    agregarEventos(outbox, 1);
    await esperar(60);
    await despachador.detener();

    expect(recibidos).toHaveLength(3);
  });

  it('con el lote lleno sigue enseguida, sin esperar el intervalo', async () => {
    const outbox = new OutboxMemoria();
    agregarEventos(outbox, 25);
    // Un intervalo largo: si esperara entre lotes, en 100 ms entregaría solo el primero.
    const { despachador, recibidos } = armar(outbox, { intervaloMs: 10_000, lote: 10 });

    despachador.iniciar();
    await esperar(100);
    await despachador.detener();

    expect(recibidos).toHaveLength(25);
  });

  it('detener() espera la pasada en curso y después no entrega nada más', async () => {
    const outbox = new OutboxMemoria();
    agregarEventos(outbox, 1);
    const { despachador, publicador, recibidos } = armar(outbox, { intervaloMs: 10 });
    let terminoLaEntrega = false;
    publicador.suscribir('*', async () => {
      await esperar(50);
      terminoLaEntrega = true;
    });

    despachador.iniciar();
    await esperar(20);
    await despachador.detener();
    expect(terminoLaEntrega).toBe(true);

    agregarEventos(outbox, 1);
    await esperar(50);
    expect(recibidos).toHaveLength(1);
  });
});

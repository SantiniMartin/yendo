import { describe, expect, it } from 'vitest';
import type { Evento } from '../../src/dominio/eventos.js';
import { idempotente, notificarViajes } from '../../src/dominio/suscriptores.js';
import { DeduplicadorMemoria } from '../../src/infra/memoria/deduplicador-memoria.js';
import { NotificadorMemoria } from '../../src/infra/memoria/notificador-memoria.js';

// Los consumidores de eventos (#41): qué avisa cada uno y que el mismo evento
// entregado dos veces tenga un solo efecto.

const FECHA = new Date('2026-11-20T10:00:00Z');

const asignado: Evento = {
  id: 'e1',
  tipo: 'ViajeAsignado',
  ocurridoEn: FECHA,
  datos: { viajeId: 'v1', pasajeroId: 'p1', choferId: 'c1' },
};

const cancelado = (actor: 'pasajero' | 'chofer' | 'operador', choferId: string | null = 'c1'): Evento => ({
  id: `cancelado-${actor}`,
  tipo: 'ViajeCancelado',
  ocurridoEn: FECHA,
  datos: { viajeId: 'v1', pasajeroId: 'p1', choferId, estado: 'cancelado_por_pasajero', actor, motivo: 'Cambio de planes' },
});

describe('notificarViajes', () => {
  it('cuando un chofer acepta, le avisa al pasajero', async () => {
    const notificador = new NotificadorMemoria();

    await notificarViajes(notificador)(asignado);

    expect(notificador.enviadas).toEqual([
      { destinatarioId: 'p1', tipo: 'viaje-aceptado', datos: { viajeId: 'v1', choferId: 'c1' } },
    ]);
  });

  it('cuando termina, le avisa al pasajero', async () => {
    const notificador = new NotificadorMemoria();
    const finalizado: Evento = {
      ...asignado,
      id: 'e2',
      tipo: 'ViajeFinalizado',
      datos: { ...asignado.datos, tarifaFinalCentavos: 330_000 },
    };

    await notificarViajes(notificador)(finalizado);

    expect(notificador.enviadas).toEqual([{ destinatarioId: 'p1', tipo: 'viaje-finalizado', datos: { viajeId: 'v1' } }]);
  });

  it.each([
    ['pasajero', ['c1']],
    ['chofer', ['p1']],
    ['operador', ['p1', 'c1']],
  ] as const)('si cancela el %s, avisa a: %j', async (actor, destinatarios) => {
    const notificador = new NotificadorMemoria();

    await notificarViajes(notificador)(cancelado(actor));

    expect(notificador.enviadas.map((n) => n.destinatarioId)).toEqual(destinatarios);
    expect(notificador.enviadas[0]).toMatchObject({ tipo: 'viaje-cancelado', datos: { motivo: 'Cambio de planes' } });
  });

  it('si el pasajero cancela antes de que haya chofer, no avisa a nadie', async () => {
    const notificador = new NotificadorMemoria();

    await notificarViajes(notificador)(cancelado('pasajero', null));

    expect(notificador.enviadas).toEqual([]);
  });

  it('una solicitud no avisa a nadie (las ofertas a los choferes son #20)', async () => {
    const notificador = new NotificadorMemoria();
    const solicitado: Evento = {
      id: 'e3',
      tipo: 'ViajeSolicitado',
      ocurridoEn: FECHA,
      datos: { viajeId: 'v1', pasajeroId: 'p1', origen: { lat: 0, lng: 0 }, destino: { lat: 1, lng: 1 }, tarifaEstimadaCentavos: 1 },
    };

    await notificarViajes(notificador)(solicitado);

    expect(notificador.enviadas).toEqual([]);
  });
});

describe('idempotente', () => {
  it('el mismo evento entregado dos veces produce un solo efecto', async () => {
    const notificador = new NotificadorMemoria();
    const consumidor = idempotente('notificaciones', new DeduplicadorMemoria(), notificarViajes(notificador));

    await consumidor(asignado);
    await consumidor(structuredClone(asignado));

    expect(notificador.enviadas).toHaveLength(1);
  });

  it('también si las dos entregas llegan a la vez', async () => {
    const notificador = new NotificadorMemoria();
    const consumidor = idempotente('notificaciones', new DeduplicadorMemoria(), notificarViajes(notificador));

    await Promise.all([consumidor(asignado), consumidor(asignado)]);

    expect(notificador.enviadas).toHaveLength(1);
  });

  it('dos consumidores distintos procesan cada uno el mismo evento', async () => {
    const deduplicador = new DeduplicadorMemoria();
    const efectos: string[] = [];

    await idempotente('a', deduplicador, async () => void efectos.push('a'))(asignado);
    await idempotente('b', deduplicador, async () => void efectos.push('b'))(asignado);

    expect(efectos).toEqual(['a', 'b']);
  });

  it('si el efecto falla, la próxima entrega lo vuelve a intentar', async () => {
    let intentos = 0;
    const consumidor = idempotente('falla-una-vez', new DeduplicadorMemoria(), async () => {
      intentos++;
      if (intentos === 1) throw new Error('el notificador no contesta');
    });

    await expect(consumidor(asignado)).rejects.toThrow('no contesta');
    await consumidor(asignado);
    await consumidor(asignado);

    expect(intentos).toBe(2);
  });
});

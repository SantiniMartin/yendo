import { describe, expect, it } from 'vitest';
import type { Evento } from '../../src/dominio/eventos.js';
import type { CanalSse, MensajeSse } from '../../src/infra/http/sse.js';
import { mensajeDeEvento, SeguimientoViajes } from '../../src/infra/tiempo-real/seguimiento.js';

// SeguimientoViajes sin HTTP: con un canal falso que anota lo que recibe.

const FECHA = new Date('2026-11-29T15:00:00Z');

function canalFalso() {
  const recibidos: MensajeSse[] = [];
  let cerrado = false;
  const canal: CanalSse = {
    enviar: (mensaje) => {
      if (!cerrado) recibidos.push(mensaje);
    },
    cerrar: () => {
      cerrado = true;
    },
  };
  return { canal, recibidos, cerrado: () => cerrado };
}

const asignado = (id = 'e1'): Evento => ({
  id,
  tipo: 'ViajeAsignado',
  ocurridoEn: FECHA,
  datos: { viajeId: 'v1', pasajeroId: 'p1', choferId: 'c1' },
});
const enCamino: Evento = {
  id: 'e2',
  tipo: 'ChoferEnCamino',
  ocurridoEn: FECHA,
  datos: { viajeId: 'v1', pasajeroId: 'p1', choferId: 'c1' },
};

function seguidorListo(seguimiento: SeguimientoViajes, viajeId = 'v1', choferId: string | null = null) {
  const falso = canalFalso();
  const seguidor = seguimiento.agregar({ viajeId, usuarioId: 'p1', choferId, canal: falso.canal });
  seguimiento.listo(seguidor, [], null);
  return falso;
}

describe('SeguimientoViajes', () => {
  it('un evento que llega dos veces se manda una sola', () => {
    const seguimiento = new SeguimientoViajes();
    const { recibidos } = seguidorListo(seguimiento);

    seguimiento.alEvento(asignado());
    seguimiento.alEvento(asignado());

    expect(recibidos).toHaveLength(1);
  });

  it('solo reciben los eventos los que siguen ese viaje', () => {
    const seguimiento = new SeguimientoViajes();
    const deEste = seguidorListo(seguimiento, 'v1');
    const deOtro = seguidorListo(seguimiento, 'v2');

    seguimiento.alEvento(asignado());

    expect(deEste.recibidos).toHaveLength(1);
    expect(deOtro.recibidos).toHaveLength(0);
  });

  it('mientras se arma la conexión, lo que llega en vivo espera y sale después de lo perdido', () => {
    const seguimiento = new SeguimientoViajes();
    const { canal, recibidos } = canalFalso();
    const seguidor = seguimiento.agregar({ viajeId: 'v1', usuarioId: 'p1', choferId: null, canal });

    // Llega en vivo mientras el servidor todavía lee el viaje.
    seguimiento.alEvento(enCamino);
    expect(recibidos).toHaveLength(0);

    // Lo perdido incluye el mismo evento que llegó en vivo: va una sola vez.
    seguimiento.listo(seguidor, [asignado(), enCamino], null);

    expect(recibidos.map((m) => m.id)).toEqual(['e1', 'e2']);
  });

  it('la ubicación del chofer llega solo a los que siguen un viaje de ese chofer, desde que lo aceptó', () => {
    const seguimiento = new SeguimientoViajes();
    const { recibidos } = seguidorListo(seguimiento, 'v1', null);
    const ubicacion = { choferId: 'c1', punto: { lat: -34.6, lng: -58.38 }, registradaEn: FECHA };

    seguimiento.alUbicacion(ubicacion);
    expect(recibidos).toHaveLength(0);

    seguimiento.alEvento(asignado());
    seguimiento.alUbicacion(ubicacion);
    seguimiento.alUbicacion({ ...ubicacion, choferId: 'otro' });

    expect(recibidos.map((m) => m.evento)).toEqual(['estado', 'ubicacion']);
  });

  it('al finalizar el viaje cierra la conexión y la saca', () => {
    const seguimiento = new SeguimientoViajes();
    const falso = seguidorListo(seguimiento);

    seguimiento.alEvento({
      id: 'e9',
      tipo: 'ViajeFinalizado',
      ocurridoEn: FECHA,
      datos: { viajeId: 'v1', pasajeroId: 'p1', choferId: 'c1', tarifaFinalCentavos: 300_000 },
    });

    expect(falso.cerrado()).toBe(true);
    expect(seguimiento.cantidad()).toBe(0);
  });

  it('limita las conexiones por usuario', () => {
    const seguimiento = new SeguimientoViajes({ latidoMs: 1000, reintentoMs: 1000, maximoPorUsuario: 1 });
    expect(seguimiento.puedeConectar('p1')).toBe(true);

    seguidorListo(seguimiento);

    expect(seguimiento.puedeConectar('p1')).toBe(false);
    expect(seguimiento.puedeConectar('p2')).toBe(true);
  });
});

describe('mensajeDeEvento', () => {
  it('la calificación nunca sale por el seguimiento: es anónima', () => {
    expect(
      mensajeDeEvento({
        id: 'e1',
        tipo: 'CalificacionRegistrada',
        ocurridoEn: FECHA,
        datos: { viajeId: 'v1', calificadorId: 'p1', calificadoId: 'c1', puntaje: 5 },
      }),
    ).toBeNull();
  });

  it('un cambio de estado sale con su id y sin datos de más', () => {
    expect(mensajeDeEvento(asignado())).toEqual({
      id: 'e1',
      evento: 'estado',
      datos: {
        tipo: 'ViajeAsignado',
        viajeId: 'v1',
        ocurridoEn: '2026-11-29T15:00:00.000Z',
        estado: 'asignado',
        choferId: 'c1',
      },
    });
  });
});

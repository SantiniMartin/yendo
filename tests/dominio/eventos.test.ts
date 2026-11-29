import { describe, expect, it } from 'vitest';
import { eventoDeCambio, eventoDeSolicitud } from '../../src/dominio/eventos.js';
import { asignarChofer, cambiarEstado, crearViaje, finalizarConTarifa, type Viaje } from '../../src/dominio/viaje.js';
import { ESTIMACION_DE_PRUEBA } from '../ayudantes/viajes.js';

// Qué evento corresponde a cada cosa que le pasa a un viaje (#41). Corre sin base.

const FECHA = new Date('2026-11-20T10:00:00Z');
const DESPUES = new Date('2026-11-20T10:05:00Z');
const CHOFER = { id: 'c1', habilitado: true, disponible: true, tieneViajeActivo: false };

const solicitado = (): Viaje =>
  crearViaje({
    id: 'v1',
    pasajeroId: 'p1',
    origen: { lat: -34.6037, lng: -58.3816 },
    destino: { lat: -34.5986, lng: -58.4202 },
    estimacion: ESTIMACION_DE_PRUEBA,
  });
const asignado = () => asignarChofer(solicitado(), CHOFER, FECHA);
const enCurso = () =>
  cambiarEstado(cambiarEstado(asignado(), { hacia: 'chofer_en_camino', actor: 'chofer', fecha: FECHA }), {
    hacia: 'en_curso',
    actor: 'chofer',
    fecha: FECHA,
  });

describe('eventoDeSolicitud', () => {
  it('lleva los datos del viaje pedido y la fecha de la solicitud', () => {
    expect(eventoDeSolicitud(solicitado(), FECHA)).toEqual({
      tipo: 'ViajeSolicitado',
      ocurridoEn: FECHA,
      datos: {
        viajeId: 'v1',
        pasajeroId: 'p1',
        origen: { lat: -34.6037, lng: -58.3816 },
        destino: { lat: -34.5986, lng: -58.4202 },
        tarifaEstimadaCentavos: ESTIMACION_DE_PRUEBA.tarifaCentavos,
      },
    });
  });
});

describe('eventoDeCambio', () => {
  it('un viaje recién creado no tiene cambios ni evento', () => {
    expect(eventoDeCambio(solicitado())).toBeNull();
  });

  it('al asignar un chofer: ViajeAsignado, con la fecha del cambio', () => {
    expect(eventoDeCambio(asignado())).toEqual({
      tipo: 'ViajeAsignado',
      ocurridoEn: FECHA,
      datos: { viajeId: 'v1', pasajeroId: 'p1', choferId: 'c1' },
    });
  });

  it('al terminar: ViajeFinalizado, con la tarifa final para el cobro', () => {
    const tarifaFinal = { metros: 4000, segundos: 600, tarifaCentavos: 300_000 };
    const finalizado = finalizarConTarifa(enCurso(), tarifaFinal, DESPUES);

    expect(eventoDeCambio(finalizado)).toEqual({
      tipo: 'ViajeFinalizado',
      ocurridoEn: DESPUES,
      datos: { viajeId: 'v1', pasajeroId: 'p1', choferId: 'c1', tarifaFinalCentavos: 300_000 },
    });
  });

  it('al cancelar sin chofer: ViajeCancelado, con quién y por qué', () => {
    const cancelado = cambiarEstado(solicitado(), {
      hacia: 'cancelado_por_pasajero',
      actor: 'pasajero',
      fecha: DESPUES,
      motivo: 'Me llevaron',
    });

    expect(eventoDeCambio(cancelado)).toEqual({
      tipo: 'ViajeCancelado',
      ocurridoEn: DESPUES,
      datos: {
        viajeId: 'v1',
        pasajeroId: 'p1',
        choferId: null,
        estado: 'cancelado_por_pasajero',
        actor: 'pasajero',
        motivo: 'Me llevaron',
      },
    });
  });

  it('al cancelar con chofer asignado: el evento trae el chofer', () => {
    const cancelado = cambiarEstado(asignado(), {
      hacia: 'cancelado_por_chofer',
      actor: 'operador',
      fecha: DESPUES,
      motivo: 'El auto se rompió',
    });

    expect(eventoDeCambio(cancelado)?.datos).toMatchObject({
      choferId: 'c1',
      estado: 'cancelado_por_chofer',
      actor: 'operador',
    });
  });

  it('en camino y en curso: ChoferEnCamino y ViajeIniciado (#21)', () => {
    const enCamino = cambiarEstado(asignado(), { hacia: 'chofer_en_camino', actor: 'chofer', fecha: FECHA });
    const datos = { viajeId: 'v1', pasajeroId: 'p1', choferId: 'c1' };

    expect(eventoDeCambio(enCamino)).toEqual({ tipo: 'ChoferEnCamino', ocurridoEn: FECHA, datos });
    expect(eventoDeCambio(enCurso())).toEqual({ tipo: 'ViajeIniciado', ocurridoEn: FECHA, datos });
  });

  it('sin choferes todavía no tiene evento', () => {
    const sinChoferes = cambiarEstado(solicitado(), { hacia: 'sin_choferes_disponibles', actor: 'sistema', fecha: FECHA });

    expect(eventoDeCambio(sinChoferes)).toBeNull();
  });
});

import { describe, expect, it } from 'vitest';
import { ChoferNoDisponible, ChoferNoHabilitado } from '../../src/dominio/chofer.js';
import {
  asignarChofer,
  cambiarEstado,
  crearViaje,
  esEstadoActivo,
  ViajeNoDisponible,
  type ChoferQueAcepta,
  type EstadoViaje,
  type Viaje,
} from '../../src/dominio/viaje.js';
import { ESTIMACION_DE_PRUEBA } from '../ayudantes/viajes.js';

// La regla de la aceptación (#16), sin base de datos. Que dos aceptaciones
// simultáneas no pasen las dos se prueba en tests/integracion/concurrencia.test.ts.

const FECHA = new Date('2026-11-09T15:00:00Z');

const viaje = crearViaje({
  id: 'v1',
  pasajeroId: 'p1',
  origen: { lat: -34.6037, lng: -58.3816 },
  destino: { lat: -34.5986, lng: -58.4202 },
  estimacion: ESTIMACION_DE_PRUEBA,
});

const LIBRE: ChoferQueAcepta = { id: 'c1', habilitado: true, disponible: true, tieneViajeActivo: false };

function viajeEn(estado: EstadoViaje): Viaje {
  return { ...viaje, estado };
}

describe('asignarChofer', () => {
  it('asigna el chofer y registra el cambio en el historial', () => {
    const asignado = asignarChofer(viaje, LIBRE, FECHA);

    expect(asignado).toMatchObject({ estado: 'asignado', choferId: 'c1' });
    expect(asignado.historial).toEqual([
      { desde: 'solicitado', hacia: 'asignado', actor: 'chofer', fecha: FECHA, motivo: null },
    ]);
  });

  it('no modifica el viaje que recibe', () => {
    asignarChofer(viaje, LIBRE, FECHA);

    expect(viaje).toMatchObject({ estado: 'solicitado', choferId: null, historial: [] });
  });

  it.each([
    'asignado',
    'chofer_en_camino',
    'en_curso',
    'finalizado',
    'cancelado_por_pasajero',
    'cancelado_por_chofer',
    'sin_choferes_disponibles',
  ] as EstadoViaje[])('un viaje en %s ya no se puede aceptar', (estado) => {
    expect(() => asignarChofer(viajeEn(estado), LIBRE, FECHA)).toThrow(ViajeNoDisponible);
  });

  it('rechaza a un chofer sin habilitar', () => {
    expect(() => asignarChofer(viaje, { ...LIBRE, habilitado: false }, FECHA)).toThrow(ChoferNoHabilitado);
  });

  it('rechaza a un chofer que no está disponible', () => {
    expect(() => asignarChofer(viaje, { ...LIBRE, disponible: false }, FECHA)).toThrow(ChoferNoDisponible);
  });

  it('rechaza a un chofer que ya tiene un viaje activo', () => {
    expect(() => asignarChofer(viaje, { ...LIBRE, tieneViajeActivo: true }, FECHA)).toThrow(ChoferNoDisponible);
  });

  // El orden de los chequeos importa para el que pierde la carrera: aunque
  // además no esté disponible, lo que le pasó es que el viaje ya no está.
  it('si el viaje ya no está disponible, ese es el error aunque el chofer tampoco lo esté', () => {
    const ocupado = { ...LIBRE, disponible: false, tieneViajeActivo: true };

    expect(() => asignarChofer(viajeEn('asignado'), ocupado, FECHA)).toThrow(ViajeNoDisponible);
  });
});

describe('esEstadoActivo', () => {
  it.each([
    ['solicitado', false],
    ['asignado', true],
    ['chofer_en_camino', true],
    ['en_curso', true],
    ['finalizado', false],
    ['cancelado_por_pasajero', false],
    ['cancelado_por_chofer', false],
    ['sin_choferes_disponibles', false],
  ] as [EstadoViaje, boolean][])('%s → %s', (estado, activo) => {
    expect(esEstadoActivo(estado)).toBe(activo);
  });

  it('un viaje cancelado después de asignado deja de estar activo', () => {
    const cancelado = cambiarEstado(asignarChofer(viaje, LIBRE, FECHA), {
      hacia: 'cancelado_por_pasajero',
      actor: 'pasajero',
      fecha: FECHA,
      motivo: 'Se demoraba',
    });

    expect(esEstadoActivo(cancelado.estado)).toBe(false);
    expect(cancelado.choferId).toBe('c1');
  });
});

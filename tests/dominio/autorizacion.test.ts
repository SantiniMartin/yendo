import { describe, expect, it } from 'vitest';
import {
  puedeAceptarViajes,
  puedeBuscarChoferesCercanos,
  puedeCambiarDisponibilidad,
  puedeCancelarComoPasajero,
  puedeEnviarUbicacion,
  puedeHabilitarChoferes,
  puedeListarChoferesPendientes,
  puedeVerChofer,
  puedeVerUsuario,
  puedeVerViaje,
  type Solicitante,
} from '../../src/dominio/autorizacion.js';
import type { Rol } from '../../src/dominio/usuario.js';

// Un test por rol y por regla (#13). Las respuestas esperadas están escritas
// a mano en tablas, separadas del código: si alguien cambia una regla sin
// querer, la tabla deja de coincidir.

const yo = (rol: Rol): Solicitante => ({ id: 'yo', rol });
const OTRO = 'otro';

// [rol, ¿ve sus propios datos?, ¿ve los de otro?]
const VER_USUARIO: [Rol, boolean, boolean][] = [
  ['pasajero', true, false],
  ['chofer', true, false],
  ['operador', true, true],
  ['admin', true, true],
];

describe('puedeVerUsuario', () => {
  it.each(VER_USUARIO)('%s: propio=%s, ajeno=%s', (rol, propio, ajeno) => {
    expect(puedeVerUsuario(yo(rol), 'yo')).toBe(propio);
    expect(puedeVerUsuario(yo(rol), OTRO)).toBe(ajeno);
  });
});

describe('puedeVerChofer', () => {
  it.each(VER_USUARIO)('%s: propio=%s, ajeno=%s', (rol, propio, ajeno) => {
    expect(puedeVerChofer(yo(rol), 'yo')).toBe(propio);
    expect(puedeVerChofer(yo(rol), OTRO)).toBe(ajeno);
  });
});

// [rol, ¿puede?]
const SOLO_ADMIN: [Rol, boolean][] = [
  ['pasajero', false],
  ['chofer', false],
  ['operador', false],
  ['admin', true],
];

describe('puedeHabilitarChoferes', () => {
  it.each(SOLO_ADMIN)('%s: %s', (rol, puede) => {
    expect(puedeHabilitarChoferes(yo(rol))).toBe(puede);
  });
});

describe('puedeListarChoferesPendientes', () => {
  it.each(SOLO_ADMIN)('%s: %s', (rol, puede) => {
    expect(puedeListarChoferesPendientes(yo(rol))).toBe(puede);
  });
});

describe('puedeVerViaje', () => {
  const viajeAjeno = { pasajeroId: 'pasajero-x', choferId: 'chofer-x' };
  const sinChofer = { pasajeroId: 'pasajero-x', choferId: null };

  it('el pasajero ve su viaje', () => {
    expect(puedeVerViaje(yo('pasajero'), { pasajeroId: 'yo', choferId: null })).toBe(true);
  });

  it('el chofer ve el viaje que tiene asignado', () => {
    expect(puedeVerViaje(yo('chofer'), { pasajeroId: 'pasajero-x', choferId: 'yo' })).toBe(true);
  });

  // [rol, ¿ve un viaje ajeno?]
  it.each<[Rol, boolean]>([
    ['pasajero', false],
    ['chofer', false],
    ['operador', true],
    ['admin', true],
  ])('%s ve un viaje ajeno: %s', (rol, puede) => {
    expect(puedeVerViaje(yo(rol), viajeAjeno)).toBe(puede);
  });

  it('un chofer no ve un viaje sin chofer asignado', () => {
    expect(puedeVerViaje(yo('chofer'), sinChofer)).toBe(false);
  });
});

// [rol, ¿cambia su propia disponibilidad?, ¿acepta viajes?, ¿cancela como pasajero?]
const VIAJES: [Rol, boolean, boolean, boolean][] = [
  ['pasajero', false, false, true],
  ['chofer', true, true, false],
  ['operador', false, false, false],
  ['admin', false, false, false],
];

describe('reglas de la aceptación de viajes', () => {
  it.each(VIAJES)('%s: disponibilidad=%s, acepta=%s, cancela=%s', (rol, disponibilidad, acepta, cancela) => {
    expect(puedeCambiarDisponibilidad(yo(rol), 'yo')).toBe(disponibilidad);
    expect(puedeAceptarViajes(yo(rol))).toBe(acepta);
    expect(puedeCancelarComoPasajero(yo(rol))).toBe(cancela);
  });

  it.each(['pasajero', 'chofer', 'operador', 'admin'] as Rol[])(
    '%s no cambia la disponibilidad de otro chofer',
    (rol) => {
      expect(puedeCambiarDisponibilidad(yo(rol), OTRO)).toBe(false);
    },
  );
});

// [rol, ¿manda su propia ubicación?, ¿busca choferes cercanos?] (#19)
const UBICACIONES: [Rol, boolean, boolean][] = [
  ['pasajero', false, false],
  ['chofer', true, false],
  ['operador', false, true],
  ['admin', false, true],
];

describe('reglas de las ubicaciones', () => {
  it.each(UBICACIONES)('%s: envía la suya=%s, busca cercanos=%s', (rol, envia, busca) => {
    expect(puedeEnviarUbicacion(yo(rol), 'yo')).toBe(envia);
    expect(puedeBuscarChoferesCercanos(yo(rol))).toBe(busca);
  });

  it.each(['pasajero', 'chofer', 'operador', 'admin'] as Rol[])('%s no manda la ubicación de otro chofer', (rol) => {
    expect(puedeEnviarUbicacion(yo(rol), OTRO)).toBe(false);
  });
});

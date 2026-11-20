import { describe, expect, it } from 'vitest';
import {
  cambiarEstado,
  crearViaje,
  esEstadoFinal,
  MotivoObligatorio,
  TransicionInvalida,
  type Actor,
  type EstadoViaje,
  type Viaje,
} from '../../src/dominio/viaje.js';
import { ESTIMACION_DE_PRUEBA } from '../ayudantes/viajes.js';

// Tests de dominio: corren sin base de datos ni servidor HTTP (enunciado 4.8).

// Los 8 estados y los 4 actores, para poder recorrer todas las combinaciones.
const ESTADOS: EstadoViaje[] = [
  'solicitado',
  'asignado',
  'chofer_en_camino',
  'en_curso',
  'finalizado',
  'cancelado_por_pasajero',
  'cancelado_por_chofer',
  'sin_choferes_disponibles',
];

const ACTORES: Actor[] = ['pasajero', 'chofer', 'operador', 'sistema'];

// Una fecha fija: así los resultados no dependen de la hora en que corre el test.
const FECHA = new Date('2026-11-05T10:00:00Z');

const NUEVO = {
  id: 'v1',
  pasajeroId: 'p1',
  origen: { lat: -34.6037, lng: -58.3816 },
  destino: { lat: -34.5986, lng: -58.4202 },
  estimacion: ESTIMACION_DE_PRUEBA,
};

// Las transiciones válidas escritas a mano, separadas de la tabla del código.
// Si alguien cambia la tabla de src/dominio/viaje.ts sin querer, estos
// tests fallan.
const VALIDAS: [EstadoViaje, EstadoViaje, Actor][] = [
  ['solicitado', 'asignado', 'chofer'],
  ['solicitado', 'sin_choferes_disponibles', 'sistema'],
  ['solicitado', 'cancelado_por_pasajero', 'pasajero'],
  ['solicitado', 'cancelado_por_pasajero', 'operador'],
  ['asignado', 'chofer_en_camino', 'chofer'],
  ['asignado', 'cancelado_por_pasajero', 'pasajero'],
  ['asignado', 'cancelado_por_pasajero', 'operador'],
  ['asignado', 'cancelado_por_chofer', 'chofer'],
  ['asignado', 'cancelado_por_chofer', 'operador'],
  ['chofer_en_camino', 'en_curso', 'chofer'],
  ['chofer_en_camino', 'cancelado_por_pasajero', 'pasajero'],
  ['chofer_en_camino', 'cancelado_por_pasajero', 'operador'],
  ['chofer_en_camino', 'cancelado_por_chofer', 'chofer'],
  ['chofer_en_camino', 'cancelado_por_chofer', 'operador'],
  ['en_curso', 'finalizado', 'chofer'],
  ['en_curso', 'cancelado_por_pasajero', 'operador'],
  ['en_curso', 'cancelado_por_chofer', 'operador'],
];

// Todas las combinaciones de estado de origen, estado de destino y actor que
// NO están en la lista de válidas: 8 x 8 x 4 = 256, menos las 17 válidas.
function combinacionesInvalidas(): [EstadoViaje, EstadoViaje, Actor][] {
  const invalidas: [EstadoViaje, EstadoViaje, Actor][] = [];
  for (const desde of ESTADOS) {
    for (const hacia of ESTADOS) {
      for (const actor of ACTORES) {
        const esValida = VALIDAS.some((v) => v[0] === desde && v[1] === hacia && v[2] === actor);
        if (!esValida) {
          invalidas.push([desde, hacia, actor]);
        }
      }
    }
  }
  return invalidas;
}

// Arma un viaje que ya está en el estado pedido, para probar desde ahí.
function viajeEn(estado: EstadoViaje): Viaje {
  return { ...crearViaje(NUEVO), estado };
}

// Las cancelaciones piden motivo; el resto de los cambios no.
function esCancelacion(estado: EstadoViaje): boolean {
  return estado === 'cancelado_por_pasajero' || estado === 'cancelado_por_chofer';
}

// Un viaje nuevo siempre arranca igual.
describe('crearViaje', () => {
  it('arranca en solicitado y sin historial', () => {
    const viaje = crearViaje(NUEVO);

    expect(viaje.estado).toBe('solicitado');
    expect(viaje.historial).toEqual([]);
  });
});

// Cada transición permitida funciona y deja una entrada en el historial.
// it.each corre el mismo test una vez por cada fila de VALIDAS.
describe('transiciones válidas', () => {
  it.each(VALIDAS)('%s → %s por el %s', (desde, hacia, actor) => {
    const motivo = esCancelacion(hacia) ? 'el pasajero ya no lo necesita' : undefined;

    const viaje = cambiarEstado(viajeEn(desde), { hacia, actor, fecha: FECHA, motivo });

    expect(viaje.estado).toBe(hacia);
    expect(viaje.historial).toEqual([{ desde, hacia, actor, fecha: FECHA, motivo: motivo ?? null }]);
  });
});

// Todo lo que no está en la tabla se rechaza, y el mensaje de error
// explica por qué.
describe('transiciones inválidas', () => {
  // Control de la cuenta: si da otro número, la lista VALIDAS cambió.
  it('hay 239 combinaciones inválidas', () => {
    expect(combinacionesInvalidas()).toHaveLength(239);
  });

  it.each(combinacionesInvalidas())('%s → %s por el %s se rechaza', (desde, hacia, actor) => {
    const antes = viajeEn(desde);

    expect(() =>
      cambiarEstado(antes, { hacia, actor, fecha: FECHA, motivo: 'un motivo cualquiera' }),
    ).toThrow(TransicionInvalida);
    // El viaje sigue igual: un cambio rechazado no deja rastro.
    expect(antes.estado).toBe(desde);
    expect(antes.historial).toEqual([]);
  });

  it('el pasajero no puede cancelar un viaje en curso', () => {
    expect(() =>
      cambiarEstado(viajeEn('en_curso'), {
        hacia: 'cancelado_por_pasajero',
        actor: 'pasajero',
        fecha: FECHA,
        motivo: 'me arrepentí',
      }),
    ).toThrow('El pasajero no puede pasar un viaje de en_curso a cancelado_por_pasajero');
  });

  it('desde un estado final el mensaje lo dice', () => {
    expect(() =>
      cambiarEstado(viajeEn('finalizado'), { hacia: 'en_curso', actor: 'chofer', fecha: FECHA }),
    ).toThrow('El viaje está en finalizado, que es un estado final: no puede pasar a en_curso');
  });

  it('el error guarda desde, hacia y actor para la capa web', () => {
    try {
      cambiarEstado(viajeEn('solicitado'), { hacia: 'finalizado', actor: 'chofer', fecha: FECHA });
      expect.unreachable('tendría que haber lanzado TransicionInvalida');
    } catch (error) {
      expect(error).toBeInstanceOf(TransicionInvalida);
      const transicion = error as TransicionInvalida;
      expect([transicion.desde, transicion.hacia, transicion.actor]).toEqual([
        'solicitado',
        'finalizado',
        'chofer',
      ]);
    }
  });
});

// Toda cancelación necesita un motivo escrito (invariante 3 de docs/modelo.md).
describe('motivo de las cancelaciones', () => {
  it('cancelar sin motivo se rechaza', () => {
    expect(() =>
      cambiarEstado(viajeEn('asignado'), { hacia: 'cancelado_por_chofer', actor: 'chofer', fecha: FECHA }),
    ).toThrow(MotivoObligatorio);
  });

  it('un motivo con solo espacios cuenta como vacío', () => {
    expect(() =>
      cambiarEstado(viajeEn('asignado'), {
        hacia: 'cancelado_por_chofer',
        actor: 'chofer',
        fecha: FECHA,
        motivo: '   ',
      }),
    ).toThrow(MotivoObligatorio);
  });

  it('el motivo se guarda sin los espacios de los costados', () => {
    const viaje = cambiarEstado(viajeEn('asignado'), {
      hacia: 'cancelado_por_pasajero',
      actor: 'operador',
      fecha: FECHA,
      motivo: '  pedido por teléfono a soporte  ',
    });

    expect(viaje.historial[0]?.motivo).toBe('pedido por teléfono a soporte');
  });

  it('los cambios que no son cancelaciones guardan motivo null', () => {
    const viaje = cambiarEstado(viajeEn('solicitado'), { hacia: 'asignado', actor: 'chofer', fecha: FECHA });

    expect(viaje.historial[0]?.motivo).toBeNull();
  });
});

// El historial guarda cada cambio en orden y solo crece.
describe('historial', () => {
  it('registra el recorrido completo de un viaje en orden', () => {
    const fechas = [
      new Date('2026-11-05T10:00:00Z'),
      new Date('2026-11-05T10:02:00Z'),
      new Date('2026-11-05T10:10:00Z'),
      new Date('2026-11-05T10:35:00Z'),
    ];

    let viaje = crearViaje(NUEVO);
    viaje = cambiarEstado(viaje, { hacia: 'asignado', actor: 'chofer', fecha: fechas[0]! });
    viaje = cambiarEstado(viaje, { hacia: 'chofer_en_camino', actor: 'chofer', fecha: fechas[1]! });
    viaje = cambiarEstado(viaje, { hacia: 'en_curso', actor: 'chofer', fecha: fechas[2]! });
    viaje = cambiarEstado(viaje, { hacia: 'finalizado', actor: 'chofer', fecha: fechas[3]! });

    expect(viaje.estado).toBe('finalizado');
    expect(viaje.historial).toEqual([
      { desde: 'solicitado', hacia: 'asignado', actor: 'chofer', fecha: fechas[0], motivo: null },
      { desde: 'asignado', hacia: 'chofer_en_camino', actor: 'chofer', fecha: fechas[1], motivo: null },
      { desde: 'chofer_en_camino', hacia: 'en_curso', actor: 'chofer', fecha: fechas[2], motivo: null },
      { desde: 'en_curso', hacia: 'finalizado', actor: 'chofer', fecha: fechas[3], motivo: null },
    ]);
  });

  it('no modifica el viaje que recibe: devuelve uno nuevo', () => {
    const original = crearViaje(NUEVO);

    const cambiado = cambiarEstado(original, { hacia: 'asignado', actor: 'chofer', fecha: FECHA });

    expect(original.estado).toBe('solicitado');
    expect(original.historial).toEqual([]);
    expect(cambiado).not.toBe(original);
    expect(cambiado.historial).not.toBe(original.historial);
  });
});

// Los cuatro estados finales dan true; los otros cuatro, false.
describe('esEstadoFinal', () => {
  it.each([
    ['finalizado', true],
    ['cancelado_por_pasajero', true],
    ['cancelado_por_chofer', true],
    ['sin_choferes_disponibles', true],
    ['solicitado', false],
    ['asignado', false],
    ['chofer_en_camino', false],
    ['en_curso', false],
  ] as [EstadoViaje, boolean][])('%s → %s', (estado, final) => {
    expect(esEstadoFinal(estado)).toBe(final);
  });
});

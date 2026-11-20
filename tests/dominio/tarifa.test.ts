import { describe, expect, it } from 'vitest';
import {
  calcularTarifa,
  estimarViaje,
  PARAMETROS_TARIFA_POR_DEFECTO,
  ViajeDemasiadoLargo,
  ViajeSinDistancia,
  type ParametrosTarifa,
} from '../../src/dominio/tarifa.js';

// Parámetros con números redondos para que la cuenta se pueda hacer a mano:
// base $10, $5 por km, $1 por minuto, mínimo $15 y máximo 50 km.
const PARAMETROS: ParametrosTarifa = {
  baseCentavos: 1000,
  porKmCentavos: 500,
  porMinutoCentavos: 100,
  minimaCentavos: 1500,
  distanciaMaximaMetros: 50_000,
};

describe('calcularTarifa', () => {
  it('suma la base, la distancia y el tiempo', () => {
    // 10 km y 20 min: 1000 + (10 x 500) + (20 x 100) = 8000
    expect(calcularTarifa({ metros: 10_000, segundos: 1200 }, PARAMETROS)).toBe(8000);
  });

  it('con los parámetros por defecto: 3,4 km y 8 min 10 s', () => {
    // base 80000 + distancia 3400 x 35000 / 1000 = 119000 + tiempo 490 x 8000 / 60 = 65333
    expect(calcularTarifa({ metros: 3400, segundos: 490 }, PARAMETROS_TARIFA_POR_DEFECTO)).toBe(264_333);
  });

  describe('bordes', () => {
    it('un viaje de distancia cero cuesta la tarifa mínima', () => {
      expect(calcularTarifa({ metros: 0, segundos: 0 }, PARAMETROS)).toBe(1500);
    });

    it('un viaje corto cuyo cálculo da menos que la mínima cuesta la mínima', () => {
      // 500 m y 1 min: 1000 + 250 + 100 = 1350, menos que 1500
      expect(calcularTarifa({ metros: 500, segundos: 60 }, PARAMETROS)).toBe(1500);
    });

    it('si el cálculo da exactamente la mínima, cuesta la mínima', () => {
      // 1 km y 0 min: 1000 + 500 = 1500
      expect(calcularTarifa({ metros: 1000, segundos: 0 }, PARAMETROS)).toBe(1500);
    });

    it('un viaje justo en la distancia máxima se acepta', () => {
      expect(calcularTarifa({ metros: 50_000, segundos: 0 }, PARAMETROS)).toBe(1000 + 25_000);
    });

    it('un viaje que supera la distancia máxima se rechaza', () => {
      const demasiado = () => calcularTarifa({ metros: 50_001, segundos: 0 }, PARAMETROS);

      expect(demasiado).toThrow(ViajeDemasiadoLargo);
      expect(demasiado).toThrow('El viaje es de 50.0 km y el máximo permitido es 50 km');
    });

    it('el error de un viaje demasiado largo guarda la distancia y el máximo', () => {
      try {
        calcularTarifa({ metros: 120_000, segundos: 0 }, PARAMETROS);
        expect.unreachable('tendría que haber lanzado ViajeDemasiadoLargo');
      } catch (error) {
        expect(error).toBeInstanceOf(ViajeDemasiadoLargo);
        expect([(error as ViajeDemasiadoLargo).metros, (error as ViajeDemasiadoLargo).maximoMetros]).toEqual([
          120_000, 50_000,
        ]);
      }
    });
  });

  describe('redondeo', () => {
    // Sin mínima, para ver el redondeo del cálculo.
    const SIN_MINIMA = { ...PARAMETROS, minimaCentavos: 0 };

    it('siempre da un número entero de centavos', () => {
      for (const metros of [1, 333, 1234, 9999]) {
        for (const segundos of [1, 31, 59, 601]) {
          const tarifa = calcularTarifa({ metros, segundos }, SIN_MINIMA);

          expect(Number.isInteger(tarifa), `${metros} m, ${segundos} s`).toBe(true);
        }
      }
    });

    it('redondea cada concepto al centavo más cercano', () => {
      // distancia: 333 x 500 / 1000 = 166,5 -> 167. tiempo: 31 x 100 / 60 = 51,67 -> 52.
      expect(calcularTarifa({ metros: 333, segundos: 31 }, SIN_MINIMA)).toBe(1000 + 167 + 52);
    });
  });

  describe('parámetros', () => {
    it('un viaje más largo o más lento nunca sale más barato', () => {
      let anterior = 0;
      for (let metros = 0; metros <= 50_000; metros += 500) {
        const tarifa = calcularTarifa({ metros, segundos: metros / 10 }, PARAMETROS);

        expect(tarifa).toBeGreaterThanOrEqual(anterior);
        anterior = tarifa;
      }
    });

    it('cambiar un parámetro cambia el precio', () => {
      const viaje = { metros: 10_000, segundos: 1200 };
      const doble = { ...PARAMETROS, porKmCentavos: 1000 };

      expect(calcularTarifa(viaje, doble)).toBe(calcularTarifa(viaje, PARAMETROS) + 5000);
    });
  });
});

describe('estimarViaje', () => {
  it('devuelve la distancia, el tiempo y la tarifa', () => {
    expect(estimarViaje({ metros: 10_000, segundos: 1200 }, PARAMETROS)).toEqual({
      metros: 10_000,
      segundos: 1200,
      tarifaCentavos: 8000,
    });
  });

  // El enunciado pide una sola función de tarifa: la estimación y el cálculo
  // final (#27) usan calcularTarifa, con otros datos de entrada.
  it('la tarifa de la estimación es la de calcularTarifa con el mismo recorrido', () => {
    const estimado = { metros: 8000, segundos: 900 };
    const real = { metros: 9500, segundos: 1500 };

    const estimacion = estimarViaje(estimado, PARAMETROS);

    expect(estimacion.tarifaCentavos).toBe(calcularTarifa(estimado, PARAMETROS));
    // Si el recorrido real fue otro, la tarifa final difiere, y se puede explicar
    // porque la cuenta es la misma y cambió la distancia y el tiempo.
    expect(calcularTarifa(real, PARAMETROS)).toBeGreaterThan(estimacion.tarifaCentavos);
  });

  it('rechaza un viaje del mismo punto al mismo punto', () => {
    expect(() => estimarViaje({ metros: 0, segundos: 0 }, PARAMETROS)).toThrow(ViajeSinDistancia);
  });

  it('rechaza un viaje que supera la distancia máxima', () => {
    expect(() => estimarViaje({ metros: 60_000, segundos: 5000 }, PARAMETROS)).toThrow(ViajeDemasiadoLargo);
  });
});

import { describe, expect, it } from 'vitest';
import { metrosEnLineaRecta } from '../src/infra/externos/distancias-linea-recta.js';
import { CENTRO, choferAlAzar, MEDIO_LADO_GRADOS, Medicion, mover, percentil, type Azar } from '../scripts/simulador.js';

// Las partes puras del simulador de choferes (#23): el movimiento y las métricas.

// Siempre el mismo valor: el chofer no dobla (azar() - 0,5 = 0).
const sinDoblar: Azar = () => 0.5;

// Una secuencia fija de números "al azar", que se repite.
function secuencia(...valores: number[]): Azar {
  let i = 0;
  return () => valores[i++ % valores.length]!;
}

const dentroDelArea = (lat: number, lng: number) =>
  Math.abs(lat - CENTRO.lat) <= MEDIO_LADO_GRADOS && Math.abs(lng - CENTRO.lng) <= MEDIO_LADO_GRADOS;

describe('mover', () => {
  it('avanza los metros pedidos en la dirección del rumbo', () => {
    const chofer = { posicion: CENTRO, rumbo: 0 };

    const movido = mover(chofer, 100, sinDoblar);

    expect(metrosEnLineaRecta(CENTRO, movido.posicion)).toBeCloseTo(100, 0);
    expect(movido.posicion.lat).toBeGreaterThan(CENTRO.lat);
    expect(movido.posicion.lng).toBeCloseTo(CENTRO.lng, 10);
  });

  it('hacia el este cambia la longitud y no la latitud', () => {
    const movido = mover({ posicion: CENTRO, rumbo: Math.PI / 2 }, 100, sinDoblar);

    expect(movido.posicion.lng).toBeGreaterThan(CENTRO.lng);
    expect(movido.posicion.lat).toBeCloseTo(CENTRO.lat, 10);
    expect(metrosEnLineaRecta(CENTRO, movido.posicion)).toBeCloseTo(100, 0);
  });

  it('rebota en el borde del área en vez de salirse', () => {
    const enElBorde = { posicion: { lat: CENTRO.lat + MEDIO_LADO_GRADOS - 0.0001, lng: CENTRO.lng }, rumbo: 0 };

    const movido = mover(enElBorde, 100, sinDoblar);

    expect(movido.posicion).toEqual(enElBorde.posicion);
    // Ahora va hacia el sur: el próximo paso lo aleja del borde.
    expect(Math.cos(movido.rumbo)).toBeCloseTo(-1);
    expect(mover(movido, 100, sinDoblar).posicion.lat).toBeLessThan(enElBorde.posicion.lat);
  });

  it('después de muchos pasos al azar, sigue dentro del área', () => {
    let chofer = choferAlAzar(Math.random);
    for (let i = 0; i < 20_000; i++) chofer = mover(chofer, 500, Math.random);

    expect(dentroDelArea(chofer.posicion.lat, chofer.posicion.lng)).toBe(true);
  });
});

describe('choferAlAzar', () => {
  it('arranca dentro del área', () => {
    for (const valor of [0.01, 0.25, 0.5, 0.99]) {
      const { posicion } = choferAlAzar(secuencia(valor));

      expect(dentroDelArea(posicion.lat, posicion.lng)).toBe(true);
    }
  });
});

describe('percentil', () => {
  const cien = Array.from({ length: 100 }, (_, i) => i + 1);

  it('con los números del 1 al 100, el percentil p es p', () => {
    expect(percentil(cien, 50)).toBe(50);
    expect(percentil(cien, 95)).toBe(95);
    expect(percentil(cien, 99)).toBe(99);
    expect(percentil(cien, 100)).toBe(100);
  });

  it('no depende del orden de los valores ni los modifica', () => {
    const desordenados = [5, 1, 4, 2, 3];

    expect(percentil(desordenados, 50)).toBe(3);
    expect(desordenados).toEqual([5, 1, 4, 2, 3]);
  });

  it('con un solo valor o ninguno', () => {
    expect(percentil([7], 99)).toBe(7);
    expect(percentil([], 50)).toBe(0);
  });
});

describe('Medicion', () => {
  it('cuenta los pedidos por estado y separa los errores', () => {
    const medicion = new Medicion();
    for (const tiempo of [10, 20, 30, 40]) medicion.registrar(200, tiempo);
    medicion.registrar(429, 1);
    medicion.registrar('error de red', 5000);

    expect(medicion.resumen(2)).toEqual({
      pedidos: 6,
      exitosos: 4,
      errores: { '429': 1, 'error de red': 1 },
      porSegundo: 3,
      p50Ms: 20,
      p95Ms: 5000,
      p99Ms: 5000,
      maxMs: 5000,
    });
  });

  it('sin pedidos, todo en cero', () => {
    expect(new Medicion().resumen(10)).toMatchObject({ pedidos: 0, exitosos: 0, porSegundo: 0, p95Ms: 0 });
  });
});

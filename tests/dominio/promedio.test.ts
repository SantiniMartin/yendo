import { describe, expect, it } from 'vitest';
import {
  FRANJA_METROS,
  ordenarCandidatos,
  promedio,
  promedioPonderado,
  PROMEDIO_PREVIO,
  type ResumenCalificaciones,
} from '../../src/dominio/promedio.js';

// La regla del orden de las ofertas (variante F, #26), sin base ni HTTP.

const resumen = (puntajes: number[]): ResumenCalificaciones => ({
  cantidad: puntajes.length,
  suma: puntajes.reduce((a, b) => a + b, 0),
});
const veces = (puntaje: number, n: number) => Array.from({ length: n }, () => puntaje);

function ordenar(
  candidatos: { choferId: string; distanciaMetros: number }[],
  calificaciones: Record<string, number[]> = {},
): string[] {
  const resumenes = new Map(Object.entries(calificaciones).map(([id, puntajes]) => [id, resumen(puntajes)]));
  return ordenarCandidatos(candidatos, resumenes).map((c) => c.choferId);
}

describe('promedio', () => {
  it('es la suma sobre la cantidad', () => {
    expect(promedio(resumen([5, 4, 3]))).toBe(4);
  });

  it('sin calificaciones es null, no 0: no es lo mismo que tener todos 1', () => {
    expect(promedio({ cantidad: 0, suma: 0 })).toBeNull();
  });
});

describe('promedioPonderado', () => {
  it('un chofer nuevo arranca en el promedio previo', () => {
    expect(promedioPonderado({ cantidad: 0, suma: 0 })).toBe(PROMEDIO_PREVIO);
  });

  it('con pocas calificaciones se mueve poco; con muchas, se acerca al real', () => {
    const conUnCinco = promedioPonderado(resumen([5]));
    const conCienCincos = promedioPonderado(resumen(veces(5, 100)));

    expect(conUnCinco).toBeGreaterThan(PROMEDIO_PREVIO);
    expect(conUnCinco).toBeLessThan(4.2);
    expect(conCienCincos).toBeGreaterThan(4.9);
  });
});

describe('ordenarCandidatos', () => {
  it('sin calificaciones, del más cercano al más lejano', () => {
    expect(
      ordenar([
        { choferId: 'c', distanciaMetros: 1200 },
        { choferId: 'a', distanciaMetros: 100 },
        { choferId: 'b', distanciaMetros: 300 },
      ]),
    ).toEqual(['a', 'b', 'c']);
  });

  it('en la misma franja, el de mejor promedio va primero aunque esté más lejos', () => {
    expect(
      ordenar(
        [
          { choferId: 'cerca-regular', distanciaMetros: 100 },
          { choferId: 'lejos-bueno', distanciaMetros: 450 },
        ],
        { 'cerca-regular': veces(3, 20), 'lejos-bueno': veces(5, 20) },
      ),
    ).toEqual(['lejos-bueno', 'cerca-regular']);
  });

  it('la franja manda: un chofer excelente en la franja siguiente no le gana al más cercano', () => {
    expect(
      ordenar(
        [
          { choferId: 'excelente', distanciaMetros: FRANJA_METROS + 10 },
          { choferId: 'regular', distanciaMetros: FRANJA_METROS - 10 },
        ],
        { excelente: veces(5, 100), regular: veces(2, 100) },
      ),
    ).toEqual(['regular', 'excelente']);
  });

  it('un solo 5 no le gana a muchas calificaciones altas', () => {
    expect(
      ordenar(
        [
          { choferId: 'un-cinco', distanciaMetros: 100 },
          { choferId: 'constante', distanciaMetros: 200 },
        ],
        { 'un-cinco': [5], constante: veces(5, 40).concat(veces(4, 10)) },
      ),
    ).toEqual(['constante', 'un-cinco']);
  });

  it('un chofer nuevo queda por encima de uno con mal promedio y por debajo de uno con buen promedio', () => {
    expect(
      ordenar(
        [
          { choferId: 'malo', distanciaMetros: 100 },
          { choferId: 'nuevo', distanciaMetros: 200 },
          { choferId: 'bueno', distanciaMetros: 300 },
        ],
        { malo: veces(2, 30), bueno: veces(5, 30) },
      ),
    ).toEqual(['bueno', 'nuevo', 'malo']);
  });

  it('a igual promedio, el más cercano; a igual distancia también, por id', () => {
    expect(
      ordenar(
        [
          { choferId: 'b', distanciaMetros: 200 },
          { choferId: 'c', distanciaMetros: 100 },
          { choferId: 'a', distanciaMetros: 200 },
        ],
        { a: [4, 4], b: [4, 4], c: [4, 4] },
      ),
    ).toEqual(['c', 'a', 'b']);
  });

  it('devuelve el resumen de cada uno y no modifica la lista recibida', () => {
    const cercanos = [
      { choferId: 'b', distanciaMetros: 300 },
      { choferId: 'a', distanciaMetros: 100 },
    ];
    const resumenes = new Map([['b', resumen([5, 3])]]);

    const ordenados = ordenarCandidatos(cercanos, resumenes);

    expect(ordenados).toEqual([
      { choferId: 'a', distanciaMetros: 100, calificaciones: { cantidad: 0, suma: 0 } },
      { choferId: 'b', distanciaMetros: 300, calificaciones: { cantidad: 2, suma: 8 } },
    ]);
    expect(cercanos.map((c) => c.choferId)).toEqual(['b', 'a']);
  });
});

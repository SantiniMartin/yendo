import { describe, expect, it } from 'vitest';
import { ANTIGUEDAD_MAXIMA_LOTE_MS, clasificarLote } from '../../src/dominio/ubicacion.js';

// Qué se guarda de un lote de ubicaciones que el chofer juntó sin señal.

const AHORA = new Date('2026-11-29T15:00:00Z');
const PUNTO = { lat: -34.6037, lng: -58.3816 };
const msAntes = (ms: number) => new Date(AHORA.getTime() - ms);

describe('clasificarLote', () => {
  it('guarda las recientes tal cual', () => {
    const lote = [{ punto: PUNTO, tomadaEn: msAntes(60_000) }];

    expect(clasificarLote(lote, AHORA)).toEqual({ aGuardar: lote, descartadas: 0 });
  });

  it('justo en el límite de antigüedad todavía se guarda; un milisegundo antes, no', () => {
    const lote = [
      { punto: PUNTO, tomadaEn: msAntes(ANTIGUEDAD_MAXIMA_LOTE_MS) },
      { punto: PUNTO, tomadaEn: msAntes(ANTIGUEDAD_MAXIMA_LOTE_MS + 1) },
    ];

    const { aGuardar, descartadas } = clasificarLote(lote, AHORA);

    expect(aGuardar).toHaveLength(1);
    expect(descartadas).toBe(1);
  });

  it('una hora del futuro se reemplaza por la del servidor', () => {
    const { aGuardar } = clasificarLote([{ punto: PUNTO, tomadaEn: new Date(AHORA.getTime() + 3_600_000) }], AHORA);

    expect(aGuardar[0]!.tomadaEn).toEqual(AHORA);
  });

  it('no modifica el lote que recibe', () => {
    const futuro = new Date(AHORA.getTime() + 1000);
    const lote = [{ punto: PUNTO, tomadaEn: futuro }];

    clasificarLote(lote, AHORA);

    expect(lote[0]!.tomadaEn).toBe(futuro);
  });
});

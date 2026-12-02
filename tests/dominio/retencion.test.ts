import { describe, expect, it } from 'vitest';
import { corteDeRetencion, diaArgentino, RETENCION_DIAS } from '../../src/dominio/retencion.js';

// La política de retención de ubicaciones (#22, docs/retencion.md).
describe('diaArgentino', () => {
  it('cuenta el día en la hora de Argentina (UTC-3), no en UTC', () => {
    // 01:30 UTC del 20/11 son las 22:30 del 19/11 en Argentina.
    expect(diaArgentino(new Date('2026-11-20T01:30:00Z'))).toBe('2026-11-19');
    // 03:00 UTC es la medianoche en Argentina: ya es el 20/11.
    expect(diaArgentino(new Date('2026-11-20T03:00:00Z'))).toBe('2026-11-20');
  });
});

describe('corteDeRetencion', () => {
  it('por defecto guarda 7 días', () => {
    expect(RETENCION_DIAS).toBe(7);
  });

  it('corta en la medianoche de Argentina de hace `dias` días', () => {
    // 20/11 a las 15 h de Argentina: el corte es el 13/11 a las 0 h de
    // Argentina, que son las 03:00 UTC.
    const ahora = new Date('2026-11-20T18:00:00Z');
    expect(corteDeRetencion(ahora)).toEqual(new Date('2026-11-13T03:00:00Z'));
    expect(corteDeRetencion(ahora, 1)).toEqual(new Date('2026-11-19T03:00:00Z'));
  });

  it('a las 23 h de Argentina todavía es el mismo día, aunque en UTC ya sea el siguiente', () => {
    // 21/11 a las 02:00 UTC son las 23:00 del 20/11 en Argentina.
    expect(corteDeRetencion(new Date('2026-11-21T02:00:00Z'))).toEqual(new Date('2026-11-13T03:00:00Z'));
  });

  it('el corte siempre deja al menos `dias` días enteros', () => {
    // Justo después de la medianoche de Argentina.
    const ahora = new Date('2026-11-20T03:00:01Z');
    const dias = (ahora.getTime() - corteDeRetencion(ahora).getTime()) / (24 * 60 * 60 * 1000);
    expect(dias).toBeGreaterThanOrEqual(7);
    expect(dias).toBeLessThan(8);
  });

  it('rechaza días que no sean un entero positivo', () => {
    const ahora = new Date('2026-11-20T18:00:00Z');
    expect(() => corteDeRetencion(ahora, 0)).toThrow();
    expect(() => corteDeRetencion(ahora, -3)).toThrow();
    expect(() => corteDeRetencion(ahora, 1.5)).toThrow();
  });
});

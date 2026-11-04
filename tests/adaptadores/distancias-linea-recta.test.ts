import { describe, expect, it } from 'vitest';
import { DistanciasLineaRecta } from '../../src/infra/externos/distancias-linea-recta.js';

describe('DistanciasLineaRecta', () => {
  const distancias = new DistanciasLineaRecta();
  const obelisco = { lat: -34.6037, lng: -58.3816 };
  const plazaDeMayo = { lat: -34.6083, lng: -58.3712 };

  it('calcula la distancia entre dos puntos', async () => {
    const { metros } = await distancias.entre(obelisco, plazaDeMayo);

    // En línea recta son unos 1,08 km.
    expect(metros).toBeGreaterThan(1000);
    expect(metros).toBeLessThan(1150);
  });

  it('estima el tiempo a 25 km/h', async () => {
    const { metros, segundos } = await distancias.entre(obelisco, plazaDeMayo);

    expect(segundos).toBe(Math.round(metros / (25_000 / 3600)));
  });

  it('da cero para el mismo punto', async () => {
    expect(await distancias.entre(obelisco, obelisco)).toEqual({ metros: 0, segundos: 0 });
  });

  it('es la misma en los dos sentidos', async () => {
    expect(await distancias.entre(obelisco, plazaDeMayo)).toEqual(
      await distancias.entre(plazaDeMayo, obelisco),
    );
  });
});

import type { Distancias, Punto, Trayecto } from '../../dominio/puertos/distancias.js';

const RADIO_TIERRA_METROS = 6_371_000;
// Velocidad promedio supuesta en ciudad: 25 km/h.
const VELOCIDAD_METROS_POR_SEGUNDO = 25_000 / 3600;

// Distancia en línea recta sobre la esfera (fórmula de haversine), en metros
// y sin redondear. La usa también la búsqueda de cercanos en memoria.
export function metrosEnLineaRecta(origen: Punto, destino: Punto): number {
  const aRadianes = (grados: number) => (grados * Math.PI) / 180;
  const dLat = aRadianes(destino.lat - origen.lat);
  const dLng = aRadianes(destino.lng - origen.lng);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(aRadianes(origen.lat)) * Math.cos(aRadianes(destino.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * RADIO_TIERRA_METROS * Math.asin(Math.sqrt(a));
}

// Subestima el recorrido real por calles, pero es determinística y no depende
// de un servicio externo. Si se suma un servicio de mapas, va como otro adaptador.
export class DistanciasLineaRecta implements Distancias {
  async entre(origen: Punto, destino: Punto): Promise<Trayecto> {
    const metros = metrosEnLineaRecta(origen, destino);
    return {
      metros: Math.round(metros),
      segundos: Math.round(metros / VELOCIDAD_METROS_POR_SEGUNDO),
    };
  }
}

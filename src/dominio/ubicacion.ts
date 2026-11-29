import type { Punto } from './puertos/distancias.js';

// La posición de un chofer en un momento dado (#19). En el envío de a una, la
// fecha la pone el servidor al recibirla. En el envío en lote (sin señal), la
// manda el teléfono, pero nunca puede ser "del futuro" (ver clasificarLote):
// así un chofer no puede seguir apareciendo en las búsquedas.
export interface UbicacionRegistrada {
  choferId: string;
  punto: Punto;
  registradaEn: Date;
}

// Un chofer que aparece en una búsqueda de cercanos, con la distancia en
// línea recta (en metros) hasta el punto buscado.
export interface ChoferCercano extends UbicacionRegistrada {
  distanciaMetros: number;
}

// Qué se busca: alrededor de qué punto, hasta qué distancia y cuántos como
// mucho. `desde` deja afuera a los choferes que hace rato no mandan su
// ubicación (cerraron la aplicación o se quedaron sin señal).
export interface CriterioCercanos {
  punto: Punto;
  radioMetros: number;
  limite: number;
  desde: Date;
}

// La aplicación del chofer manda su ubicación cada pocos segundos. Si pasaron
// dos minutos sin noticias, su última posición ya no sirve para ofrecerle un viaje.
export const ANTIGUEDAD_MAXIMA_UBICACION_MS = 2 * 60_000;

// Ubicaciones en lote: el chofer que se quedó sin señal (un túnel, una zona
// sin cobertura) las guarda en el teléfono y las manda juntas al volver, cada
// una con la hora en que la tomó.
//
// - Como mucho LOTE_MAXIMO por pedido.
// - Las de hace más de ANTIGUEDAD_MAXIMA_LOTE_MS se descartan: ya no sirven
//   para el recorrido de un viaje y podrían ser datos viejos de otro día.
// - Una hora "del futuro" (el reloj del teléfono adelantado) se reemplaza por
//   la del servidor: así nadie aparece en las búsquedas más tiempo del debido.
export const LOTE_MAXIMO = 100;
export const ANTIGUEDAD_MAXIMA_LOTE_MS = 15 * 60_000;

export interface UbicacionDelLote {
  punto: Punto;
  // La hora que dice el teléfono del chofer.
  tomadaEn: Date;
}

// Separa las ubicaciones que se guardan de las que se descartan, y corrige la
// hora de las que vienen del futuro. Es pura: el caso de uso le pasa la hora.
export function clasificarLote(
  lote: UbicacionDelLote[],
  ahora: Date,
): { aGuardar: UbicacionDelLote[]; descartadas: number } {
  const limite = ahora.getTime() - ANTIGUEDAD_MAXIMA_LOTE_MS;
  const aGuardar: UbicacionDelLote[] = [];
  let descartadas = 0;
  for (const ubicacion of lote) {
    if (ubicacion.tomadaEn.getTime() < limite) {
      descartadas++;
      continue;
    }
    const tomadaEn = ubicacion.tomadaEn > ahora ? new Date(ahora) : new Date(ubicacion.tomadaEn);
    aGuardar.push({ punto: { ...ubicacion.punto }, tomadaEn });
  }
  return { aGuardar, descartadas };
}

export const RADIO_POR_DEFECTO_METROS = 3000;
export const RADIO_MAXIMO_METROS = 20_000;
export const LIMITE_CERCANOS_POR_DEFECTO = 10;
export const LIMITE_CERCANOS_MAXIMO = 50;

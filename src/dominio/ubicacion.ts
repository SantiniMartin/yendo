import type { Punto } from './puertos/distancias.js';

// La posición de un chofer en un momento dado (#19). La fecha la pone el
// servidor al recibirla, nunca el cliente: así un chofer no puede mandar una
// ubicación "del futuro" para seguir apareciendo en las búsquedas.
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

export const RADIO_POR_DEFECTO_METROS = 3000;
export const RADIO_MAXIMO_METROS = 20_000;
export const LIMITE_CERCANOS_POR_DEFECTO = 10;
export const LIMITE_CERCANOS_MAXIMO = 50;

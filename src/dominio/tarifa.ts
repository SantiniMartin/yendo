// La tarifa del viaje (enunciado 6.5). Es dominio puro y es la ÚNICA función
// que calcula una tarifa (invariante 7): la estimación que se muestra al pedir
// el viaje y el cálculo final al terminarlo (#27) llaman a la misma
// calcularTarifa(), con otros datos de entrada (la distancia y el tiempo
// estimados, o los reales). Así, si las dos difieren, es porque el recorrido
// fue distinto y no porque hay dos cuentas.
//
// Todo el dinero va en centavos y en números enteros: con decimales
// (0,1 + 0,2 = 0,30000000000000004) se acumulan errores de redondeo.

import type { Trayecto } from './puertos/distancias.js';

// Los parámetros que configuran el precio. Salen de la configuración
// (src/config.ts), no están escritos en la cuenta.
export interface ParametrosTarifa {
  // Lo que cuesta subirse, sin importar la distancia.
  baseCentavos: number;
  porKmCentavos: number;
  porMinutoCentavos: number;
  // El viaje nunca cuesta menos que esto.
  minimaCentavos: number;
  // Más allá de esta distancia no se acepta el viaje.
  distanciaMaximaMetros: number;
}

// Valores iniciales, en pesos argentinos: base $800, $350 por km, $80 por
// minuto, mínimo $1.500 y máximo 100 km.
export const PARAMETROS_TARIFA_POR_DEFECTO: ParametrosTarifa = {
  baseCentavos: 80_000,
  porKmCentavos: 35_000,
  porMinutoCentavos: 8_000,
  minimaCentavos: 150_000,
  distanciaMaximaMetros: 100_000,
};

// Lo que se calculó al pedir el viaje. Se guarda con el viaje.
export interface Estimacion {
  metros: number;
  segundos: number;
  tarifaCentavos: number;
}

// tarifa = base + distancia + tiempo, pero nunca menos que la mínima.
//
// - Distancia cero: no suma nada por distancia ni por tiempo, así que da la
//   tarifa mínima.
// - Más de la distancia máxima: lanza ViajeDemasiadoLargo.
export function calcularTarifa(trayecto: Trayecto, parametros: ParametrosTarifa): number {
  if (trayecto.metros > parametros.distanciaMaximaMetros) {
    throw new ViajeDemasiadoLargo(trayecto.metros, parametros.distanciaMaximaMetros);
  }

  // Se multiplica antes de dividir y se redondea una sola vez por concepto.
  const porDistancia = Math.round((trayecto.metros * parametros.porKmCentavos) / 1000);
  const porTiempo = Math.round((trayecto.segundos * parametros.porMinutoCentavos) / 60);
  return Math.max(parametros.baseCentavos + porDistancia + porTiempo, parametros.minimaCentavos);
}

// La estimación de un viaje que se está pidiendo. Además de calcular la
// tarifa, rechaza un viaje de distancia cero: pedir un viaje del mismo punto
// al mismo punto no tiene sentido.
export function estimarViaje(trayecto: Trayecto, parametros: ParametrosTarifa): Estimacion {
  if (trayecto.metros === 0) throw new ViajeSinDistancia();

  return {
    metros: trayecto.metros,
    segundos: trayecto.segundos,
    tarifaCentavos: calcularTarifa(trayecto, parametros),
  };
}

export class ViajeDemasiadoLargo extends Error {
  metros: number;
  maximoMetros: number;

  constructor(metros: number, maximoMetros: number) {
    super(`El viaje es de ${(metros / 1000).toFixed(1)} km y el máximo permitido es ${maximoMetros / 1000} km`);
    this.name = 'ViajeDemasiadoLargo';
    this.metros = metros;
    this.maximoMetros = maximoMetros;
  }
}

export class ViajeSinDistancia extends Error {
  constructor() {
    super('El origen y el destino son el mismo punto');
    this.name = 'ViajeSinDistancia';
  }
}

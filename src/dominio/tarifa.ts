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

// La tarifa final (#27): la misma calcularTarifa() que la estimación, con la
// distancia y el tiempo reales del recorrido. No aplica la distancia máxima:
// ese límite sirve para no aceptar un pedido, pero un viaje que ya se hizo se
// cobra igual aunque el chofer haya dado una vuelta más larga.
export function calcularTarifaFinal(recorrido: Trayecto, parametros: ParametrosTarifa): Estimacion {
  const sinMaximo = { ...parametros, distanciaMaximaMetros: Infinity };
  return {
    metros: recorrido.metros,
    segundos: recorrido.segundos,
    tarifaCentavos: calcularTarifa(recorrido, sinMaximo),
  };
}

// Cuánto cambió la tarifa final respecto de la estimada, y por qué. Las
// diferencias son "final menos estimada": positivas si costó más.
export interface DiferenciaDeTarifa {
  centavos: number;
  metros: number;
  segundos: number;
  // Para mostrarle al pasajero, por ejemplo: "Costó $350,00 más que la
  // estimación: el recorrido fue 1,0 km más largo."
  explicacion: string;
}

export function explicarDiferencia(estimada: Estimacion, final: Estimacion): DiferenciaDeTarifa {
  const centavos = final.tarifaCentavos - estimada.tarifaCentavos;
  const metros = final.metros - estimada.metros;
  const segundos = final.segundos - estimada.segundos;

  if (centavos === 0) return { centavos, metros, segundos, explicacion: 'Costó lo mismo que la estimación.' };

  // Las causas: solo las que se notan (al menos 100 m o un minuto).
  const causas: string[] = [];
  if (Math.abs(metros) >= 100) {
    causas.push(`el recorrido fue ${kilometros(Math.abs(metros))} km ${metros > 0 ? 'más largo' : 'más corto'}`);
  }
  const minutos = Math.round(Math.abs(segundos) / 60);
  if (minutos >= 1) causas.push(`duró ${minutos} min ${segundos > 0 ? 'más' : 'menos'}`);

  const resumen = `Costó ${pesos(Math.abs(centavos))} ${centavos > 0 ? 'más' : 'menos'} que la estimación`;
  const explicacion = causas.length === 0 ? `${resumen}.` : `${resumen}: ${causas.join(' y ')}.`;
  return { centavos, metros, segundos, explicacion };
}

// 35000 centavos → "$350,00". Sin separador de miles, para no depender del
// idioma configurado en la máquina.
function pesos(centavos: number): string {
  return `$${(centavos / 100).toFixed(2).replace('.', ',')}`;
}

// 1250 metros → "1,3".
function kilometros(metros: number): string {
  return (metros / 1000).toFixed(1).replace('.', ',');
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

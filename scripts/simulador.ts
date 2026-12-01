import type { Punto } from '../src/dominio/puertos/distancias.js';

// Las partes del simulador de choferes (#23) que no hablan con la red: cómo se
// mueve cada chofer y cómo se resumen los tiempos de respuesta. Están aparte
// de simular-choferes.ts para poder probarlas (tests/simulador.test.ts).

// El centro de la simulación (la Plaza 25 de Mayo de Resistencia) y hasta dónde
// se mueven los choferes: un cuadrado de unos 13 km de lado, que cubre el Gran
// Resistencia (con Barranqueras y Fontana).
export const CENTRO: Punto = { lat: -27.4514, lng: -58.9867 };
export const MEDIO_LADO_GRADOS = 0.06;

const METROS_POR_GRADO_LAT = 111_320;
const metrosPorGradoLng = (lat: number) => METROS_POR_GRADO_LAT * Math.cos((lat * Math.PI) / 180);

export interface Chofer {
  posicion: Punto;
  // Hacia dónde va, en radianes (0 es el norte, π/2 el este).
  rumbo: number;
}

// Un número al azar entre 0 y 1. Se recibe como parámetro para que los tests
// usen una secuencia fija.
export type Azar = () => number;

export function choferAlAzar(azar: Azar): Chofer {
  return {
    posicion: {
      lat: CENTRO.lat + (azar() * 2 - 1) * MEDIO_LADO_GRADOS,
      lng: CENTRO.lng + (azar() * 2 - 1) * MEDIO_LADO_GRADOS,
    },
    rumbo: azar() * 2 * Math.PI,
  };
}

// Avanza `metros` en su rumbo, que cambia un poco en cada paso (dobla en una
// esquina, esquiva algo). Si se va a salir del cuadrado, rebota hacia adentro.
export function mover(chofer: Chofer, metros: number, azar: Azar): Chofer {
  const rumbo = chofer.rumbo + (azar() - 0.5) * (Math.PI / 4);
  let lat = chofer.posicion.lat + (Math.cos(rumbo) * metros) / METROS_POR_GRADO_LAT;
  let lng = chofer.posicion.lng + (Math.sin(rumbo) * metros) / metrosPorGradoLng(chofer.posicion.lat);
  let nuevoRumbo = rumbo;

  if (Math.abs(lat - CENTRO.lat) > MEDIO_LADO_GRADOS) {
    lat = chofer.posicion.lat;
    nuevoRumbo = Math.PI - nuevoRumbo;
  }
  if (Math.abs(lng - CENTRO.lng) > MEDIO_LADO_GRADOS) {
    lng = chofer.posicion.lng;
    nuevoRumbo = -nuevoRumbo;
  }
  return { posicion: { lat, lng }, rumbo: nuevoRumbo };
}

// El percentil p (de 0 a 100) de una lista de tiempos, por el método del
// rango más cercano: el valor que deja por debajo al p% de las mediciones.
export function percentil(valores: number[], p: number): number {
  if (valores.length === 0) return 0;
  const ordenados = [...valores].sort((a, b) => a - b);
  const posicion = Math.ceil((p / 100) * ordenados.length) - 1;
  return ordenados[Math.min(Math.max(posicion, 0), ordenados.length - 1)]!;
}

// Lo que se mide de un tipo de pedido (enviar la ubicación, buscar cercanos).
export class Medicion {
  readonly tiemposMs: number[] = [];
  readonly porEstado = new Map<string, number>();

  // `estado` es el código HTTP, o "error de red" si ni siquiera hubo respuesta.
  registrar(estado: number | 'error de red', tiempoMs: number): void {
    const clave = String(estado);
    this.porEstado.set(clave, (this.porEstado.get(clave) ?? 0) + 1);
    this.tiemposMs.push(tiempoMs);
  }

  get total(): number {
    return this.tiemposMs.length;
  }

  get exitosos(): number {
    let suma = 0;
    for (const [estado, cantidad] of this.porEstado) if (estado.startsWith('2')) suma += cantidad;
    return suma;
  }

  resumen(segundos: number) {
    const errores = [...this.porEstado].filter(([estado]) => !estado.startsWith('2'));
    return {
      pedidos: this.total,
      exitosos: this.exitosos,
      errores: Object.fromEntries(errores),
      porSegundo: segundos > 0 ? Math.round((this.total / segundos) * 10) / 10 : 0,
      p50Ms: redondear(percentil(this.tiemposMs, 50)),
      p95Ms: redondear(percentil(this.tiemposMs, 95)),
      p99Ms: redondear(percentil(this.tiemposMs, 99)),
      maxMs: redondear(this.tiemposMs.reduce((max, t) => Math.max(max, t), 0)),
    };
  }
}

const redondear = (ms: number) => Math.round(ms * 10) / 10;

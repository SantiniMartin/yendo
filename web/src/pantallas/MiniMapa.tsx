import { useEffect, useRef, useState } from 'react';
import type { Punto } from '../tipos';

// Un mapa dibujado (no es un mapa real: no usa ningún servicio externo).
//
// El recorrido va por las calles de la grilla, doblando en las esquinas, como
// un auto de verdad: sale por la calle del origen, cruza unas cuadras, dobla y
// llega por la calle del destino. El servidor calcula la distancia en línea
// recta; esto es solo para mostrarlo.
//
// Las ubicaciones que llegan en vivo se proyectan sobre ese recorrido: de cada
// una se toma cuánto avanzó del origen al destino (de 0 a 1) y el auto se
// dibuja en ese punto del camino, girando según la calle en la que está.

const ANCHO = 400;
const ALTO = 200;
const MARGEN = 40;
const CUADRA = 32;

interface Pixel {
  x: number;
  y: number;
}

export function MiniMapa({ origen, destino, auto }: { origen: Punto; destino: Punto; auto: Punto | null }) {
  const proyectar = proyeccion(origen, destino);
  const o = proyectar(origen);
  const d = proyectar(destino);
  const camino = recorridoPorCalles(o, d);

  // Cuánto avanzó el auto (0 = origen, 1 = destino), o null si no hay auto.
  const objetivo = auto ? avance(o, d, proyectar(auto)) : null;
  const avanceVisible = useAvanceAnimado(objetivo);
  const posicion = avanceVisible === null ? null : puntoDelCamino(camino, avanceVisible);

  // Las calles pasan por el origen (verticales) y por el destino (horizontales).
  const verticales = lineasDeGrilla(o.x, ANCHO);
  const horizontales = lineasDeGrilla(d.y, ALTO);
  const trazo = camino.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x},${p.y}`).join(' ');

  return (
    <svg viewBox={`0 0 ${ANCHO} ${ALTO}`} className="block h-auto w-full" role="img" aria-label="Recorrido del viaje">
      <rect width={ANCHO} height={ALTO} fill="#ece6d6" />
      {/* Un par de plazas, de decoración. */}
      <rect x={ANCHO - 70} y={14} width={CUADRA - 8} height={CUADRA - 8} rx={4} fill="#d6e2c4" />
      <rect x={18} y={ALTO - 46} width={CUADRA - 8} height={CUADRA - 8} rx={4} fill="#d6e2c4" />

      {verticales.map((x, i) => (
        <line key={`v${x}`} x1={x} y1={0} x2={x} y2={ALTO} stroke="#fff" strokeWidth={i % 4 === 2 ? 8 : 5} />
      ))}
      {horizontales.map((y, i) => (
        <line key={`h${y}`} x1={0} y1={y} x2={ANCHO} y2={y} stroke="#fff" strokeWidth={i % 4 === 1 ? 8 : 5} />
      ))}

      {/* El recorrido: un borde oscuro y encima la línea amarilla. */}
      <path d={trazo} fill="none" stroke="#051525" strokeWidth={7} strokeLinejoin="round" strokeLinecap="round" />
      <path d={trazo} fill="none" stroke="#fbcb09" strokeWidth={3.5} strokeLinejoin="round" strokeLinecap="round" />

      {/* Origen: un círculo. Destino: un pin. */}
      <circle cx={o.x} cy={o.y} r={8} fill="#fff" stroke="#051525" strokeWidth={2.5} />
      <circle cx={o.x} cy={o.y} r={3.5} fill="#051525" />
      <g transform={`translate(${d.x}, ${d.y})`}>
        <path d="M0 0 C-2 -6 -9 -9 -9 -16 A9 9 0 0 1 9 -16 C9 -9 2 -6 0 0 Z" fill="#051525" />
        <circle cx={0} cy={-16} r={3.5} fill="#fbcb09" />
      </g>

      {posicion && <Auto x={posicion.x} y={posicion.y} angulo={posicion.angulo} />}
    </svg>
  );
}

// El auto visto desde arriba, apuntando hacia la derecha antes de girarlo.
function Auto({ x, y, angulo }: { x: number; y: number; angulo: number }) {
  return (
    <g transform={`translate(${x}, ${y}) rotate(${angulo})`}>
      <ellipse cx={0} cy={0} rx={15} ry={10} fill="#fbcb09" opacity={0.35} />
      <rect x={-11} y={-6.5} width={22} height={13} rx={4} fill="#fbcb09" stroke="#051525" strokeWidth={1.8} />
      {/* Parabrisas y luneta */}
      <rect x={2.5} y={-4.5} width={4} height={9} rx={1.2} fill="#051525" />
      <rect x={-8} y={-4.5} width={3} height={9} rx={1.2} fill="#051525" opacity={0.7} />
      {/* Faros */}
      <rect x={9} y={-5} width={1.6} height={2.4} rx={0.6} fill="#fff" />
      <rect x={9} y={2.6} width={1.6} height={2.4} rx={0.6} fill="#fff" />
    </g>
  );
}

// Encuadra el origen y el destino con un margen, manteniendo la proporción
// (un grado de longitud mide menos que uno de latitud).
function proyeccion(origen: Punto, destino: Punto) {
  const coseno = Math.cos((((origen.lat + destino.lat) / 2) * Math.PI) / 180);
  const anchoGrados = Math.max(Math.abs(destino.lng - origen.lng) * coseno, 0.003);
  const altoGrados = Math.max(Math.abs(destino.lat - origen.lat), 0.003);
  const escala = Math.min((ANCHO - 2 * MARGEN) / anchoGrados, (ALTO - 2 * MARGEN) / altoGrados);
  const centroLat = (origen.lat + destino.lat) / 2;
  const centroLng = (origen.lng + destino.lng) / 2;
  return (p: Punto): Pixel => ({
    x: ANCHO / 2 + (p.lng - centroLng) * coseno * escala,
    y: ALTO / 2 - (p.lat - centroLat) * escala,
  });
}

// Las posiciones de las calles: cada CUADRA píxeles, pasando por `base`.
function lineasDeGrilla(base: number, largo: number): number[] {
  const lineas: number[] = [];
  for (let v = base - Math.ceil(base / CUADRA) * CUADRA; v <= largo; v += CUADRA) lineas.push(v);
  return lineas;
}

// Origen → por su calle hasta la mitad → cruza → dobla → por la calle del
// destino hasta llegar. Las esquinas caen siempre en cruces de la grilla.
function recorridoPorCalles(o: Pixel, d: Pixel): Pixel[] {
  const yMedio = d.y + Math.round((o.y - d.y) / 2 / CUADRA) * CUADRA;
  const xMedio = o.x + Math.round((d.x - o.x) / 2 / CUADRA) * CUADRA;
  const puntos = [o, { x: o.x, y: yMedio }, { x: xMedio, y: yMedio }, { x: xMedio, y: d.y }, d];
  // Sin puntos repetidos (pasa cuando el viaje es de menos de una cuadra).
  return puntos.filter((p, i) => i === 0 || p.x !== puntos[i - 1]!.x || p.y !== puntos[i - 1]!.y);
}

// Cuánto avanzó un punto del origen al destino, de 0 a 1.
function avance(o: Pixel, d: Pixel, p: Pixel): number {
  const dx = d.x - o.x;
  const dy = d.y - o.y;
  const largo = dx * dx + dy * dy;
  if (largo === 0) return 1;
  return Math.min(Math.max(((p.x - o.x) * dx + (p.y - o.y) * dy) / largo, 0), 1);
}

// El punto del camino a una fracción `t` de su largo, y hacia dónde apunta.
function puntoDelCamino(camino: Pixel[], t: number): Pixel & { angulo: number } {
  const tramos = camino.slice(1).map((fin, i) => {
    const inicio = camino[i]!;
    return { inicio, fin, largo: Math.hypot(fin.x - inicio.x, fin.y - inicio.y) };
  });
  if (tramos.length === 0) return { ...camino[0]!, angulo: 0 };

  const total = tramos.reduce((suma, tramo) => suma + tramo.largo, 0);
  let falta = t * total;
  for (let i = 0; i < tramos.length; i++) {
    const { inicio, fin, largo } = tramos[i]!;
    // El último tramo se queda con lo que sobre (por redondeos).
    if (falta <= largo || i === tramos.length - 1) {
      const f = largo === 0 ? 0 : Math.min(falta / largo, 1);
      return {
        x: inicio.x + (fin.x - inicio.x) * f,
        y: inicio.y + (fin.y - inicio.y) * f,
        angulo: (Math.atan2(fin.y - inicio.y, fin.x - inicio.x) * 180) / Math.PI,
      };
    }
    falta -= largo;
  }
  return { ...camino[camino.length - 1]!, angulo: 0 };
}

// Lleva el avance mostrado hasta el objetivo en 0,9 s, cuadro a cuadro, para
// que el auto recorra las calles (y doble) en vez de saltar.
function useAvanceAnimado(objetivo: number | null): number | null {
  const [actual, setActual] = useState<number | null>(objetivo);
  const ultimo = useRef<number | null>(objetivo);

  useEffect(() => {
    if (objetivo === null || ultimo.current === null) {
      ultimo.current = objetivo;
      setActual(objetivo);
      return;
    }
    const desde = ultimo.current;
    const inicio = performance.now();
    let cuadro = 0;
    const paso = (ahora: number) => {
      const f = Math.min((ahora - inicio) / 900, 1);
      const valor = desde + (objetivo - desde) * f;
      ultimo.current = valor;
      setActual(valor);
      if (f < 1) cuadro = requestAnimationFrame(paso);
    };
    cuadro = requestAnimationFrame(paso);
    return () => cancelAnimationFrame(cuadro);
  }, [objetivo]);

  return actual;
}

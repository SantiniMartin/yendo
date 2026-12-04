import pino, { type DestinationStream, type Logger } from 'pino';
import { requestIdActual } from './contexto.js';

// El registro (logger) de la aplicación: escribe una línea de JSON por
// evento. Un ejemplo:
//
//   {"level":"info","time":"2026-11-10T15:00:00.000Z","requestId":"3f2a...","metodo":"GET","ruta":"/health","estado":200,"duracionMs":2,"msg":"pedido"}
//
// El requestId no se pasa a mano: se agrega solo en cada línea que se escribe
// dentro de un pedido (ver `mixin` abajo).

export const NIVELES_DE_LOG = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const;

export type NivelDeLog = (typeof NIVELES_DE_LOG)[number];

export type Registro = Logger;

// `destino` es dónde se escribe. Por defecto, la salida estándar (stdout),
// que es lo que recoge Docker. Los tests pasan uno propio para leer las líneas.
export function crearRegistro(nivel: NivelDeLog = 'info', destino?: DestinationStream): Registro {
  return pino(
    {
      level: nivel,
      timestamp: pino.stdTimeFunctions.isoTime,
      // Por defecto pino escribe el nivel como número (30, 50...). Con la
      // etiqueta se puede buscar "level":"error".
      formatters: { level: (etiqueta) => ({ level: etiqueta }) },
      // Se ejecuta en cada línea y agrega estos campos. Acá se suma el
      // requestId del pedido en curso, si hay uno.
      mixin: () => {
        const requestId = requestIdActual();
        return requestId ? { requestId } : {};
      },
    },
    destino,
  );
}

// La salida estándar y, además, un archivo (#45). Grafana Alloy lee ese
// archivo y manda las líneas a Grafana Cloud. Hace falta cuando el servidor
// corre fuera de Docker (npm run dev); dentro de un contenedor, Alloy puede
// leer directamente lo que el contenedor escribe en stdout.
//
// Crea la carpeta si no existe. El nivel lo decide el registro, no cada salida.
export function salidaConArchivo(archivo: string): DestinationStream {
  return pino.multistream([
    { level: 'trace', stream: process.stdout },
    { level: 'trace', stream: pino.destination({ dest: archivo, mkdir: true }) },
  ]);
}

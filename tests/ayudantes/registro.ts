import { crearApp, type OpcionesApp } from '../../src/app.js';
import { crearRegistro } from '../../src/infra/registro.js';
import { dependenciasDePrueba } from './dependencias.js';
import { SIN_LIMITES } from './limites.js';

// Una línea de log ya convertida de JSON a objeto.
export interface LineaDeLog {
  level: string;
  msg: string;
  requestId?: string;
  [campo: string]: unknown;
}

// Dependencias en memoria con un registro que, en vez de escribir en la
// consola, guarda cada línea en un arreglo. Así los tests pueden leer lo que
// se registró.
export function dependenciasConRegistro() {
  const lineas: LineaDeLog[] = [];
  const destino = {
    write(linea: string) {
      lineas.push(JSON.parse(linea) as LineaDeLog);
    },
  };
  const dependencias = { ...dependenciasDePrueba(), registro: crearRegistro('info', destino) };
  return { dependencias, lineas };
}

// Lo mismo, con la app ya armada.
export function appConRegistro(opciones: OpcionesApp = {}) {
  const { dependencias, lineas } = dependenciasConRegistro();
  return { app: crearApp(dependencias, { limites: SIN_LIMITES, ...opciones }), dependencias, lineas };
}

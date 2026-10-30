import { existsSync } from 'node:fs';

// Provisorio: la configuración validada con zod llega con el issue #3.
// Mientras tanto, los scripts leen .env (si existe) y piden la variable que usan.
export function leerVariable(nombre: string): string {
  if (existsSync('.env')) process.loadEnvFile('.env');

  const valor = process.env[nombre];
  if (!valor) {
    throw new Error(`Falta la variable de entorno ${nombre}. Copiá .env.example a .env.`);
  }
  return valor;
}

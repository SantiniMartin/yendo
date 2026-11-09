import { existsSync } from 'node:fs';

// Los scripts (migrar, seed) no usan src/config.ts: solo necesitan la URL de
// la base, y la configuración completa les exigiría también el secreto del
// JWT. Leen .env (si existe) y piden solo la variable que usan.
export function leerVariable(nombre: string): string {
  if (existsSync('.env')) process.loadEnvFile('.env');

  const valor = process.env[nombre];
  if (!valor) {
    throw new Error(`Falta la variable de entorno ${nombre}. Copiá .env.example a .env.`);
  }
  return valor;
}

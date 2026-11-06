import type { Contrasenas } from '../../dominio/puertos/contrasenas.js';

// Para tests: "hashea" al instante. Con argon2 real, cada test que registra o
// loguea un usuario tardaría decenas de milisegundos más. Nunca se usa fuera
// de los tests.
export class ContrasenasFalsas implements Contrasenas {
  async hashear(contrasena: string): Promise<string> {
    return `falso:${contrasena}`;
  }

  async verificar(hash: string, contrasena: string): Promise<boolean> {
    return hash === `falso:${contrasena}`;
  }
}

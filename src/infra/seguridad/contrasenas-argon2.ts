import argon2 from 'argon2';
import type { Contrasenas } from '../../dominio/puertos/contrasenas.js';

// Factor de costo declarado (#12, ADR-003). Son los valores mínimos que
// recomienda OWASP para argon2id: 19 MiB de memoria, 2 pasadas, 1 hilo.
// Hashear tarda unas decenas de milisegundos: imperceptible al registrarse,
// pero multiplica el costo de probar millones de contraseñas si se filtra
// la base.
export const PARAMETROS_ARGON2 = {
  type: argon2.argon2id,
  memoryCost: 19_456, // KiB
  timeCost: 2,
  parallelism: 1,
} as const;

export class ContrasenasArgon2 implements Contrasenas {
  async hashear(contrasena: string): Promise<string> {
    return argon2.hash(contrasena, PARAMETROS_ARGON2);
  }

  async verificar(hash: string, contrasena: string): Promise<boolean> {
    // Los parámetros viajan dentro del hash ($argon2id$v=19$m=19456,p=1,t=2$...):
    // si mañana se suben, los hashes viejos se siguen verificando bien.
    try {
      return await argon2.verify(hash, contrasena);
    } catch {
      // Un hash con formato inválido no coincide con ninguna contraseña.
      return false;
    }
  }
}

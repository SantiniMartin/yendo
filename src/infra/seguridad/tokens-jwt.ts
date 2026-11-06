import { jwtVerify, SignJWT } from 'jose';
import type { Reloj } from '../../dominio/puertos/reloj.js';
import type { DatosToken, TokenEmitido, Tokens } from '../../dominio/puertos/tokens.js';
import { ROLES, type Rol } from '../../dominio/usuario.js';

// Fijo: verificar acepta solo este algoritmo. Si el servidor aceptara el que
// dice el token, un atacante podría mandar uno con "alg": "none" (sin firma).
const ALGORITMO = 'HS256';
const EMISOR = 'yendo';

export const LARGO_MINIMO_SECRETO = 32;

export class TokensJwt implements Tokens {
  private readonly clave: Uint8Array;

  constructor(
    secreto: string,
    private readonly duracionMinutos: number,
    private readonly reloj: Reloj,
  ) {
    // HS256 con un secreto corto se puede adivinar por fuerza bruta a partir
    // de un token cualquiera.
    if (secreto.length < LARGO_MINIMO_SECRETO) {
      throw new Error(`El secreto de JWT tiene que tener al menos ${LARGO_MINIMO_SECRETO} caracteres`);
    }
    this.clave = new TextEncoder().encode(secreto);
  }

  async emitir(datos: DatosToken): Promise<TokenEmitido> {
    // Los JWT trabajan en segundos, no en milisegundos.
    const emitidoEn = Math.floor(this.reloj.ahora().getTime() / 1000);
    const expiraEn = emitidoEn + this.duracionMinutos * 60;

    const token = await new SignJWT({ rol: datos.rol })
      .setProtectedHeader({ alg: ALGORITMO })
      .setSubject(datos.usuarioId)
      .setIssuer(EMISOR)
      .setIssuedAt(emitidoEn)
      .setExpirationTime(expiraEn)
      .sign(this.clave);

    return { token, expiraEn: new Date(expiraEn * 1000) };
  }

  async verificar(token: string): Promise<DatosToken | null> {
    try {
      const { payload } = await jwtVerify(token, this.clave, {
        algorithms: [ALGORITMO],
        issuer: EMISOR,
        // La hora sale del puerto Reloj: los tests prueban el vencimiento sin esperar.
        currentDate: this.reloj.ahora(),
        requiredClaims: ['sub', 'exp'],
      });
      if (typeof payload.sub !== 'string' || !ROLES.includes(payload.rol as Rol)) return null;
      return { usuarioId: payload.sub, rol: payload.rol as Rol };
    } catch {
      // Firma inválida, vencido, mal formado: para quien llama, todo es "no autenticado".
      return null;
    }
  }
}

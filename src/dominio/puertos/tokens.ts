import type { Rol } from '../usuario.js';

export interface DatosToken {
  usuarioId: string;
  rol: Rol;
}

export interface TokenEmitido {
  token: string;
  expiraEn: Date;
}

// Emite y verifica los tokens de sesión (JWT, ver ADR-003).
export interface Tokens {
  emitir(datos: DatosToken): Promise<TokenEmitido>;
  // null si el token es inválido, está vencido o fue alterado. No dice por
  // qué: para quien llama, todos esos casos son "no autenticado".
  verificar(token: string): Promise<DatosToken | null>;
}

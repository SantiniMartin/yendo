// Idempotencia (enunciado 3.2 y 4.6): una operación repetida con la misma
// clave se ejecuta una sola vez y las repeticiones reciben la misma respuesta.
//
// El flujo de un pedido con clave:
//   1. reservar()  -> ¿me toca ejecutar? Solo uno gana si llegan varios a la vez.
//   2. se ejecuta la operación (solo si ganó).
//   3. completar() -> guarda la respuesta para las repeticiones.
//      Si la operación falló, liberar() -> la clave queda libre para reintentar.

// Si un pedido lleva más que esto "en proceso", se supone que quien lo
// ejecutaba se cayó, y otro pedido con la misma clave puede tomarla.
export const PLAZO_EN_PROCESO_MS = 60_000;

// La respuesta que se guarda y se repite: el estado HTTP y el cuerpo.
export interface RespuestaGuardada {
  estado: number;
  cuerpo: unknown;
}

// Qué pasó al reservar una clave.
export type ResultadoReserva =
  // Es la primera vez: este pedido ejecuta la operación.
  | { tipo: 'nueva' }
  // Ya se ejecutó: se devuelve la respuesta guardada, sin volver a ejecutar.
  | { tipo: 'completada'; respuesta: RespuestaGuardada }
  // Otro pedido con la misma clave se está ejecutando en este momento.
  | { tipo: 'en_proceso' }
  // La clave ya se usó con un pedido distinto: es un error del cliente.
  | { tipo: 'otra_huella' };

export interface IdempotenciaRepositorio {
  // Intenta quedarse con la clave. Es atómico: si varios pedidos llegan a la
  // vez con la misma clave, exactamente uno recibe 'nueva'.
  reservar(usuarioId: string, clave: string, huella: string, ahora: Date): Promise<ResultadoReserva>;
  // Guarda la respuesta de la operación que se ejecutó.
  completar(usuarioId: string, clave: string, respuesta: RespuestaGuardada): Promise<void>;
  // La operación falló: se borra la reserva para que el cliente pueda reintentar.
  liberar(usuarioId: string, clave: string): Promise<void>;
}

import type { CobroRegistrado, Liquidacion } from '../cobro.js';

// Dónde se guardan los cobros y las liquidaciones (#27). Un viaje tiene como
// mucho un cobro y una liquidación: la base lo garantiza con la clave primaria
// viaje_id, aunque dos instancias del servidor procesen el mismo evento a la vez.
export interface CobroRepositorio {
  buscarPorViaje(viajeId: string): Promise<CobroRegistrado | null>;
  // Guarda el resultado del cobro y su evento (CobroAprobado o
  // CobroRechazado), juntos o ninguno. Devuelve false, sin guardar nada, si el
  // viaje ya tenía un cobro.
  registrar(cobro: CobroRegistrado): Promise<boolean>;
  // El pasajero pagó un cobro rechazado: lo pasa a aprobado y guarda el evento
  // CobroAprobado. Devuelve false si ya no estaba rechazado (otro pedido lo
  // pagó primero): así dos pagos simultáneos no emiten dos eventos.
  aprobarReintento(viajeId: string, operacionId: string, intentos: number, fecha: Date): Promise<boolean>;
  // Guarda la liquidación del chofer. Devuelve false si ya estaba.
  liquidar(liquidacion: Liquidacion): Promise<boolean>;
  buscarLiquidacion(viajeId: string): Promise<Liquidacion | null>;
  // Si el pasajero tiene algún cobro rechazado sin pagar.
  tienePagoPendiente(pasajeroId: string): Promise<boolean>;
}

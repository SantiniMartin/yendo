export interface Cobro {
  viajeId: string;
  pasajeroId: string;
  // En centavos, para no arrastrar errores de redondeo con decimales.
  montoCentavos: number;
  // Clave de idempotencia para el proveedor de pagos (#27). Si el mismo cobro
  // se pide dos veces con la misma clave (un reintento después de un timeout,
  // dos instancias del servidor a la vez), el proveedor cobra una sola vez y
  // devuelve el mismo resultado. Es lo que hacen los proveedores reales (por
  // ejemplo, el encabezado Idempotency-Key de Stripe o X-Idempotency-Key de
  // Mercado Pago).
  clave: string;
}

export type ResultadoCobro =
  | { aprobado: true; operacionId: string }
  | { aprobado: false; motivo: string };

// El cobro es simulado (#27): no hay un proveedor de pagos real.
//
// Hay dos formas de que un cobro no salga, y se tratan distinto:
// - Rechazado ({ aprobado: false }): el proveedor contestó que no (fondos
//   insuficientes, tarjeta vencida). Es una respuesta: se guarda y se compensa.
// - Lanza un error: el proveedor no contestó (timeout, caído). No se sabe si
//   cobró o no: se reintenta con la MISMA clave, así no cobra dos veces.
export interface Pagos {
  cobrar(cobro: Cobro): Promise<ResultadoCobro>;
}

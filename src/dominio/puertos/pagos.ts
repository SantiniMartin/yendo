export interface Cobro {
  viajeId: string;
  pasajeroId: string;
  // En centavos, para no arrastrar errores de redondeo con decimales.
  montoCentavos: number;
}

export type ResultadoCobro =
  | { aprobado: true; operacionId: string }
  | { aprobado: false; motivo: string };

// El cobro es simulado (#27): no hay un proveedor de pagos real.
export interface Pagos {
  cobrar(cobro: Cobro): Promise<ResultadoCobro>;
}

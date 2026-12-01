// El cobro del viaje y la liquidación al chofer (#27). Es dominio puro: las
// cuentas y las reglas. Los pasos de la saga están en saga-cobro.ts.

// Lo que se queda la plataforma de cada viaje cobrado. El resto es del chofer.
export const COMISION_PORCENTAJE = 20;

export type EstadoCobro = 'aprobado' | 'rechazado';

export interface CobroRegistrado {
  viajeId: string;
  pasajeroId: string;
  choferId: string;
  montoCentavos: number;
  estado: EstadoCobro;
  // El número de operación del proveedor, si se aprobó.
  operacionId: string | null;
  // Por qué se rechazó, si se rechazó.
  motivo: string | null;
  // Cuántas veces se intentó cobrar (1 el cobro automático; más si el
  // pasajero reintentó después de un rechazo).
  intentos: number;
  registradoEn: Date;
}

export interface Liquidacion {
  viajeId: string;
  choferId: string;
  // Lo que cobra el chofer.
  montoCentavos: number;
  // Lo que se queda la plataforma.
  comisionCentavos: number;
  registradaEn: Date;
}

// Reparte lo cobrado: la comisión se redondea una sola vez y lo que queda es
// del chofer, así las dos partes siempre suman exactamente lo cobrado.
export function calcularLiquidacion(
  cobro: { viajeId: string; choferId: string; montoCentavos: number },
  fecha: Date,
): Liquidacion {
  const comisionCentavos = Math.round((cobro.montoCentavos * COMISION_PORCENTAJE) / 100);
  return {
    viajeId: cobro.viajeId,
    choferId: cobro.choferId,
    montoCentavos: cobro.montoCentavos - comisionCentavos,
    comisionCentavos,
    registradaEn: fecha,
  };
}

// La clave que identifica cada intento de cobro ante el proveedor. El mismo
// intento repetido (un reintento por timeout) usa la misma clave y no cobra
// dos veces; un intento nuevo del pasajero después de un rechazo usa otra.
export function claveDeCobro(viajeId: string, intento: number): string {
  return `viaje-${viajeId}-intento-${intento}`;
}

// El pasajero tiene un viaje sin pagar: no puede pedir otro hasta pagarlo.
// Es la compensación cuando el cobro se rechaza (ver saga-cobro.ts).
export class PagoPendiente extends Error {
  constructor() {
    super('Tenés un viaje sin pagar. Pagalo con POST /viajes/:id/pagar antes de pedir otro');
    this.name = 'PagoPendiente';
  }
}

export class CobroNoRechazado extends Error {
  constructor(viajeId: string) {
    super(`El viaje ${viajeId} no tiene un cobro rechazado para pagar`);
    this.name = 'CobroNoRechazado';
  }
}

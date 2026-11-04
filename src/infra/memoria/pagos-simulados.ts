import { randomUUID } from 'node:crypto';
import type { Cobro, Pagos, ResultadoCobro } from '../../dominio/puertos/pagos.js';

// Aprueba todos los cobros, salvo que se le pida rechazar el próximo.
// Registra cada intento para que los tests verifiquen que no se cobró dos veces.
export class PagosSimulados implements Pagos {
  readonly intentos: Cobro[] = [];
  private motivoRechazo: string | null = null;

  rechazarProximo(motivo = 'Fondos insuficientes'): void {
    this.motivoRechazo = motivo;
  }

  async cobrar(cobro: Cobro): Promise<ResultadoCobro> {
    this.intentos.push({ ...cobro });

    if (this.motivoRechazo !== null) {
      const motivo = this.motivoRechazo;
      this.motivoRechazo = null;
      return { aprobado: false, motivo };
    }
    return { aprobado: true, operacionId: randomUUID() };
  }
}

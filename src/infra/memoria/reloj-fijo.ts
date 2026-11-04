import type { Reloj } from '../../dominio/puertos/reloj.js';

// Reloj para tests: marca siempre la misma hora hasta que se lo adelanta.
export class RelojFijo implements Reloj {
  private actual: Date;

  constructor(inicio = new Date('2026-01-01T12:00:00Z')) {
    this.actual = new Date(inicio);
  }

  ahora(): Date {
    return new Date(this.actual);
  }

  adelantar(milisegundos: number): void {
    this.actual = new Date(this.actual.getTime() + milisegundos);
  }
}

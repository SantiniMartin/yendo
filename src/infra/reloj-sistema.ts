import type { Reloj } from '../dominio/puertos/reloj.js';

export class RelojSistema implements Reloj {
  ahora(): Date {
    return new Date();
  }
}

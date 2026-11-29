import type { Deduplicador } from '../../dominio/puertos/eventos.js';

export class DeduplicadorMemoria implements Deduplicador {
  private readonly procesados = new Set<string>();

  // Se anota antes de correr el efecto, así una segunda entrega que llega
  // mientras el primero todavía corre no lo repite. Si el efecto falla, se
  // borra la marca para que se pueda reintentar.
  async procesarUnaVez(consumidor: string, eventoId: string, efecto: () => Promise<void>): Promise<boolean> {
    const clave = `${consumidor}:${eventoId}`;
    if (this.procesados.has(clave)) return false;

    this.procesados.add(clave);
    try {
      await efecto();
      return true;
    } catch (error) {
      this.procesados.delete(clave);
      throw error;
    }
  }
}

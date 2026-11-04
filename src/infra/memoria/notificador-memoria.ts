import type { Notificacion, Notificador } from '../../dominio/puertos/notificador.js';

// Guarda las notificaciones en vez de enviarlas, para que los tests
// puedan revisar a quién se avisó y qué.
export class NotificadorMemoria implements Notificador {
  readonly enviadas: Notificacion[] = [];

  async notificar(notificacion: Notificacion): Promise<void> {
    this.enviadas.push(structuredClone(notificacion));
  }

  para(destinatarioId: string): Notificacion[] {
    return this.enviadas.filter((n) => n.destinatarioId === destinatarioId);
  }
}

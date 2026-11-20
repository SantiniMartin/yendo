import type { Evento, TipoEvento } from '../../dominio/eventos.js';
import type { Manejador, PublicadorEventos } from '../../dominio/puertos/eventos.js';

// Publicación y suscripción dentro del mismo proceso. Alcanza mientras los
// consumidores corran en el servidor; si hiciera falta repartir los eventos
// entre procesos, se cambia por Redis o RabbitMQ (ADR-007).
export class PublicadorEventosMemoria implements PublicadorEventos {
  private readonly suscripciones: { tipo: TipoEvento | '*'; manejador: Manejador }[] = [];

  // '*' recibe todos los tipos.
  suscribir(tipo: TipoEvento | '*', manejador: Manejador): void {
    this.suscripciones.push({ tipo, manejador });
  }

  // De a un suscriptor, en el orden en que se suscribieron. Si uno falla, el
  // error sigue de largo y el evento queda pendiente en la outbox: en el
  // reintento lo reciben todos otra vez, y por eso tienen que ser idempotentes.
  async publicar(evento: Evento): Promise<void> {
    for (const { tipo, manejador } of this.suscripciones) {
      if (tipo === '*' || tipo === evento.tipo) await manejador(evento);
    }
  }
}

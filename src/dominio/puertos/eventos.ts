import type { Evento, TipoEvento } from '../eventos.js';

// Puertos de los eventos (#41, ADR-007). Los eventos los escriben los
// repositorios de viajes, en la misma transacción que el cambio: por eso no
// hay un "guardar evento" suelto acá.

export interface ResultadoDespacho {
  entregados: number;
  // El evento que no se pudo entregar, si hubo uno. El despacho se corta ahí
  // para no entregar los siguientes antes que él.
  fallido?: { id: string; tipo: TipoEvento; error: string; descartado: boolean };
}

// Los eventos guardados que todavía no se entregaron.
export interface Outbox {
  // Toma hasta `limite` eventos pendientes, del más viejo al más nuevo, y se
  // los pasa de a uno a `entregar`. Los que salen bien quedan como entregados
  // con `fecha`. Si `entregar` falla, se anota el intento y el despacho se
  // corta: en la próxima pasada se vuelve a intentar desde ese evento. Después
  // de MAX_INTENTOS fallidos, el evento se descarta (queda guardado, con el
  // error) para que no trabe a los que vienen atrás.
  //
  // Un evento se puede entregar más de una vez (si el proceso se cae entre
  // entregarlo y marcarlo): los consumidores tienen que ser idempotentes.
  despachar(limite: number, entregar: (evento: Evento) => Promise<void>, fecha: Date): Promise<ResultadoDespacho>;
}

export const MAX_INTENTOS = 5;

export type Manejador = (evento: Evento) => Promise<void>;

// Le entrega cada evento a los que se suscribieron a su tipo. Hoy es en el
// mismo proceso; podría ser Redis o RabbitMQ sin tocar el dominio (ADR-007).
export interface PublicadorEventos {
  // Falla si algún suscriptor falla: el evento vuelve a quedar pendiente.
  publicar(evento: Evento): Promise<void>;
}

// Recuerda qué eventos ya procesó cada consumidor, para no repetir el efecto
// cuando el mismo evento llega dos veces.
export interface Deduplicador {
  // Si `consumidor` ya procesó `eventoId`, no hace nada y devuelve false. Si
  // no, corre `efecto` y lo anota, y devuelve true. Si `efecto` falla, no
  // queda anotado: la próxima entrega lo vuelve a intentar.
  procesarUnaVez(consumidor: string, eventoId: string, efecto: () => Promise<void>): Promise<boolean>;
}

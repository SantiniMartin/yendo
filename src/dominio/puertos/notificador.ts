export interface Notificacion {
  destinatarioId: string;
  // Por ejemplo: 'oferta-nueva', 'viaje-aceptado'. Los tipos se definen con cada caso de uso.
  tipo: string;
  datos: Record<string, unknown>;
}

// Avisa a un usuario que pasó algo. La entrega real (SSE) llega con #21.
export interface Notificador {
  notificar(notificacion: Notificacion): Promise<void>;
}

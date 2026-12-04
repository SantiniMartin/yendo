import type { Response } from 'express';

// Server-Sent Events (#21). Es una respuesta HTTP común que no termina: el
// servidor va escribiendo mensajes de texto a medida que pasan cosas, y el
// navegador los lee con EventSource (o con fetch, leyendo el cuerpo de a poco).
//
// Cada mensaje son líneas "campo: valor" y termina con una línea vacía:
//
//   id: 3f2a...          <- el navegador lo recuerda; al reconectarse lo manda
//   event: estado           en el encabezado Last-Event-ID
//   data: {"estado":"asignado",...}
//
// Por qué SSE y no WebSockets: el seguimiento va en un solo sentido (del
// servidor al cliente), funciona sobre HTTP común (pasa por Nginx y por los
// mismos límites y logs), y la reconexión con Last-Event-ID ya viene en el
// navegador. Lo que manda el cliente (aceptar, finalizar) siguen siendo pedidos
// REST normales.

export interface MensajeSse {
  evento: string;
  datos: unknown;
  // Solo los mensajes que se pueden pedir de nuevo al reconectarse tienen id
  // (los eventos de la outbox). Un mensaje sin id no cambia el último id que
  // recuerda el navegador.
  id?: string;
}

export interface CanalSse {
  enviar(mensaje: MensajeSse): void;
  // Termina la respuesta. El navegador va a intentar reconectarse; si el
  // viaje terminó, al reconectarse recibe el viaje y se cierra de nuevo.
  cerrar(): void;
}

export interface OpcionesSse {
  // Cada cuánto se manda un comentario vacío para que la conexión no parezca
  // muerta: los proxies cortan las conexiones que no transmiten nada, y así
  // además el servidor se entera rápido si el cliente ya no está.
  latidoMs: number;
  // Cuánto espera el navegador antes de reconectarse si se corta.
  reintentoMs: number;
  // Se llama una sola vez, cuando la conexión se termina por cualquier motivo
  // (el cliente se fue, se cortó la red o el servidor la cerró).
  alCerrar: () => void;
}

export function abrirSse(res: Response, opciones: OpcionesSse): CanalSse {
  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  // Que nadie en el camino la guarde ni la transforme.
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  // Para Nginx (#42): que mande cada mensaje apenas llega, sin juntarlos.
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();
  res.write(`retry: ${opciones.reintentoMs}\n\n`);

  let cerrado = false;
  const latido = setInterval(() => res.write(': latido\n\n'), opciones.latidoMs);
  // El latido solo no mantiene vivo el proceso.
  latido.unref();

  const terminar = () => {
    if (cerrado) return;
    cerrado = true;
    clearInterval(latido);
    opciones.alCerrar();
  };
  // 'close' de la respuesta: se cerró la conexión, la cerremos nosotros o no.
  res.on('close', terminar);
  // Si el cliente se fue antes de llegar acá (mientras la ruta esperaba a la
  // base), 'close' ya pasó y no se va a repetir: se termina ahora. Sin esto, la
  // conexión quedaría contada para siempre y el usuario, después de unas
  // cuantas, recibiría 429 demasiadas_conexiones.
  if (!res.socket || res.socket.destroyed) terminar();

  return {
    enviar(mensaje) {
      if (cerrado) return;
      const lineas = [];
      if (mensaje.id) lineas.push(`id: ${mensaje.id}`);
      lineas.push(`event: ${mensaje.evento}`);
      // JSON.stringify no deja saltos de línea sueltos: el mensaje queda en una
      // sola línea "data:".
      lineas.push(`data: ${JSON.stringify(mensaje.datos)}`);
      res.write(`${lineas.join('\n')}\n\n`);
    },
    cerrar() {
      if (cerrado) return;
      terminar();
      res.end();
    },
  };
}

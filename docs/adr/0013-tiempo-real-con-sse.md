# ADR-013: Seguimiento en tiempo real con Server-Sent Events

- **Estado:** propuesto (29/11/2026)
- **Fecha:** 29/11/2026
- **Participaron:** Elias Morales (propuesta), Martin Santini (revisión)

## Contexto

El pasajero tiene que ver su viaje mientras pasa: que un chofer lo aceptó, que está en camino, dónde está el auto y cuándo terminó (#21). Si la app preguntara cada pocos segundos (`GET /viajes/:id` en un bucle), con 500 pasajeros serían cientos de pedidos por segundo que casi siempre responden "no cambió nada", y el aviso igual llegaría tarde.

El servidor tiene que poder **empujar** los cambios. Además, el teléfono pierde la conexión seguido (un túnel, cambiar de wifi a datos). Al volver, el pasajero no puede quedar viendo un estado viejo ni perderse un cambio.

La información va en **un solo sentido**: del servidor al cliente. Lo que hace el cliente (aceptar, finalizar, calificar) ya son pedidos REST con autenticación, autorización e Idempotency-Key.

## Opciones consideradas

### Opción A: Server-Sent Events (SSE)

Una respuesta HTTP común (`Content-Type: text/event-stream`) que no termina: el servidor va escribiendo mensajes de texto.

- **Ventajas:**
  - Es HTTP: pasa por Nginx, por el límite de tasa, por la autenticación con el token y por los logs, igual que cualquier ruta.
  - **La reconexión viene en el navegador.** `EventSource` se reconecta solo y manda el id del último mensaje que recibió en el encabezado `Last-Event-ID`. El servidor le manda lo que se perdió.
  - Simple de explicar y de probar: son líneas `id:`, `event:` y `data:`.
- **Desventajas:**
  - Un solo sentido. Si el cliente necesitara mandar mucho y muy seguido, no sirve.
  - `EventSource` del navegador no deja mandar el encabezado `Authorization`. El frontend tiene que leer el flujo con `fetch` (que sí lo deja) o con una librería chica.

### Opción B: WebSockets (o SignalR / Socket.IO)

Una conexión de dos sentidos, con un protocolo propio después del saludo HTTP.

- **Ventajas:** los dos lados mandan cuando quieren y con menos peso por mensaje.
- **Desventajas:**
  - Hay que hacer a mano la reconexión, los mensajes perdidos, los latidos y la autenticación de la conexión.
  - Necesita configuración aparte en el proxy y una librería más.
  - El segundo sentido no lo usaríamos: lo que manda el cliente ya va por REST.

### Opción C: polling cada pocos segundos

- **Ventajas:** no hay nada nuevo que hacer.
- **Desventajas:** carga inútil en el servidor y en la base, y el aviso llega tarde. Es justo lo que queremos evitar.

## Decisión

**Opción A: SSE**, en `GET /viajes/:id/seguimiento`.

Cómo funciona (`src/infra/tiempo-real/seguimiento.ts` y `src/infra/http/sse.ts`):

1. **Al conectarse,** el servidor registra la conexión y *después* lee el viaje. Lo que pasa mientras lee queda en espera, así no se pierde nada. Lo primero que manda es el viaje completo (`event: viaje`).
2. **Cambios de estado:** salen de la outbox (ADR-007), como cualquier consumidor de eventos, unos 500 ms después del cambio. Cada uno lleva su `id:`, que es el del evento.
3. **Reconexión:** si llega `Last-Event-ID`, se piden a la base los eventos del viaje que vinieron después de ese (`Outbox.delViaje`, con un índice por viaje). Si un evento llega dos veces (de la base y en vivo), la conexión lo manda una sola vez: recuerda los ids que ya mandó.
4. **Ubicación del chofer:** no pasa por la outbox. Llegan cada 2 segundos por chofer y solo importa la última, así que se mandan en el momento y sin id. Al reconectarse, el cliente recibe la última que haya.
5. **Latido** cada 15 segundos (`: latido`): los proxies no cortan una conexión que transmite, y el servidor se entera rápido si el cliente ya no está.
6. **Cierre:** cuando el viaje termina se manda el final y se cierra la conexión. Al apagar el servidor se cierran todas, porque si no el apagado ordenado las esperaría hasta el plazo.

## Consecuencias

- **Ganamos:**
  - El pasajero ve los cambios casi en el momento, sin preguntar.
  - Si se corta la conexión, no se pierde ningún cambio de estado.
  - Cero dependencias nuevas.
- **Perdemos:**
  - Cada seguidor es una conexión abierta. Se limita a 5 por usuario (429 `demasiadas_conexiones`), y la cantidad que aguanta un proceso se mide en #24.
  - Los cambios llegan con hasta medio segundo de demora, por el polling de la outbox.
- **Queda más difícil:**
  - **Varias instancias del servidor.** Las conexiones viven en la memoria de cada proceso. Si la instancia B entrega un evento, un cliente conectado a la A no lo recibe en el momento, aunque sí al reconectarse, porque se pide a la base. Para que llegue en el momento habría que repartir los eventos entre instancias, con `LISTEN/NOTIFY` de PostgreSQL o con Redis.
  - Lo mismo pasa con la ubicación: hoy solo la recibe quien está conectado a la instancia que recibió la ubicación.
- **Privacidad y anonimato:**
  - La ubicación del chofer solo la reciben los que siguen un viaje de ese chofer desde que lo aceptó.
  - `CalificacionRegistrada` nunca sale por el seguimiento, porque la calificación es anónima (variante F).

## Qué nos haría cambiar de decisión

- Si el cliente necesitara mandar datos muy seguido por la misma conexión (por ejemplo, un chat entre pasajero y chofer), pasaríamos a WebSockets.
- Si corriéramos varias instancias en producción, agregaríamos `LISTEN/NOTIFY` o Redis entre las instancias, sin cambiar la ruta ni el formato de los mensajes.

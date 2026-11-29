# ADR-007: Eventos con outbox y polling

- **Estado:** propuesto (20/11/2026)
- **Fecha:** 20/11/2026
- **Participaron:** Martin Santini (propuesta), Elias Morales (revisión)

## Contexto

Cuando algo le pasa a un viaje, otras partes del sistema tienen que reaccionar: avisarle al pasajero que un chofer lo aceptó, mandar el cambio por SSE (#21) o recalcular el promedio del chofer cuando termina un viaje calificado (#26). Si el caso de uso que acepta el viaje llamara a cada una, quedaría acoplado a todas, y cada parte nueva obligaría a tocarlo.

La alternativa es publicar un **evento** ("el viaje se asignó") y que cada parte se suscriba. El problema es cuándo publicarlo:

- **Antes del `COMMIT`:** si después la transacción se deshace (otro chofer ganó la carrera, ADR-004), ya se avisó algo que no pasó.
- **Después del `COMMIT`:** si el proceso se cae entre el `COMMIT` y la publicación, el cambio quedó guardado pero nadie se entera nunca.

Es el problema de la **doble escritura**: guardar en la base y publicar en otro lado no se puede hacer de forma atómica.

## Opciones consideradas

### Opción A: outbox en PostgreSQL, leída por polling

El evento se inserta en una tabla, `eventos_outbox`, **en la misma transacción** que el cambio. Un proceso del servidor lee la tabla cada medio segundo, entrega los eventos pendientes a los suscriptores y los marca como entregados.

- **Ventajas:**
  - Resuelve la doble escritura: el cambio y su evento se confirman o se deshacen juntos. No existe un evento de un cambio que no pasó, ni un cambio sin su evento.
  - No suma infraestructura: es una tabla más en la base que ya tenemos.
  - Con `SELECT ... FOR UPDATE SKIP LOCKED`, varias instancias del servidor despachan la misma tabla sin pisarse: cada una se lleva eventos distintos.
  - Si un consumidor falla, el evento queda en la tabla y se reintenta. Nada se pierde.
- **Desventajas:**
  - Latencia: un evento tarda hasta un intervalo (500 ms) en salir.
  - Cada medio segundo hay una consulta aunque no haya eventos. Con el índice parcial sobre los pendientes es barata, pero existe.
  - La entrega es **al menos una vez**: si el proceso se cae entre entregar y marcar, el evento se entrega de nuevo. Los consumidores tienen que ser idempotentes.
  - La tabla crece con los eventos entregados. Hace falta una limpieza, como la retención de ubicaciones (#22).

### Opción B: outbox con `LISTEN/NOTIFY` de PostgreSQL

La misma tabla, pero en vez de mirarla cada medio segundo, la transacción hace `NOTIFY` y el despachador, que escucha con `LISTEN`, se despierta en el acto.

- **Ventajas:**
  - Casi sin latencia y sin consultas cuando no pasa nada.
  - El `NOTIFY` también es transaccional: solo sale si la transacción confirma.
- **Desventajas:**
  - `LISTEN` necesita una conexión abierta todo el tiempo, fuera del pool, que hay que reconectar si se corta. Mientras está cortada, las notificaciones se pierden.
  - Por eso igual hace falta un polling de respaldo para no perder eventos. Es la opción A más una pieza.
  - Un proxy de conexiones como PgBouncer en modo transacción no deja usar `LISTEN`.

### Opción C: un broker de mensajes (Redis o RabbitMQ)

Los eventos se publican en un broker y los consumidores se suscriben ahí.

- **Ventajas:**
  - Está hecho para esto: entrega a varios procesos, colas por consumidor, reintentos, mensajes que fallan siempre aparte.
  - Escala a muchos consumidores en otras máquinas.
- **Desventajas:**
  - **No resuelve la doble escritura:** publicar en Redis o RabbitMQ y confirmar en PostgreSQL siguen siendo dos escrituras. Para hacerlo bien igual haría falta una outbox que alimente al broker.
  - Es otro servicio para levantar, configurar, asegurar y monitorear, en un proyecto donde hoy todos los consumidores corren dentro del mismo servidor.

### Opción D: publicar directo, sin outbox

Llamar a los suscriptores en el mismo código, después del `COMMIT`.

- **Ventajas:**
  - Es lo más simple y no tiene latencia.
- **Desventajas:**
  - Si el proceso se cae o un consumidor falla, el evento se pierde sin dejar rastro. Es justo el problema que hay que resolver.

## Decisión

**Opción A: outbox en PostgreSQL con polling cada 500 ms**, con un publicador dentro del mismo proceso detrás de un puerto (`PublicadorEventos`). Si algún día hace falta un broker (opción C), la outbox lo alimenta y el dominio no cambia.

Cómo funciona:

1. **Escritura.** `ViajeRepositorioPg` inserta el evento con el mismo cliente de la transacción del cambio: al crear el viaje (`ViajeSolicitado`), al aceptarlo (`ViajeAsignado`), al cancelarlo (`ViajeCancelado`) y al terminarlo (`ViajeFinalizado`). Qué evento corresponde a cada cambio lo decide el dominio (`eventoDeCambio` en `src/dominio/eventos.ts`). `CalificacionRegistrada` queda declarado para #25.
2. **Despacho.** `DespachadorOutbox` toma hasta 100 pendientes con `FOR UPDATE SKIP LOCKED`, en orden de `secuencia`, y se los entrega a los suscriptores de a uno. Los que salen bien quedan marcados en la misma transacción.
3. **Fallas.** Si una entrega falla, se anota el intento y el error, y el despacho se corta ahí para no entregar los siguientes antes que él. Después de 5 intentos el evento se **descarta**: queda guardado con su error para revisarlo a mano, y deja de trabar a los demás.
4. **Consumidores idempotentes.** Cada consumidor se envuelve con `idempotente(nombre, ...)`, que anota en `eventos_procesados` el par (consumidor, id del evento) **en la misma transacción** que el efecto. Si el mismo evento llega dos veces, la segunda choca con la clave primaria y no se repite el efecto, aunque las dos lleguen a la vez: la segunda espera en la clave primaria hasta que la primera termine.
5. **Ciclo de vida.** `servidor.ts` arranca el despachador cuando el servidor ya escucha, y el apagado ordenado lo frena (esperando la pasada en curso) antes de cerrar la base.

## Consecuencias

- **Orden.** Dentro de un mismo viaje los eventos salen en el orden en que pasaron: los cambios de un viaje se serializan con el bloqueo de su fila (ADR-004), así que el segundo siempre recibe una `secuencia` mayor. Entre viajes distintos, con varias instancias despachando, el orden no está garantizado.
- **Al menos una vez, no exactamente una vez.** `eventos_procesados` evita repetir efectos que se escriben en la base. Un efecto que sale de la base (un aviso por SSE en #21) puede repetirse si se manda y después falla el `COMMIT`: eso no lo evita ninguna tabla. Por eso esos avisos tienen que poder recibirse dos veces sin problema (por ejemplo, que el cliente ignore un estado que ya conoce).
- **Latencia.** Un aviso sale entre 0 y 500 ms después del cambio. Para avisos a personas alcanza; si #21 necesitara menos, se puede sumar `LISTEN/NOTIFY` (opción B) para despertar al despachador, sin cambiar nada más.
- **Crecimiento.** Hoy los eventos entregados no se borran. Hay que sumar una limpieza de los que tengan más de unos días, junto con la retención de #22.
- **Primer consumidor.** Las notificaciones (`notificarViajes`): al pasajero cuando lo aceptan o termina el viaje, y a la otra parte cuando alguien cancela. Hasta #21 se guardan en `NotificadorMemoria`.
- **Pruebas.** El contrato `tests/contratos/outbox.ts` corre contra memoria y PostgreSQL, incluido que un cambio rechazado no deja evento. `tests/integracion/eventos.test.ts` prueba tres despachadores a la vez (sin `SKIP LOCKED` los 60 eventos se entregaron 150 veces) y diez entregas simultáneas del mismo evento (un solo efecto).

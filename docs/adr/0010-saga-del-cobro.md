# ADR-010: Saga para cobrar el viaje y liquidarle al chofer

- **Estado:** propuesto (01/12/2026)
- **Fecha:** 01/12/2026
- **Participaron:** Elias Morales (propuesta), Martin Santini (revisión)

## Contexto

Cerrar un viaje son cuatro pasos (#27):

1. Finalizar el viaje y calcular la tarifa final (nuestra base).
2. Cobrarle al pasajero (un **proveedor de pagos externo**).
3. Liquidarle al chofer lo que le corresponde (nuestra base).
4. Avisarles a los dos.

El paso 2 está en otro sistema. **No se puede** meter todo en una transacción de PostgreSQL: si el proveedor cobra y después nuestra transacción se deshace, el dinero ya se movió. Y el proveedor puede:

- **rechazar** el cobro (fondos insuficientes): es una respuesta;
- **no contestar** (timeout): no sabemos si cobró o no;
- **cobrar y perder la respuesta** (se corta la conexión): cobró, pero nosotros no nos enteramos.

## Opciones consideradas

### Opción A: todo en el pedido de "finalizar"

`POST /finalizar` finaliza, llama al proveedor y liquida, todo en el mismo pedido.

- **Ventajas:** simple de leer.
- **Desventajas:**
  - Si el proveedor tarda, el chofer espera. Si falla, ¿el viaje queda finalizado o no?
  - Si el servidor se cae entre cobrar y liquidar, no queda nada que retome el trabajo.
  - Un reintento del chofer podría cobrar dos veces.

### Opción B: saga orquestada

Un "director" (un proceso con estado) que llama a cada paso en orden y guarda en qué paso va.

- **Ventajas:** el flujo está en un solo lugar.
- **Desventajas:** hay que guardar y retomar el estado del director, y eso es otra tabla y otro proceso para cuatro pasos.

### Opción C: saga por coreografía, sobre la outbox

Cada paso es una transacción local que, al terminar, deja un evento en la outbox (ADR-007). El evento dispara el paso siguiente:

```
ViajeFinalizado ─► cobrarAlFinalizar ─┬─► CobroAprobado ─► liquidarAlChofer
                                      └─► CobroRechazado ─► compensación
```

- **Ventajas:**
  - Reusa lo que ya tenemos: la outbox entrega cada evento al menos una vez y reintenta si un paso falla. Si el servidor se cae, al volver sigue desde el evento pendiente.
  - Cada paso es chico y se prueba solo.
- **Desventajas:**
  - El flujo completo no está en un archivo. Para eso está el comentario de `src/dominio/saga-cobro.ts` y este ADR.
  - Cada paso **tiene** que ser idempotente.

## Decisión

**Opción C: coreografía sobre la outbox.**

Cómo es cada paso idempotente:

| Paso | Si se ejecuta dos veces | Cómo |
|---|---|---|
| Cobrar | Un solo cobro | Antes mira si el viaje ya tiene cobro. `cobros` tiene clave primaria `viaje_id` (`ON CONFLICT DO NOTHING`). Al proveedor se le manda una **clave idempotente** (`viaje-<id>-intento-<n>`) |
| Liquidar | Una sola liquidación | `liquidaciones` tiene clave primaria `viaje_id` |
| Avisar | Un aviso | El deduplicador de consumidores (`eventos_procesados`) |

Cómo se trata cada falla del proveedor:

| Qué pasa | Qué hacemos |
|---|---|
| No contesta (timeout) | El paso lanza el error, el evento queda pendiente y se reintenta **con la misma clave** |
| Cobró, pero la respuesta se perdió | El reintento usa la misma clave, y el proveedor devuelve el resultado que ya tenía **sin cobrar de nuevo**. Sin la clave, se cobraría dos veces |
| Rechaza | Se guarda el rechazo y se compensa (abajo) |

**La compensación.** El viaje ya se hizo, así que no se puede "desfinalizar". Si el cobro se rechaza:

- no se liquida al chofer (`liquidarAlChofer` solo escucha `CobroAprobado`);
- se le avisa al pasajero (`pago-rechazado`);
- el pasajero **no puede pedir otro viaje** hasta pagar (409 `pago_pendiente`);
- cuando paga (`POST /viajes/:id/pagar`, con una clave nueva: `intento-2`), se emite `CobroAprobado` y la saga sigue igual que si se hubiera aprobado la primera vez.

Dos pagos simultáneos del pasajero usan la misma clave (el mismo número de intento). El proveedor cobra una vez, y el `UPDATE ... WHERE estado = 'rechazado'` deja que solo uno emita el evento.

## Consecuencias

- **Ganamos:**
  - Ninguna falla del proveedor termina en un cobro doble ni en un chofer sin liquidar.
  - Si el servidor se cae a mitad de la saga, al volver sigue sola.
- **Perdemos:**
  - El cobro no es inmediato: tarda lo que tarda la outbox en entregar (hasta 0,5 s por paso).
  - El chofer recibe 200 al finalizar aunque el cobro todavía no se haya hecho.
- **Queda más difícil:** agregar un paso nuevo, por ejemplo una factura, obliga a pensar su idempotencia y su compensación. Va como un consumidor más del evento que corresponda.

## Qué nos haría cambiar de decisión

- Con más pasos o con pasos que dependan de varios eventos a la vez, una saga **orquestada** se lee mejor.
- Con un proveedor sin claves idempotentes, habría que consultar el estado del cobro antes de reintentar.

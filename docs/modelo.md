# Modelo de dominio

Este documento describe las entidades del sistema, las reglas que siempre tienen que cumplirse (invariantes) y la máquina de estados del viaje. Es la referencia para escribir el código de `src/dominio/` y las migraciones de `db/migraciones/`.

Referencia del enunciado: 2.5 y 6.2.

## Entidades

En la columna **Estado**, "en código" significa que ya existe en `src/dominio/`, y "planificado" que llega con la issue indicada.

| Entidad | Qué representa | Datos principales | Estado |
| --- | --- | --- | --- |
| **Usuario** | Cualquier persona que entra al sistema. | id, email (único sin importar mayúsculas), nombre, hash de la contraseña, rol (`pasajero`, `chofer`, `operador`, `admin`), fecha de alta | En código (`usuario.ts`, #7). Registro y login en `autenticacion.ts` (#12). |
| **Chofer** | Un usuario con rol `chofer` y los datos que hacen falta para manejar. | usuario, vehículo, si está habilitado y desde cuándo, si está disponible o no | En código (`chofer.ts`, #12 y #16). "Ocupado" no se guarda: se deduce de tener un viaje activo (ADR-004). Su última ubicación está en `ubicaciones_actuales` (#19). |
| **Vehículo** | El auto con el que trabaja un chofer. | id, chofer, patente (única), marca, modelo, color | En código (`chofer.ts`, #12). Se carga al registrar al chofer. |
| **Viaje** | Un pedido de un pasajero para ir de un punto a otro. | id, pasajero, chofer asignado, origen, destino, tarifa estimada, tarifa final, estado, historial | En código, con su estimación de tarifa (`viaje.ts` y `tarifa.ts`; #14, #16 y #15; tabla `viajes`). La tarifa final llega con #27. |
| **CambioDeEstado** | Una entrada del historial de un viaje. | desde, hacia, actor, fecha, motivo | En código (`viaje.ts`, #14) |
| **Oferta** | El ofrecimiento de un viaje a un chofer cercano, que vence si no responde. | id, viaje, chofer, fecha de vencimiento, respuesta (aceptada, rechazada, vencida) | Planificado (#20) |
| **Ubicación** | La posición de un chofer en un momento dado. | chofer, punto geográfico (`geography`), fecha (la pone el servidor) | En código (`ubicacion.ts`, #19). Tablas `ubicaciones_actuales` (la última de cada chofer, con índice espacial) y `ubicaciones` (historial). ADR-006. Retención en #22. |
| **Evento** | Un aviso de que algo ya le pasó a un viaje, para que otras partes reaccionen. | id, tipo, datos, fecha | En código (`eventos.ts`, #41). Tabla `eventos_outbox`, escrita en la misma transacción que el cambio (ADR-007). |
| **Calificación** | La nota que se ponen pasajero y chofer al terminar un viaje (variante F). | viaje, quién califica, a quién, puntaje de 1 a 5, fecha | En código (`calificacion.ts`, #25). Tabla `calificaciones`. El promedio de cada usuario (cantidad y suma) en `promedios_calificacion` (`promedio.ts`, #26, ADR-009). |

## Invariantes

Son reglas que el sistema nunca puede romper, pase lo que pase. Cada una dice dónde se controla y qué issue la implementa.

| # | Invariante | Dónde se controla | Issue |
| --- | --- | --- | --- |
| 1 | Un viaje solo cambia de estado siguiendo la tabla de transiciones de abajo, y solo si lo pide el actor permitido. | Dominio: `cambiarEstado` en `viaje.ts` | #14 |
| 2 | El historial de un viaje solo crece: una entrada no se edita ni se borra. | Dominio: `cambiarEstado` devuelve un viaje nuevo con una entrada más | #14 |
| 3 | Toda cancelación lleva un motivo escrito. | Dominio: error `MotivoObligatorio` | #14 |
| 4 | Un viaje tiene como mucho un chofer asignado. | Dominio (`asignarChofer`) + base: transacción con `SELECT ... FOR UPDATE`, viaje y después chofer (ADR-004) | #16, #17 |
| 5 | Un chofer tiene como mucho un viaje activo (asignado, chofer en camino o en curso). | El mismo bloqueo, y el índice único parcial `viajes_un_activo_por_chofer` como segunda línea | #16, #17 |
| 6 | El email de un usuario es único, sin importar mayúsculas. | Base: índice único sobre `lower(email)` | #2, #12 |
| 7 | La tarifa se calcula en un solo lugar del código, con la misma función para la estimación y el cálculo final. | Dominio: `calcularTarifa` en `tarifa.ts` | #15, #27 |
| 8 | Una oferta vencida ya no se puede aceptar, y el vencimiento lo decide el servidor. | Dominio + reloj del servidor (puerto `Reloj`) | #20 |
| 9 | Cada parte califica una sola vez por viaje, solo si el viaje está finalizado y dentro de la ventana de tiempo. | Dominio + índice único en la base | #25 |
| 10 | Una operación que crea algo se ejecuta una sola vez por `Idempotency-Key`, aunque el pedido se repita o llegue varias veces a la vez. | Base: clave primaria `(usuario_id, clave)` en `idempotencia` | #18 |
| 11 | El promedio de un usuario cuenta cada calificación que recibió exactamente una vez, aunque lleguen varias a la vez. | Base: suma atómica (`ON CONFLICT DO UPDATE`) en la misma transacción que la calificación (ADR-009) | #26 |
| 12 | Ninguna respuesta que ven el pasajero o el chofer permite saber quién puso cada calificación ni qué puntaje recibieron. | HTTP: no hay rutas de lectura y el promedio solo lo ve el personal (ADR-009) | #26 |

Las invariantes 4 y 5 son el problema central del trabajo: dos choferes que aceptan el mismo viaje al mismo tiempo no pueden quedarse los dos con él.

## Máquina de estados del viaje

```mermaid
stateDiagram-v2
    [*] --> solicitado
    solicitado --> asignado: chofer acepta
    solicitado --> sin_choferes_disponibles: sistema (no quedan candidatos)
    solicitado --> cancelado_por_pasajero: pasajero u operador
    asignado --> chofer_en_camino: chofer
    asignado --> cancelado_por_pasajero: pasajero u operador
    asignado --> cancelado_por_chofer: chofer u operador
    chofer_en_camino --> en_curso: chofer
    chofer_en_camino --> cancelado_por_pasajero: pasajero u operador
    chofer_en_camino --> cancelado_por_chofer: chofer u operador
    en_curso --> finalizado: chofer
    en_curso --> cancelado_por_pasajero: solo operador
    en_curso --> cancelado_por_chofer: solo operador
    finalizado --> [*]
    cancelado_por_pasajero --> [*]
    cancelado_por_chofer --> [*]
    sin_choferes_disponibles --> [*]
```

### Tabla de transiciones

Es la misma tabla que `TRANSICIONES` en `src/dominio/viaje.ts`. Cualquier cambio que no figure acá se rechaza con el error `TransicionInvalida`.

| Desde | Hacia | Quién puede pedirlo | ¿Pide motivo? |
| --- | --- | --- | --- |
| solicitado | asignado | chofer | No |
| solicitado | sin_choferes_disponibles | sistema | No |
| solicitado | cancelado_por_pasajero | pasajero, operador | Sí |
| asignado | chofer_en_camino | chofer | No |
| asignado | cancelado_por_pasajero | pasajero, operador | Sí |
| asignado | cancelado_por_chofer | chofer, operador | Sí |
| chofer_en_camino | en_curso | chofer | No |
| chofer_en_camino | cancelado_por_pasajero | pasajero, operador | Sí |
| chofer_en_camino | cancelado_por_chofer | chofer, operador | Sí |
| en_curso | finalizado | chofer | No |
| en_curso | cancelado_por_pasajero | operador | Sí |
| en_curso | cancelado_por_chofer | operador | Sí |

**Estados finales:** `finalizado`, `cancelado_por_pasajero`, `cancelado_por_chofer` y `sin_choferes_disponibles`. Desde ellos no se sale.

### Decisiones del grupo (05/11/2026)

- **Un viaje en curso solo termina.** Ni el pasajero ni el chofer lo pueden cancelar, porque el pasajero ya está arriba del auto.
- **El operador puede cancelar desde cualquier estado no final**, siempre con motivo. Elige si la cancelación fue a pedido del pasajero o del chofer, y así el historial muestra de quién vino.
- **`sistema` es un actor más.** Es el propio servidor, por ejemplo cuando se terminan los choferes candidatos para un viaje (#20).

## Cómo se prueba

- **Máquina de estados:** `tests/dominio/viaje.test.ts` corre sin base de datos.
  - Prueba las 17 combinaciones válidas (estado de origen, estado de destino, actor), escritas a mano.
  - Prueba las 239 combinaciones inválidas.
  - Revisa los motivos de cancelación y el historial.
- **Aceptación:** `tests/dominio/asignacion.test.ts` prueba la regla sin base.
- **Invariantes 4 y 5:** `tests/integracion/concurrencia.test.ts` (#17) las prueba con aceptaciones simultáneas contra PostgreSQL. Ver [viajes.md](viajes.md).

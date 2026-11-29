# ADR-004: Aceptación de viajes con bloqueo pesimista en orden fijo

- **Estado:** aceptado (09/11/2026)
- **Fecha:** 09/11/2026
- **Participaron:** Martin Santini (propuesta), Elias Morales (revisión y aceptación)

## Contexto

Es el problema central del trabajo (enunciado 3.1 y 6.3, 30% de la nota). Cuando varios choferes aceptan el mismo viaje casi al mismo tiempo, tienen que cumplirse dos invariantes del [modelo](../modelo.md):

- **Invariante 4:** un viaje tiene como mucho un chofer asignado.
- **Invariante 5:** un chofer tiene como mucho un viaje activo (asignado, chofer en camino o en curso).

La aceptación "ingenua" lee el viaje, chequea que siga solicitado y lo actualiza. Entre leer y escribir hay una ventana: si dos choferes leen "solicitado" antes de que el otro escriba, los dos creen que ganaron, y el segundo pisa al primero. El test `la versión sin bloqueo` de `tests/integracion/concurrencia.test.ts` lo reproduce.

Además, el pasajero puede cancelar en el mismo momento en que un chofer acepta. Hay que definir qué pasa en ese caso.

## Opciones consideradas

### Opción A: bloqueo pesimista con `SELECT ... FOR UPDATE`, en orden fijo

Dentro de una transacción se bloquea la fila del viaje, después la del chofer, se aplica la regla del dominio y se guarda. Una segunda transacción que quiere el mismo viaje espera en el `FOR UPDATE` hasta que la primera confirma, y recién ahí lee el viaje, ya asignado.

- **Ventajas:**
  - La regla se escribe una sola vez, en el dominio (`asignarChofer`), y se aplica sobre datos que no pueden cambiar mientras se decide.
  - El que pierde recibe un error claro ("el viaje ya no está disponible"), sin reintentos.
  - Es lo que pide la consigna y lo que se explica en la defensa: el bloqueo está a la vista en el SQL.
- **Desventajas:**
  - Los pedidos sobre el mismo viaje se atienden de a uno. Para un viaje con 50 choferes compitiendo son milisegundos, pero no escala a miles de pedidos sobre la misma fila.
  - Si dos operaciones bloquean las mismas filas en distinto orden, pueden quedar esperándose para siempre (deadlock). Hay que respetar el orden en todo el código.

### Opción B: actualización condicional (bloqueo optimista)

`UPDATE viajes SET chofer_id = $1, estado = 'asignado' WHERE id = $2 AND estado = 'solicitado'`: si no cambió ninguna fila, otro ganó.

- **Ventajas:**
  - Una sola sentencia, sin esperas largas.
- **Desventajas:**
  - La regla queda partida: una parte en el `WHERE` del SQL y otra en el dominio. Los chequeos del chofer (habilitado, disponible, sin viaje activo) necesitan otra consulta, que vuelve a abrir una ventana, salvo que también se bloquee al chofer.
  - El historial y el estado se escriben en sentencias separadas, igual hace falta una transacción.

### Opción C: transacciones `SERIALIZABLE` con reintentos

PostgreSQL detecta que dos transacciones se pisaron y aborta una con el error `40001`, y la aplicación la reintenta.

- **Ventajas:**
  - No hay que pensar qué filas bloquear: la base detecta cualquier conflicto.
- **Desventajas:**
  - Hay que escribir y probar la lógica de reintentos.
  - Puede abortar transacciones que no chocaban de verdad (falsos positivos).
  - Es más difícil de explicar y de demostrar con un test determinista.

### Opción D: solo restricciones de la base

Un índice único parcial (un viaje activo por chofer) y una sola columna `chofer_id` por viaje.

- **Ventajas:**
  - La base garantiza las invariantes aunque el código tenga un error.
- **Desventajas:**
  - No resuelve la invariante 4 por sí sola: el segundo `UPDATE` reemplaza el chofer del primero sin violar ninguna restricción.
  - El que pierde recibe un error de la base, no una respuesta del dominio.

## Decisión

**Opción A, con la opción D como segunda línea de defensa.**

Detalles que salen de la decisión:

1. **Orden fijo de los bloqueos: primero el viaje, después el chofer.** Cualquier operación nueva que bloquee los dos tiene que respetarlo. `ViajeRepositorioPg.cambiarEstado` bloquea solo el viaje.
2. **"Ocupado" no es una columna.** `choferes.disponible` dice si el chofer quiere trabajar. Que tenga un viaje activo se deduce de la tabla `viajes`. Así, cancelar o finalizar un viaje libera al chofer sin tener que acordarse de actualizar otro dato.
3. **La consulta "¿tiene un viaje activo?" va separada y después de bloquear al chofer.** En READ COMMITTED cada sentencia ve lo confirmado hasta que empieza. Si fuera parte del mismo `SELECT ... FOR UPDATE`, vería la base de antes de esperar el bloqueo y no encontraría el viaje que otra transacción acaba de confirmar.
4. **Segunda línea en la base:**
   - El índice único parcial `viajes_un_activo_por_chofer` cubre la invariante 5.
   - El CHECK `viajes_chofer_segun_estado` impide un viaje asignado sin chofer, o uno solicitado con chofer.
   - El CHECK `choferes_disponible_si_habilitado` impide que esté disponible un chofer sin habilitar.
5. **Cancelación simultánea con la aceptación.** Las dos operaciones bloquean el viaje, así que una espera a la otra. Hay dos resultados posibles, y los dos son válidos:

   | Quién bloquea primero | Resultado de la aceptación | Estado final | Historial |
   | --- | --- | --- | --- |
   | El chofer | 200, asignado | `cancelado_por_pasajero`, con `choferId` | asignado → cancelado |
   | El pasajero | 409 `viaje_no_disponible` | `cancelado_por_pasajero`, sin chofer | cancelado |

   En los dos casos la cancelación se cumple y el chofer termina libre.
6. **Respuestas HTTP:** el chofer que pierde la carrera recibe 409 `viaje_no_disponible`. Un chofer ocupado o no disponible recibe 409 `chofer_no_disponible`, y uno sin habilitar, 403 `chofer_no_habilitado`.

## Consecuencias

- **Ganamos:**
  - Las invariantes 4 y 5 se cumplen bajo concurrencia real. Lo prueban los tests de `tests/integracion/concurrencia.test.ts` (#17): 50 choferes contra el mismo viaje (10 rondas, lo mínimo que pide el enunciado en 6.3), un chofer contra 50 viajes, órdenes cruzados sin deadlocks y cancelación simultánea.
  - La regla vive en un solo lugar del dominio.
- **Perdemos:** las aceptaciones de un mismo viaje se atienden de a una. Con la escala del trabajo (500 choferes simulados) no se nota.
- **Queda más difícil:** agregar operaciones que bloqueen viaje y chofer en otro orden. Quien escriba una tiene que leer este ADR.

## Qué nos haría cambiar de decisión

Que las mediciones de S3 (#23, #24) muestren esperas largas por los bloqueos, o que aparezcan deadlocks en los tests de carga. En ese caso se evalúa la opción B para la asignación, y se reemplaza este ADR por uno nuevo.

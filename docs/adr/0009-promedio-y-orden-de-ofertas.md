# ADR-009: Promedio del chofer con suma atómica, orden por franjas y anonimato

- **Estado:** propuesto (30/11/2026)
- **Fecha:** 30/11/2026
- **Participaron:** Martin Santini (propuesta), Elias Morales (revisión)

## Contexto

La variante F (enunciado 6.7) pide tres cosas sobre las calificaciones que ya existen (#25):

1. **El promedio del chofer**, recalculado sin perder calificaciones que entran al mismo tiempo. Un chofer con muchos viajes puede recibir varias calificaciones en el mismo segundo, de pasajeros distintos.
2. **Que el promedio influya en el orden de las ofertas**, con una regla documentada.
3. **Anonimato:** ningún endpoint puede permitir saber quién puso cada calificación.

El riesgo de (1) es la **actualización perdida**: si el promedio se lee, se recalcula en la aplicación y se escribe, dos transacciones simultáneas leen el mismo valor y la segunda en escribir pisa a la primera. Es la misma ventana que entre "¿ya calificó?" y el `INSERT` (#25) o entre "¿está libre?" y la aceptación (ADR-004).

## Opciones consideradas

### Cómo mantener el promedio

#### Opción A: suma atómica en la misma transacción que la calificación

Una tabla `promedios_calificacion (usuario_id, cantidad, suma)`. Al guardar la calificación, en la misma transacción:

```sql
INSERT INTO promedios_calificacion (usuario_id, cantidad, suma) VALUES ($1, 1, $2)
ON CONFLICT (usuario_id) DO UPDATE
  SET cantidad = promedios_calificacion.cantidad + 1,
      suma = promedios_calificacion.suma + EXCLUDED.suma
```

- **Ventajas:**
  - No hay lectura en la aplicación: el `UPDATE` suma sobre el valor que está en la fila. Dos transacciones a la vez se ordenan con el lock de la fila: la segunda espera y suma sobre lo que dejó la primera. Si es la primera calificación del usuario, `ON CONFLICT` hace que la segunda espere en la clave primaria y pase al `UPDATE`.
  - Cuenta cada calificación **exactamente una vez**: si es duplicada, el `INSERT` en `calificaciones` falla antes y no se suma nada. Si algo falla después, se deshace todo junto.
  - El promedio está al día apenas se confirma la calificación.
  - Enteros: la cuenta es exacta, sin errores de redondeo que se acumulen.
- **Desventajas:**
  - Las calificaciones al mismo chofer se serializan en su fila. Es una espera de microsegundos por calificación, y un chofer recibe unas pocas por hora.
  - Si alguna vez se borra o corrige una calificación, hay que restar a mano (hoy no se puede).

#### Opción B: consumidor del evento `CalificacionRegistrada`

Lo que anticipaba ADR-007: un consumidor recalcula el promedio cuando llega el evento.

- **Ventajas:**
  - El caso de uso de calificar no sabe nada del promedio.
- **Desventajas:**
  - El evento llega hasta 500 ms después, y **al menos una vez**: para no contar dos veces hay que anotar el evento como procesado en la misma transacción que la suma (`idempotente()` lo hace). Es la opción A con más piezas.
  - Si en vez de sumar recalcula con `avg()`, dos consumidores a la vez pueden leer conjuntos distintos y escribir en cualquier orden: igual hace falta un lock de fila.
  - El promedio queda un rato desactualizado, y un evento descartado (5 fallas) deja el promedio mal para siempre.

#### Opción C: calcular `avg(puntaje)` en cada lectura

- **Ventajas:**
  - No hay nada que mantener ni ninguna carrera: siempre se lee lo que está confirmado.
- **Desventajas:**
  - La búsqueda de candidatos (que corre en cada pedido de viaje, ADR-006) haría un `GROUP BY` sobre todas las calificaciones de 50 choferes. El índice `calificaciones_por_calificado` ayuda, pero el costo crece con la historia de cada chofer, para siempre.

### Cómo influye en el orden

#### Opción 1: franjas de distancia y promedio ponderado dentro de cada franja

Se agrupan los candidatos en franjas de 500 m. Dentro de la misma franja va primero el de mejor promedio **ponderado**; si empatan, el más cercano; si también, por id.

#### Opción 2: un puntaje que mezcla distancia y promedio

Por ejemplo, `distancia × (1 + k·(5 − promedio))`.

- Es continuo (no hay saltos en el borde de una franja), pero el resultado es difícil de explicar a un chofer ("¿por qué le ofrecieron a él, que estaba a 900 m, y no a mí, que estaba a 600?") y depende de una constante `k` sin un sentido claro.

#### Opción 3: solo el promedio

- Un chofer excelente a 3 km le ganaría a uno bueno que está en la esquina: el pasajero espera diez minutos más.

### Qué se muestra del promedio

#### Opción X: el calificado ve su propio promedio

- Es lo habitual en las aplicaciones de viajes, pero rompe el anonimato: si el chofer mira su promedio antes y después de un viaje, la diferencia le dice qué puntaje le puso ese pasajero. Con pocas calificaciones lo dice exacto; con muchas y redondeado, igual se nota. Mostrarlo solo a partir de N calificaciones no lo arregla: la diferencia sigue estando.

#### Opción Y: solo el personal ve el promedio

- El chofer y el pasajero no ven ningún dato que cambie cuando los califican. El operador y el admin lo ven (con cuántas calificaciones lo forman) en la búsqueda de candidatos, que ya era solo para el personal (ADR-006).

## Decisión

**Opción A, opción 1 y opción Y.**

1. **Promedio:** tabla `promedios_calificacion` (migración `0011`) con cantidad y suma, actualizada con la suma atómica en la misma transacción que la calificación y su evento (`CalificacionRepositorioPg.registrar`). La migración carga el promedio de las calificaciones que ya existían. El evento `CalificacionRegistrada` se sigue emitiendo, para quien lo necesite más adelante, pero el promedio no depende de él.
2. **Orden** (`ordenarCandidatos` en `src/dominio/promedio.ts`):
   1. Franja de distancia de 500 m (`FRANJA_METROS`): menos de 500 m, de 500 a 1000 m, y así.
   2. Dentro de la franja, mayor **promedio ponderado** (promedio bayesiano): `(suma + 4·5) / (cantidad + 5)`. Es como si cada chofer arrancara con 5 calificaciones de 4. Un chofer nuevo queda en 4,0, ni primero ni último; un solo 5 no lo pone por encima de uno con cien calificaciones de 4,8, y un solo 1 no lo hunde.
   3. A igual promedio, el más cercano; a igual distancia, por id.

   Se comparan los promedios multiplicando en cruz, con enteros, para que no haya empates falsos por redondeo. La búsqueda trae los 50 candidatos más cercanos (`CANDIDATOS_A_ORDENAR`), los ordena y recién ahí corta en el `limite` pedido: si cortara antes, uno bien calificado de la misma franja podría quedar afuera por estar unos metros más lejos. Las ofertas (#20) van a recorrer esta lista en este orden.
3. **Anonimato:**
   - No hay ninguna ruta para leer calificaciones, ni propias ni ajenas.
   - La respuesta de `POST /viajes/:id/calificacion` no trae ids (#25).
   - `CalificacionRegistrada` no sale por el seguimiento en tiempo real (#21) ni genera avisos.
   - El promedio solo aparece en `GET /choferes/cercanos` (operador y admin), con la cantidad y sin ningún dato de quién calificó.
   - Lo que el chofer y el pasajero pueden consultar (el viaje, su perfil, su usuario) es idéntico antes y después de que los califiquen.

## Consecuencias

- **Pruebas.** El contrato `tests/contratos/calificacion-repositorio.ts` corre contra memoria y PostgreSQL: diez calificaciones distintas al mismo chofer a la vez, cada una enviada dos veces, cuentan exactamente diez. Con la versión que lee el promedio y lo vuelve a escribir, el mismo test contra PostgreSQL contó 3 de 10. `tests/dominio/promedio.test.ts` prueba la regla del orden sin base. `tests/http/promedio.test.ts` prueba el orden por HTTP y el anonimato: compara todo lo que ven el chofer y el pasajero antes y después de calificar, y busca en las respuestas cualquier campo de puntaje o promedio.
- **El chofer no ve su promedio.** Si el producto lo pide, la forma de mostrarlo sin romper el anonimato es con retraso y por lotes (por ejemplo, el promedio de la semana anterior, solo si recibió al menos 10 calificaciones), no en vivo.
- **El borde de la franja.** Un chofer a 499 m y otro a 501 m quedan en franjas distintas aunque la diferencia no importe. Se acepta a cambio de una regla que se explica en una línea.
- **El personal ve el promedio en vivo.** El operador podría hacer la misma resta antes y después de un viaje. Se acepta: el personal ya puede ver el viaje entero, y no tiene una relación con el pasajero que el anonimato tenga que proteger.
- **ADR-007** decía que el promedio sería un consumidor del evento. Este ADR lo reemplaza en ese punto.

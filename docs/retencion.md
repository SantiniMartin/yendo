# Retención de las ubicaciones históricas (#22)

El enunciado (6.4) pide una política de retención o agregación documentada para el historial de ubicaciones. Es obligatoria para nosotros porque el requisito que eximimos es otro: las ofertas con vencimiento (#20).

## El problema

Cada chofer manda su posición cada pocos segundos. La última se guarda en `ubicaciones_actuales`, con una fila por chofer. Todas se guardan además en el historial, la tabla `ubicaciones` (ADR-006).

Con 500 choferes son unas 100 filas por segundo, más de 8 millones por día. Cada fila, con sus dos índices, ocupa unos 180 bytes, así que son cerca de 1,5 GB por día. Sin una política, la tabla crece para siempre. Cada vez cuesta más hacerle backup y vacuum, y guarda por tiempo indefinido por dónde anduvo cada persona.

## Para qué se usan los puntos crudos

| Uso | Cuánto tiempo hacen falta |
|---|---|
| Calcular la distancia real y la tarifa final al finalizar un viaje (#27) | Mientras el viaje está activo. Al finalizar, el resultado queda en el viaje (`distancia_real_metros`, `tarifa_final_centavos`) |
| Revisar un reclamo de un pasajero por la tarifa (`explicarDiferencia`) | Algunos días después del viaje |
| La búsqueda de choferes cercanos | Nunca: usa solo `ubicaciones_actuales` |
| Estadísticas de cuánto trabajó un chofer | No hace falta el punto a punto, alcanza con un total por día |

## La política

1. **La última ubicación de cada chofer no se borra.** Es una fila por chofer, no crece, y es la que se usa para buscar.
2. **Los puntos crudos se guardan 7 días** (`RETENCION_DIAS`, en `src/dominio/retencion.ts`). Alcanzan para un reclamo por la tarifa de un viaje de esa semana.
3. **Después se resumen** en la tabla `ubicaciones_resumen_diario`, con una fila por chofer y por día: cuántos puntos mandó, cuántos metros recorrió y entre qué horas. Ese resumen se guarda sin vencimiento. Son unas 180.000 filas por año con 500 choferes, unos pocos MB. **Los puntos crudos se borran.**
4. **El día se cuenta en la hora de Argentina** (UTC-3, sin horario de verano). El corte es a la medianoche, así cada día se resume entero en una sola pasada.
5. **Nunca se tocan los puntos de un chofer con un viaje activo.** El viaje todavía puede necesitarlos para la tarifa final. Quedan para una pasada posterior, cuando el viaje termine, y se suman al resumen de ese día.

## Cómo se aplica

- **Tarea programada:** el servidor corre `TareaRetencion` (`src/infra/tareas/retencion.ts`) al arrancar y después una vez por hora. La frena el apagado ordenado, antes de cerrar la base.
- **A mano:** `npm run retencion`. Acepta `--dias N` para probar con otro plazo, por ejemplo `npm run retencion -- --dias 1`.
- **Una sola sentencia SQL** (`UbicacionRepositorioPg.aplicarRetencion`): un `DELETE ... RETURNING` dentro de un `WITH` le pasa los puntos borrados al `INSERT` del resumen. O se hacen las dos cosas o ninguna: nunca se borra un punto sin resumirlo.
- **Puede correr en varias instancias a la vez.** El segundo `DELETE` espera los bloqueos del primero y después ya no encuentra esas filas, así que ningún punto se resume dos veces.
- **Índice BRIN sobre `registrada_en`** (migración 0014). Los puntos llegan casi en orden de fecha, así que BRIN encuentra los viejos sin recorrer la tabla. Ocupa unos pocos KB y casi no encarece cada `INSERT`, que es lo que más se hace en esta tabla. Un B-tree ocuparía cientos de MB y se actualizaría en cada envío.

## Medición

La probamos sobre la base de desarrollo después de las simulaciones de #24, dentro de una transacción que después se deshizo (`ROLLBACK`):

- Había **319.367 puntos** de 5.000 choferes. La tabla ocupaba 54 MB con sus índices, **175 bytes por fila**, que es de donde sale la estimación de arriba. El índice BRIN ocupaba **24 kB**.
- **Resumir y borrar todos los puntos tardó 1,0 s** y dejó 5.001 resúmenes diarios.
- El plan usa el índice BRIN (`Bitmap Index Scan on ubicaciones_por_fecha`), no recorre la tabla entera.

Con 500 choferes, la pasada de cada medianoche procesa un día entero, unos 8,6 millones de puntos. Extrapolando, son unos 30 s en una sola sentencia. No bloquea los envíos nuevos, porque esos insertan filas nuevas y el `DELETE` solo toca filas viejas, pero es una transacción larga. Si llegara a molestar, el cambio es particionar por día (ver abajo).

## Lo que se pierde

- **Pasada una semana ya no se puede reconstruir el recorrido de un viaje.** Su distancia, su duración y su tarifa siguen en el viaje.
- **Los metros del resumen diario son aproximados.** Si el chofer apagó la aplicación y la volvió a prender en otro lado, se cuenta la línea recta entre los dos puntos. Y si un día se resume en dos partes (por un viaje que seguía activo), falta el tramo entre las dos.

## Qué nos haría cambiar

- **Si los reclamos tuvieran un plazo legal más largo,** por ejemplo 30 días, se sube `RETENCION_DIAS`. El costo es lineal: unos 1,5 GB más por día guardado.
- **Si la tabla siguiera siendo grande para el `DELETE`,** se partiría por día (`PARTITION BY RANGE (registrada_en)`). Borrar sería un `DROP` de la partición vieja, instantáneo y sin vacuum.
- **Si hiciera falta guardar recorridos de viajes por más tiempo,** en vez de los puntos se guardaría una línea simplificada por viaje (`ST_Simplify`), que ocupa mucho menos.

## Tests

- `tests/dominio/retencion.test.ts`: el corte, en la hora de Argentina.
- `tests/contratos/ubicacion-repositorio.ts`, bloque `aplicarRetencion`: la misma política en memoria y en PostgreSQL. Resume y borra lo viejo, deja lo reciente, la última ubicación y los puntos de un chofer con un viaje activo, y no cambia nada si se aplica dos veces.
- `tests/adaptadores/retencion.test.ts`: la tarea programada. Usa el corte correcto, si la base falla lo registra sin romper nada y se detiene al apagar.

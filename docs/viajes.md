# Viajes: qué hay y cómo seguir

Guía de lo que dejó #16 (aceptación sin doble asignación) y #17 (tests concurrentes), para quien siga con los viajes. Las decisiones están en el [ADR-004](adr/0004-aceptacion-sin-doble-asignacion.md).

## Qué existe

### Base de datos (`db/migraciones/0003_viajes.sql`)

| Tabla / columna | Para qué |
| --- | --- |
| `choferes.disponible` | El chofer avisa si está trabajando. Solo uno habilitado puede estar disponible (CHECK). |
| `viajes` | `pasajero_id`, `chofer_id` (null hasta que alguien acepta), `origen` y `destino` (`geography(Point, 4326)`), `estado`, `creado_en`. |
| `viaje_cambios` | El historial: una fila por cambio de estado. Solo se inserta, nunca se edita ni se borra. |
| `viajes_un_activo_por_chofer` | Índice único parcial: un chofer no puede tener dos viajes activos. |
| `viajes_chofer_segun_estado` | CHECK: solicitado no tiene chofer; asignado, en camino, en curso y finalizado sí. |

La estimación de la tarifa la agregó #15 (`0004_tarifa.sql`), más abajo. Las migraciones ya integradas no se editan.

### Dominio

- `src/dominio/viaje.ts`:
  - `Viaje` ahora tiene `pasajeroId`, `choferId`, `origen` y `destino`, y `crearViaje()` recibe esos datos.
  - Se agregaron `asignarChofer()` (la regla de la aceptación), `ESTADOS_ACTIVOS`, `esEstadoActivo()` y el error `ViajeNoDisponible`.
- `src/dominio/chofer.ts`: `Chofer.disponible` y los errores `ChoferNoHabilitado` y `ChoferNoDisponible`.
- `src/dominio/puertos/viajes.ts`: el puerto `ViajeRepositorio`:
  - `crear(datos)` y `buscarPorId(id)`.
  - `aceptar(viajeId, choferId, fecha)`: bloquea el viaje y el chofer, en ese orden.
  - `cambiarEstado(viajeId, pedido)`: cualquier otro cambio, con el viaje bloqueado.
- `src/dominio/operaciones-viaje.ts`: los casos de uso `cambiarDisponibilidad`, `aceptarViaje` y `cancelarComoPasajero`.
- `src/dominio/autorizacion.ts`: las reglas `puedeCambiarDisponibilidad`, `puedeAceptarViajes` y `puedeCancelarComoPasajero`.

### Adaptadores

- `src/infra/db/viaje-repositorio-pg.ts`: la versión real, con `SELECT ... FOR UPDATE`.
- `src/infra/memoria/viaje-repositorio-memoria.ts`: la versión para tests, que pasa el mismo contrato (`tests/contratos/viaje-repositorio.ts`).
- `src/infra/db/transaccion.ts`: `enTransaccion(pool, cliente => ...)` hace BEGIN, COMMIT y ROLLBACK con una conexión propia.

### API

| Método | Ruta | Quién | Qué hace |
| --- | --- | --- | --- |
| GET | `/viajes/:id` | Su pasajero, su chofer, operador, admin | Datos del viaje con su historial. Ajeno: 404 |
| POST | `/viajes/:id/aceptar` | chofer habilitado y disponible | Asigna el viaje. Si otro ganó: 409 `viaje_no_disponible` |
| POST | `/viajes/:id/cancelar` | El pasajero del viaje | `{ "motivo": "..." }`. Cancela solicitado, asignado o en camino |
| POST | `/viajes/:id/en-camino` | El chofer del viaje | Sale a buscar al pasajero (`chofer_en_camino`) |
| POST | `/viajes/:id/iniciar` | El chofer del viaje | El pasajero subió (`en_curso`): desde acá se mide el tiempo real |
| POST | `/viajes/:id/finalizar` | El chofer del viaje | Termina el viaje y devuelve `tarifaFinal` con la diferencia explicada. Fuera de orden: 409 `transicion_invalida` |
| PUT | `/choferes/:id/disponibilidad` | El propio chofer | `{ "disponible": true }` |

El seed crea un viaje solicitado de `pasajero@yendo.test` (id `6f1c2a54-8d3e-4b7a-9c10-2e5f7a8b9c01`), así se puede probar la aceptación con `chofer@yendo.test` antes de que exista `POST /viajes`. Correr el seed de nuevo no lo vuelve a `solicitado`: para eso hay que borrar la base (`docker compose down -v`, ver el README).

**Si ya tenías la base levantada:** `npm run setup` aplica la migración `0003` y `npm run seed` deja disponible a `chofer@yendo.test`.

## Tarifa y solicitud de viaje (#15)

### Qué existe

- **`src/dominio/tarifa.ts`:** la única función que calcula una tarifa (invariante 7).
  - `calcularTarifa(trayecto, parametros)` devuelve centavos enteros: base + distancia + tiempo, nunca menos que la mínima. Lanza `ViajeDemasiadoLargo` si supera la distancia máxima.
  - `estimarViaje(trayecto, parametros)` arma la `Estimacion` (metros, segundos y tarifa) y además rechaza el viaje de distancia cero (`ViajeSinDistancia`).
  - `PARAMETROS_TARIFA_POR_DEFECTO`: los precios iniciales. Se cambian por variables de entorno (README, sección Configuración).
- **`src/dominio/operaciones-viaje.ts`:** `estimarViaje()` y `solicitarViaje()`. El pedido no trae precio: el servidor consulta el puerto `Distancias` y calcula.
- **Base (`0004_tarifa.sql`):** `viajes.distancia_estimada_metros`, `duracion_estimada_segundos` y `tarifa_estimada_centavos`. Los viajes anteriores a la migración (el del seed) quedan en 0.
- **API:** `POST /viajes/estimar` (cuánto costaría) y `POST /viajes` (lo pide). Solo pasajeros, y el pasajero sale del token.

### Cómo explicar la diferencia entre la estimación y el cálculo final

El viaje guarda la distancia, el tiempo y la tarifa **estimados**. Al finalizar (#27) se llama a la misma `calcularTarifa()` con la distancia y el tiempo **reales**. Como la cuenta es una sola, la diferencia entre las dos tarifas se explica con la diferencia entre los dos recorridos, que quedan guardados.

### Para quien siga

- `tests/ayudantes/http.ts` ya pide los viajes por `POST /viajes` en vez de crearlos directo en el repositorio.
- Hoy la distancia es en línea recta (`DistanciasLineaRecta`). Si se suma un servicio de mapas, va como otro adaptador del puerto `Distancias`; la tarifa no cambia.
- `POST /viajes` exige `Idempotency-Key` (#18): ver README, sección Idempotencia. Para usar el mismo mecanismo en otra operación que crea algo, se envuelve su lógica con `idempotente()`.

## Llevar el viaje hasta el final (#27)

- **Pasos del chofer:** `en-camino` → `iniciar` → `finalizar`. Los valida la misma tabla de transiciones; fuera de orden, 409. Solo el chofer asignado: otro recibe 404 (`viajeDelChofer` en `operaciones-viaje.ts`).
- **`finalizarViaje()`** (caso de uso) mide el tiempo desde `inicioDelRecorrido(viaje)` hasta el reloj, pide a `UbicacionRepositorio.metrosRecorridos()` la distancia y llama a `calcularTarifaFinal()`, que usa `calcularTarifa()` (invariante 7).
- **`ViajeRepositorio.finalizar()`** bloquea el viaje como `cambiarEstado()`: dos finalizaciones a la vez dejan un solo `finalizado` en el historial y la segunda recibe 409.
- **Base (`0008_tarifa_final.sql`):** `distancia_real_metros`, `duracion_real_segundos` y `tarifa_final_centavos`, null hasta finalizar. Un CHECK exige que vayan las tres juntas y solo en un viaje finalizado.
- **`explicarDiferencia()`** (`tarifa.ts`) arma el texto que ve el pasajero. Solo nombra las diferencias que se notan (100 m o un minuto).

## Reglas para no romper la aceptación

- **Ningún cambio de estado por fuera del repositorio.** Nada de `UPDATE viajes SET estado = ...` en otro lado: `cambiarEstado()` bloquea el viaje y deja el historial.
- **Asignar un chofer solo con `aceptar()`.** `cambiarEstado()` con `hacia: 'asignado'` lanza `AsignarSinAceptar`.
- **Finalizar solo con `finalizar()`.** `cambiarEstado()` con `hacia: 'finalizado'` lanza `FinalizarSinTarifa`: un viaje finalizado siempre tiene tarifa final, y se guardan en el mismo `UPDATE`.
- **Orden de bloqueo: viaje y después chofer.** Si una operación nueva necesita los dos (por ejemplo, ofertas en #20), los bloquea en ese orden.
- **No guardar "ocupado" en el chofer.** Se deduce de tener un viaje en `ESTADOS_ACTIVOS`.
- **Toda consulta dentro de `enTransaccion` usa el `cliente` que recibe**, no el `pool`.

## Qué quedó pendiente

- La cancelación del chofer (la del operador, a pedido de quién, está desde #27: `POST /viajes/:id/cancelar-operador`).
- El cobro simulado al finalizar (#27): el evento `ViajeFinalizado` ya lleva `tarifaFinalCentavos` para eso.
- Ofertas (#20): hoy cualquier chofer habilitado puede aceptar cualquier viaje solicitado si conoce el id. Con las ofertas, solo el chofer al que se le ofreció.
- Idempotency-Key en la aceptación: hoy, si el chofer reintenta y ya ganó, recibe 409 aunque el viaje sea suyo. #18 solo la aplicó a `POST /viajes`.

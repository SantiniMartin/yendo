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

**Todavía no hay tarifa.** La agrega #15 con una migración nueva (`0004_...sql`). Las migraciones ya integradas no se editan.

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
| PUT | `/choferes/:id/disponibilidad` | El propio chofer | `{ "disponible": true }` |

El seed crea un viaje solicitado de `pasajero@yendo.test` (id `6f1c2a54-8d3e-4b7a-9c10-2e5f7a8b9c01`), así se puede probar la aceptación con `chofer@yendo.test` antes de que exista `POST /viajes`. Correr el seed de nuevo no lo vuelve a `solicitado`: para eso hay que borrar la base (`docker compose down -v`, ver el README).

**Si ya tenías la base levantada:** `npm run setup` aplica la migración `0003` y `npm run seed` deja disponible a `chofer@yendo.test`.

## Cómo seguir con #15 (tarifa y solicitud de viaje)

1. **Migración `0004_tarifa.sql`:** `ALTER TABLE viajes ADD COLUMN tarifa_estimada_centavos integer NOT NULL CHECK (tarifa_estimada_centavos >= 0)`. Si la base de desarrollo ya tiene viajes (el del seed), conviene un `DEFAULT 0` o resetear con `docker compose down -v`.
2. **Dominio:**
   - Sumar `tarifaEstimadaCentavos` a `Viaje`, a `DatosViajeNuevo` (en `viaje.ts`) y a `NuevoViaje` (en `puertos/viajes.ts`).
   - La función única de tarifa (invariante 7) va en el dominio y usa el puerto `Distancias`.
3. **Repositorios:** agregar la columna en `crear()` y en `COLUMNAS` de `ViajeRepositorioPg`, y en `ViajeRepositorioMemoria`. El contrato de `tests/contratos/viaje-repositorio.ts` avisa si algo queda distinto entre los dos.
4. **HTTP:** `POST /viajes` en `src/infra/http/rutas-viajes.ts`.
   - Solo pasajeros: sumar una regla `puedePedirViajes` en `autorizacion.ts`.
   - Esquema zod estricto para origen y destino (lat entre -90 y 90, lng entre -180 y 180).
   - El `pasajeroId` sale del token, nunca del cuerpo.
   - Responder con `viajePublico()`, sumándole la tarifa.
5. **Tests:** reemplazar `crearViaje()` de `tests/ayudantes/http.ts` por un `POST /viajes` cuando exista.

## Reglas para no romper la aceptación

- **Ningún cambio de estado por fuera del repositorio.** Nada de `UPDATE viajes SET estado = ...` en otro lado: `cambiarEstado()` bloquea el viaje y deja el historial.
- **Asignar un chofer solo con `aceptar()`.** `cambiarEstado()` con `hacia: 'asignado'` lanza `AsignarSinAceptar`.
- **Orden de bloqueo: viaje y después chofer.** Si una operación nueva necesita los dos (por ejemplo, ofertas en #20), los bloquea en ese orden.
- **No guardar "ocupado" en el chofer.** Se deduce de tener un viaje en `ESTADOS_ACTIVOS`.
- **Toda consulta dentro de `enTransaccion` usa el `cliente` que recibe**, no el `pool`.

## Qué quedó pendiente

- La cancelación del chofer y la del operador, que elige a pedido de quién (decisión del 05/11).
- Las transiciones `chofer_en_camino`, `en_curso` y `finalizado` por HTTP: el repositorio ya las soporta con `cambiarEstado()`, y la tarifa final va en #27.
- Ofertas (#20): hoy cualquier chofer habilitado puede aceptar cualquier viaje solicitado si conoce el id. Con las ofertas, solo el chofer al que se le ofreció.
- Idempotency-Key en la aceptación (#18): hoy, si el chofer reintenta y ya ganó, recibe 409 aunque el viaje sea suyo.

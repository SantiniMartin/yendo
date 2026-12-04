# API de Yendo

Todas las rutas reciben y devuelven JSON. Salvo registro, login, `/health` y `/ready`, piden el encabezado `Authorization: Bearer <token>`, que se obtiene con `POST /auth/login`. Un ejemplo de cada pedido, ejecutable, está en la colección de la demo (`scripts/demo.ts`, `npm run demo`).

## Convenciones

- **Dinero:** siempre en centavos enteros (`tarifaCentavos: 264333` son $2.643,33).
- **Fechas:** ISO 8601 en UTC (`"2026-12-01T15:00:00.000Z"`).
- **Ids:** UUID. Un id mal formado da 400 (`datos_invalidos`) sin llegar a la base.
- **Cuerpos estrictos:** un campo que no está en el esquema da 400, en vez de ignorarse en silencio.
- **Recurso ajeno:** pedir un recurso de otro da **404**, igual que si no existiera, para no revelar que existe. Si la operación entera no es para ese rol, da **403**.
- **Idempotency-Key:** es obligatoria en `POST /viajes` y opcional en las demás rutas que cambian un viaje. Con la misma clave, un reintento recibe la misma respuesta (con el encabezado `Idempotent-Replayed: true`) y la operación no se repite. Ver [README, Idempotencia](../README.md#idempotencia).

## Formato de los errores

```json
{ "error": { "codigo": "viaje_no_disponible", "mensaje": "Texto para una persona", "requestId": "3f2a...", "detalles": [] } }
```

`detalles` solo viene en los errores de validación (400 `datos_invalidos`), con el campo y el problema. El `requestId` es el mismo del encabezado `X-Request-Id` y de los logs.

| Estado | Código | Cuándo |
|---|---|---|
| 400 | `datos_invalidos` | El cuerpo, la ruta o la consulta no cumplen el esquema |
| 400 / 413 | `pedido_invalido` | JSON mal formado (400) o cuerpo de más de 10 kB (413) |
| 400 | `idempotency_key_requerida` / `idempotency_key_invalida` | Falta la clave en `POST /viajes`, o tiene un formato inválido |
| 400 | `motivo_obligatorio` | Cancelación sin motivo |
| 400 | `puntaje_invalido` | Puntaje que no es un entero de 1 a 5 |
| 400 | `viaje_sin_distancia` / `viaje_demasiado_largo` | Origen igual al destino, o más de la distancia máxima |
| 401 | `no_autenticado` | Sin token, o con un token vencido o inválido |
| 401 | `credenciales_invalidas` | Email o contraseña incorrectos |
| 403 | `sin_permiso` | La operación no es para ese rol |
| 403 | `chofer_no_habilitado` | El chofer todavía no fue habilitado por un admin |
| 404 | `no_encontrado` | No existe, o es de otro usuario |
| 404 | `ruta_no_encontrada` | La ruta no existe |
| 409 | `viaje_no_disponible` | Otro chofer aceptó primero, o el viaje se canceló |
| 409 | `chofer_no_disponible` | El chofer no está disponible o ya está en un viaje |
| 409 | `transicion_invalida` | El cambio de estado no está permitido desde el estado actual |
| 409 | `email_registrado` / `patente_registrada` | Datos que ya existen |
| 409 | `viaje_no_calificable` / `fuera_de_ventana` / `calificacion_duplicada` | Calificación de un viaje no finalizado, fuera del plazo o repetida |
| 409 | `pago_pendiente` | El pasajero debe un viaje y no puede pedir otro |
| 409 | `sin_pago_pendiente` | No hay un cobro rechazado para pagar |
| 409 | `pedido_en_proceso` | La misma Idempotency-Key se está ejecutando en este momento |
| 422 | `idempotency_key_reutilizada` | La misma clave se usó con otro pedido |
| 429 | `demasiados_pedidos` | Límite de tasa por IP |
| 429 | `demasiadas_conexiones` | Más de 5 seguimientos abiertos por usuario |
| 500 | `error_interno` | Error inesperado (el detalle va al log, no a la respuesta) |

## Endpoints

### Salud

| Método | Ruta | Respuestas |
|---|---|---|
| GET | `/health` | 200: el proceso está vivo |
| GET | `/ready` | 200: la base contesta y las migraciones están al día. 503: está cerrando o la base no está lista |

### Autenticación y usuarios

| Método | Ruta | Quién | Cuerpo | Respuestas |
|---|---|---|---|---|
| POST | `/auth/registro` | Cualquiera | Pasajero: `{ rol: "pasajero", email, nombre, contrasena }`. Chofer: además `vehiculo: { patente, marca, modelo, color }` | 201, 400, 409 |
| POST | `/auth/login` | Cualquiera | `{ email, contrasena }` | 200 `{ token, expiraEn, usuario }`, 401 |
| GET | `/usuarios/yo` | Autenticado | | 200 |
| GET | `/usuarios/:id` | El mismo usuario, operador, admin | | 200, 404 |

### Choferes y ubicaciones

| Método | Ruta | Quién | Cuerpo | Respuestas |
|---|---|---|---|---|
| GET | `/choferes/pendientes` | admin | | 200 |
| POST | `/choferes/:id/habilitar` | admin | | 200, 403, 404 |
| GET | `/choferes/:id` | El mismo chofer, operador, admin | | 200, 404 |
| PUT | `/choferes/:id/disponibilidad` | El mismo chofer | `{ disponible: boolean }` | 200, 403, 404 |
| PUT | `/choferes/:id/ubicacion` | El mismo chofer, habilitado y disponible | `{ lat, lng }` | 200, 403, 404, 409 |
| POST | `/choferes/:id/ubicaciones` | Ídem | `{ ubicaciones: [{ lat, lng, tomadaEn }] }`, hasta 100. Para las que juntó sin señal | 200 `{ recibidas, guardadas, descartadas }`, 400 |
| GET | `/choferes/cercanos?lat=&lng=&radioMetros=&limite=` | operador, admin | | 200 |

### Viajes

| Método | Ruta | Quién | Cuerpo | Respuestas |
|---|---|---|---|---|
| POST | `/viajes/estimar` | pasajero | `{ origen: { lat, lng }, destino: { lat, lng } }` | 200 `{ distanciaMetros, duracionSegundos, tarifaCentavos }`, 400 |
| POST | `/viajes` | pasajero | Ídem. **Idempotency-Key obligatoria** | 201, 400, 409 `pago_pendiente`, 422 |
| GET | `/viajes/mios` | pasajero, chofer | | 200 `{ viajes }`: sus últimos 50 |
| GET | `/viajes/solicitados` | chofer | | 200 `{ viajes }`: los que esperan chofer |
| GET | `/viajes/activos` | operador, admin | | 200 `{ viajes }`: los que no terminaron |
| GET | `/viajes/recientes` | operador, admin | | 200 `{ viajes }`: los últimos 50, en cualquier estado |
| GET | `/viajes/:id` | Su pasajero, su chofer, operador, admin | | 200 (con `cobro`), 404 |
| GET | `/viajes/:id/seguimiento` | Ídem | | 200 `text/event-stream` (ver abajo), 404, 429 |
| POST | `/viajes/:id/aceptar` | chofer habilitado y disponible | | 200, 403, 404, 409 |
| POST | `/viajes/:id/en-camino` | El chofer del viaje | | 200, 404, 409 |
| POST | `/viajes/:id/iniciar` | El chofer del viaje | | 200, 404, 409 |
| POST | `/viajes/:id/finalizar` | El chofer del viaje | | 200 (con `tarifaFinal` y `diferencia.explicacion`), 404, 409 |
| POST | `/viajes/:id/cancelar` | El pasajero del viaje | `{ motivo }` | 200, 400, 404, 409 |
| POST | `/viajes/:id/cancelar-operador` | operador, admin | `{ motivo, aPedidoDe: "pasajero" \| "chofer" }` | 200, 400, 404, 409 |
| POST | `/viajes/:id/pagar` | El pasajero del viaje | | 200 `{ estado, motivo }`, 404, 409 `sin_pago_pendiente` |
| POST | `/viajes/:id/calificacion` | El pasajero o el chofer del viaje | `{ puntaje: 1..5 }` | 201, 400, 404, 409 |

Todas las rutas de `POST /viajes/:id/...` aceptan `Idempotency-Key` opcional.

### El viaje (`viajePublico`)

```json
{
  "id": "…", "pasajeroId": "…", "choferId": "…", "estado": "finalizado",
  "origen": { "lat": -27.4514, "lng": -58.9867 }, "destino": { "lat": -27.4664, "lng": -58.985 },
  "estimacion": { "distanciaMetros": 1700, "duracionSegundos": 245, "tarifaCentavos": 170793 },
  "tarifaFinal": {
    "distanciaMetros": 1900, "duracionSegundos": 300, "tarifaCentavos": 183500,
    "diferencia": { "centavos": 12707, "metros": 200, "segundos": 55, "explicacion": "Costó $127,07 más que la estimación: el recorrido fue 0,2 km más largo." }
  },
  "historial": [{ "desde": "solicitado", "hacia": "asignado", "actor": "chofer", "fecha": "…", "motivo": null }],
  "cobro": { "estado": "aprobado", "montoCentavos": 183500 }
}
```

`cobro` solo viene en `GET /viajes/:id`. Es `null` hasta que se intenta cobrar.

### Seguimiento en tiempo real

`GET /viajes/:id/seguimiento` responde con Server-Sent Events y no termina hasta que el viaje termina. Manda tres tipos de mensaje:

- `event: viaje`: el viaje completo, primero.
- `event: estado` (con `id:`): cada cambio de estado.
- `event: ubicacion` (sin id): la ubicación del chofer.

Además, cada 15 s manda un comentario `: latido` para que la conexión no se corte. Al reconectarse con el encabezado `Last-Event-ID`, el servidor manda los cambios que el cliente se perdió. Ver el [ADR-013](adr/0013-tiempo-real-con-sse.md).

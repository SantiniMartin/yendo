# Yendo APP

Backend de una plataforma de viajes: solicitudes, asignación de choferes y calificaciones.

## Requisitos

- Node.js 22.13 o superior
- Docker con Docker Compose

## Cómo levantarlo

```bash
npm ci
cp .env.example .env
docker compose up -d --wait   # PostgreSQL + PostGIS en el puerto 54320
npm run setup                 # crea el esquema (aplica las migraciones)
npm run seed                  # carga los usuarios de prueba
npm run dev
```

El contenedor usa el puerto 54320 y no el 5432 para no chocar con un PostgreSQL instalado en la máquina. Se cambia con `POSTGRES_PORT` en `.env` (y hay que cambiar también las URLs de conexión).

### Usuarios de prueba

Todos tienen la contraseña `yendo1234`.

| Rol | Email |
|---|---|
| pasajero | pasajero@yendo.test |
| chofer (habilitado y disponible) | chofer@yendo.test |
| chofer (pendiente de habilitación) | chofer.pendiente@yendo.test |
| operador | operador@yendo.test |
| admin | admin@yendo.test |

Además deja un viaje solicitado por `pasajero@yendo.test`, con id `6f1c2a54-8d3e-4b7a-9c10-2e5f7a8b9c01`, para probar la aceptación.

## Roles y permisos

| Rol | Cómo se crea | Qué puede hacer |
|---|---|---|
| **pasajero** | Se registra solo (`POST /auth/registro`) | Ver sus propios datos y sus viajes. Pedir viajes y ver antes cuánto costarían. Cancelar sus viajes con motivo. |
| **chofer** | Se registra solo, con su vehículo. Queda pendiente hasta que un admin lo habilita | Ver sus propios datos y su vehículo. Una vez habilitado, ponerse disponible y aceptar viajes. |
| **operador** | Seed (no se puede registrar por la API) | Ver los datos de cualquier usuario, chofer y viaje. Cancelar viajes con motivo (#14). |
| **admin** | Seed (no se puede registrar por la API) | Todo lo del operador, más listar los choferes pendientes y habilitarlos. |

Si alguien pide un recurso que no es suyo (por ejemplo, `/usuarios/<id de otro>`), la respuesta es **404**, igual que si no existiera. Si la operación entera no es para su rol (por ejemplo, un pasajero que intenta habilitar choferes), la respuesta es **403**. Las reglas están en `src/dominio/autorizacion.ts` y la decisión, en el [ADR-003](docs/adr/0003-autenticacion-y-autorizacion.md).

## API

Todas las rutas, salvo registro, login, `/health` y `/ready`, piden `Authorization: Bearer <token>`.

| Método | Ruta | Quién | Qué hace |
|---|---|---|---|
| POST | `/auth/registro` | Cualquiera | Alta de pasajero o chofer (con `vehiculo`) |
| POST | `/auth/login` | Cualquiera | Devuelve `token`, `expiraEn` y el usuario |
| GET | `/usuarios/yo` | Autenticado | Los datos del usuario del token |
| GET | `/usuarios/:id` | El mismo usuario, operador, admin | Datos de un usuario |
| GET | `/choferes/:id` | El mismo chofer, operador, admin | Datos del chofer y su vehículo |
| GET | `/choferes/pendientes` | admin | Choferes que esperan habilitación |
| POST | `/choferes/:id/habilitar` | admin | Habilita a un chofer |
| PUT | `/choferes/:id/disponibilidad` | El mismo chofer | `{ "disponible": true }` para empezar a recibir viajes |
| POST | `/viajes/estimar` | pasajero | `{ "origen": {"lat", "lng"}, "destino": {...} }`. Cuánto costaría el viaje, sin pedirlo |
| POST | `/viajes` | pasajero | Mismo cuerpo. Crea el viaje solicitado con su tarifa estimada (201). **Pide el encabezado `Idempotency-Key`** (ver [Idempotencia](#idempotencia)) |
| GET | `/viajes/:id` | Su pasajero, su chofer, operador, admin | Datos del viaje y su historial |
| POST | `/viajes/:id/aceptar` | chofer habilitado y disponible | Se asigna el viaje. Si otro chofer ganó: 409 |
| POST | `/viajes/:id/cancelar` | El pasajero del viaje | `{ "motivo": "..." }` |

El precio nunca viene en el pedido: lo calcula el servidor (ver [Tarifa](#tarifa)). Cómo funciona la aceptación sin doble asignación y cómo seguir con los viajes: [docs/viajes.md](docs/viajes.md).
| GET | `/health` | Cualquiera | El proceso está vivo (200) |
| GET | `/ready` | Cualquiera | Puede atender pedidos: la base contesta y las migraciones están aplicadas (200), o está cerrando o sin base lista (503) |

Ejemplo:

```bash
curl -X POST localhost:3000/auth/login -H 'Content-Type: application/json' \
  -d '{"email":"admin@yendo.test","contrasena":"yendo1234"}'
curl localhost:3000/choferes/pendientes -H 'Authorization: Bearer <token>'

# El seed deja un viaje solicitado: logueado como chofer@yendo.test, aceptarlo
curl -X POST localhost:3000/viajes/6f1c2a54-8d3e-4b7a-9c10-2e5f7a8b9c01/aceptar -H 'Authorization: Bearer <token>'
```

`JWT_SECRETO` en `.env` tiene que ser un valor propio de al menos 32 caracteres: el de `.env.example` es solo un ejemplo.

## Formato de los errores

Todas las respuestas de error tienen la misma forma, y las genera un único manejador al final de la cadena (`src/infra/http/errores.ts`):

```json
{
  "error": {
    "codigo": "viaje_no_disponible",
    "mensaje": "Texto para una persona",
    "requestId": "3f2a9c1e-6b0d-4d52-8a55-0c1f7e3b9a10",
    "detalles": []
  }
}
```

- `codigo` es estable: el cliente decide qué hacer según él, no según el texto.
- `requestId` es el mismo que viaja en el encabezado `X-Request-Id` y en los logs. Si se manda un `X-Request-Id` válido (hasta 64 caracteres: letras, números, `.`, `_` y `-`) se respeta; si no, el servidor genera uno.
- `detalles` aparece solo en los errores de validación, con un `campo` y un `mensaje` por cada problema.
- Nunca incluye el stack ni el mensaje crudo de un error inesperado (consultas, rutas de archivos, datos de la base). Eso queda solo en el log.

| Estado | `codigo` | Cuándo |
|---|---|---|
| 400 | `datos_invalidos` | Los datos enviados no pasan la validación (trae `detalles`) |
| 400 | `motivo_obligatorio` | Se cancela un viaje sin motivo |
| 400 | `idempotency_key_requerida`, `idempotency_key_invalida` | Falta el encabezado `Idempotency-Key` o tiene un formato inválido |
| 400 | `viaje_sin_distancia` | El origen y el destino son el mismo punto |
| 400 | `viaje_demasiado_largo` | El viaje supera la distancia máxima |
| 4xx | `pedido_invalido` | JSON mal formado (400), cuerpo de más de 10 kB (413) |
| 401 | `no_autenticado` | Falta el token o es inválido o está vencido |
| 401 | `credenciales_invalidas` | Email o contraseña incorrectos |
| 403 | `sin_permiso` | El rol no puede hacer esa operación |
| 403 | `chofer_no_habilitado` | El chofer todavía no fue habilitado |
| 404 | `no_encontrado` | No existe, o no es del usuario (se responde igual en los dos casos) |
| 404 | `ruta_no_encontrada` | La ruta no existe |
| 409 | `email_registrado`, `patente_registrada` | Ya existe |
| 409 | `pedido_en_proceso` | Otro pedido con la misma `Idempotency-Key` se está ejecutando todavía |
| 422 | `idempotency_key_reutilizada` | La misma clave ya se usó con un pedido distinto |
| 409 | `viaje_no_disponible`, `chofer_no_disponible`, `transicion_invalida` | El pedido choca con el estado actual |
| 500 | `error_interno` | Error inesperado: el cliente solo ve un mensaje genérico |

## Logs

Los logs son JSON, una línea por evento, y salen por la salida estándar. Cada pedido escribe una línea al terminar:

```json
{"level":"info","time":"2026-11-10T15:00:00.000Z","requestId":"3f2a9c1e-...","metodo":"GET","ruta":"/viajes/abc","estado":404,"duracionMs":3,"msg":"pedido"}
```

El `requestId` no se pasa de función en función: se guarda con `AsyncLocalStorage` (`src/infra/contexto.ts`) y el registro lo agrega solo a cada línea escrita dentro de un pedido. Así el log de un pedido y el de su error se encuentran con el mismo id. No se guardan el cuerpo, los encabezados ni la parte `?consulta` de la ruta, porque pueden traer contraseñas y tokens.

Para verlo con un error provocado a propósito:

```bash
RUTAS_DE_PRUEBA=true npm run dev
curl -i localhost:3000/pruebas/error        # el cliente ve un error genérico y el requestId
# en los logs, buscar ese requestId: están la línea del error con el detalle y la del pedido
```

## Tarifa

La tarifa se calcula siempre en el servidor, con una sola función (`calcularTarifa` en `src/dominio/tarifa.ts`):

```
tarifa = base + (km x precio por km) + (minutos x precio por minuto)      nunca menos que la mínima
```

Todo va en **centavos enteros** (con decimales se acumulan errores de redondeo) y los precios son configurables (ver Configuración). Por defecto: base $800, $350 por km, $80 por minuto, mínimo $1.500 y máximo 100 km.

- **Estimación previa:** `POST /viajes/estimar` y `POST /viajes` calculan la tarifa con la distancia y el tiempo estimados (hoy, en línea recta a 25 km/h). El viaje guarda la distancia, el tiempo y la tarifa estimados.
- **Cálculo final (#27):** usará la misma función con la distancia y el tiempo reales. Si la tarifa final difiere de la estimada, es porque el recorrido fue otro, y como se guardó la estimación se puede explicar la diferencia.
- **Casos borde:** distancia cero en la función da la tarifa mínima, pero pedir un viaje del mismo punto al mismo punto se rechaza (400 `viaje_sin_distancia`). Un viaje de más de la distancia máxima se rechaza (400 `viaje_demasiado_largo`).

Ejemplo (3,6 km y 8 min 35 s): 80.000 + 3.578 x 35 + 515 x 8.000 / 60 = 273.897 centavos, es decir $2.738,97.

## Idempotencia

Las redes fallan: si el pasajero toca "pedir viaje" y no le llega la respuesta, reintenta, y el servidor no puede crear dos viajes por eso. Las operaciones que crean algo exigen el encabezado `Idempotency-Key`, con un valor único por intención (un UUID sirve). Hoy lo exige `POST /viajes`; el cobro (#27) y la calificación (#25) lo van a usar con el mismo mecanismo (`idempotente()` en `src/infra/http/idempotencia.ts`).

```bash
curl -X POST localhost:3000/viajes -H 'Content-Type: application/json' -H 'Authorization: Bearer <token>' \
  -H 'Idempotency-Key: 6b0d3f1e-8a52-4c1b-9d7e-2f4a1c9e0b33' \
  -d '{"origen":{"lat":-34.6037,"lng":-58.3816},"destino":{"lat":-34.5986,"lng":-58.4202}}'
# repetirlo devuelve el mismo viaje, con el encabezado Idempotent-Replayed: true, sin crear otro
```

| Qué pasa | Respuesta |
|---|---|
| Primera vez con esa clave | Se ejecuta y se guarda la respuesta (201) |
| La misma clave y el mismo pedido, ya terminado | La respuesta guardada, con `Idempotent-Replayed: true`. No se ejecuta nada |
| La misma clave mientras el primero todavía se ejecuta | 409 `pedido_en_proceso`: reintentar en unos segundos |
| La misma clave con un pedido distinto | 422 `idempotency_key_reutilizada` |
| El primer pedido falló (400, 409, 500...) | La clave se libera: se corrige y se reintenta con la misma. Solo se guardan las respuestas exitosas |

**Cómo se evita ejecutar dos veces.** La tabla `idempotencia` tiene como clave primaria `(usuario_id, clave)`. Si 50 pedidos con la misma clave llegan a la vez, el `INSERT ... ON CONFLICT DO NOTHING` de uno inserta y el de los otros no: solo el que insertó ejecuta. Es la restricción de la base, no el código de Node, la que lo garantiza (la misma idea que el índice único de la aceptación en el ADR-004). La clave es **por usuario**: dos usuarios pueden mandar la misma sin ver la respuesta del otro.

**Qué se compara.** La huella es un SHA-256 del método, la ruta y el cuerpo del pedido. Sirve para detectar que el cliente reutilizó la clave para otra cosa.

**Limitación conocida.** Si el servidor se cae después de crear el viaje pero antes de guardar la respuesta, la clave queda "en proceso". Pasado `PLAZO_EN_PROCESO_MS` (60 segundos) se supone que quien la tenía murió y otro pedido la retoma, y ahí el viaje se crearía de nuevo. Para evitarlo del todo, el viaje y la clave tendrían que guardarse en la misma transacción. Tampoco hay todavía una política de limpieza de claves viejas.

## Configuración

Todo sale de variables de entorno (en desarrollo, del archivo `.env`) y se valida al arrancar con zod en `src/config.ts`. Si falta una o está mal, el servidor no arranca: dice qué variables arreglar y sale con código 1.

| Variable | Obligatoria | Qué es |
|---|---|---|
| `PERSISTENCIA` | Sí | `memoria` o `postgres` |
| `DATABASE_URL` | Con `postgres` | Conexión a la base |
| `JWT_SECRETO` | Sí | Firma de los tokens, mínimo 32 caracteres |
| `JWT_DURACION_MINUTOS` | No (60) | Cuánto dura una sesión |
| `PORT` | No (3000) | Puerto del servidor |
| `PLAZO_APAGADO_MS` | No (10000) | Cuánto espera a los pedidos en curso al apagar |
| `TARIFA_BASE_CENTAVOS`, `TARIFA_POR_KM_CENTAVOS`, `TARIFA_POR_MINUTO_CENTAVOS`, `TARIFA_MINIMA_CENTAVOS` | No | Precios de la tarifa, en centavos (ver [Tarifa](#tarifa)) |
| `DISTANCIA_MAXIMA_KM` | No (100) | Un viaje más largo se rechaza |
| `LOG_LEVEL` | No (info) | Cuánto detalle se escribe en los logs: `fatal`, `error`, `warn`, `info`, `debug`, `trace` o `silent` |
| `RUTAS_DE_PRUEBA` | No (false) | Activa `/pruebas/lento` y `/pruebas/error`, solo para las demos. Dejar en `false` en producción |

## Apagado ordenado

Ante `SIGTERM` (lo manda Docker) o Ctrl+C, el servidor deja de aceptar conexiones, `/ready` pasa a 503, termina los pedidos en curso, cierra la base y sale con código 0. Si pasado `PLAZO_APAGADO_MS` todavía quedan pedidos, sale igual con código 1.

Para verlo: arrancar con `RUTAS_DE_PRUEBA=true`, pedir `curl localhost:3000/pruebas/lento?ms=8000` y, mientras espera, apretar Ctrl+C en el servidor. La respuesta llega igual antes de que el proceso termine.

## Base de datos

- Las migraciones son archivos SQL en `db/migraciones/`, numerados (`0001_...sql`, `0002_...sql`). `npm run setup` aplica, en orden, los que todavía no corrieron y los registra en la tabla `migraciones`.
- Una migración ya integrada a `main` no se edita: si hay que cambiar algo, se agrega una nueva.
- Los tests de integración usan una base aparte, `yendo_test`, que el contenedor crea la primera vez que arranca.

Para borrar todos los datos y empezar de cero:

```bash
docker compose down -v
docker compose up -d --wait
npm run setup && npm run seed
```

## Tests

```bash
npm test                   # tests que no necesitan base de datos
npm run test:integracion   # tests contra PostgreSQL (necesita docker compose up)
```

Los tests concurrentes del problema central (#17) están en `tests/integracion/concurrencia.test.ts`.

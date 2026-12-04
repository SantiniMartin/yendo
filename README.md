# Yendo

Yendo es una plataforma de viajes urbanos para Resistencia (Chaco), hecha para el TP final de Programación IV (UTN FRRe, Comisión 1, Grupo 6: Elias Morales y Martin Santini).
Un pasajero pide un viaje con la tarifa estimada por el servidor, y los choferes disponibles compiten por aceptarlo sin que haya dos asignaciones.
El pasajero sigue el viaje en tiempo real (Server-Sent Events), aunque se le corte la conexión, y al finalizar se calcula la tarifa final y se cobra con una saga.
Pasajero y chofer se califican mutuamente, y el promedio del chofer ordena a los candidatos (variante F).
Es un backend en TypeScript (Node 22, Express, PostgreSQL con PostGIS) con un frontend mínimo en React, Vite y Tailwind (`web/`).

**Para probarla:** [PRUEBAS.md](PRUEBAS.md) es la guía de pruebas paso a paso. Tiene cómo levantarla, la aplicación web, cada regla del enunciado con el comando que la prueba y la respuesta esperada, y dónde está cada requisito.

## Requisitos

- Node.js 22.13 o superior
- Docker con Docker Compose

## Cómo levantarlo (clon limpio, enunciado 2.4)

```bash
npm ci
cp .env.example .env          # no hace falta tocar nada
docker compose up -d --wait   # PostgreSQL + PostGIS en el puerto 54320
npm run setup                 # crea el esquema (base de desarrollo y de tests) y carga los datos de prueba
npm test                      # todos los tests: unitarias, api e integración contra PostgreSQL
npm run dev                   # el servidor, en http://localhost:3000
npm run demo                  # en otra terminal: la colección de requests de la demo (scripts/demo.ts)
```

El contenedor usa el puerto 54320 y no el 5432 para no chocar con un PostgreSQL instalado en la máquina. Se cambia con `POSTGRES_PORT` en `.env` (y hay que cambiar también las URLs de conexión).

La demo recorre un viaje completo con los usuarios de prueba (login, estimación, pedido con Idempotency-Key, aceptación, ubicaciones, finalización, cobro y calificaciones) y muestra cada pedido con su respuesta. Se puede correr varias veces: al empezar, el operador cancela lo que haya quedado abierto. El frontend se levanta aparte (ver [Frontend](#frontend)).

## Exención (grupo de dos)

Por ser un grupo de dos, nos eximimos de **un** requisito de 6.5: **las ofertas a choferes con tiempo límite de aceptación** (#20). Justificación: es el requisito con más partes nuevas (temporizadores en el servidor, reintento con el siguiente candidato, estado `sin_choferes_disponibles`), y priorizamos los de 6.3 y 6.6, que no admiten exención. Hoy los choferes ven los viajes que esperan chofer (`GET /viajes/solicitados`) y la carrera por aceptarlos la resuelve el ADR-004.

## Documentación

| Documento | Qué tiene |
|---|---|
| [PRUEBAS.md](PRUEBAS.md) | La guía de pruebas para la corrección: qué hacer y qué se tiene que ver, caso por caso |
| [docs/mapa-del-codigo.md](docs/mapa-del-codigo.md) | Para quien recién llega: qué hace cada archivo y con cuáles se relaciona, con un mapa mental y diagramas |
| [docs/api.md](docs/api.md) | Todos los endpoints, con sus códigos de respuesta y errores |
| [docs/modelo.md](docs/modelo.md) | El modelo de dominio: entidades, invariantes y estados, con un diagrama |
| [docs/viajes.md](docs/viajes.md) | Cómo funcionan los viajes por dentro y las reglas para no romper la aceptación |
| [docs/mediciones.md](docs/mediciones.md) | Las mediciones de la tarea pesada (lag del event loop, p95 de la asignación) y de la carrera principal, con hipótesis y comandos |
| [docs/observabilidad.md](docs/observabilidad.md) | Grafana Cloud: cómo crear la cuenta, conectar el proyecto con Alloy e importar el tablero (#45) |
| [docs/pruebas-de-carga.md](docs/pruebas-de-carga.md) | Pruebas de carga con k6 (`npm run carga`) y cómo verlas en Grafana |
| [docs/retencion.md](docs/retencion.md) | La política de retención de las ubicaciones históricas (#22) |
| [docs/ataque.md](docs/ataque.md) | La bitácora de ataque y las respuestas a los hallazgos (sección 8) |
| [docs/entorno-de-ataque.md](docs/entorno-de-ataque.md) y [docs/guia-grupo-atacante.md](docs/guia-grupo-atacante.md) | El entorno publicado para el grupo atacante y la guía que se le entrega |
| [docs/adr/](docs/adr/) | Las decisiones de arquitectura: 001 módulos, 002 persistencia, 003 autenticación, 004 aceptación sin doble asignación, 005 tarea pesada, 006 búsqueda de cercanos, 007 eventos con outbox, 009 promedio y orden de candidatos, 010 saga del cobro, 011 observabilidad, 013 tiempo real con SSE |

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

### Entorno de ataque

El sistema congelado para el ataque cruzado corre aparte, con su propia base, sus propios secretos (en `.env.ataque`, que no se sube) y otros usuarios:

```bash
npm run ataque:secretos    # una sola vez
npm run ataque:levantar    # API compilada en el puerto 8080
npm run ataque:verificar
```

Cómo publicarlo, operarlo durante la semana y reiniciarlo: [docs/entorno-de-ataque.md](docs/entorno-de-ataque.md). Lo que se le entrega al grupo atacante: [docs/guia-grupo-atacante.md](docs/guia-grupo-atacante.md).

## Roles y permisos

| Rol | Cómo se crea | Qué puede hacer |
|---|---|---|
| **pasajero** | Se registra solo (`POST /auth/registro`) | Ver sus propios datos y sus viajes. Pedir viajes y ver antes cuánto costarían. Cancelar sus viajes con motivo. |
| **chofer** | Se registra solo, con su vehículo. Queda pendiente hasta que un admin lo habilita | Ver sus propios datos y su vehículo. Una vez habilitado, ponerse disponible, mandar su ubicación y aceptar viajes. |
| **operador** | Seed (no se puede registrar por la API) | Ver los datos de cualquier usuario, chofer y viaje. Buscar los choferes cercanos a un punto. Cancelar viajes con motivo (#14). |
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
| PUT | `/choferes/:id/ubicacion` | El mismo chofer, habilitado y disponible | `{ "lat": -27.4514, "lng": -58.9867 }`. La fecha la pone el servidor |
| POST | `/choferes/:id/ubicaciones` | El mismo chofer, habilitado y disponible | Las que juntó sin señal: `{ "ubicaciones": [{ "lat", "lng", "tomadaEn": "ISO" }] }`, hasta 100. Ver [Cortes de red](#cortes-de-red) |
| GET | `/choferes/cercanos?lat=&lng=` | operador, admin | Choferes disponibles y libres cerca del punto, en el orden en que se les ofrecería el viaje (por franja de distancia y promedio, ver [Promedio y orden](#promedio-y-orden-de-las-ofertas)), con su promedio. Opcionales: `radioMetros` (3000, máximo 20000) y `limite` (10, máximo 50) |
| POST | `/viajes/estimar` | pasajero | `{ "origen": {"lat", "lng"}, "destino": {...} }`. Cuánto costaría el viaje, sin pedirlo |
| POST | `/viajes` | pasajero | Mismo cuerpo. Crea el viaje solicitado con su tarifa estimada (201). **Pide el encabezado `Idempotency-Key`** (ver [Idempotencia](#idempotencia)) |
| GET | `/viajes/mios` | pasajero, chofer | Historial: sus últimos 50 viajes, del más nuevo al más viejo |
| GET | `/viajes/solicitados` | chofer | Los viajes que esperan chofer (20 como máximo), hasta que existan las ofertas (#20) |
| GET | `/viajes/activos` | operador, admin | Panel: los viajes que todavía no terminaron |
| GET | `/viajes/recientes` | operador, admin | Historial del panel: los últimos 50 viajes de todos, en cualquier estado |
| POST | `/viajes/:id/cancelar-operador` | operador, admin | `{ "motivo": "...", "aPedidoDe": "pasajero" \| "chofer" }`. Cancela desde cualquier estado no final, incluso en curso |
| GET | `/viajes/:id` | Su pasajero, su chofer, operador, admin | Datos del viaje y su historial |
| GET | `/viajes/:id/seguimiento` | Los mismos que pueden ver el viaje | Tiempo real con Server-Sent Events: estado y ubicación del chofer. Ver [Tiempo real](#tiempo-real) |
| POST | `/viajes/:id/aceptar` | chofer habilitado y disponible | Se asigna el viaje. Si otro chofer ganó: 409 |
| POST | `/viajes/:id/cancelar` | El pasajero del viaje | `{ "motivo": "..." }` |
| POST | `/viajes/:id/en-camino` | El chofer del viaje | Sale a buscar al pasajero (`chofer_en_camino`) |
| POST | `/viajes/:id/iniciar` | El chofer del viaje | El pasajero subió (`en_curso`): desde acá se mide el tiempo real |
| POST | `/viajes/:id/pagar` | El pasajero del viaje | Paga un viaje cuyo cobro se rechazó. Ver [Cobro](#cobro) |
| POST | `/viajes/:id/calificacion` | El pasajero o el chofer del viaje | `{ "puntaje": 1..5 }`. Solo un viaje finalizado, dentro del plazo y una vez por parte (ver [Calificaciones](#calificaciones)) |
| POST | `/viajes/:id/finalizar` | El chofer del viaje | Termina el viaje y devuelve `tarifaFinal` con la diferencia explicada. Fuera de orden: 409 `transicion_invalida` |
| GET | `/health` | Cualquiera | El proceso está vivo (200) |
| GET | `/ready` | Cualquiera | Puede atender pedidos: la base contesta y las migraciones están aplicadas (200), o está cerrando o sin base lista (503) |

El precio nunca viene en el pedido: lo calcula el servidor (ver [Tarifa](#tarifa)). Cómo funciona la aceptación sin doble asignación y cómo seguir con los viajes: [docs/viajes.md](docs/viajes.md).

Ejemplo:

```bash
curl -X POST localhost:3000/auth/login -H 'Content-Type: application/json' \
  -d '{"email":"admin@yendo.test","contrasena":"yendo1234"}'
curl localhost:3000/choferes/pendientes -H 'Authorization: Bearer <token>'

# El seed deja un viaje solicitado: logueado como chofer@yendo.test, aceptarlo
curl -X POST localhost:3000/viajes/6f1c2a54-8d3e-4b7a-9c10-2e5f7a8b9c01/aceptar -H 'Authorization: Bearer <token>'
```

`JWT_SECRETO` en `.env` tiene que ser un valor propio de al menos 32 caracteres: el de `.env.example` es solo un ejemplo.

## Ubicaciones y choferes cercanos

La aplicación del chofer manda su posición cada pocos segundos con `PUT /choferes/:id/ubicacion`. Se guarda la última de cada chofer (tabla `ubicaciones_actuales`, la que se usa para buscar) y todas en el historial (tabla `ubicaciones`, para el seguimiento del viaje en #21).

**Retención (#22):** los puntos del historial se guardan 7 días. Después se resumen en una fila por chofer y por día (puntos, metros, primera y última hora) y se borran. Nunca se tocan los de un chofer con un viaje activo. El servidor la aplica al arrancar y una vez por hora; a mano es `npm run retencion`. La política completa y por qué: [docs/retencion.md](docs/retencion.md).

La búsqueda de cercanos usa PostGIS con un índice espacial (GiST) y `ST_DWithin`: no calcula la distancia a todos los choferes, solo a los que el índice deja dentro del radio. Devuelve los que están **disponibles**, **sin un viaje activo** y que mandaron su ubicación en los **últimos dos minutos**; los que cerraron la aplicación o se quedaron sin señal no aparecen. Por qué PostGIS y no geohash o una estructura en memoria, con mediciones: [ADR-006](docs/adr/0006-busqueda-de-choferes-cercanos.md).

- La ubicación de los choferes es un dato sensible: solo el personal la busca. Las ofertas (#20) van a usar la misma búsqueda desde el servidor.
- Un chofer solo manda la suya, y si no está disponible (no está trabajando) se rechaza con 409.

### Simulador de choferes

Las mediciones de la tarea pesada (6.6) y de la carrera principal, con los comandos exactos, están en [docs/mediciones.md](docs/mediciones.md), y la decisión en el [ADR-005](docs/adr/0005-tarea-pesada.md). Además de las ubicaciones y las búsquedas, el simulador pide viajes (`--viajes-por-segundo`), mide `/health` (`--health-por-segundo`) y, si el servidor corre con `RUTAS_DE_PRUEBA=true`, lee su lag del event loop y su memoria (`GET /pruebas/metricas`). La carrera se mide con `npm run medir:carrera`.

`scripts/simular-choferes.ts` (#23) pone a cientos de choferes a mandar su ubicación al servidor real mientras un operador busca choferes cercanos, y al final muestra cuántos pedidos salieron bien y los tiempos de respuesta (p50, p95, p99). Cada chofer arranca en un punto al azar de la ciudad y se mueve a 30 km/h.

```bash
# El servidor, con postgres y el límite de tasa alto: todos los pedidos salen de la misma IP
LIMITE_GENERAL_MAX=100000 LOG_LEVEL=warn npm run dev

# En otra terminal: 500 choferes, uno cada 2 s, durante 3 minutos
npm run simular -- --choferes 500 --intervalo-ms 2000 --duracion-s 180
npm run simular -- --ayuda      # todas las opciones (búsquedas por segundo, --json para guardar el resumen)
npm run simular -- --limpiar    # borra los choferes simulados
```

- Los choferes simulados (`sim.chofer.0001@yendo.test`, ...) se crean directo en la base y sus tokens se firman con `JWT_SECRETO`: registrarlos y loguearlos por la API chocaría con el límite de 10 por cada 15 minutos.
- Para comparar con la versión ingenua de la búsqueda (traer todos los choferes y calcular la distancia en JavaScript), arrancar el servidor con `BUSQUEDA_CERCANOS=ingenua`. Los resultados están en el [ADR-006](docs/adr/0006-busqueda-de-choferes-cercanos.md#bajo-carga-con-el-simulador-23).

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
| 429 | `demasiados_pedidos` | Se pasó el límite de pedidos (ver [Seguridad](#seguridad)) |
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

## Seguridad

Lo que pide el enunciado (4.5), dónde está y cómo se prueba. Los tests están en `tests/seguridad/`.

| Punto | Qué hay | Dónde |
|---|---|---|
| Autenticación | JWT (`jose`) y contraseñas con argon2 (ADR-003) | `src/dominio/autenticacion.ts` |
| Autorización por rol y por recurso | Tabla de [Roles y permisos](#roles-y-permisos). Un recurso ajeno da 404, igual que uno que no existe | `src/dominio/autorizacion.ts` |
| Validación de entrada | Cuerpo, parámetros de ruta y consulta con zod; un campo no declarado se rechaza con 400 | `src/infra/http/esquemas.ts` y `validacion.ts` |
| Límite de tasa | Login, registro y los POST de viajes, con 429 y encabezados informativos | `src/infra/http/seguridad.ts` |
| Encabezados de seguridad | `helmet` | `src/infra/http/seguridad.ts` |
| CORS | Solo los orígenes de `CORS_ORIGENES`, nunca `*` | `src/infra/http/seguridad.ts` |
| Dependencias | `npm audit`, ver [Dependencias](#dependencias-y-npm-audit) | |

### Validación de entrada

- **Cuerpo:** objetos estrictos de zod. Un campo de más (`"rol": "admin"`) se rechaza con 400 en vez de ignorarse. Un cuerpo que no es JSON, o que no es un objeto, también.
- **Parámetros de ruta:** el `:id` tiene que ser un UUID (`idDeRuta`). Un id mal formado se rechaza con 400 antes de llegar a la base.
- **Consulta (`?clave=valor`):** casi ninguna ruta declara parámetros de consulta, así que cualquiera que llegue se rechaza con 400. La única que declara uno es `/pruebas/lento?ms=`, y también rechaza los demás.
- **Encabezados:** `Authorization` (formato `Bearer <token>`), `Idempotency-Key` (ver [Idempotencia](#idempotencia)) y `X-Request-Id` (se descarta si no es seguro) se validan donde se usan.

**Prototype pollution.** Un cuerpo con `"__proto__"` o `"constructor": {"prototype": ...}` se rechaza con 400 por la misma razón que cualquier otra clave no declarada: los esquemas son estrictos, y lo que sigue usa el objeto que devuelve el esquema, nunca `req.body`. No hay una lista negra de nombres. `tests/seguridad/prototype-pollution.test.ts` lo prueba en cada ruta con cuerpo, en cada posición (arriba de todo, en un objeto anidado y dentro de una lista) y en la consulta (`?__proto__[rol]=admin`). Después de cada caso comprueba que `Object.prototype` no cambió.

**Inyección SQL.** Ningún dato del pedido entra al texto de una consulta: todos van como parámetros (`$1`, `$2`...). Lo único que se arma con `${...}` en los repositorios son constantes (columnas y números de parámetro). `tests/integracion/inyeccion-sql.test.ts` prueba, contra PostgreSQL, las cargas típicas en el login, en la búsqueda de cercanos, en los ids y en el texto que se guarda. Las cargas son siempre verdadera, comentario, sentencia apilada, `UNION` y demora con `pg_sleep`. Las respuestas son las mismas que con un dato cualquiera, el texto se guarda tal cual, no hay demora y la base queda igual. Si la búsqueda por email armara el SQL pegando el texto, 8 de esos tests fallan (probado a mano).

### Límite de tasa

Se cuenta por dirección IP, en tres niveles. Pasado el tope responde **429** con el formato de error de la API y los encabezados `RateLimit`, `RateLimit-Policy` y `Retry-After` (segundos a esperar).

| Nivel | Rutas | Por defecto |
|---|---|---|
| Autenticación | `POST /auth/login` y `POST /auth/registro` | 10 cada 15 minutos |
| Costosos | todos los `POST` de `/viajes` | 30 por minuto |
| General | todas las rutas | 300 por minuto |

- Los pedidos rechazados también cuentan, y un login bloqueado lo sigue estando aunque se acierte la contraseña: es lo que frena la fuerza bruta.
- **Detrás de un proxy** (Nginx, #42) hay que poner `PROXIES_DE_CONFIANZA=1`. Si no, el servidor ve la IP del proxy y cuenta a todos los usuarios como uno. Con `0` (por defecto) se ignora `X-Forwarded-For`, así que un atacante no puede evadir el límite falsificándolo (hay un test).
- **Limitación:** el contador está en la memoria del proceso. Con varias instancias del servidor cada una cuenta por su lado; para compartirlo haría falta un almacén externo (por ejemplo Redis).
- **Pruebas de carga:** el simulador de choferes (#23) manda cientos de pedidos por segundo desde una sola IP y el límite general lo bloquearía. Para medir, arrancar el servidor con `LIMITE_GENERAL_MAX` alto.

### Encabezados y CORS

`helmet` agrega los encabezados de seguridad (`Content-Security-Policy`, `Strict-Transport-Security`, `X-Content-Type-Options`, `X-Frame-Options`...) y saca `X-Powered-By`. La **CSP de la API** es `default-src 'none'`: solo devuelve JSON, así que el navegador no carga ni ejecuta nada desde sus respuestas, y no se puede mostrar en un iframe (`frame-ancestors 'none'`). La **CSP de la página web** está en `web/vite.config.ts`: solo scripts, estilos e imágenes del propio origen, y `fetch` solo a `/api`; un `<script>` o un `onerror=` inyectado no se ejecuta. Al construir (`npm run build`) queda como `<meta>` en el `index.html`; en desarrollo se relaja lo mínimo que necesita Vite para la recarga en caliente. CORS solo acepta los orígenes de `CORS_ORIGENES` (cada uno con la forma `http://localhost:5173`, sin barra final; un `*` hace fallar el arranque). Sin esa variable, ninguna página de otro origen puede usar la API desde un navegador; curl, k6 y las llamadas de servidor a servidor no pasan por CORS. No se permiten cookies: la sesión va en `Authorization`.

### Dependencias y npm audit

- **Producción:** `npm audit --omit=dev` da **0 vulnerabilidades**.
- **Desarrollo:** quedan 11 avisos de severidad alta que tienen **una sola causa**: `picomatch` hasta la 4.0.7 (ReDoS con patrones `extglob` repetidos, GHSA-fc5q-39xc-vjpf). La 4.0.7 es la última versión publicada, así que todavía no existe una corregida. Llega solo a través de herramientas de desarrollo (`vitest`, `vite`, `tinyglobby` y `typescript-eslint`).
- **Por qué no aplica al proyecto:** la falla se explota pasándole a `picomatch` un patrón de búsqueda de archivos malicioso. Esas herramientas solo usan patrones escritos en nuestra propia configuración (`tests/**/*.test.ts`, `.`), nunca texto que venga de un cliente. No se instalan en producción (`npm ci --omit=dev`) y la API no importa `picomatch`.
- **Qué se hace:** revisar `npm audit` otra vez antes de la entrega y actualizar apenas haya una versión corregida. Los avisos moderados de `minimatch` se resolvieron actualizando `eslint` y `typescript-eslint`.

## Tarifa

La tarifa se calcula siempre en el servidor, con una sola función (`calcularTarifa` en `src/dominio/tarifa.ts`):

```
tarifa = base + (km x precio por km) + (minutos x precio por minuto)      nunca menos que la mínima
```

Todo va en **centavos enteros** (con decimales se acumulan errores de redondeo) y los precios son configurables (ver Configuración). Por defecto: base $800, $350 por km, $80 por minuto, mínimo $1.500 y máximo 100 km.

- **Estimación previa:** `POST /viajes/estimar` y `POST /viajes` calculan la tarifa con la distancia y el tiempo estimados (hoy, en línea recta a 25 km/h). El viaje guarda la distancia, el tiempo y la tarifa estimados.
- **Cálculo final (#27):** al finalizar, la misma función con la distancia y el tiempo reales:
  - **Tiempo real:** desde que el viaje pasó a `en_curso` hasta que el chofer lo finaliza (sale del historial).
  - **Distancia real:** el largo de la línea que forman las ubicaciones que mandó el chofer en ese tramo (PostGIS: `ST_Length(ST_MakeLine(...))`). Si mandó menos de dos, se usa la distancia estimada.
  - La distancia máxima no se aplica: sirve para no aceptar un pedido, pero un viaje que ya se hizo se cobra.
  - La respuesta trae `tarifaFinal.diferencia` con los centavos, metros y segundos de diferencia y una `explicacion`, por ejemplo: *"Costó $350,00 más que la estimación: el recorrido fue 1,0 km más largo."*
- **Casos borde:** distancia cero en la función da la tarifa mínima, pero pedir un viaje del mismo punto al mismo punto se rechaza (400 `viaje_sin_distancia`). Un viaje de más de la distancia máxima se rechaza (400 `viaje_demasiado_largo`).

Ejemplo (3,6 km y 8 min 35 s): 80.000 + 3.578 x 35 + 515 x 8.000 / 60 = 273.897 centavos, es decir $2.738,97.

## Cobro

Al finalizar el viaje se le cobra al pasajero la tarifa final y se le liquida al chofer el 80% (la plataforma se queda el 20%). Son pasos en sistemas distintos (nuestra base y el proveedor de pagos), así que van como una **saga**: cada paso deja un evento en la outbox que dispara el siguiente. Por qué así: [ADR-010](docs/adr/0010-saga-del-cobro.md).

```
ViajeFinalizado ─► cobrar ─┬─► CobroAprobado ─► liquidar al chofer + avisos
                           └─► CobroRechazado ─► compensación
```

| Qué pasa | Qué hace el sistema |
|---|---|
| El proveedor aprueba | Se guarda el cobro, se liquida al chofer y se les avisa a los dos |
| El proveedor no contesta | El evento queda pendiente y se reintenta con la **misma clave idempotente**: el proveedor no cobra dos veces |
| El proveedor cobró pero la respuesta se perdió | El reintento con la misma clave recibe el mismo resultado sin cobrar de nuevo |
| El proveedor rechaza | **Compensación:** no se liquida al chofer, se avisa al pasajero y no puede pedir otro viaje (409 `pago_pendiente`) hasta pagar con `POST /viajes/:id/pagar` |
| El evento llega dos veces | Un viaje tiene como mucho un cobro y una liquidación (clave primaria `viaje_id`) |

`GET /viajes/:id` muestra `cobro: { estado, montoCentavos }`. El motivo del rechazo le llega solo al pasajero, en su aviso.

## Calificaciones

Variante F (#25): al terminar el viaje, el pasajero califica al chofer y el chofer al pasajero, con un puntaje entero de 1 a 5 (`POST /viajes/:id/calificacion`).

| Regla | Cómo se cumple | Si no se cumple |
|---|---|---|
| Solo quien viajó | `prepararCalificacion` (`src/dominio/calificacion.ts`) mira si es el pasajero o el chofer del viaje | 404, igual que un viaje que no existe |
| Solo un viaje que se hizo | El viaje tiene que estar `finalizado` | 409 `viaje_no_calificable` |
| Dentro de la ventana | Hasta `CALIFICACION_VENTANA_HORAS` después de finalizar | 409 `fuera_de_ventana` |
| Una por viaje y por parte | Restricción `UNIQUE (viaje_id, parte)` en la tabla `calificaciones` | 409 `calificacion_duplicada` |

**El doble click.** Si el usuario toca el botón dos veces, llegan dos pedidos iguales a la vez. Leer "¿ya calificó?" y después insertar dejaría pasar a los dos (la misma ventana que en la aceptación, ADR-004). Por eso no se lee antes: se intenta el `INSERT` y la base decide. El segundo `INSERT` espera en el índice de la restricción UNIQUE a que el primero termine, y cuando el primero confirma, falla con el código 23505. Ese error se traduce a `CalificacionDuplicada` y a un 409. Lo prueba el contrato `tests/contratos/calificacion-repositorio.ts` con 2 y con 10 envíos simultáneos contra PostgreSQL.

La respuesta no trae los ids de quién califica ni de quién es calificado. La calificación, la suma a su promedio y su evento `CalificacionRegistrada` se guardan en la misma transacción.

### Promedio y orden de las ofertas

Variante F (#26). Por qué así y qué otras opciones se consideraron: [ADR-009](docs/adr/0009-promedio-y-orden-de-ofertas.md).

**El promedio.** La tabla `promedios_calificacion` guarda, por usuario, cuántas calificaciones recibió y cuánto suman. Al calificar, en la misma transacción, se hace `cantidad + 1, suma + puntaje` directo en la base (`INSERT ... ON CONFLICT DO UPDATE`). No se lee el promedio para volver a escribirlo: dos calificaciones al mismo chofer a la vez leerían el mismo valor y una pisaría a la otra. Con la suma en la base, la segunda espera el lock de la fila y suma sobre lo que dejó la primera. Una calificación duplicada falla antes y no suma.

**La regla del orden** (`ordenarCandidatos` en `src/dominio/promedio.ts`). Entre los choferes que pueden tomar el viaje:

1. Primero la **franja de distancia** de 500 m: los que están a menos de 500 m, después los de 500 a 1000 m, y así. Un chofer muy bien calificado no le gana a uno que está varias cuadras más cerca.
2. Dentro de la franja, el de mejor **promedio ponderado**: `(suma + 4·5) / (cantidad + 5)`, como si cada chofer arrancara con 5 calificaciones de 4. Un chofer nuevo queda en 4,0; un solo 5 no lo pone primero y un solo 1 no lo hunde.
3. A igual promedio, el más cercano; a igual distancia, por id.

Se ordenan los 50 candidatos más cercanos y recién después se corta en `limite`. Es la lista que van a recorrer las ofertas (#20).

### Anonimato

Nadie puede saber quién puso cada calificación:

- No hay ninguna ruta para leer calificaciones.
- La respuesta al calificar no trae ids, y `CalificacionRegistrada` no sale por el seguimiento en tiempo real ni genera avisos.
- **El chofer y el pasajero no ven su promedio.** Si lo vieran, comparándolo antes y después de un viaje sabrían qué puntaje les puso la otra parte. Lo que pueden consultar (el viaje, su perfil, su usuario) es idéntico antes y después de que los califiquen.
- El promedio solo lo ve el personal, en `GET /choferes/cercanos`, con la cantidad de calificaciones y nada sobre quién las puso.

Lo prueba `tests/http/promedio.test.ts`. La carrera del promedio la prueba el contrato `tests/contratos/calificacion-repositorio.ts` contra PostgreSQL: diez calificaciones al mismo chofer a la vez, cada una enviada dos veces, cuentan diez.

## Eventos

Cuando a un viaje le pasa algo, se publica un evento para que otras partes reaccionen sin que el caso de uso las conozca (#41). Se usa el patrón **outbox**: el evento se guarda en la tabla `eventos_outbox` en la misma transacción que el cambio, así nunca hay un evento de un cambio que se deshizo ni un cambio sin su evento. Por qué así y no con `LISTEN/NOTIFY` o un broker: [ADR-007](docs/adr/0007-eventos-con-outbox.md).

| Evento | Cuándo | Quién reacciona hoy |
|---|---|---|
| `ViajeSolicitado` | Un pasajero pide un viaje | Nadie todavía (ofertas, #20) |
| `ViajeAsignado` | Un chofer acepta | Aviso al pasajero (`viaje-aceptado`) y seguimiento en tiempo real |
| `ChoferEnCamino` | El chofer sale a buscar al pasajero | Seguimiento en tiempo real |
| `ViajeIniciado` | El pasajero subió | Seguimiento en tiempo real |
| `ViajeCancelado` | Alguien cancela | Aviso a la otra parte (`viaje-cancelado`, con el motivo) |
| `ViajeFinalizado` | El chofer termina el viaje | Aviso al pasajero (`viaje-finalizado`), cobro (saga, ADR-010) y seguimiento |
| `CobroAprobado` | El proveedor aprobó el cobro (o el pasajero pagó) | Liquidación al chofer y avisos (`pago-aprobado`, `viaje-liquidado`) |
| `CobroRechazado` | El proveedor rechazó el cobro | Aviso al pasajero (`pago-rechazado`) |
| `CalificacionRegistrada` | Alguien califica un viaje (#25) | Nadie. El promedio (#26) se suma en la misma transacción, no por el evento (ADR-009) |

- Un proceso del servidor (`DespachadorOutbox`) mira la tabla cada medio segundo y entrega los pendientes. Con varias instancias del servidor no se pisan (`FOR UPDATE SKIP LOCKED`).
- Si un consumidor falla, el evento se reintenta en la próxima pasada. Después de 5 fallas se descarta y queda guardado con el error (`descartado_en`, `ultimo_error`).
- La entrega es **al menos una vez**: un evento puede llegar dos veces. Cada consumidor se envuelve con `idempotente(nombre, ...)`, que anota en `eventos_procesados` qué evento ya procesó y no repite el efecto.
- Para agregar un consumidor: escribir un `Manejador` en `src/dominio/suscriptores.ts` y suscribirlo en `armarEventos` (`src/composicion.ts`) con un nombre propio.

## Idempotencia

Las redes fallan: si el pasajero toca "pedir viaje" y no le llega la respuesta, reintenta, y el servidor no puede crear dos viajes por eso. Las operaciones que crean algo exigen el encabezado `Idempotency-Key`, con un valor único por intención (un UUID sirve). La exige `POST /viajes`. En aceptar, en camino, iniciar, finalizar y calificar es **opcional**: si viene, un reintento recibe la misma respuesta; si no, la ruta funciona como siempre. Es el mismo mecanismo en todas (`idempotente()` en `src/infra/http/idempotencia.ts`).

```bash
curl -X POST localhost:3000/viajes -H 'Content-Type: application/json' -H 'Authorization: Bearer <token>' \
  -H 'Idempotency-Key: 6b0d3f1e-8a52-4c1b-9d7e-2f4a1c9e0b33' \
  -d '{"origen":{"lat":-27.4514,"lng":-58.9867},"destino":{"lat":-27.4664,"lng":-58.985}}'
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

## Frontend

Una aplicación web mínima en `web/` (#43), con **React, Vite y Tailwind**. Tiene tres pantallas, según el rol con el que se inicia sesión:

| Rol | Qué puede hacer |
|---|---|
| Pasajero | Elegir origen y destino y ver el precio estimado, pedir el viaje, seguirlo en vivo, ver la tarifa final con la diferencia explicada, calificar, pagar si el cobro se rechazó y ver su historial |
| Chofer | Ponerse disponible, ver los viajes que esperan chofer, aceptar y llevar el viaje. Mientras lo lleva, la pantalla manda la ubicación cada 2 s simulando el recorrido |
| Operador | Ver el panel de viajes en curso y cancelarlos con motivo |

```bash
# con la API corriendo (npm run dev) y la base con el seed:
cd web
npm install
npm run dev        # http://localhost:5173
```

Vite pasa al servidor todo lo que va a `/api` (puerto 3000), así el navegador ve un solo origen y no hace falta CORS. Para la demo conviene abrir dos ventanas: una como `pasajero@yendo.test` y otra como `chofer@yendo.test` (contraseña `yendo1234`).

**Sin conexión** (ver [Cortes de red](#cortes-de-red)):

- Si se corta internet, arriba aparece "Sin conexión, reintentando…".
- Los pedidos se reintentan con espera creciente (1, 2, 4 y 8 s) y **la misma Idempotency-Key**, así un reintento nunca crea dos viajes ni cobra dos veces (`web/src/api.ts`).
- El seguimiento se reconecta solo con `Last-Event-ID` (`web/src/seguimiento.ts`). Se lee con `fetch` y no con `EventSource`, porque `EventSource` no deja mandar el token.
- La casilla **"Simular sin señal"** del chofer guarda las ubicaciones en una cola y, al destildarla, las manda juntas con `POST /choferes/:id/ubicaciones`. Sirve para mostrar en la demo que la distancia de la tarifa final no se pierde.

## Tiempo real

`GET /viajes/:id/seguimiento` mantiene la respuesta abierta y va mandando lo que le pasa al viaje, con **Server-Sent Events** (#21). Por qué SSE y no WebSockets: [ADR-013](docs/adr/0013-tiempo-real-con-sse.md).

```bash
# -N: que curl muestre cada mensaje apenas llega
curl -N localhost:3000/viajes/<id>/seguimiento -H 'Authorization: Bearer <token del pasajero>'
```

```
retry: 3000

event: viaje
data: {"id":"...","estado":"solicitado",...}         <- primero, el viaje completo

id: 3f2a...
event: estado
data: {"tipo":"ViajeAsignado","estado":"asignado","choferId":"...",...}

event: ubicacion
data: {"lat":-27.4520,"lng":-58.9860,"registradaEn":"..."}

: latido                                               <- cada 15 s, para que no se corte
```

| Qué | Cómo |
|---|---|
| Cambios de estado | Salen de la outbox (ADR-007), unos 500 ms después del cambio. Cada uno con su `id` |
| Ubicación del chofer | Cada vez que la manda, solo a los que siguen un viaje de ese chofer. Sin `id` |
| Reconexión | El navegador se reconecta solo a los 3 s y manda `Last-Event-ID`. El servidor le manda el viaje y los eventos que vinieron después de ese id. Ninguno se repite |
| Fin | Cuando el viaje termina (finalizado o cancelado), manda el final y cierra |
| Límite | 5 conexiones abiertas por usuario (429 `demasiadas_conexiones`) |
| Apagado | Al apagar el servidor se cierran todas, y los clientes se reconectan |

La calificación (`CalificacionRegistrada`) nunca sale por acá, porque es anónima.

## Cortes de red

La aplicación tiene que seguir funcionando si a un pasajero o a un chofer se le corta internet. Lo que hace el servidor:

| Problema | Qué pasa |
|---|---|
| El pasajero pide un viaje, no ve la respuesta y reintenta | Con la misma `Idempotency-Key`, recibe el mismo viaje: no se crea otro |
| El chofer acepta, no ve la respuesta y reintenta | Sin clave recibiría 409 "ya no se puede aceptar", aunque el viaje sea suyo. Con la misma clave recibe el mismo 200 |
| Lo mismo al avanzar, finalizar o calificar | Con la clave, el reintento responde lo mismo y no repite el cambio. Sin clave, el estado del viaje igual lo frena (409) |
| El chofer pasa por un túnel y no puede mandar su ubicación | El teléfono las guarda y al volver manda todas juntas con `POST /choferes/:id/ubicaciones`, cada una con su hora. Cuentan para la distancia de la tarifa final |
| El teléfono reenvía el mismo lote | Quedan puntos repetidos en el historial, pero de un punto a sí mismo hay 0 metros: la distancia no cambia |
| El reloj del teléfono está adelantado | La hora "del futuro" se cambia por la del servidor, así el chofer no aparece en las búsquedas más tiempo del debido |
| Ubicaciones muy viejas | Las de hace más de 15 minutos se descartan. La respuesta dice cuántas se guardaron y cuántas no |
| Se cae la base | `/ready` responde 503 y el servidor se recupera solo cuando vuelve (ver Base de datos) |

El seguimiento en tiempo real se reconecta solo y recupera lo que se perdió (ver [Tiempo real](#tiempo-real)). Falta que el frontend reintente con espera creciente y la misma clave (#43).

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
| `CORS_ORIGENES` | No (ninguno) | Páginas web que pueden llamar a la API desde un navegador, separadas por comas: `http://localhost:5173,https://yendo.example.com` |
| `LIMITE_AUTENTICACION_MAX` | No (10) | Pedidos de login y registro por IP cada 15 minutos |
| `LIMITE_COSTOSOS_MAX` | No (30) | POST de `/viajes` por IP por minuto |
| `LIMITE_GENERAL_MAX` | No (300) | Pedidos a cualquier ruta por IP por minuto |
| `PROXIES_DE_CONFIANZA` | No (0) | Cuántos proxies (Nginx, un balanceador) hay delante del servidor |
| `TARIFA_BASE_CENTAVOS`, `TARIFA_POR_KM_CENTAVOS`, `TARIFA_POR_MINUTO_CENTAVOS`, `TARIFA_MINIMA_CENTAVOS` | No | Precios de la tarifa, en centavos (ver [Tarifa](#tarifa)) |
| `DISTANCIA_MAXIMA_KM` | No (100) | Un viaje más largo se rechaza |
| `CALIFICACION_VENTANA_HORAS` | No (24) | Cuántas horas después de finalizar el viaje se puede calificar |
| `BUSQUEDA_CERCANOS` | No (indice) | `indice` (PostGIS, ADR-006) o `ingenua` (trae todos y calcula en JavaScript). La ingenua existe solo para comparar (#23) |
| `LOG_LEVEL` | No (info) | Cuánto detalle se escribe en los logs: `fatal`, `error`, `warn`, `info`, `debug`, `trace` o `silent` |
| `RUTAS_DE_PRUEBA` | No (false) | Activa `/pruebas/lento` y `/pruebas/error`, solo para las demos. Dejar en `false` en producción |

## Apagado ordenado

Ante `SIGTERM` (lo manda Docker) o Ctrl+C, el servidor deja de aceptar conexiones, `/ready` pasa a 503, termina los pedidos en curso, frena el despachador de eventos (esperando la pasada en curso), cierra la base y sale con código 0. Si pasado `PLAZO_APAGADO_MS` todavía quedan pedidos, sale igual con código 1.

Para verlo: arrancar con `RUTAS_DE_PRUEBA=true`, pedir `curl localhost:3000/pruebas/lento?ms=8000` y, mientras espera, apretar Ctrl+C en el servidor. La respuesta llega igual antes de que el proceso termine.

## Base de datos

- Las migraciones son archivos SQL en `db/migraciones/`, numerados (`0001_...sql`, `0002_...sql`). `npm run setup` aplica, en orden, los que todavía no corrieron y los registra en la tabla `migraciones`.
- Una migración ya integrada a `main` no se edita: si hay que cambiar algo, se agrega una nueva.
- Los tests de integración usan una base aparte, `yendo_test`, que el contenedor crea la primera vez que arranca.

Para borrar todos los datos y empezar de cero:

```bash
docker compose down -v
docker compose up -d --wait
npm run setup
```

## Tests

Hay tres niveles, y `npm test` corre los tres (necesita la base: `docker compose up -d --wait`):

| Nivel | Qué prueba | Dónde | Solo ese nivel |
|---|---|---|---|
| **unitarias** | El dominio (reglas, estados, tarifa, promedio, saga) y los adaptadores sueltos. Sin HTTP ni base. | `tests/dominio`, `tests/adaptadores` y los de la raíz | `npx vitest run --project unitarias` |
| **api** | La app de Express entera por HTTP, con los adaptadores en memoria: rutas, validación, permisos, errores y seguridad. | `tests/http`, `tests/seguridad` | `npx vitest run --project api` |
| **integracion** | Contra PostgreSQL: cada repositorio (los mismos contratos que en memoria), la concurrencia, y los flujos completos por HTTP con la misma composición que el servidor. | `tests/integracion` | `npm run test:integracion` |

`npm run test:rapido` corre unitarias y api, sin base. La integración corre después de los otros dos niveles y de a un archivo por vez, porque todos usan la misma base.

Los flujos de punta a punta (#30) están en `tests/integracion/flujos.test.ts`: el ciclo completo de un viaje (registro, habilitación, pedido, aceptación, recorrido, cobro, liquidación, calificaciones e historial), las cancelaciones, el cobro rechazado, el reintento idempotente y que los datos sobrevivan a reiniciar el servidor. Cada test arranca con la base vacía (`vaciarBase` en `tests/ayudantes/base.ts`, que vacía todas las tablas salvo la de migraciones).

Los tests concurrentes del problema central (#17) están en `tests/integracion/concurrencia.test.ts`. Que la búsqueda de cercanos use el índice espacial con miles de choferes lo prueba `tests/integracion/ubicaciones-indice.test.ts`. Los de eventos, con varios despachadores a la vez y entregas duplicadas, están en `tests/integracion/eventos.test.ts`.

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
| chofer (habilitado) | chofer@yendo.test |
| chofer (pendiente de habilitación) | chofer.pendiente@yendo.test |
| operador | operador@yendo.test |
| admin | admin@yendo.test |

## Roles y permisos

| Rol | Cómo se crea | Qué puede hacer |
|---|---|---|
| **pasajero** | Se registra solo (`POST /auth/registro`) | Ver sus propios datos. Pedir y seguir sus viajes (#15). |
| **chofer** | Se registra solo, con su vehículo. Queda pendiente hasta que un admin lo habilita | Ver sus propios datos y su vehículo. Una vez habilitado, aceptar viajes (#16). |
| **operador** | Seed (no se puede registrar por la API) | Ver los datos de cualquier usuario, chofer y viaje. Cancelar viajes con motivo (#14). |
| **admin** | Seed (no se puede registrar por la API) | Todo lo del operador, más listar los choferes pendientes y habilitarlos. |

Si alguien pide un recurso que no es suyo (por ejemplo, `/usuarios/<id de otro>`), la respuesta es **404**, igual que si no existiera. Si la operación entera no es para su rol (por ejemplo, un pasajero que intenta habilitar choferes), la respuesta es **403**. Las reglas están en `src/dominio/autorizacion.ts` y la decisión, en el [ADR-003](docs/adr/0003-autenticacion-y-autorizacion.md).

## API

Todas las rutas, salvo registro y login, piden `Authorization: Bearer <token>`.

| Método | Ruta | Quién | Qué hace |
|---|---|---|---|
| POST | `/auth/registro` | Cualquiera | Alta de pasajero o chofer (con `vehiculo`) |
| POST | `/auth/login` | Cualquiera | Devuelve `token`, `expiraEn` y el usuario |
| GET | `/usuarios/yo` | Autenticado | Los datos del usuario del token |
| GET | `/usuarios/:id` | El mismo usuario, operador, admin | Datos de un usuario |
| GET | `/choferes/:id` | El mismo chofer, operador, admin | Datos del chofer y su vehículo |
| GET | `/choferes/pendientes` | admin | Choferes que esperan habilitación |
| POST | `/choferes/:id/habilitar` | admin | Habilita a un chofer |

Ejemplo:

```bash
curl -X POST localhost:3000/auth/login -H 'Content-Type: application/json' \
  -d '{"email":"admin@yendo.test","contrasena":"yendo1234"}'
curl localhost:3000/choferes/pendientes -H 'Authorization: Bearer <token>'
```

`JWT_SECRETO` en `.env` tiene que ser un valor propio de al menos 32 caracteres: el de `.env.example` es solo un ejemplo.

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

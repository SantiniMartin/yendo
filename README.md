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
| chofer | chofer@yendo.test |
| operador | operador@yendo.test |
| admin | admin@yendo.test |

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

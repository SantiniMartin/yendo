# Entorno de ataque (#32)

Cómo se publica y se opera el sistema congelado que ataca el grupo 5 (enunciado 8 y 10.4, control 4). Es un documento interno: al grupo atacante se le entrega [guia-grupo-atacante.md](guia-grupo-atacante.md), con los datos completos.

## Qué se publica

| | |
|---|---|
| **Qué** | La API, compilada y con `NODE_ENV=production`, y PostgreSQL + PostGIS. |
| **Dónde** | Una máquina con Docker, accesible para el grupo 5 durante la semana de ataque (1.4 y 11.4: no hace falta nube). |
| **Puerto** | Solo la API, en `PUERTO_ATAQUE` (por defecto 8080). La base no tiene puerto publicado. |
| **Datos** | Base propia (volumen `yendo-ataque_datos`), separada de la de desarrollo. Arranca vacía, salvo los usuarios de [scripts/seed-ataque.ts](../scripts/seed-ataque.ts). |
| **Secretos** | En `.env.ataque`, que no se sube al repo. Distintos de los de desarrollo. |

### Configuración

| Variable | Valor | Por qué |
|---|---|---|
| `RUTAS_DE_PRUEBA` | `false` | `/pruebas/*` provoca errores y demoras a propósito. |
| `CORS_ORIGENES` | vacío | El frontend todavía no se publica (llega con Nginx en #42). |
| `PROXIES_DE_CONFIANZA` | `0` | Se conectan directo al contenedor. Con Nginx (#42) o un túnel delante pasa a `1`. |
| `LIMITE_*` | 10 / 30 / 300 | Los mismos de `.env.example`: el límite de tasa es parte de lo que se defiende. |
| `JWT_SECRETO` | aleatorio, 48 bytes | Si fuera el de desarrollo, cualquiera con el repo podría firmar tokens. |
| `LOG_LEVEL` | `info` | Queda registro de cada pedido con su `requestId`, para reconstruir los ataques en el informe. |

El contenedor de la API corre como el usuario `node`, con el disco de solo lectura, sin capabilities y con `no-new-privileges`.

### Usuarios

Todos con `CONTRASENA_ATACANTE`, salvo el admin:

| Email | Rol | Para qué |
|---|---|---|
| `pasajero1@ataque.yendo.test` | pasajero | Dos del mismo rol: probar leer o tocar el viaje del otro. |
| `pasajero2@ataque.yendo.test` | pasajero | |
| `chofer1@ataque.yendo.test` | chofer (habilitado) | Dos del mismo rol: probar mover o aceptar en nombre del otro. |
| `chofer2@ataque.yendo.test` | chofer (habilitado) | |
| `chofer.pendiente@ataque.yendo.test` | chofer (sin habilitar) | Habilitarlo sin ser admin es un ataque concreto. |
| `operador@ataque.yendo.test` | operador | Personal sin ser admin. |
| `admin@ataque.yendo.test` | admin | **No se entrega**: es el objetivo de la escalada de privilegios. Tiene su propia contraseña (`CONTRASENA_ADMIN`). |

## Levantarlo

Con Docker andando:

```bash
npm run ataque:secretos    # una sola vez: crea .env.ataque con secretos aleatorios
npm run ataque:levantar    # copia, instala, compila, migra, carga usuarios y arranca
npm run ataque:verificar   # 17 controles desde afuera; tiene que decir "Todo en orden."
```

`ataque:levantar` vuelve cuando la API responde `/ready`. La primera vez tarda un par de minutos (baja las imágenes e instala dependencias).

`ataque:verificar` revisa que `/health` y `/ready` respondan, que las rutas de prueba estén apagadas, los encabezados de seguridad, CORS, que una ruta inexistente no muestre detalles internos, que entren los seis usuarios entregados con su rol, y que el admin no entre con la contraseña del grupo atacante. Hace 7 logins: correrlo dos veces en menos de 15 minutos desde la misma IP da 429 en los logins (es el límite funcionando).

Desde otra máquina: `npm run ataque:verificar -- http://<ip>:8080`.

## Hacerlo accesible

- **Red del laboratorio o una LAN:** el puerto ya escucha en todas las interfaces. Hay que pasar la IP de la máquina (`ipconfig`) y abrir el puerto en el firewall de Windows (como administrador):
  ```powershell
  New-NetFirewallRule -DisplayName "yendo ataque" -Direction Inbound -Protocol TCP -LocalPort 8080 -Action Allow
  ```
- **Por internet, sin abrir puertos:** un túnel (por ejemplo `cloudflared tunnel --url http://localhost:8080`) da una URL https pública. En ese caso todos los pedidos llegan desde el túnel: hay que poner `PROXIES_DE_CONFIANZA: 1` en [docker-compose.ataque.yml](../docker-compose.ataque.yml), o el límite de tasa trata a todos los atacantes como una sola IP.
- La máquina tiene que quedar prendida, sin suspenderse, toda la semana: si el sistema no está disponible, perdemos los puntos de defensor (8.6).

## Durante la semana de ataque

- **No se cambia el código.** El entorno corre lo que había en el tag `congelamiento`. Si hay que arreglar algo grave para que siga andando, se documenta en el informe.
- **Logs:** `npm run ataque:logs`. Cada pedido tiene su `requestId` (también va en el encabezado `X-Request-Id`), que sirve para cruzar lo que reporte el grupo 5 con lo que vio el servidor.
- **Si se cae el proceso**, Docker lo reinicia solo (`restart: unless-stopped`), también al reiniciar la máquina si Docker Desktop arranca con Windows.
- **Si rompen los datos** (8.3.6 dice que tienen que avisar): `npm run ataque:reiniciar` borra la base y la vuelve a crear con los mismos usuarios y contraseñas. Correr `npm run ataque:levantar` sin bajar nada también vuelve a poner las contraseñas y los roles originales de los usuarios del ataque, sin borrar el resto.
- **Copia de los datos** antes de reiniciar, para el informe:
  ```bash
  docker compose --env-file .env.ataque -f docker-compose.ataque.yml exec db pg_dump -U yendo -Fc -f /tmp/ataque.dump yendo
  docker compose --env-file .env.ataque -f docker-compose.ataque.yml cp db:/tmp/ataque.dump ./ataque.dump
  ```

## Congelar

1. Mergear en `main` lo que entra: #66 (historial y panel), #31 (documentación de la API) y #42 (Dockerfile y Nginx), si llegan.
2. Crear el tag sobre ese commit y publicarlo:
   ```bash
   git checkout main && git pull
   git tag -a congelamiento -m "Entorno congelado para el ataque cruzado (#32)"
   git push origin congelamiento
   ```
3. En la máquina que publica: `git checkout congelamiento`, `npm run ataque:levantar` y `npm run ataque:verificar`, también desde otra máquina.
4. Completar [guia-grupo-atacante.md](guia-grupo-atacante.md) con la URL, la contraseña, las fechas y el contacto, y entregarla al grupo 5 junto con la documentación de la API (#31), por el canal del curso. No se les pasa el repo: es caja negra (8.3.4).

## Cuando entre #42

`preparar` y `api` pasan a ser la imagen de la app, con Nginx delante como única entrada. En ese momento hay que poner `PROXIES_DE_CONFIANZA: 1`, publicar el puerto de Nginx en vez del de la API y, si se publica el frontend, poner su origen en `CORS_ORIGENES` (o dejarlo vacío si Nginx sirve los dos bajo el mismo origen). El resto (secretos, usuarios, verificación) no cambia.

# Pruebas de carga con k6

[k6](https://k6.io) simula muchas personas usando la API al mismo tiempo y mide cuánto tardan las respuestas. Corre en Docker: no hace falta instalarlo.

## k6 y Grafana no son lo mismo

| | k6 | Grafana (docs/observabilidad.md) |
|---|---|---|
| Qué hace | **Genera** tráfico | **Observa** lo que pasa adentro del servidor |
| Cuándo corre | Solo mientras dura la prueba | Todo el tiempo |
| Qué mide | Desde afuera: cuánto tardaron las respuestas que recibió | Desde adentro: lag del event loop, memoria, latencia por endpoint, logs |
| Pregunta que responde | "¿Cuánta carga aguanta?" | "¿Qué está pasando y por qué?" |

Es como una prueba de esfuerzo: k6 es la cinta que te hace correr y Grafana es el monitor cardíaco. Se usan juntos: **k6 genera la carga y miramos el tablero mientras tanto.**

El proyecto también tiene un simulador propio (`npm run simular`, docs/mediciones.md), pensado para las mediciones de la tarea pesada: crea cientos de choferes en la base. k6 es la herramienta estándar de la industria, con un escenario más simple y umbrales de aprobado o desaprobado.

## Qué simula

El script es [k6/carga.js](../k6/carga.js). Inicia sesión una vez con los usuarios del seed y después reparte la carga en tres roles:

| Rol | Proporción | Qué hace |
|---|---|---|
| Choferes | 50 % | `PUT /choferes/:id/ubicacion` cada 2 segundos, como la app real |
| Pasajeros | 40 % | `POST /viajes/estimar` y `GET /viajes/mios`, con pausas de 1 a 3 segundos |
| Operadores | 10 % | `GET /choferes/cercanos` y `GET /viajes/activos` cada 3 segundos |

Los usuarios simulados suben durante 20 segundos, se mantienen (1 minuto por defecto) y bajan en 10 segundos.

**La prueba pasa si** (umbrales):

- menos del 1 % de los pedidos falla;
- el 95 % tarda menos de 300 ms y el 99 % menos de 1 s;
- más del 99 % de los chequeos dan lo esperado (estado 200, la estimación trae tarifa…).

Si algún umbral no se cumple, k6 lo marca con ✗ y termina con error.

## Cómo correrla

### 1. El servidor, con los límites de tasa altos

Todos los pedidos de k6 salen de la misma IP. Con los límites normales (300 pedidos por minuto, 30 POST de viajes por minuto y 10 logins cada 15 minutos) casi todos terminarían en `429`, y estaríamos midiendo el límite de tasa, no el servidor. En PowerShell:

```powershell
$env:LIMITE_GENERAL_MAX=1000000; $env:LIMITE_COSTOSOS_MAX=1000000; $env:LIMITE_AUTENTICACION_MAX=1000; npm run dev
```

Las variables de la terminal ganan sobre las del `.env`. Valen solo en **esa** terminal: cuando termines, cerrala, así el servidor vuelve a arrancar con los límites normales.

Hacen falta la base levantada y los usuarios del seed (`npm run setup`).

### 2. La prueba

En otra terminal:

```powershell
npm run carga             # muestra el resumen en la terminal
npm run carga:grafana     # además manda los números de k6 a Grafana Cloud
```

`carga:grafana` usa la misma cuenta que Alloy (las variables `GRAFANA_CLOUD_*` del `.env`).

Para cambiar el tamaño de la prueba:

```powershell
$env:K6_USUARIOS=50; $env:K6_DURACION='3m'; npm run carga:grafana
```

| Variable | Por defecto | Qué es |
|---|---|---|
| `K6_USUARIOS` | `20` | Usuarios simultáneos en la meseta |
| `K6_DURACION` | `1m` | Cuánto dura la meseta |
| `K6_API_URL` | `http://host.docker.internal:3000` | A qué servidor le pega (el de `npm run dev`, visto desde Docker) |

## Cómo leer el resultado

Al final, k6 muestra un resumen como este:

```
  █ THRESHOLDS
    http_req_duration
    ✓ 'p(95)<300' p(95)=22.52ms
    ✓ 'p(99)<1000' p(99)=32.09ms
    http_req_failed
    ✓ 'rate<0.01' rate=0.00%

  █ TOTAL RESULTS
    ✓ estimación (200)
    ✓ ubicación guardada (200)
    ...
    http_req_duration...: avg=12.73ms med=11.86ms max=51.61ms p(95)=22.52ms
    http_reqs...........: 205    3.89/s
    vus.................: 1      min=1  max=10
```

- **THRESHOLDS:** ✓ si se cumplió cada umbral, ✗ si no.
- **http_req_duration:** cuánto tardaron los pedidos. Mirá el `p(95)`, no el promedio (`avg`).
- **http_reqs:** cuántos pedidos se hicieron en total y por segundo.
- **vus:** usuarios virtuales simultáneos.

## Verlo en Grafana

Con `npm run carga:grafana`, abrí el tablero **Yendo**. Si lo importaste antes de que existiera k6, volvé a importar `observabilidad/tablero-yendo.json` y elegí **Overwrite**.

- La fila **Prueba de carga (k6)** muestra los usuarios virtuales y la latencia p95 que vio k6, por tipo de pedido.
- Las filas de arriba muestran lo mismo **desde adentro** del servidor: pedidos por segundo, latencia por endpoint y lag del event loop.

Lo interesante es **compararlas**:

- **Cuando suben los usuarios de k6,** ¿sube la latencia o el lag del event loop? Si no, el servidor aguanta esa carga sin problema.
- **Si la latencia de k6 es mucho mayor que la medida adentro,** el tiempo se va fuera del código: en la red o esperando conexión.
- **Si aparecen 429 en "Pedidos por segundo, por estado",** el servidor arrancó con los límites normales.

Para encontrar el límite, subí `K6_USUARIOS` de a poco (20, 50, 100, 200…) hasta que algún umbral falle o el lag del event loop se dispare.

## Detalles

- **Cardinalidad:** igual que en el servidor (ADR-011), k6 no manda la URL de cada pedido como etiqueta, porque la búsqueda de cercanos lleva coordenadas al azar y cada una sería una serie nueva en Grafana Cloud. Los pedidos se agrupan por su `name` (`GET /choferes/cercanos`).
- **La salida a Grafana** (`experimental-prometheus-rw`) muestra un aviso de que se va a quitar en k6 v3. La versión está fija (`grafana/k6:2.4.0` en `docker-compose.yml`), así que no nos afecta.
- **No mide `POST /viajes`:** pedir viajes cambia el estado del pasajero del seed (un viaje activo, un cobro), y la prueba dejaría de poder repetirse. Para medir la asignación con viajes de verdad está el simulador (`npm run simular -- --viajes-por-segundo …`).

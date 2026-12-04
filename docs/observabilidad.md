# Observabilidad con Grafana Cloud

Cómo ver en vivo, en un tablero de Grafana, los pedidos por segundo, la latencia de cada endpoint, el lag del event loop y los logs del servidor (#45). La decisión y sus porqués están en el [ADR-011](adr/0011-observabilidad.md).

> **Todo esto es opcional.** Sin cuenta de Grafana, Yendo funciona exactamente igual: no hace falta para `npm test` ni para `npm run dev`.

## Cómo funciona, en un dibujo

```
  Tu máquina                                                        Internet
 ┌──────────────────────────────────────────────────────────┐
 │  npm run dev  (servidor Yendo)                           │
 │   ├─ API pública ............ :3000                      │
 │   ├─ GET /metrics (interno) . :9464 ◀──┐ cada 15 s       │
 │   └─ logs/yendo.log ◀── pino            │                │      ┌─────────────────┐
 │                          │              │                │      │  Grafana Cloud  │
 │  docker: Grafana Alloy ──┴── lee ───────┘ ── envía ──────────▶  │  Prometheus     │
 │          (perfil observabilidad)                         │      │  Loki           │
 │          http://localhost:12345                          │      │  Tablero Yendo  │
 └──────────────────────────────────────────────────────────┘      └─────────────────┘
```

- El **servidor** no sabe nada de Grafana: cuenta las métricas, las expone en un puerto interno y copia los logs a un archivo.
- **Alloy** es el "cartero": un contenedor que va a buscar esas dos cosas y las manda a tu cuenta.
- **Grafana Cloud** guarda los datos y muestra el tablero.

| Archivo | Qué hace |
|---|---|
| `src/infra/metricas.ts` | Crea el registro de métricas: el histograma de duración de pedidos y las métricas de Node (lag del event loop, memoria, CPU) |
| `src/infra/http/metricas.ts` | El middleware que mide cada pedido y la mini app de `GET /metrics` |
| `src/app.ts` | Monta el middleware |
| `src/servidor.ts` | Abre el puerto interno de métricas (`METRICAS_PUERTO`) |
| `src/infra/registro.ts` | Copia los logs a `LOG_ARCHIVO` |
| `observabilidad/config.alloy` | Qué lee Alloy y a dónde lo manda |
| `observabilidad/tablero-yendo.json` | El tablero, para importar en Grafana |
| `docker-compose.yml` | El servicio `alloy` (perfil `observabilidad`) |

---

## Parte 1: crear la cuenta de Grafana Cloud (una sola vez, la hace una persona del grupo)

### 1.1 Registrarse

1. Entrá a <https://grafana.com> y tocá **Create free account** (o "Get started for free").
2. Registrate con GitHub, Google o un email. Conviene usar una cuenta que después puedas compartir con el grupo: una del grupo o la de quien vaya a administrarla.
3. No hace falta tarjeta de crédito: el plan **Free** alcanza de sobra para el TP. Sus topes actuales (series de métricas, volumen de logs, días de retención) están en <https://grafana.com/pricing/>.

Al empezar, la cuenta arranca con una prueba de 14 días del plan pago ("Your Grafana Cloud trial ends in 14 days"). No hay que hacer nada: al terminar pasa sola al plan Free.

### 1.2 El *stack*

Un *stack* es tu "instancia" de Grafana con su Prometheus y su Loki. **Grafana Cloud lo crea solo al registrarte** y te deja adentro, en la pantalla "Welcome to Grafana Cloud". Su nombre es lo que aparece en la barra de direcciones: `https://<nombre>.grafana.net`.

Si te ofrece un asistente ("Connect data", "Onboarding", "Get started"), podés cerrarlo: la conexión la hacemos con Alloy, que ya está configurado en el repo.

(Si alguna vez hace falta otro stack, se crea desde el portal: <https://grafana.com/orgs/> → tu organización → **Add Stack**. La región no se puede cambiar después: para Argentina conviene la de Brasil si aparece.)

### 1.3 Sacar los datos de conexión

Los datos de conexión no están dentro del stack (`<nombre>.grafana.net`) sino en el **portal de la cuenta**, que es otra página. Abrí <https://grafana.com/orgs/> en otra pestaña → tu organización → tu stack (**Details** o **Manage stack**). Ahí ves varias tarjetas: Grafana, Prometheus, Loki, Tempo…

**Prometheus (métricas):**

1. En la tarjeta **Prometheus**, tocá **Details** (o "Send Metrics").
2. Copiá:
   - **Remote Write Endpoint**: algo como `https://prometheus-prod-XX-prod-XX-XXXX-X.grafana.net/api/prom/push`. Va en `GRAFANA_CLOUD_PROMETHEUS_URL`.
   - **Username / Instance ID**: un número, como `1234567`. Va en `GRAFANA_CLOUD_PROMETHEUS_USUARIO`.

**Loki (logs):**

1. En la tarjeta **Loki**, tocá **Details** (o "Send Logs").
2. Copiá:
   - **URL**: algo como `https://logs-prod-XXX.grafana.net`. **Agregale al final `/loki/api/v1/push`** y va en `GRAFANA_CLOUD_LOKI_URL`.
   - **User**: otro número, **distinto** del de Prometheus. Va en `GRAFANA_CLOUD_LOKI_USUARIO`.

### 1.4 Crear el token (la "contraseña" para mandar datos)

1. En el portal, menú de la izquierda: **Security → Access Policies**.
2. **Create access policy**:
   - Nombre: `yendo-alloy`.
   - Realm: tu stack (`yendo-grupo6`).
   - Scopes: marcá **metrics → Write** y **logs → Write**. Nada más: si el token se filtra, solo sirve para mandar datos, no para leerlos ni borrarlos.
3. Guardala y, en esa misma política, tocá **Add token**. Ponele un nombre (`alloy-<tu nombre>`) y una fecha de vencimiento (por ejemplo, el fin de la cursada).
4. Copiá el token (empieza con `glc_`). **Se muestra una sola vez.** Va en `GRAFANA_CLOUD_TOKEN`.

> Lo mejor es un token por persona del grupo: si alguien lo pierde, se revoca el suyo y los demás siguen funcionando.

### 1.5 Sumar al resto del grupo

Portal → **Members** (o "Users") → **Invite member**, con el email de cada integrante y el rol **Editor** (para que puedan editar el tablero). Cada uno crea su propio token con el paso 1.4.

---

## Parte 2: conectar el proyecto

### 2.1 Completar `.env`

Abrí tu `.env` (no `.env.example`) y agregá o completá estas líneas. Si tu `.env` es anterior a la #45, copialas del final de `.env.example`.

```bash
# Que el servidor exponga las métricas y copie los logs a un archivo
METRICAS_PUERTO=9464
LOG_ARCHIVO=logs/yendo.log

# Los datos de la parte 1
GRAFANA_CLOUD_PROMETHEUS_URL=https://prometheus-prod-...grafana.net/api/prom/push
GRAFANA_CLOUD_PROMETHEUS_USUARIO=1234567
GRAFANA_CLOUD_LOKI_URL=https://logs-prod-....grafana.net/loki/api/v1/push
GRAFANA_CLOUD_LOKI_USUARIO=7654321
GRAFANA_CLOUD_TOKEN=glc_...

# Dónde lee Alloy las métricas y con qué nombre aparece el entorno en Grafana
YENDO_METRICAS=host.docker.internal:9464
YENDO_ENTORNO=desarrollo
```

> `.env` está en `.gitignore`: **nunca** pongas estos valores en `.env.example`, en un commit, en un issue ni en el chat del grupo. Si un token se filtra, revocalo en **Access Policies** y creá otro.

### 2.2 Levantar todo

```bash
docker compose up -d --wait          # la base, como siempre
npm run dev                          # el servidor: ahora también abre :9464 y escribe logs/yendo.log
npm run observabilidad:levantar      # en otra terminal: Alloy
```

La primera vez, Windows puede preguntar si deja que Node acepte conexiones: aceptá en **redes privadas**. Es Alloy, desde Docker, llegando al puerto 9464.

### 2.3 Revisar que Alloy esté mandando

1. Abrí <http://localhost:12345>: es la página de Alloy. Todos los componentes tienen que estar en verde (**healthy**).
2. Entrá a `prometheus.scrape.yendo`: el objetivo `host.docker.internal:9464` tiene que decir **up**.
3. Si algo falla, mirá los logs de Alloy:

   ```bash
   npm run observabilidad:logs
   ```

| Qué dice | Qué pasa | Cómo se arregla |
|---|---|---|
| `401 Unauthorized` o `invalid authentication credentials` | Token o usuario mal | Revisá que el usuario de Prometheus y el de Loki no estén cruzados, y que el token tenga los scopes de escritura |
| `404` en Loki | Falta `/loki/api/v1/push` al final de la URL | Agregalo en `GRAFANA_CLOUD_LOKI_URL` |
| El scrape dice `down` y `connection refused` | El servidor no abrió el puerto de métricas | Que `METRICAS_PUERTO=9464` esté en `.env` y que `npm run dev` esté corriendo; revisá el firewall de Windows |
| `unsupported protocol scheme ""` | Falta una URL en `.env` | Completá las `GRAFANA_CLOUD_*` y volvé a correr `npm run observabilidad:levantar` |

Después de cambiar `.env`, Alloy no se entera solo: `npm run observabilidad:levantar` lo recrea con los valores nuevos.

### 2.4 Ver los datos en Grafana

Entrá a tu stack (`https://yendo-grupo6.grafana.net`) → **Explore**:

- Con la fuente **Prometheus** (`grafanacloud-…-prom`), probá `http_duracion_pedidos_segundos_count{job="yendo"}`. Si aparecen series, las métricas llegan.
- Con la fuente **Loki** (`grafanacloud-…-logs`), probá `{job="yendo"} | json`. Vas a ver las líneas de pino con sus campos. Para buscar un pedido: `{job="yendo"} | json | requestId="<el del encabezado X-Request-Id>"`.

### 2.5 Importar el tablero

1. **Dashboards → New → Import**.
2. **Upload dashboard JSON file** → elegí `observabilidad/tablero-yendo.json`.
3. Guardá. Arriba del tablero elegí las fuentes de datos (`Prometheus` y `Loki`, las `grafanacloud-…`) y el `Entorno` (`desarrollo`).

Para tener datos que mirar, generá tráfico: `npm run demo`, usá la aplicación web, o `npm run simular` para carga en serio (ver docs/mediciones.md).

| Panel | Qué muestra |
|---|---|
| Pedidos por segundo | Todos los pedidos que atiende el servidor |
| Latencia p95 | El 95 % de los pedidos tardó menos que esto (amarillo desde 250 ms, rojo desde 1 s) |
| Errores 5xx | Porcentaje de pedidos con error del servidor |
| Lag del event loop p99 | Cuánto tarda de más Node en volver a atender: si sube, todo espera |
| Pedidos por segundo, por estado | 200, 400, 401, 404, 409, 429… (un pico de 429 es el límite de tasa trabajando) |
| Latencia p50, p95 y p99 | La latencia de todos los pedidos |
| Latencia p95 y pedidos por endpoint | Qué endpoints son los más lentos y los más usados |
| Lag del event loop y memoria | El estado del proceso de Node |
| Logs con advertencias y errores | Las líneas `warn` y `error` de pino, con su `requestId` |

Si cambian el tablero en Grafana y lo quieren guardar en el repo: menú del tablero → **Export → Export as JSON** (con "Export for sharing externally" **desmarcado**) y reemplazar `observabilidad/tablero-yendo.json`.

### 2.6 Apagar

```bash
npm run observabilidad:bajar
```

Para que el servidor deje de exponer métricas o de escribir el archivo, poné `METRICAS_PUERTO=0` y dejá vacío `LOG_ARCHIVO`.

---

## Las métricas, para quien las quiera consultar a mano

| Métrica | Tipo | Etiquetas | Qué es |
|---|---|---|---|
| `http_duracion_pedidos_segundos` | histograma | `metodo`, `ruta`, `estado` | Duración de cada pedido. `_count` cuenta pedidos y `_bucket` sirve para los percentiles |
| `nodejs_eventloop_lag_p50_seconds`, `_p99_seconds`, `_max_seconds` | gauge | — | Lag del event loop |
| `process_resident_memory_bytes`, `nodejs_heap_size_used_bytes` | gauge | — | Memoria |
| `process_cpu_seconds_total` | counter | — | CPU usado |

Alloy le agrega a todas `job="yendo"` y `entorno="<YENDO_ENTORNO>"`.

Consultas útiles (PromQL):

```promql
# Pedidos por segundo
sum(rate(http_duracion_pedidos_segundos_count{job="yendo"}[1m]))

# p95 por endpoint
histogram_quantile(0.95, sum by (le, ruta) (rate(http_duracion_pedidos_segundos_bucket{job="yendo"}[5m])))

# Pedidos rechazados por el límite de tasa
sum(rate(http_duracion_pedidos_segundos_count{job="yendo", estado="429"}[1m]))
```

**Sobre la etiqueta `ruta`:** es la plantilla de la ruta (`/viajes/:id/aceptar`), nunca la URL real. Lo que entra a un router pero no llega a una ruta (un 401 sin token) aparece como `/viajes/*`, y lo que no entra a ninguno (un 404, o un 429 del límite de tasa) como `sin_ruta`. El por qué está en el [ADR-011](adr/0011-observabilidad.md#cardinalidad).

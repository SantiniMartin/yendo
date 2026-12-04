# ADR-011: Observabilidad con Grafana Cloud y Grafana Alloy

- **Estado:** propuesto (04/12/2026)
- **Fecha:** 04/12/2026
- **Participaron:** Martin Santini (propuesta), Elias Morales (revisión)

## Contexto

Hasta ahora, para saber cómo anda el servidor había que leer la consola o correr el simulador, que pide `GET /pruebas/metricas` al terminar (docs/mediciones.md). Para la demo y para la semana del ataque cruzado necesitamos ver **mientras pasa**:

- cuántos pedidos por segundo atiende el servidor;
- cuánto tarda cada endpoint (p50, p95 y p99);
- el lag del event loop, que es lo primero que se nota cuando una tarea pesada bloquea el hilo (ADR-005);
- los logs con advertencias y errores, para buscar un pedido por su `requestId`.

La #45 pide además que la clave no esté en el repo y que **sin ella el sistema arranque igual**: la observabilidad nunca puede impedir atender pedidos.

## Opciones consideradas

### Opción A: Grafana Cloud (plan gratuito) con Grafana Alloy

Alloy es el agente de Grafana: un contenedor que lee las métricas y los logs y los manda a la nube, donde están Prometheus (métricas), Loki (logs) y Grafana (tableros).

- **Ventajas:**
  - **Nada que instalar ni operar** para guardar los datos: solo un contenedor (Alloy).
  - El tablero se abre desde cualquier navegador, también desde la máquina del corrector o en la demo, sin levantar nada.
  - Los datos sobreviven a borrar los contenedores.
- **Desventajas:**
  - Los datos salen de la máquina. Por eso no se manda nada sensible: las métricas no tienen ids ni emails, y los logs ya no guardan cuerpos ni encabezados (`pedido.ts`).
  - El plan gratuito tiene topes (series de métricas activas, volumen de logs, retención). Hay que cuidar la cantidad de series (ver "Cardinalidad" abajo).
  - Necesita internet y una cuenta del grupo.

### Opción B: Grafana, Prometheus y Loki locales en docker-compose

- **Ventajas:** no depende de internet ni de una cuenta; los datos no salen de la máquina.
- **Desventajas:**
  - Tres contenedores más para configurar, versionar y mantener (con sus volúmenes).
  - El tablero solo se ve en la máquina que los corre.
  - Para el entorno publicado del ataque habría que cuidar que Grafana no quede expuesto.

### Opción C: que el servidor mande directo a Grafana Cloud (OpenTelemetry en el proceso)

- **Ventajas:** sin agente aparte.
- **Desventajas:** el servidor tendría la clave y dependería de la red para su propio funcionamiento; si Grafana tarda, el servidor carga con eso. Es justo lo que la #45 pide evitar.

## Decisión

**Opción A: Grafana Cloud con Grafana Alloy**, con el servidor **sin saber que existe**:

1. **Métricas** (`src/infra/metricas.ts` y `src/infra/http/metricas.ts`): el servidor las cuenta con `prom-client` y las expone en `GET /metrics` **en un puerto interno aparte** (`METRICAS_PUERTO`, por defecto 0 = apagado). Alloy las va a buscar cada 15 s (modelo *pull*). No están en el puerto público: cualquiera vería qué endpoints existen y cuánto tardan.
2. **Logs:** pino ya escribe una línea JSON por evento. Con `LOG_ARCHIVO` se copian a un archivo que Alloy lee (hace falta porque con `npm run dev` el servidor corre fuera de Docker).
3. **Alloy** (`observabilidad/config.alloy`) corre en `docker-compose.yml` con el perfil `observabilidad`: `docker compose up` no lo levanta. Los datos de la cuenta salen de `.env`.
4. **El tablero** está versionado en `observabilidad/tablero-yendo.json` y se importa en Grafana.

### Cardinalidad

Cada valor distinto de una etiqueta crea una serie nueva, que ocupa memoria en el servidor y cuenta contra el tope del plan gratuito. Por eso:

- La etiqueta `ruta` es la **plantilla** (`/viajes/:id/aceptar`), nunca la URL real. Lo que no llega a una ruta va como `/viajes/*` (si entró a un router, por ejemplo un 401 sin token) o `sin_ruta` (un 404, o un 429 del límite de tasa). Así, un atacante que pida 100.000 URLs inventadas no crea 100.000 series: hay un test para eso.
- En Loki, la única etiqueta que sale del JSON es el `nivel`. El `requestId` queda en la línea y se filtra con `| json`.
- El seguimiento por SSE no se mide como un pedido más: dura minutos y arruinaría la latencia.

## Consecuencias

- **Ganamos:**
  - Las tres métricas de la #45 en un tablero en vivo, más los logs con advertencias y errores, sin tocar el dominio (la regla de arquitectura sigue igual).
  - Si Alloy no corre, o la clave está mal, Yendo funciona igual: Alloy es el que va a buscar los datos.
  - Se puede cambiar de destino (Grafana local, otro proveedor) cambiando solo `config.alloy`.
- **Perdemos / riesgos:**
  - Un puerto más en la máquina (9464). Escucha en todas las interfaces para que Docker llegue desde el contenedor; en una red compartida, cualquiera de esa red podría leer las métricas (no tienen datos personales).
  - Dependemos de los topes del plan gratuito y de tener internet en la demo.
- **No cambia:** el entorno publicado para el ataque (`docker-compose.ataque.yml`) queda congelado y sin métricas. Se puede sumar después con otro destino de Alloy (`YENDO_METRICAS=api:9464`, `YENDO_ENTORNO=ataque`).
- **Queda para después:** métricas propias del dominio (eventos pendientes en la outbox, viajes por estado, cobros rechazados). Se suman en `crearMetricas()` y se anotan desde infraestructura (el despachador, los repositorios), nunca desde el dominio.

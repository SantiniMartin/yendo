# Informe de medición

Cubre la tarea pesada (6.6: recepción masiva de ubicaciones combinada con la búsqueda de candidatos) y la condición de carrera principal (6.3: la aceptación de un viaje). La decisión que se mide está en el [ADR-005](adr/0005-tarea-pesada.md). Los resultados crudos de cada corrida están en [`docs/mediciones-datos/`](mediciones-datos/).

## 1. Tarea pesada: ubicaciones y búsqueda de candidatos

### Qué se compara

| Versión | Qué hace la búsqueda de choferes cercanos |
|---|---|
| **Ingenua** (`BUSQUEDA_CERCANOS=ingenua`) | Trae de la base las últimas ubicaciones de todos los choferes y calcula la distancia a cada uno **en JavaScript**, dentro del event loop (`UbicacionRepositorioPgIngenua`) |
| **Final** (`BUSQUEDA_CERCANOS=indice`) | Le pide a PostgreSQL los que están dentro del radio con `ST_DWithin` sobre un **índice espacial GiST**. Node solo espera la respuesta (`UbicacionRepositorioPg`, ADR-006) |

En las dos, cada ubicación se guarda con una sola sentencia SQL, y los efectos de cada viaje (avisos, cobro) salen por la outbox, fuera del pedido (ADR-007).

### La carga (simulador propio, `scripts/simular-choferes.ts`)

Mientras dura la corrida, el simulador genera en paralelo:

- **Choferes** que mandan su ubicación (`PUT /choferes/:id/ubicacion`) cada `--intervalo-ms`, moviéndose por el Gran Resistencia.
- **5 búsquedas de cercanos por segundo** de un operador, con 3 km de radio.
- **2 viajes por segundo:**
  1. un pasajero pide el viaje (`POST /viajes`);
  2. se buscan los choferes a 5 km del origen;
  3. el primero que acepta se lo queda. Si otro viaje se lo ganó, recibe 409 y se prueba con el siguiente;
  4. después se cancela, para liberar al chofer.
- **10 pedidos por segundo a `/health`**, el endpoint liviano: muestra si el servidor sigue atendiendo rápido mientras hace lo pesado.

Al empezar, el simulador reinicia las métricas del servidor (`POST /pruebas/metricas/reiniciar`) y al terminar las lee (`GET /pruebas/metricas`). Esas métricas son el **lag del event loop**, medido con `monitorEventLoopDelay` (sin los 10 ms de su propia resolución), y la **memoria** (RSS).

Dos escenarios:

- **A: el del enunciado.** 500 choferes que mandan su ubicación cada 2 s (250 ubicaciones por segundo).
- **B: diez veces más choferes,** al mismo ritmo de pedidos. 5.000 choferes, cada 20 s (250 ubicaciones por segundo). Cada búsqueda ingenua tiene que recorrer 5.000 ubicaciones en vez de 500.

En total son unos **266 pedidos medidos por segundo**, más las búsquedas, aceptaciones y cancelaciones de cada viaje.

### Hipótesis (escrita antes de medir, el 01/12/2026)

- **Escenario A:** las dos versiones dan parecido, porque 500 distancias se calculan en mucho menos de un milisegundo. Esperamos en las dos:
  - p95 de pedir un viaje por debajo de **50 ms**;
  - p95 del tiempo hasta la asignación por debajo de **100 ms**;
  - lag del event loop p99 por debajo de **30 ms**;
  - una diferencia entre versiones de menos del **20 %**.
- **Escenario B:** la ingenua empeora y la final casi no cambia.
  - Esperamos el p95 de la búsqueda ingenua al menos **3 veces** el de la final.
  - Esperamos su lag p99 al menos **2 veces** el de la final.
  - Con la final, el p95 de la asignación sigue por debajo de **100 ms**.
- **Objetivo que declaramos para 6.6:** bajo la carga del escenario A, **el p95 del tiempo desde que se pide un viaje hasta que un chofer lo acepta tiene que quedar por debajo de 500 ms**, sin pedidos fallidos.

### Entorno

| | |
|---|---|
| Máquina | Notebook Lenovo, Intel Core i5-12450HX (8 núcleos, 12 hilos), 32 GB de RAM |
| Sistema | Windows 11 Home (10.0.26300) |
| Node.js | 22.14.0. El servidor corre compilado (`npm run build` y `npm start`), fuera de Docker |
| Base | PostgreSQL 17.5 con PostGIS 3.5, en Docker Desktop 28.0.4 (imagen `postgis/postgis:17-3.5`) |
| En la misma máquina | El simulador (otro proceso de Node), el editor y el navegador abiertos. Nada más pesado |
| Fecha | 01/12/2026 y 02/12/2026 |

### Comandos

En bash (en Windows, Git Bash), con la base levantada y el esquema al día (`docker compose up -d --wait && npm run setup`):

```bash
npm run build

# Terminal 1: el servidor. BUSQUEDA_CERCANOS=ingenua para la versión ingenua.
RUTAS_DE_PRUEBA=true BUSQUEDA_CERCANOS=indice LIMITE_GENERAL_MAX=100000 LIMITE_COSTOSOS_MAX=100000 LOG_LEVEL=warn npm start

# Terminal 2, escenario A: un calentamiento de 20 s que se descarta, y tres corridas de 60 s.
npm run simular -- --choferes 500 --intervalo-ms 2000 --duracion-s 20 --viajes-por-segundo 2
npm run simular -- --choferes 500 --intervalo-ms 2000 --duracion-s 60 --viajes-por-segundo 2 --json a-1.json

# Escenario B: igual, con
npm run simular -- --choferes 5000 --intervalo-ms 20000 --duracion-s 60 --viajes-por-segundo 2 --json b-1.json
```

Los límites de tasa se suben porque todos los pedidos salen de la misma IP. `RUTAS_DE_PRUEBA=true` habilita `/pruebas/metricas`. **La primera corrida después de arrancar Docker sale mucho más lenta** (en una prueba, el p50 de las ubicaciones fue de 951 ms en vez de 9): por eso se descarta siempre un calentamiento.

### Resultados

Tiempos en milisegundos y memoria en MB. "Asignación" es desde que el pasajero pide hasta que un chofer acepta. "Errores" cuenta los pedidos que no dieron 2xx más los viajes que no consiguieron chofer.

#### Escenario A: 500 choferes cada 2 s

| Versión | Corrida | Pedir viaje p50 / p95 / p99 | Asignación p50 / p95 / p99 | Búsqueda p50 / p95 / p99 | Ubicaciones p95 | /health p50 / p95 / p99 | Lag p99 / máx | RSS máx | Errores |
|---|---:|---|---|---|---:|---|---|---:|---:|
| Ingenua | 1 | 15,7 / 52,2 / 157 | 32,5 / 94,8 / 250,6 | 7,9 / 26 / 93,7 | 36,5 | 1,5 / 5 / 12,4 | 14,8 / 41,4 | 103 | 0 |
| Ingenua | 2 | 16,4 / 36,1 / 39,7 | 33,9 / 57,1 / 63,2 | 6,8 / 21,7 / 37,3 | 33,8 | 1,3 / 4,4 / 6,2 | 14 / 22,9 | 104,4 | 0 |
| Ingenua | 3 | 14,8 / 32,3 / 39,6 | 32,1 / 52,8 / 62,9 | 7,4 / 22,3 / 30,1 | 29,5 | 1,3 / 4 / 6,4 | 13 / 18,4 | 104,4 | 0 |
| Final | 1 | 13,9 / 42,4 / 64,8 | 36,4 / 68,8 / 108,6 | 7,7 / 25,1 / 39,1 | 31,8 | 1,4 / 5 / 7,7 | 12,5 / 20,5 | 102,3 | 0 |
| Final | 2 | 16,5 / 42,2 / 60,9 | 37,9 / 83,2 / 96,9 | 8,1 / 24,1 / 46,8 | 38,1 | 1,5 / 5,4 / 8,4 | 12,8 / 20,4 | 103,1 | 0 |
| Final | 3 | 14,6 / 31,4 / 45,8 | 36 / 52,8 / 67,6 | 7,9 / 24,1 / 38,5 | 28,3 | 1,5 / 4,1 / 6,1 | 12,3 / 18 | 103,3 | 0 |

#### Escenario B: 5.000 choferes cada 20 s

| Versión | Corrida | Pedir viaje p50 / p95 / p99 | Asignación p50 / p95 / p99 | Búsqueda p50 / p95 / p99 | Ubicaciones p95 | /health p50 / p95 / p99 | Lag p99 / máx | RSS máx | Errores |
|---|---:|---|---|---|---:|---|---|---:|---:|
| Ingenua | 1 | 14,2 / 31,6 / 39,7 | 47,4 / 73,1 / 113,1 | 18,4 / 25,6 / 39,6 | 18,5 | 1,3 / 4,1 / 11,6 | 12,2 / 20,6 | 105,2 | 0 |
| Ingenua | 2 | 13,1 / 32,5 / 40,5 | 46,2 / 73,2 / 80,2 | 18,3 / 27,3 / 33,4 | 19,1 | 1,2 / 4,9 / 11,8 | 12,6 / 18,3 | 107,4 | 0 |
| Ingenua | 3 | 17,4 / 194,9 / 856,9 | 64,7 / 346 / 1.280,6 | 24,1 / 142,8 / 731,3 | 135,8 | 1,7 / 14,3 / 47,7 | 19,6 / 82,4 | 135,8 | 0 |
| Final | 1 | 14,5 / 40 / 174,6 | 45,8 / 109,6 / 226,3 | 11,8 / 25,6 / 58,2 | 20,6 | 1,3 / 4,5 / 11,5 | 11,5 / 18,7 | 106 | 0 |
| Final | 2 | 15,6 / 94 / 161,3 | 50,5 / 179,8 / 253,2 | 12,2 / 44,7 / 144,9 | 62,1 | 1,5 / 4,1 / 10,6 | 11,4 / 23 | 105,9 | 0 |
| Final | 3 | 16,2 / 1.883,9 / 2.008,3 | 50,9 / 3.234,4 / 3.945,5 | 12,2 / 1.049,6 / 1.235,9 | 1.041,7 | 1,4 / 4,5 / 7,7 | 11,4 / 17,3 | 120,4 | 0 |

#### Lo que encontramos midiendo: un plan de consulta malo

La primera tanda de la versión final dio un resultado raro en el escenario B: **la asignación tardaba unos 420 ms de mediana, contra 47 ms de la ingenua**, aunque la búsqueda del operador era más rápida con el índice. La diferencia era el radio: el operador busca a 3 km y la asignación, a 5 km.

| Final, antes del arreglo | Corrida | Asignación p50 / p95 / p99 | Búsqueda (3 km) p50 / p95 / p99 |
|---|---:|---|---|
| Escenario B | 1 | 423,2 / 647,1 / 694,8 | 11,1 / 22,3 / 64,8 |
| Escenario B | 2 | 399,4 / 632 / 813,9 | 13,5 / 24,1 / 58,5 |
| Escenario B | 3 | 433,8 / 643,3 / 697,6 | 12,5 / 31,1 / 73,6 |

Con `EXPLAIN ANALYZE` apareció la causa. Para `ST_DWithin`, PostgreSQL estimaba **1 chofer** dentro del radio, cuando había 2.476. Con esa estimación eligió un `Nested Loop` que **recorría la tabla `choferes` entera por cada chofer del radio**: 6,3 millones de comparaciones y unos 800 ms. Con 3 km había 880 choferes dentro y el mismo plan tardaba 12 ms, por eso no se notaba en la búsqueda del operador. `ANALYZE` no lo arreglaba: la estimación sigue en 1.

**El arreglo:** "disponible" y "sin viaje activo" pasaron de `JOIN` y `NOT EXISTS` a **subconsultas escalares** (`src/infra/db/ubicacion-repositorio-pg.ts`). PostgreSQL no las convierte en joins: las resuelve por cada chofer del radio con su índice. Mediana de 5 ejecuciones de la consulta, con los 5.000 choferes cargados:

| Radio | Antes | Después |
|---:|---:|---:|
| 3 km | 12 ms | 4,7 ms |
| 5 km | 799 ms | 11,8 ms |
| 10 km | (no medido) | 18,5 ms |
| 20 km | (no medido) | 18,3 ms |

Las tablas de arriba ("Final") son **después** del arreglo. Las de "antes" y sus JSON están en `docs/mediciones-datos/*-antes-*.json`.

### Conclusión

**Escenario A, con la carga del enunciado: la hipótesis se cumplió casi entera, y el objetivo también.**

- Las dos versiones dan prácticamente lo mismo, como esperábamos: 500 distancias no le cuestan nada al event loop.
- **Objetivo de 6.6 cumplido:** el p95 de la asignación queda entre 53 y 95 ms en las seis corridas, muy por debajo de los 500 ms declarados, con **0 pedidos fallidos y 0 viajes sin chofer**.
- El lag p99 queda entre 12 y 15 ms (menos de los 30 esperados), y `/health` responde en menos de 13 ms en el p99.
- Lo único que se pasó: el p95 de pedir un viaje fue 52,2 ms en una corrida de la ingenua. La hipótesis decía menos de 50.

**Escenario B: la hipótesis se refutó.** Esperábamos que la ingenua se separara de la final, y no pasó:

- La búsqueda ingenua es más lenta (p50 de 18 ms contra 12), pero **no 3 veces**.
- **Su lag del event loop no sube**: p99 de unos 12 ms, igual que la final.

Recorrer 5.000 ubicaciones en JavaScript sigue costando apenas un par de milisegundos por búsqueda, y con 7 búsquedas por segundo no alcanza para trabar el hilo. Las mediciones del ADR-006 muestran que la diferencia se vuelve grande recién con decenas de miles de choferes. A esta escala, **el event loop no es el cuello de botella**.

**Lo que sí apareció, en las dos versiones, son picos de la base.**

- En la corrida 3 de cada versión del escenario B, los pedidos que tocan la base tuvieron picos de 1 a 4 segundos (p95 de la asignación de 3,2 s en la final).
- En esas mismas corridas, `/health` siguió por debajo de 8 ms y el lag p99 en 11 ms.
- O sea, el hilo de Node estaba libre: **lo que esperaba era PostgreSQL**. Es lo mismo que registró el ADR-006: demoras del disco de Docker Desktop al escribir los commits (`WALSync`).
- Con 10 conexiones en el pool, unos segundos de demora de la base hacen esperar a todos los pedidos.
- No pudimos aislar la causa exacta y lo dejamos documentado. Se ve en una de cada tres corridas, así que no es casualidad.

**La medición sirvió más de lo esperado:** encontró un plan de consulta malo que con 5.000 choferes hacía tardar 400 ms cada asignación, y que ningún test detectaba. Después del arreglo, la asignación con 5.000 choferes vuelve a unos 50 ms de mediana.

**Memoria:** entre 102 y 136 MB de RSS en todas las corridas, sin crecimiento durante la corrida.

## 2. Condición de carrera principal: la aceptación

### Qué se compara

50 choferes aceptan **el mismo viaje** al mismo tiempo, cada uno con su propia conexión a PostgreSQL, durante 100 rondas.

| Versión | Cómo acepta |
|---|---|
| **Final** | `ViajeRepositorioPg.aceptar()`: bloquea la fila del viaje con `SELECT ... FOR UPDATE`, después la del chofer, y recién ahí decide (ADR-004) |
| **Ingenua** | Lee el estado, chequea que sea `solicitado` y escribe, sin bloquear. Es lo que pasaría sin el ADR-004 |

### Hipótesis

**No escribimos una hipótesis numérica antes de correr esta medición:** la agregamos al final, después de la de la tarea pesada. Lo único previo es lo que afirma el ADR-004 desde el 09/11/2026: con el bloqueo hay **exactamente un ganador**, y sin él puede haber más de uno. No ajustamos nada después de ver los datos, pero tampoco había un número que comprobar sobre el costo del bloqueo.

### Entorno y comando

El mismo entorno de arriba, contra la base de tests (el script la vacía al empezar):

```bash
npm run medir:carrera -- --choferes 50 --rondas 100
```

### Resultados

| Versión | Rondas | Rondas con más de un ganador | Ganadores por ronda (promedio) | Ronda p50 / p95 / p99 (ms) |
|---|---:|---:|---:|---|
| Final | 100 | **0** | **1** | 112 / 138,2 / 163,7 |
| Ingenua | 100 | **100** | **50** | 111,4 / 128,5 / 151,7 |

### Conclusión

**Lo que afirmaba el ADR-004 se cumplió, y la ingenua fue peor de lo que imaginábamos.**

- Con `FOR UPDATE` hubo un solo ganador en las 100 rondas.
- Sin el bloqueo, **los 50 choferes creyeron ganar en todas las rondas**: los 50 leyeron `solicitado` antes de que ninguno escribiera, y el último en escribir se quedó con el viaje. A los otros 49 la app les habría dicho "aceptaste el viaje".
- El bloqueo cuesta un **8 %** en el p95 de la ronda (138 contra 128 ms): las aceptaciones de un mismo viaje se hacen en fila, pero cada una tarda muy poco.
- Este mismo escenario lo prueba `tests/integracion/concurrencia.test.ts` con 50 choferes y 10 rondas, verificando además el chofer guardado y el historial.

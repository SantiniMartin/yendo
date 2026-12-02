# ADR-006: Búsqueda de choferes cercanos con PostGIS e índice espacial

- **Estado:** propuesto (19/11/2026)
- **Fecha:** 19/11/2026
- **Participaron:** Martin Santini (propuesta), Elias Morales (revisión)

## Contexto

Cuando un pasajero pide un viaje, hay que encontrar los choferes que pueden tomarlo: los que están **cerca del origen**, **disponibles** y **sin un viaje activo** (enunciado 6.4). Esa búsqueda la van a usar las ofertas (#20) en cada pedido de viaje, y la mide el simulador de 500 choferes (#23).

Del otro lado, cada chofer manda su ubicación cada pocos segundos. Con 500 choferes cada 5 segundos son unas **100 escrituras por segundo**, muchas más que las búsquedas. La solución tiene que aguantar las dos cosas:

- **Escribir rápido** la ubicación, sin trabar al resto del sistema. En particular, sin chocar con el bloqueo del chofer que hace la aceptación de un viaje (ADR-004).
- **Buscar rápido** sin calcular la distancia a todos los choferes de la ciudad.

Hay un tercer requisito: la ubicación de un chofer que cerró la aplicación no sirve. Si no manda noticias hace rato, no tiene que aparecer en la búsqueda.

## Opciones consideradas

### Opción A: PostGIS con un índice espacial GiST

La última ubicación de cada chofer se guarda como `geography(Point, 4326)` en una tabla con un índice GiST. La búsqueda usa `ST_DWithin(punto, origen, radio)`, que con el índice descarta de entrada a los que están lejos (compara rectángulos, que es barato), y recién a los que quedan les calcula la distancia exacta con `ST_Distance` para ordenarlos.

- **Ventajas:**
  - PostGIS ya está instalado desde S1 (migración 0001) y las columnas de los viajes ya son `geography`.
  - La distancia es en metros sobre el elipsoide de la Tierra, sin conversiones a mano.
  - En la misma consulta se filtran la disponibilidad, el viaje activo y la antigüedad, con los datos confirmados de la base. No hay una segunda fuente de verdad que mantener sincronizada.
  - Funciona igual con varias instancias del servidor: todas leen la misma base.
- **Desventajas:**
  - Cada escritura también actualiza el índice. Para cientos de choferes es despreciable; para cientos de miles habría que medirlo.
  - Cada búsqueda es un viaje de ida y vuelta a la base. La consulta en sí tarda menos de 1 ms con 5.000 choferes (ver las mediciones).

### Opción B: geohash en una columna de texto

El geohash divide el mapa en celdas con un código de texto: puntos cercanos comparten el comienzo del código. Se guarda el geohash de cada chofer con un índice B-tree común, y se buscan los que tienen el mismo prefijo que el origen y sus 8 celdas vecinas. Después se filtra por la distancia exacta.

- **Ventajas:**
  - Funciona en cualquier base, sin extensiones, y también en Redis o en memoria.
  - El índice es un B-tree común, que todos conocen.
- **Desventajas:**
  - Las celdas son rectángulos de tamaño fijo según la precisión. Para un radio de 3 km hay que elegir la precisión, calcular las 9 celdas y, si el radio no coincide con el tamaño de la celda, traer muchos más candidatos de los necesarios o perder algunos.
  - Cerca de los bordes de una celda, dos puntos a metros de distancia pueden tener códigos muy distintos: por eso hay que buscar en las vecinas, y ese código lo tenemos que escribir y probar nosotros.
  - La distancia exacta igual hay que calcularla aparte (en SQL o en Node).
  - Es reinventar lo que PostGIS ya hace, con más casos borde.

### Opción C: estructura en memoria del proceso (grilla o k-d tree)

Las ubicaciones se guardan en un `Map` del proceso de Node, organizado en una grilla o un árbol espacial, y la búsqueda no toca la base.

- **Ventajas:**
  - Es la más rápida: no hay red ni base, y una búsqueda entre miles de choferes tarda microsegundos.
  - Las escrituras no cargan a PostgreSQL.
- **Desventajas:**
  - Con dos instancias del servidor (#42, detrás de Nginx), cada una ve solo las ubicaciones que recibió ella. Haría falta un almacén compartido (Redis con `GEOSEARCH`, por ejemplo), que es otra pieza más para instalar y operar.
  - Si el proceso se reinicia, se pierden todas las ubicaciones hasta que los choferes vuelvan a mandarlas.
  - La disponibilidad y el viaje activo están en PostgreSQL. Para filtrarlos hay que consultarlos aparte o copiarlos en memoria, y entonces hay dos fuentes de verdad que se pueden desincronizar, justo en lo que decide a quién se le ofrece un viaje.
  - Mantener y recorrer la estructura usa CPU del event loop, que es lo mismo que mide #24.

### Opción D: sin índice (la versión ingenua)

Recorrer todas las ubicaciones y calcular la distancia a cada una. Es la versión que mide #23 como línea de base, y la que usa el adaptador en memoria de los tests.

- **Ventajas:**
  - Es la más simple de escribir.
- **Desventajas:**
  - El costo crece con la cantidad total de choferes, no con los que están cerca. Ver las mediciones.

## Mediciones

La consulta real de `UbicacionRepositorioPg.buscarCercanos`, contra la base de tests en Docker, con choferes repartidos al azar en un cuadrado de unos 30 km de lado alrededor del Obelisco. "Sin índice" es la misma consulta con el índice `ubicaciones_actuales_punto` borrado dentro de una transacción que después se descarta. Mediana de 40 ejecuciones (`EXPLAIN ANALYZE`, tiempo de ejecución), el 19/11/2026:

| Choferes | Radio | Con índice | Sin índice |
|---:|---:|---:|---:|
| 500 | 1 km | 0,06 ms | 0,61 ms |
| 500 | 3 km | 0,13 ms | 1,13 ms |
| 5.000 | 1 km | 0,10 ms | 7,72 ms |
| 5.000 | 3 km | 0,63 ms | 38,78 ms |
| 50.000 | 1 km | 0,94 ms | 598 ms |
| 50.000 | 3 km | 8,10 ms | 4.441 ms |

- **Con índice,** el tiempo depende de cuántos choferes hay **dentro del radio**, no del total. Con 50.000 choferes y 3 km quedan unos 1.500 dentro, y lo que cuesta es calcularles la distancia y ordenarlos.
- **Sin índice** el costo se dispara más que la cantidad de choferes. Además de calcular la distancia a todos, PostgreSQL ya no puede estimar cuántos quedan dentro del radio y elige un plan peor para el join con `choferes`.
- Con los 500 choferes del enunciado, las dos son rápidas. La diferencia importa cuando la ciudad crece, y el índice es gratis de agregar.

`tests/integracion/ubicaciones-indice.test.ts` comprueba, con 5.000 choferes, que el plan de la consulta usa el índice y no recorre la tabla entera.

### Bajo carga con el simulador (#23)

`npm run simular` contra el servidor real (Node y PostgreSQL en Docker Desktop, en la misma máquina con Windows), con 5 búsquedas por segundo de un operador mientras los choferes mandan su ubicación. El servidor se arrancó con `BUSQUEDA_CERCANOS=indice` o `ingenua`. El 19/11/2026:

| Choferes | Envíos por segundo | Búsqueda | Envíos OK | Envío p50 / p95 / p99 | Búsqueda p50 / p95 / p99 |
|---:|---:|---|---:|---|---|
| 500 (cada 2 s, 3 min) | 249 | índice | 44.874 de 44.874 | 19 / 41 / 67 ms | 6 / 22 / 38 ms |
| 500 (cada 2 s, 3 min) | 249 | ingenua | 44.837 de 44.837 | 17 / 45 / 61 ms | 6 / 21 / 36 ms |
| 5.000 (cada 20 s, 2 min) | 250 | índice | 29.985 de 29.985 | 8 / 18 / 39 ms | 7 / 14 / 22 ms |
| 5.000 (cada 20 s, 2 min) | 250 | ingenua | 29.997 de 29.997 | 9 / 28 / 43 ms | 21 / 30 / 37 ms |

- **Con los 500 choferes del enunciado, las dos versiones dan lo mismo.** El tiempo de una búsqueda lo dominan la red, la autenticación y el pool, no la consulta.
- **Con 5.000 la ingenua ya es unas 3 veces más lenta** (p50 de 21 ms contra 7 ms), y sus envíos también empeoran, porque la cuenta de distancias corre en el event loop y frena a los demás pedidos. Con 50.000 la diferencia sería la de la tabla anterior.
- **Una corrida con índice y 5.000 choferes falló:** el 31% de los envíos terminó en 500 con `timeout exceeded when trying to connect`, con esperas de hasta 27 s. Coincidió con un autovacuum de las tablas, y repetida en las mismas condiciones salió sin errores (la fila de la tabla). No se pudo reproducir, así que la causa no está demostrada. Mientras corría, las conexiones esperaban en `WalSync` y `WALWrite`, es decir, en escribir cada commit a disco. Lo más probable es que el disco de Docker Desktop se trabara unos segundos. Sea cual sea la causa, el riesgo es real: el pool tiene 10 conexiones y espera 2 s por una libre, así que una demora de la base de más de 2 s se convierte en errores 500 para todos los pedidos, no solo para los lentos. Queda para las mediciones de #24.

## Decisión

**Opción A: PostGIS con índice GiST**, con estas decisiones de diseño:

1. **La última ubicación va en una tabla aparte, `ubicaciones_actuales`,** con una fila por chofer, y no como columna de `choferes`. La aceptación bloquea la fila del chofer con `SELECT ... FOR UPDATE` (ADR-004). Si la ubicación estuviera en esa fila, cada envío (uno cada pocos segundos por chofer) esperaría al bloqueo de una aceptación o la haría esperar a ella.
2. **El historial va en otra tabla, `ubicaciones`,** solo para agregar. La búsqueda nunca la mira: sería buscar entre millones de filas viejas. La usa el seguimiento del viaje (#21), y cuánto se guarda lo decide #22 ([docs/retencion.md](../retencion.md)).
3. **Las dos se escriben en una sola sentencia** (un `INSERT` dentro de un `WITH`), así no pueden quedar distintas. Si llega tarde una ubicación más vieja que la guardada, va al historial pero no pisa la última.
4. **La fecha la pone el servidor.** El pedido no la trae (el esquema lo rechaza), así un chofer no puede mandar una ubicación "del futuro" para seguir apareciendo en las búsquedas.
5. **Antigüedad máxima: dos minutos.** Un chofer que no manda su ubicación hace más de dos minutos no aparece, aunque siga marcado como disponible.
6. **Solo el personal busca por HTTP** (`GET /choferes/cercanos`). Dónde está cada chofer es un dato sensible: un pasajero no tiene por qué verlo. Las ofertas (#20) llaman a la misma búsqueda desde el servidor.

## Consecuencias

- Las ofertas (#20) tienen una sola función para elegir candidatos, `buscarChoferesCercanos`, que ya deja afuera a los ocupados y a los que no dan señales.
- La búsqueda lee la disponibilidad sin bloquear al chofer. Puede devolver a uno que justo en ese momento acepta otro viaje. No rompe ninguna invariante: la aceptación vuelve a chequearlo con el chofer bloqueado (ADR-004), y el que llega tarde recibe 409.
- En memoria (modo `memoria` y tests) la búsqueda es la versión ingenua (opción D). El contrato `tests/contratos/ubicacion-repositorio.ts` corre igual contra las dos. Las distancias no se comparan exactas: PostGIS mide sobre el elipsoide y la versión en memoria sobre una esfera, con menos de 0,5% de diferencia.
- El historial crece unas 100 filas por segundo con 500 choferes (más de 8 millones por día). Por eso la retención de #22 ([docs/retencion.md](../retencion.md)) guarda los puntos crudos 7 días y después los resume por chofer y por día.
- El simulador de #23 manda cientos de pedidos por segundo desde una sola IP: para medir hay que subir `LIMITE_GENERAL_MAX` (ver README, Seguridad).
- Si algún día hiciera falta escalar más allá de una base, la opción C con Redis (`GEOSEARCH`) es la siguiente. El puerto `UbicacionRepositorio` permite cambiar el adaptador sin tocar el dominio.

## Actualización (02/12/2026)

Midiendo la tarea pesada ([docs/mediciones.md](../mediciones.md)) apareció un plan malo con radios grandes. PostgreSQL estima 1 chofer dentro del radio de `ST_DWithin`, y con el `JOIN` a `choferes` elegía recorrer esa tabla entera por cada chofer del radio: con 5.000 choferes y 5 km tardaba unos 800 ms. La decisión no cambia (PostGIS con índice), pero la consulta ahora chequea "disponible" y "sin viaje activo" con subconsultas escalares, que se resuelven por índice: 12 ms con 5 km y 18 ms con 20 km.


# ADR-005: Sacamos la búsqueda de candidatos del event loop y se la damos a PostgreSQL con un índice espacial

- **Estado:** propuesto (01/12/2026)
- **Fecha:** 01/12/2026
- **Participaron:** Elias Morales (propuesta y mediciones), Martin Santini (simulador y ADR-006)

## Contexto

La tarea pesada de nuestro proyecto (enunciado 6.6) es **la recepción masiva de ubicaciones combinada con la búsqueda de candidatos**:

- al menos 500 choferes mandan su ubicación cada 2 segundos, unos 250 pedidos por segundo sostenidos;
- cada viaje que se pide necesita los choferes disponibles más cercanos al origen.

Node atiende todo en un solo hilo (enunciado 3.3). Si buscar candidatos significa recorrer en JavaScript las ubicaciones de todos los choferes y calcularles la distancia, ese cálculo ocupa el hilo. Mientras dura, no se atiende nada más: ni las ubicaciones que siguen llegando, ni `/health`, ni los otros viajes. El costo crece con la cantidad total de choferes, no con los que están cerca.

La versión ingenua existe a propósito para compararla. Es `UbicacionRepositorioPgIngenua` (`BUSQUEDA_CERCANOS=ingenua`): trae todas las ubicaciones y calcula las distancias en el event loop.

## Opciones consideradas

Las cuatro salidas de 3.3, más la que elegimos, que es una variante de "sacarla del hilo".

### Opción A: partir el cálculo en pedazos (chunking)

Recorrer los choferes de a 500 y devolver el control entre pedazo y pedazo (`setImmediate`).

- **Ventajas:** el event loop nunca queda tomado mucho tiempo seguido; no suma infraestructura.
- **Desventajas:**
  - El trabajo total no baja: sigue siendo traer y recorrer **todos** los choferes en cada búsqueda.
  - Cada búsqueda tarda más, porque espera su turno entre pedazos.
  - Igual hay que traer todas las filas de la base en cada búsqueda.

### Opción B: procesar como flujo (streams)

Leer las ubicaciones de la base con un cursor y calcular a medida que llegan, sin cargarlas todas en memoria.

- **Ventajas:** la memoria queda acotada aunque haya muchos choferes.
- **Desventajas:**
  - El problema acá no es la memoria (5.000 ubicaciones son poco), sino el cálculo en el hilo y traer filas que no sirven.
  - Un stream no cambia la cantidad de trabajo.

### Opción C: mover el cálculo a otro hilo (worker threads)

Un pool de workers que reciben las ubicaciones y devuelven los cercanos.

- **Ventajas:** el hilo principal queda libre mientras se calcula.
- **Desventajas:**
  - Hay que pasarles las ubicaciones en cada búsqueda (copiarlas entre hilos) o mantener en cada worker una copia sincronizada.
  - Un pool que manejar, errores que propagar y otra pieza que explicar.
  - El trabajo sigue siendo recorrer a todos.

### Opción D: sacarla del pedido y ponerla en una cola

Encolar las ubicaciones y procesarlas en lote aparte. También se podría encolar la asignación.

- **Ventajas:** el pedido responde enseguida y la carga se suaviza.
- **Desventajas:**
  - La búsqueda de candidatos no se puede encolar: el pasajero está esperando un chofer ahora, y la última ubicación tiene que estar al día para buscar.
  - Las ubicaciones ya se guardan con una sola sentencia SQL, así que no hay trabajo pesado que sacar de ese pedido.
  - La cola sí la usamos para lo que no hace falta en el momento: los avisos y el cobro salen por la outbox (ADR-007, ADR-010).

### Opción E: delegar la búsqueda a PostgreSQL con un índice espacial (elegida)

La búsqueda es una consulta con `ST_DWithin` sobre un índice GiST (ADR-006). PostgreSQL, que es **otro proceso**, descarta con el índice a los choferes que están lejos y solo calcula la distancia a los que quedan dentro del radio. Node manda la consulta y espera la respuesta sin ocupar el hilo, como en cualquier entrada y salida.

- **Ventajas:**
  - Saca el trabajo del event loop, que es lo que buscan las opciones A y C, y además **lo achica**: no se recorre a todos los choferes, solo a los cercanos.
  - No suma infraestructura: ya teníamos PostgreSQL con PostGIS.
  - La última ubicación vive en una tabla aparte (`ubicaciones_actuales`), así que los envíos no compiten con los bloqueos de la aceptación (ADR-004).
- **Desventajas:**
  - La carga se va a la base: con muchas más búsquedas por segundo, el cuello de botella pasa a ser el pool de conexiones (10) y el disco de PostgreSQL. En las mediciones de ADR-006 se vio una corrida con demoras de la base de hasta 27 s.
  - La versión en memoria de los tests sigue siendo "ingenua" (sin índice), así que no prueba la velocidad: eso lo prueban `ubicaciones-indice.test.ts` y estas mediciones.

## Decisión

**Opción E.** La búsqueda de candidatos se hace en PostgreSQL con un índice espacial, y el event loop solo espera. Lo que no hace falta en el momento (avisos, cobro) va por la cola de la outbox (opción D, ADR-007). Los números están en [docs/mediciones.md](../mediciones.md).

## Consecuencias

- **Ganamos:** el costo de una búsqueda depende de cuántos choferes hay cerca, no de cuántos hay en total, y el hilo de Node queda libre para las ubicaciones, `/health` y los demás viajes.
- **Perdemos:** dependemos de PostgreSQL para algo que antes era cálculo propio, y su rendimiento (pool, disco) pasa a ser el límite.
- **Queda más difícil:** cualquier cálculo nuevo sobre "todos los choferes" (un mapa de calor, por ejemplo) tiene que hacerse en la base o fuera del pedido, nunca recorriéndolos en el event loop.

## Qué nos haría cambiar de decisión

- Si la base se volviera el cuello de botella (el pool lleno, búsquedas que esperan conexión), pasaríamos a mantener las últimas ubicaciones **en memoria** con un índice por celdas (geohash) en un worker thread (opción C), y la base quedaría solo para el historial.
- Si las ubicaciones llegaran mucho más seguido, por ejemplo cada 200 ms, las guardaríamos en lote desde una cola (opción D).

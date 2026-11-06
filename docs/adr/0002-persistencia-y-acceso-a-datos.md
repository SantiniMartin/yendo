# ADR-002: Accedemos a PostgreSQL con SQL directo usando `pg`

- **Estado:** aceptado (05/11/2026)
- **Fecha:** 04/11/2026
- **Participaron:** Martin Santini (propuesta), Elias Morales (revisión y aceptación)

## Contexto

La base es PostgreSQL con PostGIS, levantada con Docker Compose (#2). Falta decidir cómo el código lee y escribe en ella. La decisión pesa en tres partes del enunciado:

- **El problema central (#16):** dos choferes no pueden quedarse con el mismo viaje. Para eso necesitamos transacciones explícitas y `SELECT ... FOR UPDATE`, y bloquear las filas siempre en el mismo orden para no generar deadlocks.
- **La búsqueda geográfica (#19):** se resuelve con funciones de PostGIS (`ST_DWithin`, `ST_Distance`) y un índice GiST sobre columnas `geography`.
- **La seguridad (#29):** tiene que haber un test de inyección SQL, así que todos los valores tienen que viajar como parámetros y nunca pegados en el texto de la consulta.

Además, la arquitectura es hexagonal (#7): el dominio habla con interfaces (puertos) y el acceso a la base queda encerrado en los adaptadores de `src/infra/db/`. Cualquiera de las opciones queda escondida detrás de esos puertos.

## Opciones consideradas

### Opción A: SQL directo con `pg` (node-postgres)

- **Ventajas:**
  - Escribimos exactamente la consulta que corre: los `FOR UPDATE`, el orden de los bloqueos y las funciones de PostGIS se ven en el código, sin capas en el medio.
  - Los parámetros (`$1`, `$2`) son la forma normal de pasar valores, así que la protección contra inyección SQL viene por defecto.
  - Es una sola dependencia, chica y estable. Ya la usamos para las migraciones (#2).
  - Lo que aprendemos es SQL, que sirve para la materia y para la defensa.
- **Desventajas:**
  - Los resultados no tienen tipos automáticos: hay que declarar a mano la forma de cada fila y convertirla a los objetos del dominio.
  - Hay más código repetido en los repositorios (armar el `INSERT`, mapear columnas).
  - Un error en el nombre de una columna aparece recién al correr la consulta, no al compilar. Lo cubrimos con los tests de integración.

### Opción B: query builder (Kysely)

- **Ventajas:**
  - Las consultas tienen tipos: un error en el nombre de una columna se ve al compilar.
  - Sigue estando cerca del SQL, y soporta transacciones y `FOR UPDATE`.
- **Desventajas:**
  - Hay que mantener los tipos de cada tabla sincronizados con las migraciones, o agregar un generador de tipos.
  - PostGIS no está soportado de forma nativa: las funciones geográficas igual se escriben como SQL crudo dentro del builder.
  - Es una capa más para aprender y explicar, con poco beneficio en un proyecto con pocas tablas.

### Opción C: ORM (Prisma o TypeORM)

- **Ventajas:**
  - Genera los tipos y las migraciones a partir de un esquema.
  - Para operaciones simples (crear, buscar por id) hay muy poco código.
- **Desventajas:**
  - Los bloqueos con `FOR UPDATE` y el orden de esos bloqueos quedan fuera del control directo, que es justo lo que se evalúa en el problema central.
  - El soporte de PostGIS es limitado: las columnas `geography` y sus funciones terminan en SQL crudo.
  - Tiende a meter sus propias clases en el dominio, que choca con la arquitectura hexagonal.
  - Ya tenemos migraciones en SQL propias (#2); un ORM trae su propio sistema.

## Decisión

Usamos **SQL directo con `pg`** (opción A). Lo elegimos porque las partes que más pesan en el trabajo (bloqueos, PostGIS e inyección SQL) se resuelven escribiendo SQL, y con `pg` ese SQL queda a la vista y parametrizado.

Reglas que salen de esta decisión:

1. Todo valor que venga de afuera va como parámetro (`$1`, `$2`...). Nunca se arma una consulta concatenando texto.
2. Solo los archivos de `src/infra/db/` importan `pg`. El dominio no lo conoce (lo verifica una regla de ESLint).
3. Cada repositorio de PostgreSQL tiene su versión en memoria y los dos pasan el mismo conjunto de tests (tests de contrato), así comprobamos que se comportan igual.

## Consecuencias

- **Ganamos:** control total sobre las transacciones y los bloqueos, uso directo de PostGIS y consultas fáciles de leer en la revisión de código.
- **Perdemos:** los tipos automáticos. Cada repositorio declara el tipo de sus filas y las convierte a mano. Un error en una columna lo detecta el test de integración, no el compilador.
- **Queda más difícil:** cambiar muchas consultas a la vez si se renombra una columna, porque hay que buscarlas en el texto.

## Qué nos haría cambiar de decisión

Que los repositorios crezcan tanto que los errores de columnas se vuelvan frecuentes. En ese caso se evalúa Kysely, que mantiene el control del SQL y suma tipos, y se reemplaza este ADR por uno nuevo.

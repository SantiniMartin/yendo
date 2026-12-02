# Guía de pruebas de Yendo

Esta guía es para probar la aplicación de punta a punta: qué hacer, en qué orden y qué se tiene que ver en cada paso. Está pensada para seguirse de arriba hacia abajo, en una sola terminal, con la base recién cargada.

- **Parte 1: pruebas automáticas.** Dos comandos que prueban casi todo solos.
- **Parte 2: la aplicación web.** El recorrido de un viaje con el navegador, como lo usaría una persona.
- **Parte 3: la API, caso por caso.** Cada regla del enunciado con el comando que la prueba y la respuesta que tiene que dar.
- **Parte 4: dónde se prueba cada requisito del enunciado.**

Grupo 6, Comisión 1: Elias Morales y Martin Santini.

---

## 0. Preparación (unos 5 minutos)

### Requisitos

- **Node.js 22.13 o superior** (`node -v`).
- **Docker con Docker Compose** (Docker Desktop en Windows o Mac).
- **Una terminal bash.** En Windows, **Git Bash** (viene con Git). Los comandos de la parte 3 no funcionan en PowerShell ni en cmd.
- **No hace falta instalar nada más:** para leer el JSON de las respuestas se usa Node.

### Levantar el servidor

```bash
git clone https://github.com/SantiniMartin/yendo.git
cd yendo
npm ci
cp .env.example .env
```

Para la parte 3, abrir `.env` y cambiar dos líneas:

```
RUTAS_DE_PRUEBA=true
LIMITE_AUTENTICACION_MAX=30
LIMITE_COSTOSOS_MAX=300
```

- `RUTAS_DE_PRUEBA=true` activa tres rutas que solo existen para demostrar comportamientos:
- provocar un error interno (caso 10.4);
- hacer que el próximo cobro se rechace (caso 7.1);
- un pedido lento para el apagado ordenado (caso 12.1).

  Con `false`, que es el valor por defecto, esas rutas no existen (404).
- `LIMITE_AUTENTICACION_MAX=30` sube el límite de intentos de login y registro por IP, que por defecto es 10 cada 15 minutos. Entre la demo, la web y los casos de esta guía se hacen unos 20, todos desde la misma IP. El límite se prueba en el caso 10.5.
- `LIMITE_COSTOSOS_MAX=300` hace lo mismo con los pedidos que cambian viajes, que por defecto son 30 por minuto. Copiando los comandos rápido se pasan.

```bash
docker compose up -d --wait   # PostgreSQL 17 + PostGIS, en el puerto 54320
npm run setup                 # crea el esquema y carga los usuarios de prueba
npm run dev                   # el servidor, en http://localhost:3000. Dejar esta terminal abierta
```

Las pruebas se hacen desde **otra terminal**, en la misma carpeta.

### Usuarios de prueba

Los crea `npm run setup`. Todos tienen la contraseña **`yendo1234`**.

| Rol | Email | Estado |
|---|---|---|
| pasajero | `pasajero@yendo.test` | |
| chofer | `chofer@yendo.test` | Habilitado, con un Toyota Etios blanco |
| chofer | `chofer.pendiente@yendo.test` | Todavía no habilitado por un admin |
| operador | `operador@yendo.test` | Personal: ve todo y cancela viajes |
| admin | `admin@yendo.test` | Personal: además habilita choferes |

### Para volver a empezar de cero

```bash
docker compose down -v && docker compose up -d --wait && npm run setup
```

Después hay que reiniciar `npm run dev`.

---

## Parte 1: pruebas automáticas

### 1.1 Los tests

```bash
npm test
```

**Resultado esperado:** todos en verde, más de 1100 tests en unos 30 segundos, divididos en tres niveles:

| Nivel | Qué prueba |
|---|---|
| `unitarias` | El dominio sin base ni HTTP: estados del viaje, tarifa, calificación, promedio, saga, retención |
| `api` | Cada ruta HTTP con supertest: permisos, validación, códigos de error, idempotencia, tiempo real |
| `integracion` | Contra PostgreSQL real: los mismos contratos de los repositorios, 50 choferes aceptando el mismo viaje a la vez, eventos, migraciones, la conexión que se cae |

Necesita la base levantada; `npm run setup` ya creó también la base de tests.

### 1.2 La demo automática

Con el servidor corriendo (`npm run dev`):

```bash
npm run demo
```

**Resultado esperado:** 23 pasos con ✔. Cada paso muestra el pedido, la respuesta y el código HTTP. Recorre un viaje entero:
- login;
- estimación y pedido con Idempotency-Key, y el reintento que no lo duplica;
- aceptación, ubicaciones y ubicaciones en lote;
- finalización con la tarifa final explicada;
- cobro, calificaciones (la segunda da 409) e historial.

Se puede correr varias veces.

---

## Parte 2: la aplicación web

### 2.0 Levantarla

En otra terminal, con el servidor corriendo:

```bash
cd web
npm install
npm run dev        # http://localhost:5173
```

Abrir **dos ventanas del navegador**, una de ellas en modo incógnito para que no compartan la sesión:

- **Ventana A:** entrar como `pasajero@yendo.test`.
- **Ventana B:** entrar como `chofer@yendo.test`.

### 2.1 Pedir un viaje (pasajero, ventana A)

1. En **"¿A dónde vamos?"**, elegir un lugar de Resistencia en **Desde** y otro en **Hasta**.
   - **Se ve:** el precio **Estimado**, con la distancia y el tiempo. Lo calcula el servidor; el navegador no manda precios.
2. Tocar **Pedir viaje**.
   - **Se ve:** el viaje en estado `solicitado`, que se actualiza solo.

### 2.2 Aceptar y llevar el viaje (chofer, ventana B)

1. Tocar **Empezar a trabajar**.
   - **Se ve:** "Estás disponible", y en **Viajes que esperan chofer** aparece el del pasajero.
2. Tocar **Aceptar**.
   - **En la ventana A, sin recargar:** el viaje pasa a `asignado`, con el chofer. Es el tiempo real, con Server-Sent Events.
3. Tocar **Voy a buscarlo** y después **Subió el pasajero**.
   - **En la ventana A:** cada cambio de estado aparece solo.
   - Mientras el viaje está en curso, la pantalla del chofer manda su ubicación cada 2 segundos simulando el recorrido. El pasajero la ve moverse.
4. **Corte de señal del chofer:**
   - Tildar **Simular sin señal**, esperar unos 10 segundos y destildarla.
   - Mientras está tildada, las ubicaciones se guardan en una cola. Al destildarla se mandan todas juntas, cada una con su hora (`POST /choferes/:id/ubicaciones`), y cuentan para la distancia de la tarifa final.
5. Tocar **Finalizar viaje**.

### 2.3 Tarifa final, cobro y calificación (pasajero, ventana A)

1. **Se ve:** el precio **Estimado** y el **Final**, con la diferencia explicada en una frase. Por ejemplo, "Costó $X más que la estimación: el recorrido fue 0,3 km más largo".
2. **Se ve:** el cobro **aprobado**. La saga cobra y le liquida el 80% al chofer.
3. En **¿Cómo estuvo el viaje?**, elegir de 1 a 5 estrellas.
   - **Se puede probar el doble clic:** un clic muy rápido dos veces no crea dos calificaciones.
   - El chofer, en la ventana B, también puede calificar al pasajero.
4. **Mis viajes** muestra el historial.

### 2.4 Corte de internet del pasajero

1. En la ventana A, abrir las herramientas del navegador (F12), pestaña **Red**, y elegir **Sin conexión**.
   - **Se ve:** arriba, "Sin conexión, reintentando…".
2. Pedir un viaje y, a los pocos segundos, volver a **Sin limitación**.
   - **Se ve:** el pedido se manda solo al volver la conexión, y **se crea un solo viaje**. Los reintentos usan la misma `Idempotency-Key`.
   - El seguimiento en vivo se reconecta solo y recupera los cambios que se perdió, con `Last-Event-ID`.

### 2.5 Panel del operador

1. Salir y entrar como `operador@yendo.test`.
   - **Se ve:** los viajes que no terminaron.
2. Cancelar uno con un **Motivo**, eligiendo si fue **A pedido del pasajero** o **A pedido del chofer**.
   - **Se ve:** el pasajero, en su ventana, ve la cancelación en vivo.

---

## Parte 3: la API, caso por caso

Todos los comandos van **en la misma terminal y en orden**: cada caso usa variables de los anteriores. El servidor tiene que estar corriendo con `RUTAS_DE_PRUEBA=true`.

Cada pedido muestra la respuesta y, en la última línea, el código HTTP (`→ HTTP 200`). Lo que hay que mirar está marcado como **Esperado**.

### 3.0 Funciones de ayuda (pegar una vez)

```bash
API=http://localhost:3000

# pedir MÉTODO RUTA TOKEN [CUERPO] [más opciones de curl]
# Muestra el cuerpo de la respuesta y, abajo, el código HTTP.
pedir() {
  local metodo=$1 ruta=$2 token=$3 cuerpo=$4
  shift $(( $# < 4 ? $# : 4 ))
  curl -s -X "$metodo" "$API$ruta" -H 'Content-Type: application/json' \
    ${token:+-H "Authorization: Bearer $token"} ${cuerpo:+-d "$cuerpo"} \
    -w '\n→ HTTP %{http_code}\n' "$@"
}
# Lee un campo del JSON (por ejemplo: ... | campo token). Así no hace falta jq.
campo() { head -n 1 | node -pe "JSON.parse(require('fs').readFileSync(0, 'utf8')).$1"; }
# Una Idempotency-Key nueva.
clave() { node -p 'crypto.randomUUID()'; }
login() { pedir POST /auth/login '' "{\"email\":\"$1\",\"contrasena\":\"yendo1234\"}" | campo token; }
# Base de datos (para simular el paso del tiempo en los casos 8.4 y 11.2).
sql() { docker compose exec -T db psql -U yendo -d yendo -c "$1"; }

# Resistencia: de la Plaza 25 de Mayo hacia el sur.
RUTA='{"origen":{"lat":-27.4514,"lng":-58.9867},"destino":{"lat":-27.4664,"lng":-58.985}}'

P=$(login pasajero@yendo.test)
C=$(login chofer@yendo.test)
O=$(login operador@yendo.test)
A=$(login admin@yendo.test)
CHOFER=$(pedir GET /usuarios/yo "$C" | campo id)
echo "chofer: $CHOFER"
```

**Esperado:** se imprime un id de chofer (un UUID). Las sesiones duran 60 minutos.

> Si hay que repetir la guía, conviene reiniciar el servidor (Ctrl+C y `npm run dev`). El contador del límite de login vive en memoria, y el caso 10.5 lo agota a propósito.

### 1. Salud del servidor

**1.1. El servidor está vivo y la base, lista.**

```bash
pedir GET /health
pedir GET /ready
```

**Esperado:** los dos dan 200. `/ready` da 503 si la base no contesta o falta aplicar alguna migración. Se puede probar con `docker compose stop db`, y después `docker compose start db`: se recupera solo.

**1.2. Cada respuesta trae un id de pedido.**

```bash
curl -si $API/health | grep -i '^x-request-id'
```

**Esperado:** un encabezado `X-Request-Id`. Es el mismo id que aparece en los logs del servidor, en JSON, para ese pedido.

### 2. Registro, login y permisos

**2.1. Nadie se registra como personal.**

```bash
pedir POST /auth/registro '' '{"rol":"admin","email":"yo@yendo.test","nombre":"Yo","contrasena":"12345678"}'
```

**Esperado:** 400 `datos_invalidos`. Por la API solo se registran pasajeros y choferes.

**2.2. Contraseña incorrecta.**

```bash
pedir POST /auth/login '' '{"email":"pasajero@yendo.test","contrasena":"otra-cosa"}'
```

**Esperado:** 401 `credenciales_invalidas`. El mismo mensaje que con un email que no existe, para no revelar qué emails están registrados.

**2.3. Sin token.**

```bash
pedir GET /usuarios/yo
```

**Esperado:** 401 `no_autenticado`.

**2.4. Un recurso de otro da 404, no 403.**

```bash
pedir GET /usuarios/$CHOFER "$P"
```

**Esperado:** 404 `no_encontrado`. El pasajero no puede ver al chofer, y la respuesta es la misma que si no existiera, para no confirmar que el id existe. El operador sí puede:

```bash
pedir GET /usuarios/$CHOFER "$O"
```

**Esperado:** 200.

**2.5. Una operación que no es para su rol da 403.**

```bash
pedir GET /choferes/pendientes "$P"
pedir GET /choferes/pendientes "$A"
```

**Esperado:**
- el pasajero recibe 403 `sin_permiso`;
- el admin recibe 200, con la lista en la que está `chofer.pendiente@yendo.test`.

**2.6. Un chofer nuevo no trabaja hasta que lo habilitan.**

```bash
N=$RANDOM
R=$(pedir POST /auth/registro '' "{\"rol\":\"chofer\",\"email\":\"chofer$N@yendo.test\",\"nombre\":\"Segundo Chofer\",\"contrasena\":\"yendo1234\",\"vehiculo\":{\"patente\":\"AA$((N % 900 + 100))ZZ\",\"marca\":\"Fiat\",\"modelo\":\"Cronos\",\"color\":\"Gris\"}}")
echo "$R"
CHOFER2=$(echo "$R" | campo id)
C2=$(pedir POST /auth/login '' "{\"email\":\"chofer$N@yendo.test\",\"contrasena\":\"yendo1234\"}" | campo token)
pedir PUT /choferes/$CHOFER2/disponibilidad "$C2" '{"disponible":true}'
```

**Esperado:**
- el registro da 201;
- ponerse disponible da 403 `chofer_no_habilitado`.

Lo habilita el admin:

```bash
pedir POST /choferes/$CHOFER2/habilitar "$A"
pedir PUT /choferes/$CHOFER2/disponibilidad "$C2" '{"disponible":true}'
```

**Esperado:** 200 y 200.

### 3. Pedir un viaje: tarifa e idempotencia

**3.1. La estimación la calcula el servidor.**

```bash
pedir POST /viajes/estimar "$P" "$RUTA"
```

**Esperado:** 200 con `distanciaMetros`, `duracionSegundos` y `tarifaCentavos`. El dinero va siempre en centavos enteros. Con la tarifa del `.env` ($800 de base, $350 por km, $80 por minuto, $1.500 de mínimo) este viaje sale alrededor de $1.700.

**3.2. Pedir un viaje exige una Idempotency-Key.**

```bash
pedir POST /viajes "$P" "$RUTA"
```

**Esperado:** 400 `idempotency_key_requerida`.

**3.3. El mismo pedido con la misma clave no crea dos viajes.** Simula que se cortó la red y la aplicación reintentó.

```bash
K=$(clave)
R=$(pedir POST /viajes "$P" "$RUTA" -H "Idempotency-Key: $K"); echo "$R"
V1=$(echo "$R" | campo id)
pedir POST /viajes "$P" "$RUTA" -H "Idempotency-Key: $K" -D - | grep -iE '^idempotent-replayed|"id"'
```

**Esperado:**
- el primero da 201;
- el segundo devuelve **el mismo id**, con el encabezado `Idempotent-Replayed: true`.

**3.4. La misma clave con otro pedido es un error.**

```bash
pedir POST /viajes "$P" '{"origen":{"lat":-27.46,"lng":-58.98},"destino":{"lat":-27.47,"lng":-58.99}}' -H "Idempotency-Key: $K"
```

**Esperado:** 422 `idempotency_key_reutilizada`.

**3.5. Viajes imposibles.**

```bash
pedir POST /viajes/estimar "$P" '{"origen":{"lat":-27.45,"lng":-58.98},"destino":{"lat":-27.45,"lng":-58.98}}'
pedir POST /viajes/estimar "$P" '{"origen":{"lat":-27.45,"lng":-58.98},"destino":{"lat":-31.4,"lng":-64.18}}'
```

**Esperado:**
- el primero da 400 `viaje_sin_distancia`, porque el origen es igual al destino;
- el segundo da 400 `viaje_demasiado_largo`: Resistencia a Córdoba supera los 100 km.

### 4. El problema central: dos choferes aceptan el mismo viaje

**4.1. Los dos choferes, disponibles y con ubicación.**

```bash
pedir PUT /choferes/$CHOFER/disponibilidad "$C" '{"disponible":true}'
pedir PUT /choferes/$CHOFER/ubicacion "$C" '{"lat":-27.4520,"lng":-58.9860}'
pedir PUT /choferes/$CHOFER2/ubicacion "$C2" '{"lat":-27.4530,"lng":-58.9870}'
pedir GET /viajes/solicitados "$C"
```

**Esperado:** 200 en todos, y en `solicitados` aparece el viaje `$V1`.

**4.2. Los dos aceptan exactamente a la vez.**

```bash
pedir POST /viajes/$V1/aceptar "$C"  > carrera1.txt &
pedir POST /viajes/$V1/aceptar "$C2" > carrera2.txt &
wait; cat carrera1.txt; echo; cat carrera2.txt; rm carrera1.txt carrera2.txt
```

**Esperado:** **uno solo** da 200; el otro da 409 `viaje_no_disponible`. Nunca dos 200.
- El viaje se bloquea con `SELECT ... FOR UPDATE` mientras se acepta (ADR-004).
- Además, un índice único impide que un chofer tenga dos viajes activos.
- Con 50 choferes a la vez lo prueban `tests/integracion/concurrencia.test.ts` y `npm run medir:carrera` (ver la parte 13).

**4.3. Quién ganó, y el operador libera el viaje.**

```bash
GANADOR=$(pedir GET /viajes/$V1 "$O" | campo choferId)
echo "ganó: $GANADOR"
pedir POST /viajes/$V1/cancelar-operador "$O" '{"motivo":"Prueba de concurrencia terminada","aPedidoDe":"chofer"}'
```

**Esperado:**
- se imprime el id del chofer que ganó (`$CHOFER` o `$CHOFER2`);
- la cancelación da 200, con el viaje en `cancelado_por_chofer` y el motivo en el `historial`.

**4.4. Una cancelación sin motivo no se acepta.**

```bash
pedir POST /viajes/$V1/cancelar "$P" '{"motivo":""}'
```

**Esperado:** 400 `datos_invalidos` (el motivo es obligatorio). El viaje además ya terminó: con motivo daría 409 `transicion_invalida`.

### 5. Un viaje completo, seguido en tiempo real

**5.1. El pasajero pide y empieza a seguir el viaje.**

```bash
R=$(pedir POST /viajes "$P" "$RUTA" -H "Idempotency-Key: $(clave)"); echo "$R"
V2=$(echo "$R" | campo id)
curl -sN $API/viajes/$V2/seguimiento -H "Authorization: Bearer $P" > seguimiento.txt &
```

El seguimiento queda escuchando en segundo plano y anota todo en `seguimiento.txt`. Es el mismo canal que usa la aplicación web (Server-Sent Events).

**5.2. Otro chofer no puede ver el viaje.**

```bash
pedir GET /viajes/$V2 "$C2"
```

**Esperado:** 404. Un chofer solo ve los viajes que aceptó.

**5.3. El chofer acepta y sale a buscar al pasajero.**

```bash
pedir POST /viajes/$V2/aceptar "$C"
pedir POST /viajes/$V2/en-camino "$C"
```

**Esperado:** 200 y 200.

**5.4. Reconexión: el pasajero recupera lo que se perdió.** Simula que al pasajero se le cortó la conexión justo después del primer cambio de estado y se reconecta. Manda el id del último evento que vio, como hace el navegador solo.

```bash
sleep 1
PRIMER_ID=$(grep -m1 '^id:' seguimiento.txt | cut -c5-)
curl -sN --max-time 3 $API/viajes/$V2/seguimiento -H "Authorization: Bearer $P" -H "Last-Event-ID: $PRIMER_ID"
```

**Esperado:**
- primero `event: viaje`, con el viaje como está ahora (`chofer_en_camino`);
- después **solo el cambio que se perdió** (`ChoferEnCamino`), sin repetir `ViajeAsignado`, que ya había visto;
- por último, la última ubicación conocida del chofer (`event: ubicacion`).

La conexión queda abierta esperando más cambios; `--max-time 3` la corta a los 3 segundos. Si el viaje ya hubiera terminado, el servidor mandaría el viaje completo, con todo su historial, y cerraría.

**5.5. El viaje empieza, y no puede empezar dos veces.**

```bash
pedir POST /viajes/$V2/iniciar "$C"
pedir POST /viajes/$V2/iniciar "$C"
```

**Esperado:** 200, y el segundo da 409 `transicion_invalida`. Los estados siguen una máquina de estados (`docs/modelo.md`).

**5.6. El recorrido, con un corte de señal en el medio.**

```bash
sleep 3   # unos segundos de viaje
pedir PUT /choferes/$CHOFER/ubicacion "$C" '{"lat":-27.4540,"lng":-58.9865}'
LOTE=$(node -e '
  const ahora = Date.now(), hace = (s) => new Date(ahora - s * 1000).toISOString();
  console.log(JSON.stringify({ ubicaciones: [
    { lat: -27.4570, lng: -58.9862, tomadaEn: hace(2) },
    { lat: -27.4600, lng: -58.9858, tomadaEn: hace(1) },
    { lat: -27.4500, lng: -58.9800, tomadaEn: hace(60 * 60) },
    { lat: -27.4630, lng: -58.9854, tomadaEn: new Date(ahora + 3600e3).toISOString() },
  ]}));')
pedir POST /choferes/$CHOFER/ubicaciones "$C" "$LOTE"
pedir PUT /choferes/$CHOFER/ubicacion "$C" '{"lat":-27.4664,"lng":-58.9850}'
```

**Esperado:**
- 200 en las tres;
- el lote responde `{"recibidas":4,"guardadas":3,"descartadas":1}`:
  - las dos primeras son las que el teléfono juntó sin señal, cada una con su hora;
  - la de hace una hora se descarta, porque el máximo es 15 minutos;
  - la que viene "del futuro" (el reloj del teléfono adelantado) se guarda con la hora del servidor.

**5.7. El chofer finaliza: tarifa final.**

```bash
pedir POST /viajes/$V2/finalizar "$C"
```

**Esperado:** 200 con `tarifaFinal`:
- `distanciaMetros` es la distancia real, medida uniendo en orden las ubicaciones que mandó el chofer, incluidas las del lote;
- `duracionSegundos` es el tiempo real;
- `tarifaCentavos` es la tarifa final;
- `diferencia.explicacion` explica en una frase por qué costó más o menos que lo estimado.

Se calcula con la misma fórmula que la estimación. Como este viaje duró segundos, normalmente sale la tarifa mínima.

**5.8. Lo que vio el pasajero en vivo.**

```bash
sleep 1; cat seguimiento.txt; rm seguimiento.txt
```

**Esperado:**
- primero `event: viaje`, con el viaje completo;
- un `event: estado` por cada cambio (asignado, chofer en camino, en curso, finalizado), cada uno con su `id:`;
- entre medio, `event: ubicacion` con la posición del chofer.

Cuando el viaje terminó, el servidor cerró la conexión solo.

**5.9. El cobro (saga).**

```bash
pedir GET /viajes/$V2 "$P" | grep -o '"cobro":{[^}]*}'
```

**Esperado:** `"cobro":{"estado":"aprobado",...}` con el monto de la tarifa final. El cobro lo hace un consumidor de eventos (outbox), no el pedido de finalizar. Si sale `null`, esperar un segundo y repetir.

### 6. Calificaciones (variante F)

**6.1. Doble clic: dos calificaciones iguales a la vez.**

```bash
pedir POST /viajes/$V2/calificacion "$P" '{"puntaje":5}' > clic1.txt &
pedir POST /viajes/$V2/calificacion "$P" '{"puntaje":5}' > clic2.txt &
wait; cat clic1.txt; echo; cat clic2.txt; rm clic1.txt clic2.txt
```

**Esperado:** una da 201 y la otra 409 `calificacion_duplicada`. La base lo impide con una restricción `UNIQUE (viaje_id, parte)`.

**6.2. Puntaje inválido y viaje no finalizado.**

```bash
pedir POST /viajes/$V2/calificacion "$C" '{"puntaje":6}'
pedir POST /viajes/$V1/calificacion "$P" '{"puntaje":4}'
```

**Esperado:**
- el primero da 400 `datos_invalidos` (de 1 a 5);
- el segundo da 409 `viaje_no_calificable`, porque `$V1` se canceló y nunca se hizo.

**6.3. Anonimato.**

```bash
pedir GET /usuarios/yo "$C"
pedir GET "/choferes/cercanos?lat=-27.4664&lng=-58.985&radioMetros=3000&limite=5" "$O"
```

**Esperado:**
- el chofer **no ve** su promedio, porque comparándolo antes y después sabría qué le pusieron;
- el operador sí ve el promedio en la búsqueda de cercanos, sin saber quién calificó.

**6.4. Fuera de la ventana de 24 horas.** Para no esperar un día, se corre la fecha de finalización en la base:

```bash
sql "UPDATE viaje_cambios SET fecha = fecha - interval '25 hours' WHERE viaje_id = '$V2' AND hacia = 'finalizado'"
pedir POST /viajes/$V2/calificacion "$C" '{"puntaje":4}'
```

**Esperado:** `UPDATE 1` y después 409 `fuera_de_ventana`. El plazo se configura con `CALIFICACION_VENTANA_HORAS`.

### 7. Cobro rechazado: la compensación de la saga

**7.1. El próximo cobro se rechaza.**

```bash
pedir POST /pruebas/pagos/rechazar-proximo
R=$(pedir POST /viajes "$P" "$RUTA" -H "Idempotency-Key: $(clave)"); echo "$R"
V3=$(echo "$R" | campo id)
pedir POST /viajes/$V3/aceptar "$C"
pedir POST /viajes/$V3/en-camino "$C"
pedir POST /viajes/$V3/iniciar "$C"
pedir POST /viajes/$V3/finalizar "$C"
sleep 1
pedir GET /viajes/$V3 "$P" | grep -o '"cobro":{[^}]*}'
```

**Esperado:**
- 204 al pedir el rechazo, y 201 y 200 en el viaje;
- el cobro queda en `"estado":"rechazado"`. Es la compensación: al chofer no se le liquida.

**7.2. Con un pago pendiente no se puede pedir otro viaje.**

```bash
pedir POST /viajes "$P" "$RUTA" -H "Idempotency-Key: $(clave)"
```

**Esperado:** 409 `pago_pendiente`.

**7.3. El pasajero paga y queda habilitado.**

```bash
pedir POST /viajes/$V3/pagar "$P"
pedir POST /viajes/$V3/pagar "$P"
pedir POST /viajes "$P" "$RUTA" -H "Idempotency-Key: $(clave)"
```

**Esperado:**
- pagar da 200 con `"estado":"aprobado"`;
- pagar de nuevo da 409 `sin_pago_pendiente`;
- el pasajero ya puede pedir otro viaje (201). Ese viaje lo cancelamos en el caso 9.1.

### 8. Ubicaciones y choferes cercanos

**8.1. Solo el personal busca choferes.**

```bash
pedir GET "/choferes/cercanos?lat=-27.4664&lng=-58.985&radioMetros=2000&limite=5" "$P"
```

**Esperado:** 403. La ubicación de los choferes es un dato sensible.

**8.2. Un chofer no manda la ubicación de otro.**

```bash
pedir PUT /choferes/$CHOFER/ubicacion "$C2" '{"lat":-27.45,"lng":-58.98}'
```

**Esperado:** 404.

**8.3. La búsqueda.**

```bash
pedir GET "/choferes/cercanos?lat=-27.4664&lng=-58.985&radioMetros=5000&limite=5" "$O"
```

**Esperado:** 200, con los choferes disponibles, sin viaje activo y que mandaron su ubicación en los últimos 2 minutos, del más cercano al más lejano, con `distanciaMetros`.
- Usa PostGIS con un índice espacial (ADR-006).
- Si un chofer dejó de mandar su ubicación hace más de 2 minutos, no aparece.

### 9. Cancelaciones

**9.1. El pasajero cancela su viaje.**

```bash
V4=$(pedir GET /viajes/mios "$P" | campo 'viajes.find(v => v.estado === "solicitado").id')
pedir POST /viajes/$V4/cancelar "$P" '{}'
pedir POST /viajes/$V4/cancelar "$P" '{"motivo":"Me llevaron en auto"}'
```

**Esperado:** 400 sin motivo, y 200 con motivo. El viaje queda en `cancelado_por_pasajero`, con quién, cuándo y por qué en su `historial`.

**9.2. El historial solo crece.** El historial de cambios (`viaje_cambios`) nunca se modifica ni se borra desde la aplicación.

```bash
pedir GET /viajes/$V4 "$P" | grep -o '"historial":\[.*\]'
```

**Esperado:** el único cambio, de `solicitado` a `cancelado_por_pasajero`, con actor `pasajero` y el motivo.

### 10. Seguridad y errores

**10.1. Campos de más, y `__proto__`.**

```bash
pedir POST /viajes/estimar "$P" '{"origen":{"lat":-27.45,"lng":-58.98},"destino":{"lat":-27.46,"lng":-58.98},"tarifaCentavos":1}'
pedir POST /auth/registro '' '{"rol":"pasajero","email":"x@yendo.test","nombre":"X","contrasena":"12345678","__proto__":{"rol":"admin"}}'
```

**Esperado:** 400 `datos_invalidos` en los dos. Los esquemas son estrictos: un campo que no está en el esquema se rechaza en vez de ignorarse (no se puede mandar el precio), y `__proto__` no llega a ningún objeto.

**10.2. JSON roto y cuerpo enorme.**

```bash
pedir POST /viajes/estimar "$P" '{"origen":'
pedir POST /viajes/estimar "$P" "$(node -e 'console.log(JSON.stringify({x: "a".repeat(20000)}))')"
```

**Esperado:** 400 `pedido_invalido` y 413 `pedido_invalido` (el máximo es 10 kB).

**10.3. Inyección SQL.**

```bash
pedir POST /auth/login '' "{\"email\":\"' OR 1=1 --\",\"contrasena\":\"x\"}"
pedir GET "/viajes/1%27%20OR%20%271%27=%271" "$O"
```

**Esperado:** 401 y 400. Todas las consultas usan parámetros (`$1`), nunca texto concatenado, y los ids mal formados se rechazan antes de llegar a la base.

**10.4. Un error inesperado no muestra detalles internos.**

```bash
pedir GET /pruebas/error
```

**Esperado:**
- 500 `error_interno`, con un mensaje genérico y un `requestId`;
- en la terminal del servidor, el detalle completo con **ese mismo** `requestId`. El cliente nunca ve la consulta ni la traza.

**10.5. Límite de intentos de login.** Agota el límite: dejarlo para el final, o reiniciar el servidor después.

```bash
for i in $(seq 1 35); do pedir POST /auth/login '' '{"email":"pasajero@yendo.test","contrasena":"mal"}' | tail -n 1; done
```

**Esperado:** varios `401` y, al pasar el límite (`LIMITE_AUTENTICACION_MAX`), solo `429` (`demasiados_pedidos`). Hay tres límites por IP (`.env`):
- login y registro;
- pedir viajes;
- el resto.

**10.6. Encabezados de seguridad.**

```bash
curl -sI $API/health | grep -iE "x-content-type-options|x-frame-options|content-security-policy|strict-transport"
```

**Esperado:** los encabezados de helmet. CORS solo deja entrar a los orígenes de `CORS_ORIGENES`.

### 11. Retención de las ubicaciones (#22)

Las ubicaciones crudas se guardan 7 días. Después se resumen por chofer y por día y se borran (`docs/retencion.md`). El servidor lo hace solo una vez por hora; también se puede correr a mano.

**11.1. Sin ubicaciones viejas no hace nada.**

```bash
npm run retencion
```

**Esperado:** "0 ubicaciones resumidas y borradas".

**11.2. Con ubicaciones de hace 10 días.** Se simula el paso del tiempo en la base:

```bash
sql "UPDATE ubicaciones SET registrada_en = registrada_en - interval '10 days' WHERE chofer_id = '$CHOFER'"
npm run retencion
sql "SELECT dia, puntos, metros FROM ubicaciones_resumen_diario WHERE chofer_id = '$CHOFER'"
sql "SELECT count(*) FROM ubicaciones WHERE chofer_id = '$CHOFER'"
```

**Esperado:**
- la retención resume y borra las ubicaciones;
- queda una fila de resumen con los puntos y los metros de ese día;
- en `ubicaciones` quedan 0 de ese chofer.

La última ubicación de cada chofer, que es la que se usa para buscar, no se toca.

### 12. Apagado ordenado

**12.1. Un pedido en curso termina antes de que el servidor se apague.**

```bash
pedir GET "/pruebas/lento?ms=5000" &
```

Enseguida, en la terminal del servidor, apretar **Ctrl+C**.

**Esperado:**
- el servidor deja de aceptar pedidos nuevos;
- el pedido lento **igual responde** (200 `{"esperadoMs":5000}`);
- recién después el servidor se cierra, cerrando también el seguimiento en vivo, los consumidores de eventos y la conexión a la base.

El plazo máximo se configura con `PLAZO_APAGADO_MS`.

Volver a levantar el servidor con `npm run dev`.

### 13. Carga y mediciones (opcional, tarda unos minutos)

Los números, las hipótesis y los comandos exactos están en [docs/mediciones.md](docs/mediciones.md).

**13.1. La carrera con 50 choferes.** Usa la base de tests y no necesita el servidor.

```bash
npm run medir:carrera -- --choferes 50 --rondas 100
```

**Esperado:** una tabla con dos filas:
- `final` (con el bloqueo): `rondasConMasDeUnGanador` en **0**;
- `ingenua` (sin el bloqueo): más de un "ganador" por ronda.

**13.2. Muchos choferes conectados.**

Reiniciar el servidor con un límite general alto, porque el simulador manda todo desde una sola IP:

```bash
LIMITE_GENERAL_MAX=1000000 npm run dev
```

En otra terminal:

```bash
npm run simular -- --choferes 500 --duracion-s 30
npm run simular -- --limpiar     # después: borra los usuarios simulados
```

**Esperado:**
- al terminar, una tabla con los pedidos por tipo (ubicaciones, búsquedas, pedir viaje, hasta asignación, /health), todos exitosos, con sus tiempos p50, p95 y p99;
- la línea `Servidor:` con el lag del event loop y la memoria del proceso;
- el p95 de **hasta asignación** por debajo de 500 ms, que es el objetivo. En nuestras corridas dio entre 53 y 95 ms.

---

## Parte 4: dónde se prueba cada requisito

| Requisito del enunciado | Caso de esta guía | Tests automáticos |
|---|---|---|
| Registro, login y roles | 2.1 a 2.6 | `tests/http/auth.test.ts`, `tests/http/autorizacion.test.ts` |
| Autorización por recurso (404) | 2.4, 5.2, 8.2 | `tests/http/autorizacion.test.ts` |
| Estados del viaje e historial que solo crece | 5.3, 5.5, 9.1, 9.2 | `tests/dominio/viaje.test.ts` |
| Tarifa estimada y final | 3.1, 3.5, 5.7 | `tests/dominio/tarifa.test.ts`, `tests/dominio/finalizacion.test.ts` |
| Idempotency-Key | 3.2 a 3.4 | `tests/integracion/idempotencia.test.ts` (50 pedidos a la vez) |
| **Sin doble asignación (6.3)** | **4.2**, 13.1 | `tests/integracion/concurrencia.test.ts` (50 choferes) |
| Ubicaciones y búsqueda geográfica | 4.1, 8.1 a 8.3 | `tests/contratos/ubicacion-repositorio.ts`, `tests/integracion/ubicaciones-indice.test.ts` |
| Cortes de red (ubicaciones en lote, reintentos) | 3.3, 5.4, 5.6, parte 2.4 | `tests/http/cortes-de-red.test.ts` |
| Tiempo real con reconexión | 5.4, 5.8, parte 2.2 | `tests/http/seguimiento.test.ts`, `tests/adaptadores/seguimiento.test.ts` |
| Eventos con outbox | 5.8, 5.9 | `tests/integracion/eventos.test.ts` |
| Saga del cobro y compensación | 5.9, 7.1 a 7.3 | `tests/dominio/saga-cobro.test.ts`, `tests/http/cobro.test.ts` |
| **Variante F: calificación, ventana, doble clic** | **6.1 a 6.4** | `tests/contratos/calificacion-repositorio.ts`, `tests/http/calificaciones.test.ts` |
| Variante F: promedio y anonimato | 6.3 | `tests/http/promedio.test.ts` |
| Validación y seguridad | 10.1 a 10.6 | `tests/seguridad/` |
| Errores con requestId y logs | 1.2, 10.4 | `tests/http/errores.test.ts` |
| Configuración, salud y apagado ordenado | 1.1, 12.1 | `tests/config.test.ts`, `tests/salud.test.ts`, `tests/apagado.test.ts` |
| Retención de ubicaciones (6.4) | 11.1, 11.2 | `tests/contratos/ubicacion-repositorio.ts`, `tests/adaptadores/retencion.test.ts` |
| Tarea pesada y mediciones (6.6, 7.2) | 13.1, 13.2 | `docs/mediciones.md` |

**Exención (grupo de dos):** las ofertas a choferes con tiempo límite (#20). Hoy los choferes ven los viajes que esperan chofer (`GET /viajes/solicitados`) y la carrera por aceptarlos se resuelve como en el caso 4.2. La justificación está en el README.

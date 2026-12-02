# ADR-012: Cuatro niveles de pruebas, E2E con Playwright y carga con el simulador propio

- **Estado:** propuesto (01/12/2026)
- **Fecha:** 01/12/2026
- **Participaron:** Martin Santini (propuesta, niveles y E2E), Elias Morales (simulador y mediciones, revisión)

## Contexto

El enunciado pide pruebas en varios niveles: tests concurrentes del problema central (#17), integración con la base real (#30), seguridad (#29), End-to-End (#44) y mediciones bajo carga (6.6, #24). Cada nivel encuentra errores distintos y cuesta distinto:

- Un test del dominio corre en milisegundos, pero no ve un SQL mal escrito.
- Un test contra PostgreSQL ve el SQL, las transacciones y los bloqueos, pero necesita Docker y tarda más.
- Un test con un navegador ve lo que ve la persona: que el frontend, el proxy, el tiempo real y la API encajen. Pero es el más lento y el que más se rompe por cosas que no son errores (tiempos, puertos, límites).
- Una medición bajo carga no prueba que algo esté bien: dice cuánto aguanta.

Hay que decidir qué se prueba en cada nivel, con qué herramientas, y cómo se corre cada uno en local y en el CI.

## Opciones consideradas

### Qué niveles

#### Opción A: pirámide de cuatro niveles más la carga aparte

1. **unitarias** (`tests/dominio`, `tests/adaptadores`): reglas, estados, tarifa, promedio, saga. Sin HTTP ni base.
2. **api** (`tests/http`, `tests/seguridad`): la app de Express entera por HTTP (supertest), con los adaptadores en memoria. Rutas, validación, permisos, errores, límites de tasa.
3. **integracion** (`tests/integracion`): contra PostgreSQL. Los mismos contratos de repositorio que corren en memoria, la concurrencia, los flujos completos por HTTP con la composición del servidor y la inyección SQL.
4. **e2e** (`e2e/`): un navegador usa el frontend contra la API compilada y la base.

La carga (simulador) no es un test que pasa o falla: es una medición documentada.

- **Ventajas:**
  - Cada error se encuentra en el nivel más barato que puede verlo: una regla del dominio rota falla en milisegundos, sin levantar nada.
  - Los contratos de repositorio que corren contra memoria y contra PostgreSQL garantizan que los tests de api (rápidos, en memoria) prueban el mismo comportamiento que tendría la base.
  - Los E2E son pocos: solo lo que ningún otro nivel ve.
- **Desventajas:**
  - Cuatro lugares donde buscar un test, y hay que decidir en cuál va cada uno.
  - Los adaptadores en memoria son código que hay que mantener y que puede diferir de PostgreSQL. Los contratos lo acotan, pero no lo eliminan.

#### Opción B: todo contra la base real (integración y E2E), sin memoria

- **Ventajas:** no hay adaptadores en memoria que mantener, y nada puede diferir de producción.
- **Desventajas:** cada test necesita Docker y una base vacía. Los más de mil tests actuales tardarían varias veces más. Un error de validación se encontraría recién después de levantar todo.

#### Opción C: solo unitarias y api en memoria

- **Ventajas:** rápido, sin Docker en ningún lado.
- **Desventajas:** no prueba el SQL, ni los bloqueos de la aceptación (ADR-004), ni la suma atómica del promedio (ADR-009), ni la outbox (ADR-007). Los errores que más nos importan son justamente de concurrencia en la base.

### Herramienta de los E2E

#### Opción 1: Playwright

- **Ventajas:** varios contextos de navegador en el mismo test, así el pasajero y el chofer usan sesiones separadas a la vez y cada uno ve en vivo lo que hace el otro. Espera sola a que aparezcan los elementos. Trazas, capturas y video de lo que falla. Levanta los servidores que necesita (`webServer`).
- **Desventajas:** baja navegadores (unos 150 MB) y suma una dependencia de desarrollo grande.

#### Opción 2: Cypress

- **Ventajas:** muy conocido, con una buena interfaz para ver el test mientras corre.
- **Desventajas:** un test controla una sola pestaña. Para el ciclo del viaje, que necesita dos personas a la vez, habría que simular una de las dos por la API, y entonces deja de ser un E2E de las dos pantallas.

#### Opción 3: sin navegador (supertest o fetch contra el sistema levantado)

- **Ventajas:** sin navegadores que bajar.
- **Desventajas:** no prueba el frontend, ni que el proxy deje pasar el SSE, ni la sesión guardada en el navegador. Eso ya lo cubre el nivel de integración.

### Herramienta de la carga

#### Opción I: k6

- **Ventajas:** estándar, con escenarios declarativos y reportes de percentiles.
- **Desventajas:** los escenarios se escriben en el JavaScript de k6 (no en Node). Simular 500 choferes que mandan su ubicación cada 2 s mientras otros piden viajes y aceptan, con el estado de cada uno, es más código en k6 que en nuestro propio TypeScript. Además, es otra herramienta para instalar.

#### Opción II: simulador propio (`scripts/simular-choferes.ts`)

- **Ventajas:** usa los mismos tipos y la misma API que la app. Modela el escenario del enunciado (choferes que se mueven, pasajeros que piden, choferes que aceptan) y mide lo que pide 6.6: el p95 desde que se pide un viaje hasta que se acepta, el lag del event loop y la memoria. Corre con `npm run simular`.
- **Desventajas:** es código propio que mantener, y sus números no se comparan directamente con los de otra herramienta.

#### Opción III: autocannon

- **Ventajas:** muy simple para medir un endpoint aislado.
- **Desventajas:** pega siempre al mismo pedido. No modela choferes con estado ni la carrera de aceptación.

### Por dónde entran los E2E

#### Opción α: solo a través de Nginx (#42)

Es lo que pide el issue: el sistema como se despliega, con Nginx como única entrada.

- **Desventajas:** bloquea los E2E hasta que esté el gateway.

#### Opción β: un punto de entrada configurable (`E2E_URL`), con `vite preview` mientras no esté Nginx

`vite preview` sirve el frontend **compilado** y reenvía `/api` a la API, igual que lo hará Nginx: el navegador ve un solo origen, sin CORS, y el SSE pasa por un proxy.

- **Ventajas:** los E2E existen ya, y cuando entre Nginx se apuntan ahí sin cambiar ningún test (`E2E_URL=http://localhost:<puerto de nginx> npm run e2e`).
- **Desventajas:** mientras tanto no prueban la configuración de Nginx (`proxy_buffering off` para el SSE, encabezados, límite en el borde).

## Decisión

**Opción A, opción 1 (Playwright), opción II (simulador propio) y opción β (`E2E_URL`).**

1. **Niveles** (`vitest.config.ts`): tres proyectos de vitest, `unitarias`, `api` e `integracion`. `npm test` corre los tres. La integración corre después de los otros dos y de a un archivo, porque comparten la base. `npm run test:rapido` corre los dos que no necesitan base.
2. **E2E** (`playwright.config.ts`, `e2e/`, `npm run e2e`):
   - Chromium solamente: el frontend no usa nada específico de un navegador.
   - Si no hay `E2E_URL`, Playwright levanta la API compilada (puerto 3917) y `vite preview` (puerto 4917). Son puertos poco comunes a propósito: en local, Playwright reutiliza lo que ya esté escuchando, aunque sea otra aplicación.
   - Base propia, `yendo_e2e`, que `e2e/preparar.ts` crea, migra y vacía. Tiene que correr **antes** de levantar la API (Playwright levanta los servidores antes del `globalSetup`), así que corre en el comando de la API y otra vez como `globalSetup`.
   - **Cada test crea sus usuarios** directo en la base, con un email único, en vez de usar los del seed. El seed deja un viaje solicitado de Plaza 25 de Mayo a UTN FRRe, el mismo trayecto que pide el test, y el chofer podría aceptar ese en vez del suyo. Además, los tests no dependen del orden ni de lo que dejó la corrida anterior.
   - Corren de a uno (`workers: 1`): todos los choferes ven la misma lista de viajes que esperan chofer.
   - Los límites de tasa se suben para los E2E: todo llega desde la IP del proxy, y la segunda corrida seguida daba 429. Los límites tienen sus propios tests en el nivel api.
3. **CI** (`.github/workflows/ci.yml`): dos jobs. `verificar` corre lint, typecheck, `npm test` y los builds. `e2e` levanta la base con `docker compose`, instala Chromium, corre `npm run e2e` y sube el reporte de Playwright como artefacto, también si falla.
4. **Carga:** el simulador propio, con los comandos exactos y los resultados en `docs/mediciones.md` (ADR-005).

## Consecuencias

- **`npm test` necesita la base** (`docker compose up -d --wait`). Sin Docker está `npm run test:rapido`.
- **Los E2E cubren poco a propósito:** el ciclo completo (login, pedir, aceptar, avanzar, cobro de la saga, calificar, historial y recargar), la cancelación y el login fallido. Los casos de error, permisos y concurrencia están en los otros niveles, donde son más rápidos y más estables.
- **El tiempo real se prueba de verdad:** el pasajero ve "Chofer asignado" sin recargar, por SSE a través del proxy, mientras el chofer actúa en otro contexto del navegador.
- **Estabilidad:** antes de subirlos, los E2E corrieron 5 veces seguidas sin fallar (15 de 15). En el CI tienen un reintento, y lo que falla deja traza, captura y video en el reporte.
- **Cuando entre Nginx (#42)**, el job `e2e` tiene que levantar el compose completo y correr con `E2E_URL` apuntando a Nginx. Así los E2E pasan a probar también su configuración. Los tests no cambian.
- **El frontend ganó nombres accesibles** en las estrellas de la calificación (`aria-label="5 estrellas"`). Los botones solo decían "★", así que un lector de pantalla no podía distinguirlos, y el test tampoco.

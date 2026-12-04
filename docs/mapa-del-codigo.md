# Mapa del código

Esta guía es para quien abre el repositorio por primera vez. Explica qué hay en cada archivo, para qué sirve y con qué otros archivos habla.

Conviene leerla en este orden:

1. [La idea en una frase](#1-la-idea-en-una-frase)
2. [El mapa mental](#2-el-mapa-mental): todo el proyecto de un vistazo
3. [Las capas y la regla de dependencias](#3-las-capas-y-la-regla-de-dependencias)
4. [El recorrido de un pedido](#4-el-recorrido-de-un-pedido), de punta a punta
5. [Archivo por archivo](#5-archivo-por-archivo), carpeta por carpeta
6. [Dónde tocar para…](#6-dónde-tocar-para), una tabla para cuando hay que cambiar algo

> Los diagramas están en Mermaid. GitHub los dibuja solo; en VS Code se ven con la vista previa de Markdown (extensión *Markdown Preview Mermaid Support* si no aparecen).

---

## 1. La idea en una frase

Yendo es el **backend de una app de viajes** (tipo remís) para Resistencia: un **pasajero** pide un viaje con un precio estimado, los **choferes** compiten por aceptarlo (gana uno solo), el pasajero lo **sigue en vivo**, al terminar se calcula la **tarifa final**, se **cobra** y los dos se **califican**. Un **operador** y un **admin** supervisan.

Está escrito en TypeScript con Node 22, Express y PostgreSQL (con PostGIS para las coordenadas). Tiene además un frontend chico en React (`web/`).

La arquitectura es **hexagonal** (puertos y adaptadores): las reglas del negocio no saben nada de Express ni de PostgreSQL. Eso es lo más importante para entender cómo se relacionan los archivos.

---

## 2. El mapa mental

```mermaid
mindmap
  root((Yendo))
    Arranque
      servidor.ts arranca todo
      config.ts lee las variables de entorno
      composicion.ts arma las piezas
      app.ts arma Express
      apagado.ts cierra ordenado
    Dominio - las reglas
      Entidades
        usuario.ts
        chofer.ts
        viaje.ts máquina de estados
        ubicacion.ts
        calificacion.ts
        cobro.ts
      Reglas puras
        tarifa.ts
        promedio.ts
        autorizacion.ts
        retencion.ts
        eventos.ts
      Casos de uso
        autenticacion.ts
        operaciones-viaje.ts
        operaciones-ubicacion.ts
        operaciones-calificacion.ts
        saga-cobro.ts
        suscriptores.ts
      Puertos - interfaces
        repositorios
        reloj, tokens, contraseñas
        pagos, distancias, notificador
        outbox y eventos
    Infraestructura - los adaptadores
      http
        rutas por recurso
        autenticación, validación, errores
        idempotencia, seguridad, SSE
      db PostgreSQL
        un repositorio por puerto
        transacciones y migraciones
        outbox
      memoria
        los mismos repositorios en RAM
        para tests y modo memoria
      eventos
        despachador de la outbox
        publicador en memoria
      tiempo real
        seguimiento por SSE
      tareas
        retención de ubicaciones
      seguridad
        argon2 y JWT
    Base de datos
      db/migraciones 0001 a 0014
    Scripts
      migrar y seed
      demo
      simulador y mediciones
      entorno de ataque
    Frontend web
      api.ts cliente con reintentos
      seguimiento.ts SSE
      pantallas por rol
    Tests
      unitarias - dominio
      api - HTTP en memoria
      integración - PostgreSQL real
      contratos compartidos
    Documentación
      README y PRUEBAS
      docs/api, modelo, viajes
      ADRs
```

---

## 3. Las capas y la regla de dependencias

```mermaid
flowchart TB
  subgraph Entrada["Entrada"]
    SRV["servidor.ts"]
    CFG["config.ts"]
    APP["app.ts"]
    APG["apagado.ts"]
  end

  COMP["composicion.ts<br/>(el único que crea adaptadores concretos)"]

  subgraph HTTP["infra/http — la puerta de entrada"]
    RUT["rutas-*.ts"]
    MW["autenticacion · validacion · esquemas<br/>idempotencia · seguridad · errores · sse"]
  end

  subgraph DOM["dominio — las reglas (no importa nada de infra)"]
    CU["casos de uso<br/>operaciones-*.ts · autenticacion.ts · saga-cobro.ts"]
    REG["reglas puras<br/>viaje · tarifa · promedio · autorizacion · ..."]
    PUE["puertos/*.ts<br/>(interfaces)"]
  end

  subgraph ADAP["infra — los adaptadores (implementan los puertos)"]
    PG["db/*-pg.ts<br/>PostgreSQL"]
    MEM["memoria/*.ts<br/>en RAM"]
    OTROS["seguridad · externos · eventos<br/>tiempo-real · tareas · reloj"]
  end

  SRV --> CFG
  SRV --> COMP
  SRV --> APP
  SRV --> APG
  APP --> RUT
  RUT --> MW
  RUT --> CU
  CU --> REG
  CU --> PUE
  PG -. implementa .-> PUE
  MEM -. implementa .-> PUE
  OTROS -. implementa .-> PUE
  COMP --> PG
  COMP --> MEM
  COMP --> OTROS
```

**La regla:** las flechas van siempre hacia el dominio. El dominio (`src/dominio/`) **no puede** importar Express, `pg`, ni nada de `src/infra/` ni `composicion.ts`. Lo frena una regla de ESLint ([eslint.config.js](../eslint.config.js)) y lo verifica un test ([tests/arquitectura.test.ts](../tests/arquitectura.test.ts)).

¿Cómo hace entonces el dominio para guardar un viaje? Pide una **interfaz** (un *puerto*, por ejemplo `ViajeRepositorio` en `dominio/puertos/viajes.ts`). Quien la implementa de verdad (un *adaptador*, por ejemplo `ViajeRepositorioPg` o `ViajeRepositorioMemoria`) se elige en `composicion.ts` y se le pasa al caso de uso como parámetro. Así:

- Los tests de dominio y de API corren **sin base de datos**, con los adaptadores en memoria.
- Se puede cambiar PostgreSQL, el proveedor de pagos o el cálculo de distancias sin tocar una sola regla.

Cada puerto tiene **dos** adaptadores: uno en `infra/db/` (PostgreSQL) y uno en `infra/memoria/` (en RAM). Los dos pasan el **mismo test de contrato** (`tests/contratos/`), así se comportan igual.

| Puerto (dominio/puertos/) | Adaptador PostgreSQL (infra/db/) | Adaptador en memoria (infra/memoria/) |
|---|---|---|
| `usuarios.ts` → `UsuarioRepositorio` | `usuario-repositorio-pg.ts` | `usuario-repositorio-memoria.ts` |
| `choferes.ts` → `ChoferRepositorio` | `chofer-repositorio-pg.ts` | `chofer-repositorio-memoria.ts` |
| `viajes.ts` → `ViajeRepositorio` | `viaje-repositorio-pg.ts` | `viaje-repositorio-memoria.ts` |
| `ubicaciones.ts` → `UbicacionRepositorio` | `ubicacion-repositorio-pg.ts` (y la `-ingenua`) | `ubicacion-repositorio-memoria.ts` |
| `calificaciones.ts` → `CalificacionRepositorio` | `calificacion-repositorio-pg.ts` | `calificacion-repositorio-memoria.ts` |
| `cobros.ts` → `CobroRepositorio` | `cobro-repositorio-pg.ts` | `cobro-repositorio-memoria.ts` |
| `idempotencia.ts` → `IdempotenciaRepositorio` | `idempotencia-repositorio-pg.ts` | `idempotencia-repositorio-memoria.ts` |
| `eventos.ts` → `Outbox`, `Deduplicador` | `outbox-pg.ts`, `deduplicador-pg.ts` | `outbox-memoria.ts`, `deduplicador-memoria.ts` |

| Puerto | Adaptador real | Adaptador de tests |
|---|---|---|
| `reloj.ts` → `Reloj` | `infra/reloj-sistema.ts` | `infra/memoria/reloj-fijo.ts` |
| `contrasenas.ts` → `Contrasenas` | `infra/seguridad/contrasenas-argon2.ts` | `infra/memoria/contrasenas-falsas.ts` |
| `tokens.ts` → `Tokens` | `infra/seguridad/tokens-jwt.ts` | (el mismo) |
| `distancias.ts` → `Distancias` | `infra/externos/distancias-linea-recta.ts` | (el mismo) |
| `pagos.ts` → `Pagos` | `infra/memoria/pagos-simulados.ts` (no hay proveedor real) | (el mismo) |
| `notificador.ts` → `Notificador` | `infra/memoria/notificador-memoria.ts` | (el mismo) |

---

## 4. El recorrido de un pedido

### 4.1 Arranque del servidor

```mermaid
sequenceDiagram
  participant S as servidor.ts
  participant C as config.ts
  participant K as composicion.ts
  participant A as app.ts
  S->>S: lee .env (si existe)
  S->>C: leerConfig()
  C-->>S: Config validada con zod (o error y sale)
  S->>K: crearDependencias(config)
  K-->>S: Dependencias (repositorios, tokens, eventos, seguimiento...)
  S->>A: crearApp(dependencias, opciones)
  A-->>S: app de Express con middlewares y rutas
  S->>S: app.listen(puerto)
  S->>K: despachador.iniciar() y retencion.iniciar()
  S->>S: SIGTERM / SIGINT → apagado.ts
```

### 4.2 Un pedido HTTP cualquiera (por ejemplo `POST /viajes/:id/aceptar`)

Pasa por estas capas, en este orden (todas armadas en `app.ts`):

```mermaid
flowchart LR
  REQ([Pedido]) --> SEG["seguridad.ts<br/>helmet + CORS"]
  SEG --> PED["pedido.ts<br/>requestId + log"]
  PED --> LIM["seguridad.ts<br/>límite de tasa"]
  LIM --> JSON["express.json<br/>máx 10 kb"]
  JSON --> RUTA["rutas-viajes.ts"]
  RUTA --> AUT["autenticacion.ts<br/>token → usuario"]
  AUT --> PERM["autorizacion.ts<br/>¿puede su rol?"]
  PERM --> IDEM["idempotencia.ts<br/>Idempotency-Key"]
  IDEM --> VAL["validacion.ts / esquemas.ts<br/>id y cuerpo"]
  VAL --> CU["operaciones-viaje.ts<br/>aceptarViaje()"]
  CU --> REPO["ViajeRepositorioPg.aceptar()<br/>SELECT ... FOR UPDATE + outbox"]
  REPO --> RESP["respuestas.ts<br/>viajePublico()"]
  RESP --> OK([200])
  CU -. lanza error .-> ERR["errores.ts<br/>error → código HTTP"]
  ERR --> KO([4xx / 5xx])
```

### 4.3 Lo que pasa *después*: eventos, saga del cobro y tiempo real

Los cambios importantes no llaman directamente a "cobrar" o "avisar". El repositorio guarda un **evento** en la tabla `eventos_outbox` dentro de la misma transacción que el cambio (patrón *outbox*, ADR-007). Un proceso de fondo los reparte:

```mermaid
flowchart LR
  R["Repositorio<br/>(viaje, cobro, calificación)"] -->|misma transacción| OB[("eventos_outbox")]
  OB --> DES["despachador-outbox.ts<br/>(cada ~500 ms)"]
  DES --> PUB["publicador-memoria.ts"]
  PUB -->|"*"| NOT["suscriptores.ts<br/>notificarViajes"]
  PUB -->|"*"| SEG["seguimiento.ts<br/>→ SSE al navegador"]
  PUB -->|ViajeFinalizado| COB["saga-cobro.ts<br/>cobrarAlFinalizar"]
  COB --> PAG["pagos-simulados.ts"]
  COB -->|CobroAprobado / CobroRechazado| OB
  PUB -->|CobroAprobado| LIQ["saga-cobro.ts<br/>liquidarAlChofer"]
```

- Las suscripciones se arman en `composicion.ts` → `armarEventos()`.
- `idempotente()` (en `suscriptores.ts`) envuelve a cada consumidor con el **deduplicador**: si un evento llega dos veces, el efecto ocurre una sola.
- La ubicación del chofer **no** pasa por la outbox: `rutas-choferes.ts` llama directo a `seguimiento.alUbicacion()`.

### 4.4 La vida de un viaje

```mermaid
stateDiagram-v2
  [*] --> solicitado: pasajero POST /viajes
  solicitado --> asignado: chofer /aceptar
  asignado --> chofer_en_camino: chofer /en-camino
  chofer_en_camino --> en_curso: chofer /iniciar
  en_curso --> finalizado: chofer /finalizar
  solicitado --> sin_choferes_disponibles: sistema
  solicitado --> cancelado_por_pasajero: pasajero u operador
  asignado --> cancelado_por_pasajero: pasajero u operador
  chofer_en_camino --> cancelado_por_pasajero: pasajero u operador
  asignado --> cancelado_por_chofer: chofer u operador
  chofer_en_camino --> cancelado_por_chofer: chofer u operador
  en_curso --> cancelado_por_pasajero: solo operador
  en_curso --> cancelado_por_chofer: solo operador
  finalizado --> [*]: saga cobro + calificaciones
```

El operador no tiene un estado propio: cuando cancela, elige si fue "a pedido del pasajero" o "a pedido del chofer". Un viaje `en_curso` solo lo puede cancelar el operador. La tabla completa está en `TRANSICIONES`, en `src/dominio/viaje.ts`, y en [docs/modelo.md](modelo.md).

---

## 5. Archivo por archivo

Formato de cada entrada: **qué es** → **lo usan** / **usa**.

### 5.1 Raíz del proyecto

| Archivo | Qué es |
|---|---|
| `package.json` | Dependencias y **todos los comandos** (`npm run dev`, `test`, `setup`, `demo`, `simular`, `ataque:*`…). Es el primer archivo a mirar para saber qué se puede correr. |
| `package-lock.json` | Versiones exactas instaladas. No se edita a mano. |
| `tsconfig.json` | Configuración de TypeScript para el editor, el chequeo de tipos y los tests. |
| `tsconfig.build.json` | Igual, pero solo para compilar `src/` a `dist/` (`npm run build`). |
| `eslint.config.js` | Reglas de estilo. Incluye la regla de **arquitectura**: el dominio no puede importar infraestructura. |
| `vitest.config.ts` | Configuración de tests: define los tres proyectos (`unitarias`, `api`, `integracion`). |
| `.env.example` | Plantilla de variables de entorno. Se copia a `.env`. Las lee `src/config.ts` (servidor) y `scripts/entorno.ts` (scripts). |
| `.editorconfig`, `.gitignore` | Formato del editor y archivos que no se suben (`.env`, `dist/`, `.env.ataque`…). |
| `docker-compose.yml` | Levanta PostgreSQL + PostGIS para desarrollo (puerto 54320). Al crearse corre `db/crear-base-test.sql`. Tiene además los servicios `alloy` (perfil `observabilidad`, `npm run observabilidad:levantar`) y `k6` (perfil `carga`, `npm run carga`), que no arrancan con un `docker compose up` normal. |
| `observabilidad/config.alloy` | La configuración de Grafana Alloy: lee `/metrics` y `logs/yendo.log` y los manda a Grafana Cloud. |
| `observabilidad/tablero-yendo.json` | El tablero de Grafana para importar. |
| `k6/carga.js` | La prueba de carga con k6: choferes, pasajeros y operadores simulados, con umbrales de aprobado. Corre en Docker (`npm run carga`). Ver [pruebas-de-carga.md](pruebas-de-carga.md). |
| `docker-compose.ataque.yml` | Entorno aparte, "congelado", para el ataque cruzado: base propia + API compilada en el puerto 8080. Usa `.env.ataque` y `scripts/seed-ataque.ts`. |
| `README.md` | Presentación, cómo levantarlo, roles, API resumida. |
| `PRUEBAS.md` | Guía paso a paso para corregir: cada requisito con el comando que lo prueba. |
| `CONTRIBUTING.md` | Cómo trabaja el grupo (ramas, commits, PRs). |
| `.github/workflows/ci.yml` | El CI: con una base PostgreSQL, corre `lint`, `typecheck`, `test`, `build` y el build del frontend. |
| `.github/ISSUE_TEMPLATE/*`, `pull_request_template.md` | Plantillas de issues (tarea, hallazgo) y de PR. |

### 5.2 `src/` — arranque y cableado

| Archivo | Qué hace | Se relaciona con |
|---|---|---|
| [servidor.ts](../src/servidor.ts) | **Punto de entrada** (`npm run dev`). Lee `.env`, valida la config, arma dependencias y app, escucha en el puerto, arranca el despachador de eventos y la retención, y engancha SIGTERM/SIGINT al apagado. | usa `config.ts`, `composicion.ts`, `app.ts`, `apagado.ts` |
| [config.ts](../src/config.ts) | Lee y **valida con zod** todas las variables de entorno (`PORT`, `PERSISTENCIA`, `DATABASE_URL`, `JWT_SECRETO`, límites de tasa, tarifa, `CORS_ORIGENES`, `LOG_LEVEL`…). Si algo está mal lanza `ConfiguracionInvalida` con un mensaje legible. | lo usa `servidor.ts`; toma valores por defecto de `dominio/tarifa.ts`, `dominio/calificacion.ts`, `infra/http/seguridad.ts`, `infra/registro.ts` |
| [composicion.ts](../src/composicion.ts) | **El único lugar que crea adaptadores concretos.** Según `PERSISTENCIA` (`memoria` o `postgres`) arma todos los repositorios, el pool de `pg`, tokens, contraseñas, eventos (`armarEventos()`), seguimiento y retención. Devuelve el objeto `Dependencias`, que se pasa a todo lo demás. | lo usan `servidor.ts`, `app.ts`, `apagado.ts`, `rutas-salud.ts` y los tests; importa casi todo `infra/` |
| [app.ts](../src/app.ts) | Arma la app de Express **sin abrir el puerto** (así los tests la usan con supertest). Define el orden de middlewares: seguridad → requestId/log → límite de tasa → JSON → rutas → 404 → manejador de errores. | usa todo `infra/http/`; lo usan `servidor.ts` y los tests |
| [apagado.ts](../src/apagado.ts) | Apagado ordenado: marca "cerrando" (`/ready` da 503), cierra las conexiones SSE, espera los pedidos en curso, cierra dependencias y sale. Si se pasa del plazo, sale con 1. | lo usa `servidor.ts`; usa `Dependencias.seguimiento` y `cerrar()` |
| `config/.gitkeep` | Carpeta vacía reservada. | — |

### 5.3 `src/dominio/` — las reglas del negocio

Nada de acá importa Express ni la base. Son funciones y tipos que se pueden probar solos.

#### Entidades y reglas puras

| Archivo | Qué contiene | Lo usan |
|---|---|---|
| [usuario.ts](../src/dominio/usuario.ts) | Los 4 roles (`pasajero`, `chofer`, `operador`, `admin`) y el tipo `Usuario`. | casi todos |
| [chofer.ts](../src/dominio/chofer.ts) | `Chofer` y `Vehiculo`, `normalizarPatente()`, errores `ChoferNoHabilitado` y `ChoferNoDisponible`. | `autenticacion.ts`, `viaje.ts`, repos de choferes y viajes, `errores.ts` |
| [viaje.ts](../src/dominio/viaje.ts) | **La máquina de estados del viaje**: los 8 estados, la tabla de transiciones (quién puede pasar de qué estado a cuál), el historial de cambios, `crearViaje()`, `aplicarCambio()`, `ESTADOS_ACTIVOS`, y errores `TransicionInvalida`, `MotivoObligatorio`, `ViajeNoDisponible`. | `operaciones-viaje.ts`, `eventos.ts`, repos de viajes, `rutas-viajes.ts`, `errores.ts` |
| [tarifa.ts](../src/dominio/tarifa.ts) | **La única función que calcula precios** (`calcularTarifa`), en centavos enteros. `estimarViaje()` al pedir, `calcularTarifaFinal()` al terminar y `explicarDiferencia()` entre las dos. | `operaciones-viaje.ts`, `config.ts`, `respuestas.ts`, `scripts/seed.ts` |
| [ubicacion.ts](../src/dominio/ubicacion.ts) | Tipos de ubicación, límites (radio, cantidad, antigüedad de 2 min) y `clasificarLote()` para las ubicaciones que el chofer juntó sin señal. | `operaciones-ubicacion.ts`, repos de ubicaciones, `rutas-choferes.ts` |
| [calificacion.ts](../src/dominio/calificacion.ts) | `prepararCalificacion()`: chequea que haya participado, que el viaje esté finalizado, que esté dentro de la ventana (24 h) y que el puntaje sea 1–5. Errores propios. | `operaciones-calificacion.ts`, repos de calificaciones, `config.ts` |
| [promedio.ts](../src/dominio/promedio.ts) | Promedio de calificaciones y **orden de los choferes candidatos**: primero por franja de distancia de 500 m, dentro de la franja por promedio bayesiano. | `operaciones-ubicacion.ts`, `respuestas.ts` |
| [cobro.ts](../src/dominio/cobro.ts) | Comisión del 20 %, `calcularLiquidacion()`, `claveDeCobro()`, errores `PagoPendiente` y `CobroNoRechazado`. | `saga-cobro.ts`, `operaciones-viaje.ts`, repos de cobros |
| [autorizacion.ts](../src/dominio/autorizacion.ts) | **Quién puede hacer qué**: funciones puras `puedeVerUsuario`, `puedeAceptarViajes`, `puedeAtenderViajes`… | las rutas en `infra/http/rutas-*.ts` |
| [retencion.ts](../src/dominio/retencion.ts) | Política de borrado de ubicaciones viejas: 7 días, en hora argentina. `corteDeRetencion()`. | `infra/tareas/retencion.ts`, repos de ubicaciones, `scripts/retencion.ts` |
| [eventos.ts](../src/dominio/eventos.ts) | Los tipos de evento (`ViajeSolicitado`, `ViajeAsignado`, `ViajeIniciado`, `ViajeCancelado`, `ViajeFinalizado`, `CobroAprobado`, `CobroRechazado`, `CalificacionRegistrada`…) y funciones para crearlos (`eventoDeCambio`, `eventoDeCobro`…). | repos que escriben en la outbox, `suscriptores.ts`, `saga-cobro.ts`, `seguimiento.ts` |

#### Casos de uso (orquestan reglas + puertos)

| Archivo | Funciones | Lo llama | Usa |
|---|---|---|---|
| [autenticacion.ts](../src/dominio/autenticacion.ts) | `registrarPasajero`, `registrarChofer`, `iniciarSesion`, `usuarioDelToken`, `habilitarChofer`. Define `DependenciasAutenticacion`. | `rutas-auth.ts`, `rutas-choferes.ts`, `http/autenticacion.ts` | puertos usuarios, choferes, contraseñas, tokens, reloj |
| [operaciones-viaje.ts](../src/dominio/operaciones-viaje.ts) | `estimarViaje`, `solicitarViaje`, `aceptarViaje`, `avanzarViaje` (en camino / iniciar), `finalizarViaje` (mide recorrido y tiempo reales), `cancelarComoPasajero`, `cancelarComoOperador`, `historialDe`, `viajesEnCurso`, `viajesSolicitados`, `cambiarDisponibilidad`. | `rutas-viajes.ts`, `rutas-choferes.ts` | `viaje.ts`, `tarifa.ts`, `cobro.ts`; puertos viajes, choferes, ubicaciones, cobros, distancias, reloj |
| [operaciones-ubicacion.ts](../src/dominio/operaciones-ubicacion.ts) | `registrarUbicacion`, `registrarLoteDeUbicaciones`, `buscarChoferesCercanos`. | `rutas-choferes.ts` | `ubicacion.ts`, `promedio.ts`; puertos ubicaciones, choferes, calificaciones |
| [operaciones-calificacion.ts](../src/dominio/operaciones-calificacion.ts) | `calificarViaje`. | `rutas-viajes.ts` | `calificacion.ts`; puertos viajes, calificaciones, reloj |
| [saga-cobro.ts](../src/dominio/saga-cobro.ts) | La saga del cierre: `cobrarAlFinalizar` (escucha `ViajeFinalizado`), `liquidarAlChofer` (escucha `CobroAprobado`), `pagarViaje` (el pasajero paga tras un rechazo). | `composicion.ts` (suscripciones), `rutas-viajes.ts` (`/pagar`) | `cobro.ts`; puertos cobros, pagos, viajes, reloj |
| [suscriptores.ts](../src/dominio/suscriptores.ts) | `idempotente()` (envuelve un consumidor con el deduplicador) y `notificarViajes()` (avisa a las partes). | `composicion.ts` | puertos eventos y notificador |

#### `puertos/` — las interfaces

Cada archivo declara **qué necesita** el dominio, sin decir **cómo** se hace. Algunos también declaran errores propios del puerto (`EmailYaRegistrado`, `PatenteYaRegistrada`, `ViajeNoEncontrado`…).

| Archivo | Interfaz | Para qué |
|---|---|---|
| `usuarios.ts` | `UsuarioRepositorio` | crear y buscar usuarios |
| `choferes.ts` | `ChoferRepositorio` | registrar, habilitar, cambiar disponibilidad |
| `viajes.ts` | `ViajeRepositorio` | crear, aceptar, cambiar estado, finalizar, listar. **Cada operación es atómica** (no hay un `guardar` genérico) |
| `ubicaciones.ts` | `UbicacionRepositorio` | registrar, última, cercanos, metros recorridos, retención |
| `calificaciones.ts` | `CalificacionRepositorio` | registrar y leer promedios |
| `cobros.ts` | `CobroRepositorio` | cobros, liquidaciones, pago pendiente |
| `idempotencia.ts` | `IdempotenciaRepositorio` | reservar / completar / liberar una Idempotency-Key |
| `eventos.ts` | `Outbox`, `PublicadorEventos`, `Deduplicador`, `Manejador` | todo lo de eventos |
| `pagos.ts` | `Pagos` | el proveedor de pagos (simulado) |
| `distancias.ts` | `Distancias`, `Punto`, `Trayecto` | distancia y tiempo entre dos puntos |
| `notificador.ts` | `Notificador` | avisarle algo a un usuario |
| `tokens.ts` | `Tokens` | emitir y verificar JWT |
| `contrasenas.ts` | `Contrasenas` | hashear y verificar |
| `reloj.ts` | `Reloj` | la hora (los tests la fijan) |

### 5.4 `src/infra/` — los adaptadores

#### Sueltos

| Archivo | Qué hace | Relación |
|---|---|---|
| [contexto.ts](../src/infra/contexto.ts) | Guarda el `requestId` de cada pedido con `AsyncLocalStorage`, para que cualquier línea de log lo tenga sin pasarlo a mano. | lo escribe `http/pedido.ts`; lo lee `registro.ts` |
| [registro.ts](../src/infra/registro.ts) | El logger (pino): una línea JSON por evento, con el `requestId` agregado solo. | lo crea `composicion.ts`; lo usan app, rutas, despachador, retención, apagado |
| [reloj-sistema.ts](../src/infra/reloj-sistema.ts) | `Reloj` real: `new Date()`. | `composicion.ts` |
| [metricas.ts](../src/infra/metricas.ts) | Las métricas en formato Prometheus (`prom-client`): el histograma de duración de pedidos y las de Node (lag del event loop, memoria). Ver [observabilidad.md](observabilidad.md). | lo crea `composicion.ts`; lo usan `http/metricas.ts` y `servidor.ts` |

#### `http/` — la capa web

| Archivo | Qué hace | Relación |
|---|---|---|
| [rutas-auth.ts](../src/infra/http/rutas-auth.ts) | `POST /auth/registro`, `POST /auth/login`. | → `dominio/autenticacion.ts`, `esquemas.ts`, `respuestas.ts` |
| [rutas-usuarios.ts](../src/infra/http/rutas-usuarios.ts) | `GET /usuarios/yo`, `GET /usuarios/:id`. | → `autorizacion.ts`, `respuestas.ts` |
| [rutas-choferes.ts](../src/infra/http/rutas-choferes.ts) | `/choferes/cercanos`, `/pendientes`, `/:id`, `/:id/habilitar`, `/:id/disponibilidad`, `/:id/ubicacion`, `/:id/ubicaciones`. Al recibir una ubicación avisa al seguimiento en vivo. | → `operaciones-ubicacion.ts`, `operaciones-viaje.ts`, `autenticacion.ts` (dominio), `tiempo-real/seguimiento.ts` |
| [rutas-viajes.ts](../src/infra/http/rutas-viajes.ts) | Todas las de `/viajes`: estimar, pedir, mios, solicitados, activos, ver, **seguimiento (SSE)**, aceptar, en-camino, iniciar, finalizar, cancelar, cancelar-operador, calificación, pagar. El archivo más grande de la capa HTTP. | → `operaciones-viaje.ts`, `operaciones-calificacion.ts`, `saga-cobro.ts`, `idempotencia.ts`, `sse.ts`, `seguimiento.ts`, `Outbox` |
| [rutas-salud.ts](../src/infra/http/rutas-salud.ts) | `GET /health` (¿vivo?) y `GET /ready` (¿base lista y no cerrando?). | → `Dependencias.baseLista()`, `app.locals.cerrando` |
| [rutas-pruebas.ts](../src/infra/http/rutas-pruebas.ts) | Solo con `RUTAS_DE_PRUEBA=true`: `/pruebas/lento`, `/error`, `/error-asincrono`, `/metricas` y `/metricas/reiniciar` (lag del event loop y memoria), y `POST /pruebas/pagos/rechazar-proximo`. | → `PagosSimulados`; la usa el simulador |
| [autenticacion.ts](../src/infra/http/autenticacion.ts) | Middleware `autenticar()`: lee `Authorization: Bearer`, verifica el token y busca al usuario. `usuarioAutenticado(res)` lo devuelve. | → `dominio/autenticacion.ts` (`usuarioDelToken`); lo usan todas las rutas protegidas |
| [esquemas.ts](../src/infra/http/esquemas.ts) | Esquemas zod **estrictos** de cada cuerpo (registro, login, punto, cancelación, calificación…). Campos de más → 400. | lo usan las rutas |
| [validacion.ts](../src/infra/http/validacion.ts) | `idDeRuta()` (el `:id` tiene que ser UUID) y `sinConsulta` (rechaza `?x=` inesperados). | lo usan las rutas |
| [idempotencia.ts](../src/infra/http/idempotencia.ts) | Envoltorio `idempotente()` para el encabezado `Idempotency-Key`: si se repite la clave, devuelve la misma respuesta sin repetir la operación. | → puerto `IdempotenciaRepositorio`; lo usa `rutas-viajes.ts` |
| [errores.ts](../src/infra/http/errores.ts) | `responderError()` (formato único `{ error: { codigo, mensaje, requestId } }`), 404 de ruta y el **manejador central** que traduce cada error del dominio a su código HTTP. | importa los errores de todo el dominio; lo monta `app.ts` |
| [respuestas.ts](../src/infra/http/respuestas.ts) | Arma lo que sale al cliente campo por campo (`usuarioPublico`, `viajePublico`…), así nunca se filtra un `passwordHash`. | lo usan las rutas; `web/src/tipos.ts` lo refleja |
| [pedido.ts](../src/infra/http/pedido.ts) | Middlewares `asignarRequestId` (encabezado `X-Request-Id`) y `registrarPedidos` (una línea de log por pedido). | → `contexto.ts`, `registro.ts` |
| [seguridad.ts](../src/infra/http/seguridad.ts) | Helmet, CORS restringido y límites de tasa (general, autenticación, costosos). | lo usa `app.ts`; `config.ts` toma sus valores por defecto |
| [metricas.ts](../src/infra/http/metricas.ts) | `medirPedidos()` (anota cada pedido con la **plantilla** de la ruta), `marcarPrefijo()` y `crearAppMetricas()`, la mini app de `GET /metrics` del puerto interno. | lo usan `app.ts` y `servidor.ts`; → `infra/metricas.ts` |
| [sse.ts](../src/infra/http/sse.ts) | Abre una respuesta Server-Sent Events y escribe mensajes `id/event/data`. | lo usa `rutas-viajes.ts`; los canales los guarda `seguimiento.ts` |

#### `db/` — PostgreSQL

| Archivo | Qué hace | Relación |
|---|---|---|
| [transaccion.ts](../src/infra/db/transaccion.ts) | `enTransaccion(pool, trabajo)`: BEGIN / COMMIT / ROLLBACK. | lo usan casi todos los repos |
| [errores-pg.ts](../src/infra/db/errores-pg.ts) | Reconoce violaciones de UNIQUE / CHECK y valida UUID antes de consultar. | lo usan los repos |
| [migrar.ts](../src/infra/db/migrar.ts) | Aplica los `.sql` de `db/migraciones/` en orden, con lock. `migracionesPendientes()` para `/ready`. | `scripts/migrar.ts`, `composicion.ts`, tests de integración |
| [outbox-pg.ts](../src/infra/db/outbox-pg.ts) | `insertarEvento()` (lo llaman los repos dentro de **su** transacción) y `OutboxPg` (despachar pendientes, eventos de un viaje). | repos de viajes, cobros, calificaciones; `despachador-outbox.ts`; `rutas-viajes.ts` (reconexión SSE) |
| [deduplicador-pg.ts](../src/infra/db/deduplicador-pg.ts) | Recuerda qué evento procesó cada consumidor (tabla `eventos_procesados`). | `composicion.ts` → `suscriptores.idempotente()` |
| [usuario-repositorio-pg.ts](../src/infra/db/usuario-repositorio-pg.ts) | Usuarios. Exporta `insertarUsuario()` y `aUsuario()` que reusa el repo de choferes. | `chofer-repositorio-pg.ts` |
| [chofer-repositorio-pg.ts](../src/infra/db/chofer-repositorio-pg.ts) | Choferes y vehículos (crea usuario + chofer en una transacción). | → `usuario-repositorio-pg.ts` |
| [viaje-repositorio-pg.ts](../src/infra/db/viaje-repositorio-pg.ts) | Viajes e historial. **`aceptar()` bloquea con `SELECT … FOR UPDATE`** para que no haya doble asignación (ADR-004). Cada cambio guarda su evento. | → `dominio/viaje.ts`, `dominio/eventos.ts`, `outbox-pg.ts` |
| [ubicacion-repositorio-pg.ts](../src/infra/db/ubicacion-repositorio-pg.ts) | Ubicaciones con PostGIS: búsqueda de cercanos con índice GiST y `ST_DWithin`, metros recorridos, retención. | `composicion.ts`, `scripts/retencion.ts` |
| [ubicacion-repositorio-pg-ingenua.ts](../src/infra/db/ubicacion-repositorio-pg-ingenua.ts) | Hereda del anterior pero busca cercanos **sin índice**, en JavaScript. Solo para comparar en las mediciones (`BUSQUEDA_CERCANOS=ingenua`). | extiende `ubicacion-repositorio-pg.ts` |
| [calificacion-repositorio-pg.ts](../src/infra/db/calificacion-repositorio-pg.ts) | Calificaciones + suma atómica del promedio + evento. | → `outbox-pg.ts` |
| [cobro-repositorio-pg.ts](../src/infra/db/cobro-repositorio-pg.ts) | Cobros y liquidaciones + evento. | → `outbox-pg.ts` |
| [idempotencia-repositorio-pg.ts](../src/infra/db/idempotencia-repositorio-pg.ts) | Tabla `idempotencia`: claves y respuestas guardadas. | → `http/idempotencia.ts` (vía puerto) |

#### `memoria/` — los mismos contratos en RAM

Se usan en los tests y con `PERSISTENCIA=memoria`. La atomicidad sale de que **no hay ningún `await` entre leer y guardar**.

| Archivo | Qué es |
|---|---|
| `usuario-`, `chofer-`, `viaje-`, `ubicacion-`, `calificacion-`, `cobro-`, `idempotencia-repositorio-memoria.ts` | Un repositorio en memoria por puerto. El de choferes comparte el de usuarios; el de ubicaciones consulta choferes y viajes (como haría un JOIN). |
| `outbox-memoria.ts`, `deduplicador-memoria.ts` | Outbox y deduplicador en memoria. |
| `pagos-simulados.ts` | **El proveedor de pagos que se usa también en producción** (no hay uno real). Aprueba todo salvo que se le pida rechazar; idempotente por clave. |
| `notificador-memoria.ts` | Guarda las notificaciones en una lista (también se usa en producción por ahora). |
| `reloj-fijo.ts` | Reloj para tests: hora fija que se adelanta a mano. |
| `contrasenas-falsas.ts` | "Hashea" al instante para que los tests no tarden. Solo tests. |

#### El resto de `infra/`

| Archivo | Qué hace | Relación |
|---|---|---|
| [eventos/despachador-outbox.ts](../src/infra/eventos/despachador-outbox.ts) | Proceso de fondo: cada tanto lee la outbox y entrega los eventos pendientes al publicador; reintenta hasta `MAX_INTENTOS`. | lo crea `composicion.armarEventos()`; lo arranca `servidor.ts` |
| [eventos/publicador-memoria.ts](../src/infra/eventos/publicador-memoria.ts) | Publicar/suscribir dentro del proceso, por tipo de evento o `'*'`. | lo usan el despachador y `armarEventos()` |
| [tiempo-real/seguimiento.ts](../src/infra/tiempo-real/seguimiento.ts) | `SeguimientoViajes`: quién mira cada viaje (conexiones SSE) y qué mandarles (cambios de estado y ubicación del chofer). | recibe eventos (suscripción en `composicion.ts`) y ubicaciones (`rutas-choferes.ts`); lo usa `rutas-viajes.ts`; lo cierra `apagado.ts` |
| [tareas/retencion.ts](../src/infra/tareas/retencion.ts) | `TareaRetencion`: corre la retención al arrancar y cada hora. | → `dominio/retencion.ts`, `UbicacionRepositorio`; `servidor.ts`, `scripts/retencion.ts` |
| [seguridad/contrasenas-argon2.ts](../src/infra/seguridad/contrasenas-argon2.ts) | Hash argon2id con parámetros OWASP. | `composicion.ts`, `scripts/seed*.ts`, simulador |
| [seguridad/tokens-jwt.ts](../src/infra/seguridad/tokens-jwt.ts) | Emite y verifica JWT (HS256 fijo, secreto ≥ 32 caracteres). | `composicion.ts`, simulador |
| [externos/distancias-linea-recta.ts](../src/infra/externos/distancias-linea-recta.ts) | Distancia por haversine y tiempo a 25 km/h. `metrosEnLineaRecta()` la reusan los repos de ubicaciones en memoria y el ingenuo. | `composicion.ts`, `scripts/seed.ts` |

### 5.5 `db/` — el esquema de la base

| Archivo | Qué crea |
|---|---|
| `crear-base-test.sql` | La base `yendo_test` (la corre Docker al crear el contenedor). |
| `migraciones/0001_postgis_y_usuarios.sql` | Extensión PostGIS y tabla `usuarios` (email único). |
| `0002_choferes_y_vehiculos.sql` | `choferes` y `vehiculos` (patente única). |
| `0003_viajes.sql` | `viajes` y `viaje_cambios` (historial). Índice único: **un solo viaje activo por chofer**. |
| `0004_tarifa.sql` | Columnas de la estimación (metros, segundos, centavos). |
| `0005_ubicaciones.sql` | `ubicaciones_actuales` (índice espacial GiST) y `ubicaciones` (historial). |
| `0006_eventos.sql` | `eventos_outbox` y `eventos_procesados`. |
| `0007_idempotencia.sql` | `idempotencia`. |
| `0008_tarifa_final.sql` | Columnas de la tarifa final. |
| `0009_calificaciones.sql` | `calificaciones` (única por viaje y parte). |
| `0010_eventos_por_viaje.sql` | Índice para pedir los eventos de un viaje (reconexión SSE). |
| `0011_promedios.sql` | `promedios_calificacion` (cantidad y suma). |
| `0012_cobros.sql` | `cobros` y `liquidaciones`. |
| `0013_historial.sql` | Índices para el historial del chofer y el panel. |
| `0014_retencion_ubicaciones.sql` | `ubicaciones_resumen_diario` e índice BRIN por fecha. |

Las aplica `src/infra/db/migrar.ts` (desde `npm run migrar`/`setup` o los tests). **Nunca se edita una migración ya aplicada**: se agrega una nueva con el número siguiente.

### 5.6 `scripts/` — herramientas que se corren a mano

| Archivo | Comando | Qué hace | Usa |
|---|---|---|---|
| `entorno.ts` | — | `leerVariable()`: lee `.env` y pide una sola variable (los scripts no necesitan toda la config). | lo usan todos los scripts con base |
| `migrar.ts` | `npm run migrar` / `setup` | Aplica migraciones a la base de desarrollo o de tests (`--test`). | `src/infra/db/migrar.ts` |
| `seed.ts` | `npm run seed` | Carga los usuarios de prueba (contraseña `yendo1234`) y un viaje solicitado con id fijo. | `tarifa.ts`, `contrasenas-argon2.ts`, `distancias-linea-recta.ts` |
| `demo.ts` | `npm run demo` | Recorre un viaje completo contra el servidor corriendo, mostrando cada pedido y respuesta. | solo HTTP (`fetch`) |
| `simulador.ts` | — | Partes puras del simulador (movimiento de choferes, percentiles). | lo usa `simular-choferes.ts`; lo prueba `tests/simulador.test.ts` |
| `simular-choferes.ts` | `npm run simular` | Carga: cientos de choferes mandando ubicación, búsquedas y pedidos; mide p50/p95/p99 y lag del event loop. | `simulador.ts`, `tokens-jwt.ts`, `contrasenas-argon2.ts`, `/pruebas/metricas` |
| `medir-carrera.ts` | `npm run medir:carrera` | Muchos choferes aceptan el mismo viaje a la vez: compara la aceptación con bloqueo vs. una ingenua. | `viaje-repositorio-pg.ts`, `chofer-`, `usuario-repositorio-pg.ts` |
| `retencion.ts` | `npm run retencion` | Aplica la retención de ubicaciones a mano. | `TareaRetencion`, `UbicacionRepositorioPg` |
| `secretos-ataque.ts` | `npm run ataque:secretos` | Crea `.env.ataque` con secretos nuevos. | — |
| `seed-ataque.ts` | (dentro de `docker-compose.ataque.yml`) | Usuarios para el grupo atacante (dos por rol, el admin no se entrega). | `contrasenas-argon2.ts` |
| `verificar-entorno.ts` | `npm run ataque:verificar` | Revisa desde afuera que el entorno de ataque esté bien configurado. | solo HTTP |

Los datos crudos de las mediciones quedan en `docs/mediciones-datos/*.json` (500 y 5000 choferes; `antes`, `indice`, `ingenua`; 3 corridas cada uno), y el informe en `docs/mediciones.md`.

### 5.7 `web/` — el frontend (React + Vite + Tailwind)

Es un proyecto aparte, con su propio `package.json`. En desarrollo Vite sirve en el puerto 5173 y **redirige `/api/*` al servidor en el 3000** (`vite.config.ts`), así no hace falta CORS.

```mermaid
flowchart TB
  MAIN["main.tsx"] --> APP["App.tsx<br/>elige pantalla según el rol"]
  APP --> LOGIN["pantallas/Login.tsx"]
  APP --> PAS["pantallas/Pasajero.tsx"]
  APP --> CHO["pantallas/Chofer.tsx"]
  APP --> OPE["pantallas/Operador.tsx"]
  PAS --> DET["pantallas/DetalleViaje.tsx"]
  CHO --> DET
  DET --> SEG["seguimiento.ts<br/>SSE con reconexión"]
  LOGIN & PAS & CHO & OPE & DET --> API["api.ts<br/>pedir() con reintentos<br/>+ Idempotency-Key"]
  SEG --> API
  API -->|"/api/..."| BACK[("Backend<br/>src/infra/http")]
  SEG -->|"/api/viajes/:id/seguimiento"| BACK
  TIPOS["tipos.ts"] -.-> PAS & CHO & OPE & DET
```

| Archivo | Qué hace |
|---|---|
| `index.html`, `src/main.tsx` | La página y el arranque de React. |
| `src/App.tsx` | Guarda la sesión (en `sessionStorage`), muestra el aviso "sin conexión" y elige la pantalla según el rol. |
| `src/api.ts` | **Todo pedido pasa por acá** (`pedir()`): agrega el token, reintenta con espera creciente si la red falla y reusa la misma `Idempotency-Key` en los reintentos. También `nuevaClave()` y `pesos()`. |
| `src/seguimiento.ts` | Lee el SSE con `fetch` (EventSource no deja mandar el token) y se reconecta con `Last-Event-ID`. |
| `src/tipos.ts` | Tipos de lo que devuelve la API (espejo de `src/infra/http/respuestas.ts`), lugares de Resistencia y nombres de estados. |
| `src/pantallas/Login.tsx` | Formulario de login. |
| `src/pantallas/Pasajero.tsx` | Estimar y pedir un viaje, ver el historial. |
| `src/pantallas/Chofer.tsx` | Disponibilidad, viajes que esperan chofer, aceptar y llevar el viaje. Manda la ubicación cada 2 s y, si no hay señal, la encola y la manda en lote. |
| `src/pantallas/Operador.tsx` | Panel de viajes activos (cada 5 s) y cancelación con motivo. |
| `src/pantallas/DetalleViaje.tsx` | Un viaje en vivo: estado, ubicación del chofer, tarifa final, cobro y acciones (cancelar, calificar, pagar). La comparten pasajero y chofer. |
| `src/estilos.css`, `tailwind.config.js`, `postcss.config.js` | Estilos con Tailwind. |
| `tsconfig.json`, `vite.config.ts` | Configuración de TypeScript y de Vite (proxy `/api`). |

### 5.8 `tests/` — las pruebas

Tres niveles, definidos en `vitest.config.ts`:

| Proyecto | Carpetas | Qué prueba | Necesita base |
|---|---|---|---|
| `unitarias` | `dominio/`, `adaptadores/`, y sueltos (`config`, `contexto`, `arquitectura`, `simulador`…) | Reglas puras y adaptadores de a uno | No |
| `api` | `http/`, `seguridad/`, `app`, `salud`, `pruebas`, `apagado` | La app de Express entera por HTTP (supertest) con adaptadores en memoria | No |
| `integracion` | `integracion/` | Repositorios, concurrencia y flujos completos contra PostgreSQL real | Sí (`TEST_DATABASE_URL`) |

#### Ayudantes y contratos

| Archivo | Qué hace |
|---|---|
| `ayudantes/dependencias.ts` | `dependenciasDePrueba()`: unas `Dependencias` completas en memoria con reloj fijo y contraseñas falsas. Es el equivalente de `composicion.ts` para los tests. |
| `ayudantes/http.ts` | `appDePrueba()`: app en memoria + atajos para crear y loguear usuarios de cada rol. |
| `ayudantes/registro.ts` | App con un logger que guarda las líneas en un arreglo, para leerlas. |
| `ayudantes/sse.ts` | Levanta un puerto real y lee el SSE con `fetch` (supertest no sirve para respuestas que no terminan). |
| `ayudantes/base.ts` | Conectar, migrar y vaciar la base de tests. |
| `ayudantes/limites.ts` | `SIN_LIMITES`: límites de tasa altísimos para que los tests no choquen con el 429. |
| `ayudantes/viajes.ts` | Un origen, destino y estimación de ejemplo. |
| `contratos/*.ts` | Un **test de contrato por puerto** (`probarContrato…`). Los corren `adaptadores/memoria.test.ts` contra la versión en memoria **y** `integracion/repositorios-pg.test.ts` contra PostgreSQL: así se garantiza que las dos se comportan igual. |

#### Qué prueba cada carpeta

- **`dominio/`** — una prueba por regla: `viaje` (transiciones), `tarifa`, `promedio`, `calificacion`, `ubicacion` y `lote-ubicaciones`, `autorizacion`, `autenticacion`, `asignacion`, `solicitud`, `finalizacion`, `saga-cobro`, `suscriptores`, `eventos`, `retencion`.
- **`adaptadores/`** — `memoria` (contratos), `despachador` (outbox), `seguimiento` (SSE), `seguridad` (argon2/JWT), `distancias-linea-recta`, `retencion` (tarea).
- **`http/`** — una prueba por grupo de endpoints: `metricas` (plantilla de ruta, SSE afuera, `/metrics` solo en el puerto interno), `auth`, `autorizacion`, `viajes`, `solicitud`, `finalizacion`, `cobro`, `calificaciones`, `promedio`, `ubicaciones`, `seguimiento`, `historial-y-panel`, `idempotencia`, `eventos`, `errores`, `pedido` (requestId y logs), `cortes-de-red`.
- **`seguridad/`** — `cabeceras-y-cors`, `limite-de-tasa`, `validacion` (campos de más, tipos), `prototype-pollution`.
- **`integracion/`** — `repositorios-pg` (contratos), `concurrencia` (aceptaciones simultáneas reales), `idempotencia`, `eventos`, `flujos` (viajes completos por HTTP), `migraciones`, `ubicaciones-indice`, `conexion-perdida`, `inyeccion-sql`.
- **Sueltos** — `app`, `salud` (`/health` y `/ready`), `apagado`, `config`, `composicion`, `contexto`, `pruebas` (rutas `/pruebas`), `simulador`, `arquitectura` (la regla de ESLint del dominio).

### 5.9 `docs/` — la documentación

| Archivo | Qué tiene |
|---|---|
| `api.md` | Cada endpoint con sus códigos y errores. |
| `modelo.md` | Entidades, invariantes y estados del dominio. |
| `viajes.md` | Cómo funcionan los viajes por dentro y cómo no romper la aceptación. |
| `mediciones.md` + `mediciones-datos/` | Mediciones de carga y de la carrera, con los JSON crudos. |
| `retencion.md` | La política de retención de ubicaciones. |
| `observabilidad.md` | Grafana Cloud paso a paso: cuenta, `.env`, Alloy y tablero. |
| `pruebas-de-carga.md` | k6: qué simula, cómo correrlo y cómo leerlo junto al tablero. |
| `ataque.md`, `entorno-de-ataque.md`, `guia-grupo-atacante.md` | Todo lo del ataque cruzado. |
| `adr/` | Las decisiones de arquitectura (por qué se hizo cada cosa así): 0001 módulos, 0002 persistencia, 0003 autenticación, 0004 aceptación sin doble asignación, 0005 tarea pesada, 0006 búsqueda de cercanos, 0007 outbox, 0009 promedio, 0010 saga del cobro, 0011 observabilidad, 0013 SSE. |
| `mapa-del-codigo.md` | Esta guía. |

---

## 6. Dónde tocar para…

| Quiero… | Archivos |
|---|---|
| Agregar un endpoint | la ruta en `infra/http/rutas-*.ts`, su esquema en `esquemas.ts`, su regla de permiso en `dominio/autorizacion.ts`, el caso de uso en `dominio/operaciones-*.ts`, la respuesta en `respuestas.ts`, el test en `tests/http/`, y `docs/api.md` |
| Agregar un estado o transición al viaje | `dominio/viaje.ts` (tabla), `dominio/eventos.ts` (si tiene evento), una migración si cambia la base, `web/src/tipos.ts` (`NOMBRE_ESTADO`) |
| Cambiar cómo se calcula el precio | solo `dominio/tarifa.ts` (y los parámetros en `config.ts` / `.env`) |
| Agregar una tabla o columna | una migración nueva en `db/migraciones/` y el repositorio `-pg.ts` correspondiente (y su gemelo en memoria + el contrato) |
| Agregar algo que reaccione a un evento | un `Manejador` en `dominio/` y su `eventos.suscribir(...)` en `composicion.ts` → `armarEventos()` |
| Cambiar de proveedor (pagos, mapas) | un adaptador nuevo que implemente el puerto y elegirlo en `composicion.ts` |
| Agregar una variable de entorno | `config.ts` (esquema y `Config`), `.env.example`, y pasarla en `servidor.ts` / `composicion.ts` |
| Entender un error HTTP raro | `infra/http/errores.ts` (qué error del dominio da qué código) y el `requestId` en los logs |

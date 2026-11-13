# ADR-003: Autenticación con JWT y autorización por recurso en el dominio

- **Estado:** aceptado (09/11/2026)
- **Fecha:** 06/11/2026
- **Participaron:** Martin Santini (propuesta), Elias Morales (revisión y aceptación)

## Contexto

El sistema tiene cuatro roles: pasajero, chofer, operador y admin. Cada pedido a la API tiene que responder dos preguntas:

1. **Autenticación:** ¿quién es? Hay que identificar al usuario en cada pedido después del login.
2. **Autorización:** ¿puede hacer esto sobre este recurso? Un pasajero no puede ver los datos de otro cambiando el id en la URL (#13).

Además, el enunciado (4.5) pide guardar las contraseñas con argon2 y declarar el factor de costo, y que el login use JWT con vencimiento (#12). La API es consumida por clientes que no son un navegador propio (apps, Playwright, k6), así que no hay una sesión de navegador que aprovechar.

## Opciones consideradas

### Autenticación

#### Opción A: JWT firmado con HS256, con vencimiento corto

- **Ventajas:**
  - El servidor no guarda sesiones: verifica la firma y la fecha de vencimiento.
  - Funciona igual para cualquier cliente: se manda en la cabecera `Authorization: Bearer`.
  - Es lo que pide el enunciado.
- **Desventajas:**
  - Un token no se puede invalidar antes de que venza (por ejemplo, al cerrar sesión), salvo que se agregue una lista de tokens revocados.
  - Si el secreto se filtra, cualquiera puede fabricar tokens válidos.

#### Opción B: sesiones en el servidor (id de sesión en una cookie y tabla `sesiones`)

- **Ventajas:**
  - Cerrar sesión o echar a alguien es borrar una fila: el efecto es inmediato.
- **Desventajas:**
  - Una consulta a la base en cada pedido solo para saber quién es.
  - Las cookies traen el problema de CSRF y no son cómodas para clientes que no son navegadores.
  - No es lo que pide el enunciado.

### Autorización

#### Opción A: reglas como funciones puras en el dominio

`src/dominio/autorizacion.ts` tiene una función por regla (`puedeVerUsuario`, `puedeHabilitarChoferes`, `puedeVerViaje`...) que recibe quién pide y el recurso, y responde sí o no. Cada endpoint la consulta.

- **Ventajas:**
  - Todas las reglas están en un solo archivo, legibles de un vistazo.
  - Se prueban sin HTTP ni base, con una tabla por rol.
- **Desventajas:**
  - Cada endpoint tiene que acordarse de llamar a la regla. Si se olvida, el recurso queda abierto. Lo cubren los tests de acceso ajeno por HTTP.

#### Opción B: middleware de roles por ruta (`exigirRol('admin')`)

- **Ventajas:**
  - Muy corto de escribir en cada ruta.
- **Desventajas:**
  - Solo sabe del rol, no del recurso: no puede decidir "este viaje es tuyo". Igual habría que hacer la verificación de dueño a mano en cada endpoint.

## Decisión

**Autenticación: JWT con HS256** (opción A). **Autorización: reglas en el dominio** (opción A).

Detalles que salen de la decisión:

1. **Contraseñas:** argon2id con 19 MiB de memoria, 2 pasadas y 1 hilo (`m=19456, t=2, p=1`), el mínimo que recomienda OWASP. Los parámetros quedan escritos dentro de cada hash, así que se pueden subir más adelante sin romper los hashes viejos. Largo de 8 a 128 caracteres: el máximo evita que una contraseña de megas haga trabajar de más al servidor.
2. **Token:** dura 60 minutos (`JWT_DURACION_MINUTOS`), lleva el id del usuario (`sub`), el rol, el emisor (`iss: yendo`) y el vencimiento (`exp`). Al verificarlo se acepta **solo** HS256: un token con `"alg": "none"` (sin firma) se rechaza. El secreto (`JWT_SECRETO`) tiene que tener al menos 32 caracteres, o la app no arranca.
3. **El rol sale de la base, no del token.** En cada pedido se busca al usuario por el id del token. Si a alguien se le cambia el rol o se lo borra, el cambio vale en el momento, sin esperar a que venza el token. Cuesta una consulta por pedido, por clave primaria.
4. **Recurso de otro: 404. Operación prohibida para el rol: 403.** Si un pasajero pide `/usuarios/<id de otro>`, la respuesta es la misma que para un id que no existe: así no se puede averiguar qué ids existen probando. Si un pasajero intenta habilitar choferes, la operación entera no es para su rol, y se responde 403.
5. **Login sin pistas:** el mismo error y el mismo mensaje si el email no existe o si la contraseña está mal. Cuando el email no existe, se hashea la contraseña igual, para que el tiempo de respuesta tampoco lo delate.
6. **Registro:** solo pasajeros y choferes se registran solos. Operadores y admins se crean con el seed: nadie se puede dar un rol con más permisos. Los choferes quedan sin habilitar hasta que un admin los habilita.

## Consecuencias

- **Ganamos:** un login sin estado en el servidor, reglas de permisos en un solo lugar y probadas por rol, y cambios de rol que valen al instante.
- **Perdemos:** cerrar sesión no invalida el token en el servidor: el token vale hasta que vence (como mucho 60 minutos). Cada pedido autenticado hace una consulta para cargar al usuario.
- **Queda más difícil:** rotar el secreto sin cortar las sesiones abiertas. Cambiar `JWT_SECRETO` desloguea a todos.

## Qué nos haría cambiar de decisión

Que el enunciado o la fase de ataque cruzado exijan cerrar sesión de forma inmediata. En ese caso se agrega una lista de tokens revocados (por su `jti`) o se pasa a sesiones en el servidor, y se reemplaza este ADR por uno nuevo.

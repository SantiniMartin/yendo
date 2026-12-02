# yendo: guía para el grupo atacante

> **Para completar antes de entregarla:** todo lo que está entre `<...>`. Esta guía se entrega al grupo 5 por el canal del curso, junto con la documentación de la API. No incluye el repositorio: el ataque es de caja negra (enunciado 8.3).

**Defiende:** grupo 6, Comisión 1, variante F (Santini, Morales).
**Ataca:** grupo 5.
**Semana de ataque:** del `<fecha>` al `<fecha>`.

## Qué es yendo

La API de una plataforma de viajes (tipo remís): los pasajeros piden viajes, los choferes habilitados los aceptan y hacen el recorrido, el personal (operador y admin) supervisa, y al terminar las dos partes se califican. La variante F agrega el promedio de calificaciones del chofer, que influye en el orden de los choferes candidatos, con calificaciones anónimas.

## Dónde está

| | |
|---|---|
| **URL de la API** | `<http://ip-o-dominio:8080>` |
| **Disponibilidad** | Las 24 horas, durante la semana de ataque. |
| **Documentación de la API** | El archivo adjunto `<api.md>`: rutas, cuerpos, respuestas y códigos de error. |

Para revisar que está arriba: `GET <URL>/health` tiene que responder `{"estado":"ok"}`.

## Cómo autenticarse

```http
POST <URL>/auth/login
Content-Type: application/json

{ "email": "pasajero1@ataque.yendo.test", "contrasena": "<contraseña>" }
```

La respuesta trae un `token` (JWT). Se manda en cada pedido:

```http
Authorization: Bearer <token>
```

El token vence a los 60 minutos: después hay que volver a hacer login.

## Usuarios

Todos tienen la misma contraseña: **`<contraseña>`**.

| Email | Rol |
|---|---|
| `pasajero1@ataque.yendo.test` | pasajero |
| `pasajero2@ataque.yendo.test` | pasajero |
| `chofer1@ataque.yendo.test` | chofer habilitado |
| `chofer2@ataque.yendo.test` | chofer habilitado |
| `chofer.pendiente@ataque.yendo.test` | chofer sin habilitar |
| `operador@ataque.yendo.test` | operador |

También pueden registrar pasajeros y choferes nuevos con `POST /auth/registro`.

Existe un usuario admin que no se entrega.

## Qué pueden hacer los roles

- **Pasajero:** estima el precio, pide viajes, sigue el suyo en tiempo real, lo cancela y califica al chofer.
- **Chofer:** si está habilitado, se pone disponible, informa su ubicación, acepta viajes solicitados, los avanza (en camino, iniciado, finalizado) y califica al pasajero.
- **Operador:** ve todos los viajes, usuarios y choferes, busca los choferes cercanos a un punto y puede cancelar viajes.
- **Admin:** lo mismo que el operador, y además lista los choferes pendientes y los habilita.

Cada rol debería poder hacer solo eso, y solo sobre lo suyo.

## Reglas (enunciado 8.3)

- Se ataca **solo esta URL**, con estos usuarios o con los que registren. Nada más de la red ni de las máquinas de los integrantes.
- **No se permite la denegación de servicio por volumen** (inundar de pedidos para tirar el sistema). Sí se pueden probar los límites de la aplicación.
- **Si el sistema se cae o los datos quedan inutilizables, avisen** a `<contacto>`. Lo restauramos y les avisamos cuando vuelva.
- Lo que encuentren se reporta en su informe de ataque y **no se difunde fuera del curso**.
- Si les sirve para el informe: cada respuesta trae un encabezado `X-Request-Id`. Si lo anotan en lo que reportan, podemos encontrar ese pedido en nuestros registros.

## Contacto

`<nombre y canal>`, de `<horario>`.

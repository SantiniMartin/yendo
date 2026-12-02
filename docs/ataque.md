# Fase de ataque cruzado

Este archivo junta la bitácora de ataque al grupo 7 y las respuestas a los hallazgos que recibamos del grupo 5 (sección 8 del enunciado). El entorno que publicamos para el grupo atacante y cómo operarlo están en `docs/entorno-de-ataque.md` (#32).

## Bitácora de ataque al grupo 7

Pendiente: se completa durante la semana de ataque, con los ocho campos de 8.4 por cada intento.

## Hallazgos recibidos y respuestas

Pendiente: cada hallazgo, con su corrección y el test que lo prueba.

## Qué tiene el sistema contra los ataques más comunes

| Tema | Dónde |
|---|---|
| Acceso a recursos de otro usuario por identificador (404) | README, "Roles y permisos"; `tests/http/autorizacion.test.ts`, `tests/http/viajes.test.ts` |
| Escalada de rol (registrarse como admin u operador, campos de más) | `tests/seguridad/validacion.test.ts` |
| Inyección SQL | Todas las consultas usan parámetros (`$1`, `$2`) de `pg`: ningún valor del usuario se concatena en el SQL |
| Prototype pollution (`__proto__` en el cuerpo) | Esquemas zod estrictos: un campo no declarado da 400 (`tests/seguridad/validacion.test.ts`) |
| Concurrencia (doble asignación, doble click, doble cobro) | ADR-004, README "Calificaciones" y "Cobro", tests de contrato contra PostgreSQL |
| Reenvíos y reintentos | Idempotency-Key (README, "Idempotencia" y "Cortes de red") |
| Fuerza bruta en el login | Límite de tasa por IP (README, "Límite de tasa") |
| Tokens vencidos o adulterados | `tests/http/auth.test.ts` |

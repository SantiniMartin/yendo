# Fase de ataque cruzado

En la Comisión 1 de este cuatrimestre **no se hizo la fase de ataque cruzado** de la sección 8 del enunciado: la cátedra la reemplazó por la presentación y la explicación del sistema por parte de cada integrante (informado al grupo el 27/11/2026). Por eso este archivo no tiene una bitácora de ataque ni respuestas a hallazgos recibidos.

Lo que el sistema hace para resistir los ataques que la sección 8 pedía probar está documentado en el README y probado con tests:

| Tema | Dónde |
|---|---|
| Acceso a recursos de otro usuario por identificador (404) | README, "Roles y permisos"; `tests/http/autorizacion.test.ts`, `tests/http/viajes.test.ts` |
| Escalada de rol (registrarse como admin, mandar `rol` de más) | `tests/seguridad/validacion.test.ts` |
| Inyección SQL | Todas las consultas usan parámetros (`$1`, `$2`) de `pg`; ningún valor del usuario se concatena en el SQL |
| Prototype pollution (`__proto__` en el cuerpo) | Esquemas zod estrictos: un campo no declarado da 400 (`tests/seguridad/validacion.test.ts`) |
| Concurrencia (doble asignación, doble click, doble cobro) | ADR-004, README "Calificaciones" y "Cobro", tests de contrato contra PostgreSQL |
| Reenvíos y reintentos | Idempotency-Key (README, "Idempotencia" y "Cortes de red") |
| Fuerza bruta en el login | Límite de tasa por IP (README, "Límite de tasa") |
| Tokens vencidos o adulterados | `tests/http/auth.test.ts` |

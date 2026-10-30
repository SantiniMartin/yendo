# Cómo trabajamos

## Tareas

Cada tarea es un issue con un responsable, labels del bloque del enunciado y un milestone semanal. El estado se sigue en el tablero del proyecto: Backlog → Esta semana → En curso → En revisión → Hecho.

## Ramas

Nadie sube directo a `main`: `main` siempre tiene que levantar y pasar los tests.

Una rama por issue, con el formato `tipo/numero-descripcion`:

```
feat/15-aceptacion-viaje
fix/30-rate-limit-login
docs/9-adr-modulos
```

## Commits

Usamos [Conventional Commits](https://www.conventionalcommits.org/es/v1.0.0/), en español. El mensaje dice qué cambió y, en el cuerpo, por qué.

```
feat(viajes): bloquear la fila del viaje al aceptar

Sin el bloqueo, dos choferes podían aceptar el mismo viaje.
Refs #15
```

Tipos: `feat` (funcionalidad), `fix` (corrección), `test`, `docs`, `refactor` (cambio sin cambiar comportamiento), `chore` (herramientas, configuración).

Commits chicos y frecuentes: cada uno debería poder explicarse en una oración.

## Pull requests

1. Se abre contra `main` con la plantilla completa y `Closes #N`.
2. Lo revisa el otro integrante, con comentarios concretos sobre el código: preguntas, riesgos, alternativas. Una aprobación sin comentarios no cuenta como revisión.
3. El CI (lint y tests) tiene que pasar.
4. Se integra con **merge commit** (no squash), para conservar los commits de cada uno, y se borra la rama.

## Decisiones

Toda decisión de arquitectura se registra como ADR en `docs/adr/` en el mismo pull request que la implementa, con al menos dos opciones consideradas.

# ADR-001: Usamos ESM (o CommonJS) como sistema de módulos

- **Estado:** propuesto
- **Fecha:** 28/10/2026
- **Participaron:** Elias Morales, Martin Santini (pendiente de decisión conjunta)

## Contexto

El proyecto es un backend en Node.js 22 con TypeScript. Node tiene dos sistemas de módulos: CommonJS (`require` y `module.exports`) y ESM (`import` y `export`). TypeScript puede compilar a los dos. Hay que elegir uno y dejarlo escrito, porque cambia cómo se escriben los imports y qué librerías podemos usar.

## Opciones consideradas

### Opción A: ESM (`"type": "module"` en package.json)

- **Ventajas:**
  - Es el sistema estándar de JavaScript, y es el que usan las librerías nuevas.
  - Los imports son iguales a los del navegador, así que hay menos cosas distintas para aprender.
  - En TypeScript con `NodeNext`, el compilador revisa que los imports apunten a archivos que existen.
- **Desventajas:**
  - Los imports de archivos propios tienen que terminar en `.js` aunque el archivo sea `.ts`. Es un detalle que confunde al principio.
  - Algunas librerías viejas solo tienen CommonJS, y hay que usar un import dinámico o una versión anterior.

### Opción B: CommonJS (sin `"type": "module"`)

- **Ventajas:**
  - Los imports son más cortos: `require("./app")`, sin la extensión `.js`.
  - Casi todas las librerías viejas funcionan sin cambios.
  - Es lo que se usa en la mayoría de los ejemplos y de los tutoriales de Node que se encuentran en internet.
- **Desventajas:**
  - Es el sistema más antiguo, y las librerías nuevas lo van dejando de lado.
  - Con TypeScript, `import` y `require` se mezclan con reglas más difíciles de explicar.
  - No hay `await` en el nivel superior del archivo.

## Decisión

*Pendiente.* La decisión la toma el grupo. Cuando la elijan, borrar esta línea y escribir la elección en una o dos oraciones.

## Consecuencias

*Completar después de decidir.* Qué gana el proyecto con la elección, qué pierde y qué queda más difícil de ahora en adelante.

## Qué nos haría cambiar de decisión

*Completar después de decidir.* La condición concreta que obligaría a revisar esta decisión. Por ejemplo, que una librería imprescindible no funcione con ESM.

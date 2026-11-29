-- Idempotency-Key (#18): una fila por cada clave que mandó un usuario.
--
-- (La 0005 es la de ubicaciones, #19, y la 0006 la de eventos, #41.)
--
-- Guarda qué pedido era (huella), si todavía se está ejecutando o ya terminó,
-- y la respuesta que se dio. Si la misma clave vuelve a llegar, se devuelve esa
-- respuesta sin ejecutar nada de nuevo.
--
-- La clave primaria es la restricción que impide ejecutar dos veces: si dos
-- pedidos con la misma clave llegan a la vez, el INSERT de uno falla y ese
-- pedido sabe que no le toca ejecutar. La clave es por usuario: dos usuarios
-- pueden mandar la misma sin pisarse ni ver la respuesta del otro.
CREATE TABLE idempotencia (
  usuario_id uuid NOT NULL REFERENCES usuarios (id),
  clave text NOT NULL,
  -- Resumen (SHA-256) de la operación y el cuerpo del pedido. Sirve para
  -- detectar que se reutilizó la clave con un pedido distinto.
  huella text NOT NULL,
  estado text NOT NULL CHECK (estado IN ('en_proceso', 'completada')),
  -- Cuándo empezó a ejecutarse. Si un pedido queda "en_proceso" mucho tiempo
  -- (el servidor se cayó a mitad), otro puede tomar la clave.
  iniciada_en timestamptz NOT NULL,
  respuesta_estado integer,
  respuesta_cuerpo jsonb,
  PRIMARY KEY (usuario_id, clave),
  -- Solo una clave completada tiene respuesta guardada, y toda completada la tiene.
  CONSTRAINT idempotencia_respuesta_si_completada CHECK (
    (estado = 'completada') = (respuesta_estado IS NOT NULL AND respuesta_cuerpo IS NOT NULL)
  )
);

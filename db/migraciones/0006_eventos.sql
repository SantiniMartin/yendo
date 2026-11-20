-- Eventos con el patrón outbox (#41). Ver ADR-007.
--
-- (La 0005 la usa la de ubicaciones, #19.)

-- Cada evento se inserta en la misma transacción que el cambio que lo provoca:
-- si el cambio se confirma, el evento también; si se deshace, el evento no
-- existe. Un proceso del servidor (DespachadorOutbox) los lee y los entrega.
CREATE TABLE eventos_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- El orden de entrega. Dos cambios del mismo viaje se serializan con el
  -- bloqueo del viaje (ADR-004), así que el segundo siempre recibe un número
  -- mayor que el primero.
  secuencia bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  tipo text NOT NULL,
  datos jsonb NOT NULL,
  ocurrido_en timestamptz NOT NULL,
  -- Cuándo se entregó. Mientras sea null, está pendiente.
  publicado_en timestamptz,
  intentos integer NOT NULL DEFAULT 0,
  ultimo_error text,
  -- Después de varios intentos fallidos se descarta, para que no trabe a los
  -- que vienen atrás. Queda guardado, con el error, para revisarlo a mano.
  descartado_en timestamptz
);

-- El despachador solo mira los pendientes: el índice parcial no crece con los
-- miles de eventos ya entregados.
CREATE INDEX eventos_outbox_pendientes ON eventos_outbox (secuencia)
  WHERE publicado_en IS NULL AND descartado_en IS NULL;

-- Qué evento ya procesó cada consumidor: si el mismo evento llega dos veces, el
-- segundo choca con la clave primaria y no se repite el efecto.
CREATE TABLE eventos_procesados (
  consumidor text NOT NULL,
  evento_id uuid NOT NULL,
  procesado_en timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (consumidor, evento_id)
);

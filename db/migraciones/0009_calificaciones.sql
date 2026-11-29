-- Calificaciones mutuas entre pasajero y chofer (variante F, #25).
-- (La 0008 es la de la tarifa final, #27.)

CREATE TABLE calificaciones (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  viaje_id uuid NOT NULL REFERENCES viajes (id) ON DELETE CASCADE,
  -- Quién califica: el pasajero califica al chofer y el chofer al pasajero.
  parte text NOT NULL CHECK (parte IN ('pasajero', 'chofer')),
  calificador_id uuid NOT NULL REFERENCES usuarios (id) ON DELETE CASCADE,
  calificado_id uuid NOT NULL REFERENCES usuarios (id) ON DELETE CASCADE,
  puntaje smallint NOT NULL CONSTRAINT calificaciones_puntaje_de_1_a_5 CHECK (puntaje BETWEEN 1 AND 5),
  creada_en timestamptz NOT NULL,

  -- Una calificación por viaje y por parte. Es lo que frena el doble click:
  -- de dos INSERT iguales a la vez, el segundo espera al primero y falla.
  CONSTRAINT calificaciones_una_por_parte UNIQUE (viaje_id, parte),
  CONSTRAINT calificaciones_no_a_si_mismo CHECK (calificador_id <> calificado_id)
);

-- Para el promedio de cada usuario (#26).
CREATE INDEX calificaciones_por_calificado ON calificaciones (calificado_id);

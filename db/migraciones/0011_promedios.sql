-- Promedio de calificaciones de cada usuario (variante F, #26). Se guarda la
-- cantidad y la suma, no el promedio: así se actualiza con una suma atómica
-- (cantidad + 1, suma + puntaje), sin leer el valor anterior en la aplicación,
-- y la cuenta es exacta. Ver ADR-009.

CREATE TABLE promedios_calificacion (
  usuario_id uuid PRIMARY KEY REFERENCES usuarios (id) ON DELETE CASCADE,
  cantidad integer NOT NULL CHECK (cantidad > 0),
  suma integer NOT NULL,
  -- Cada puntaje es de 1 a 5, así que la suma está entre cantidad y 5·cantidad.
  CONSTRAINT promedios_suma_valida CHECK (suma BETWEEN cantidad AND 5 * cantidad)
);

-- Las calificaciones que ya existían (#25) entran en el promedio.
INSERT INTO promedios_calificacion (usuario_id, cantidad, suma)
SELECT calificado_id, count(*), sum(puntaje)
FROM calificaciones
GROUP BY calificado_id;

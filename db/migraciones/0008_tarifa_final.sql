-- La tarifa final de cada viaje (#27): lo que se calculó al finalizarlo, con
-- la distancia y el tiempo reales. Va al lado de la estimación (0004) para
-- poder explicar la diferencia.
-- (La 0007 es la de idempotencia, #18.)
--
-- Las tres columnas son null hasta que el viaje se finaliza.
ALTER TABLE viajes ADD COLUMN distancia_real_metros integer
  CONSTRAINT viajes_distancia_real_no_negativa CHECK (distancia_real_metros >= 0);
ALTER TABLE viajes ADD COLUMN duracion_real_segundos integer
  CONSTRAINT viajes_duracion_real_no_negativa CHECK (duracion_real_segundos >= 0);
-- En centavos y entera, como la estimada.
ALTER TABLE viajes ADD COLUMN tarifa_final_centavos integer
  CONSTRAINT viajes_tarifa_final_no_negativa CHECK (tarifa_final_centavos >= 0);

-- Las tres van juntas, y solo un viaje finalizado puede tenerlas. No se exige
-- al revés (finalizado => con tarifa) para no romper los viajes que ya
-- estaban finalizados antes de esta migración.
ALTER TABLE viajes ADD CONSTRAINT viajes_tarifa_final_completa CHECK (
  (distancia_real_metros IS NULL AND duracion_real_segundos IS NULL AND tarifa_final_centavos IS NULL)
  OR (estado = 'finalizado' AND distancia_real_metros IS NOT NULL
      AND duracion_real_segundos IS NOT NULL AND tarifa_final_centavos IS NOT NULL)
);

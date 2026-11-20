-- La estimación de cada viaje: lo que se calculó al pedirlo (#15).
--
-- Se guardan la distancia y el tiempo estimados junto con la tarifa para poder
-- explicar después, al calcular la tarifa final (#27), por qué difiere: porque
-- el recorrido real fue otro, no porque cambió la cuenta.
--
-- Los viajes que ya existían (por ejemplo, el del seed) quedan con 0: no
-- tienen estimación. El DEFAULT se saca enseguida para que todo viaje nuevo
-- tenga que indicarla.
ALTER TABLE viajes ADD COLUMN distancia_estimada_metros integer NOT NULL DEFAULT 0
  CONSTRAINT viajes_distancia_estimada_no_negativa CHECK (distancia_estimada_metros >= 0);
ALTER TABLE viajes ADD COLUMN duracion_estimada_segundos integer NOT NULL DEFAULT 0
  CONSTRAINT viajes_duracion_estimada_no_negativa CHECK (duracion_estimada_segundos >= 0);
-- En centavos y entera: con decimales se acumulan errores de redondeo.
ALTER TABLE viajes ADD COLUMN tarifa_estimada_centavos integer NOT NULL DEFAULT 0
  CONSTRAINT viajes_tarifa_estimada_no_negativa CHECK (tarifa_estimada_centavos >= 0);

ALTER TABLE viajes ALTER COLUMN distancia_estimada_metros DROP DEFAULT;
ALTER TABLE viajes ALTER COLUMN duracion_estimada_segundos DROP DEFAULT;
ALTER TABLE viajes ALTER COLUMN tarifa_estimada_centavos DROP DEFAULT;

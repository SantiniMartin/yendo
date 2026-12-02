-- Retención de las ubicaciones históricas (#22, enunciado 6.4). La política
-- completa está en docs/retencion.md.
--
-- La tabla ubicaciones crece unas 100 filas por segundo con 500 choferes
-- (ADR-006): más de 8 millones por día. Los puntos crudos solo se guardan
-- RETENCION_DIAS días; después se resumen en una fila por chofer y por día
-- y se borran.

-- El resumen de un día de un chofer: cuántos puntos mandó, cuánto recorrió y
-- entre qué horas. Es lo único que queda de los puntos viejos.
CREATE TABLE ubicaciones_resumen_diario (
  chofer_id uuid NOT NULL REFERENCES choferes (usuario_id) ON DELETE CASCADE,
  -- El día en la hora de Argentina (UTC-3), no en UTC: un viaje a las 22 h
  -- cuenta para ese día y no para el siguiente.
  dia date NOT NULL,
  puntos integer NOT NULL CHECK (puntos > 0),
  metros integer NOT NULL CHECK (metros >= 0),
  primera timestamptz NOT NULL,
  ultima timestamptz NOT NULL,
  PRIMARY KEY (chofer_id, dia)
);

-- Para encontrar rápido los puntos viejos sin recorrer toda la tabla.
-- BRIN y no B-tree: los puntos llegan casi en orden de fecha, así que BRIN
-- guarda solo el mínimo y el máximo de cada bloque de páginas. Ocupa unos
-- pocos kilobytes y casi no encarece cada INSERT, que es lo que más se hace
-- en esta tabla.
CREATE INDEX ubicaciones_por_fecha ON ubicaciones USING BRIN (registrada_en);

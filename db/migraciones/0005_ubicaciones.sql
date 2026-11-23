-- Ubicaciones de los choferes y búsqueda de cercanos (#19). Ver ADR-006.

-- La última posición de cada chofer: una fila por chofer, que se reemplaza en
-- cada envío. Es la tabla en la que se busca.
--
-- Va en una tabla aparte y no como columna de choferes: la aceptación de un
-- viaje bloquea la fila del chofer con SELECT ... FOR UPDATE (ADR-004), y si
-- la ubicación estuviera ahí, cada envío (uno cada pocos segundos por chofer)
-- tendría que esperar a ese bloqueo o lo haría esperar a él.
CREATE TABLE ubicaciones_actuales (
  chofer_id uuid PRIMARY KEY REFERENCES choferes (usuario_id) ON DELETE CASCADE,
  -- geography en grados (SRID 4326): ST_DWithin y ST_Distance miden en metros.
  punto geography(Point, 4326) NOT NULL,
  registrada_en timestamptz NOT NULL
);

-- El índice espacial (R-tree sobre GiST): ST_DWithin lo usa para descartar
-- de entrada a los choferes que están lejos, sin calcular la distancia a todos.
CREATE INDEX ubicaciones_actuales_punto ON ubicaciones_actuales USING GIST (punto);

-- Todas las posiciones que mandó cada chofer, solo para agregar: sirve para el
-- seguimiento del viaje (#21). Cuánto se guarda lo decide #22.
CREATE TABLE ubicaciones (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  chofer_id uuid NOT NULL REFERENCES choferes (usuario_id) ON DELETE CASCADE,
  punto geography(Point, 4326) NOT NULL,
  registrada_en timestamptz NOT NULL
);

-- El recorrido de un chofer en un período (#21).
CREATE INDEX ubicaciones_por_chofer ON ubicaciones (chofer_id, registrada_en);

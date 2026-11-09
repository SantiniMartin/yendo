-- Viajes, su historial y la disponibilidad de los choferes (#16).

-- El chofer avisa si está trabajando. Recién registrado no lo está, y solo
-- uno habilitado puede estarlo.
ALTER TABLE choferes ADD COLUMN disponible boolean NOT NULL DEFAULT false;
ALTER TABLE choferes ADD CONSTRAINT choferes_disponible_si_habilitado CHECK (NOT disponible OR habilitado);

-- La tarifa la agrega #15 con una migración nueva.
CREATE TABLE viajes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pasajero_id uuid NOT NULL REFERENCES usuarios (id),
  -- Una sola columna: un viaje no puede tener dos choferes (invariante 4).
  chofer_id uuid REFERENCES choferes (usuario_id),
  -- geography en grados (SRID 4326): ST_DWithin y ST_Distance miden en metros (#19).
  origen geography(Point, 4326) NOT NULL,
  destino geography(Point, 4326) NOT NULL,
  estado text NOT NULL DEFAULT 'solicitado' CHECK (estado IN (
    'solicitado', 'asignado', 'chofer_en_camino', 'en_curso', 'finalizado',
    'cancelado_por_pasajero', 'cancelado_por_chofer', 'sin_choferes_disponibles'
  )),
  creado_en timestamptz NOT NULL DEFAULT now(),
  -- Antes de que alguien acepte no hay chofer; desde que acepta, siempre lo
  -- hay. Una cancelación puede tenerlo o no, según cuándo se canceló.
  CONSTRAINT viajes_chofer_segun_estado CHECK (
    CASE
      WHEN estado IN ('solicitado', 'sin_choferes_disponibles') THEN chofer_id IS NULL
      WHEN estado IN ('asignado', 'chofer_en_camino', 'en_curso', 'finalizado') THEN chofer_id IS NOT NULL
      ELSE true
    END
  )
);

-- Segunda línea de defensa de la invariante 5: un chofer, como mucho un viaje
-- activo. La primera es el bloqueo en ViajeRepositorioPg.aceptar (ADR-004); si
-- un error de código se la saltea, la base igual rechaza el segundo viaje.
CREATE UNIQUE INDEX viajes_un_activo_por_chofer ON viajes (chofer_id)
  WHERE estado IN ('asignado', 'chofer_en_camino', 'en_curso');

-- Para el historial del pasajero (#27).
CREATE INDEX viajes_por_pasajero ON viajes (pasajero_id, creado_en);

-- El historial solo crece (invariante 2): la aplicación nunca hace UPDATE ni
-- DELETE sobre esta tabla.
CREATE TABLE viaje_cambios (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  viaje_id uuid NOT NULL REFERENCES viajes (id) ON DELETE CASCADE,
  desde text NOT NULL,
  hacia text NOT NULL,
  actor text NOT NULL CHECK (actor IN ('pasajero', 'chofer', 'operador', 'sistema')),
  fecha timestamptz NOT NULL,
  motivo text
);

CREATE INDEX viaje_cambios_por_viaje ON viaje_cambios (viaje_id, id);

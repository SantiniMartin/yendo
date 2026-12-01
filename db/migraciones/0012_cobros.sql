-- El cobro de cada viaje y la liquidación al chofer: la saga del cierre del
-- viaje (#27, ADR-010).

-- Un cobro por viaje: la clave primaria es el viaje. Si el mismo evento
-- ViajeFinalizado se procesa dos veces (o en dos instancias a la vez), solo
-- uno de los INSERT entra.
CREATE TABLE cobros (
  viaje_id uuid PRIMARY KEY REFERENCES viajes (id) ON DELETE CASCADE,
  pasajero_id uuid NOT NULL REFERENCES usuarios (id) ON DELETE CASCADE,
  chofer_id uuid NOT NULL REFERENCES usuarios (id) ON DELETE CASCADE,
  -- En centavos y entero, como todo el dinero.
  monto_centavos integer NOT NULL CHECK (monto_centavos >= 0),
  estado text NOT NULL CHECK (estado IN ('aprobado', 'rechazado')),
  -- El número de operación del proveedor (si se aprobó) o el motivo (si no).
  operacion_id text,
  motivo text,
  intentos integer NOT NULL DEFAULT 1 CHECK (intentos >= 1),
  registrado_en timestamptz NOT NULL,
  CONSTRAINT cobros_resultado_segun_estado CHECK (
    (estado = 'aprobado' AND operacion_id IS NOT NULL) OR (estado = 'rechazado' AND motivo IS NOT NULL)
  )
);

-- "¿Este pasajero debe algún viaje?" se pregunta cada vez que pide uno: el
-- índice parcial solo tiene los rechazados, que son pocos.
CREATE INDEX cobros_rechazados_por_pasajero ON cobros (pasajero_id) WHERE estado = 'rechazado';

-- Lo que se le paga al chofer de cada viaje cobrado. Una por viaje.
CREATE TABLE liquidaciones (
  viaje_id uuid PRIMARY KEY REFERENCES cobros (viaje_id) ON DELETE CASCADE,
  chofer_id uuid NOT NULL REFERENCES usuarios (id) ON DELETE CASCADE,
  monto_centavos integer NOT NULL CHECK (monto_centavos >= 0),
  comision_centavos integer NOT NULL CHECK (comision_centavos >= 0),
  registrada_en timestamptz NOT NULL
);

CREATE INDEX liquidaciones_por_chofer ON liquidaciones (chofer_id, registrada_en);

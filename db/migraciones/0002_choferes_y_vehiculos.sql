-- Un chofer es un usuario con rol chofer y datos propios. Se registra sin
-- habilitar: recién puede trabajar cuando un admin lo habilita.
CREATE TABLE choferes (
  usuario_id uuid PRIMARY KEY REFERENCES usuarios (id) ON DELETE CASCADE,
  habilitado boolean NOT NULL DEFAULT false,
  habilitado_en timestamptz,
  -- Si está habilitado tiene fecha, y si no, no: nunca uno sin el otro.
  CHECK (habilitado = (habilitado_en IS NOT NULL))
);

-- Por ahora un vehículo por chofer (chofer_id único).
CREATE TABLE vehiculos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  chofer_id uuid NOT NULL UNIQUE REFERENCES choferes (usuario_id) ON DELETE CASCADE,
  patente text NOT NULL,
  marca text NOT NULL,
  modelo text NOT NULL,
  color text NOT NULL
);

-- La app guarda la patente normalizada (mayúsculas, sin espacios); el índice
-- sobre upper() la protege también de un insert hecho a mano.
CREATE UNIQUE INDEX vehiculos_patente_unica ON vehiculos (upper(patente));

-- Para listar rápido los choferes que esperan habilitación.
CREATE INDEX choferes_pendientes ON choferes (usuario_id) WHERE NOT habilitado;

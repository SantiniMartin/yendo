CREATE EXTENSION IF NOT EXISTS postgis;

CREATE TABLE usuarios (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL,
  nombre text NOT NULL,
  password_hash text NOT NULL,
  rol text NOT NULL CHECK (rol IN ('pasajero', 'chofer', 'operador', 'admin')),
  creado_en timestamptz NOT NULL DEFAULT now()
);

-- Un email por usuario, sin importar mayúsculas: Ana@x.com y ana@x.com son el mismo.
CREATE UNIQUE INDEX usuarios_email_unico ON usuarios (lower(email));

// Código de PostgreSQL para "violación de restricción única".
const VIOLACION_UNICA = '23505';

export function esViolacionUnica(error: unknown, restriccion: string): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === VIOLACION_UNICA &&
    'constraint' in error &&
    error.constraint === restriccion
  );
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Un id que no es UUID no puede existir; sin este chequeo PostgreSQL
// responde con un error de sintaxis en vez de "no encontrado".
export function esUuid(id: string): boolean {
  return UUID.test(id);
}

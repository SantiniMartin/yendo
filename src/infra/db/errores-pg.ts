// Códigos de PostgreSQL para "violación de restricción única" y "de CHECK".
const VIOLACION_UNICA = '23505';
const VIOLACION_CHECK = '23514';

function esViolacion(error: unknown, codigo: string, restriccion: string): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === codigo &&
    'constraint' in error &&
    error.constraint === restriccion
  );
}

export function esViolacionUnica(error: unknown, restriccion: string): boolean {
  return esViolacion(error, VIOLACION_UNICA, restriccion);
}

export function esViolacionCheck(error: unknown, restriccion: string): boolean {
  return esViolacion(error, VIOLACION_CHECK, restriccion);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Un id que no es UUID no puede existir; sin este chequeo PostgreSQL
// responde con un error de sintaxis en vez de "no encontrado".
export function esUuid(id: string): boolean {
  return UUID.test(id);
}

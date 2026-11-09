import type { Pool, PoolClient } from 'pg';

// Corre `trabajo` dentro de una transacción, con una conexión propia del
// pool: todas las consultas tienen que usar el cliente que recibe, no el pool
// (cada consulta al pool puede ir por otra conexión, fuera de la transacción).
// Si `trabajo` lanza un error, se deshace todo y el error sigue de largo.
export async function enTransaccion<T>(pool: Pool, trabajo: (cliente: PoolClient) => Promise<T>): Promise<T> {
  const cliente = await pool.connect();
  try {
    await cliente.query('BEGIN');
    const resultado = await trabajo(cliente);
    await cliente.query('COMMIT');
    return resultado;
  } catch (error) {
    await cliente.query('ROLLBACK');
    throw error;
  } finally {
    cliente.release();
  }
}

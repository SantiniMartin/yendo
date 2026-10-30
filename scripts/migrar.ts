import pg from 'pg';
import { migrar } from '../src/infra/db/migrar.js';
import { leerVariable } from './entorno.js';

// npm run setup        → base de desarrollo (DATABASE_URL)
// npm run setup:test   → base de tests (TEST_DATABASE_URL)
const variable = process.argv.includes('--test') ? 'TEST_DATABASE_URL' : 'DATABASE_URL';

const cliente = new pg.Client({ connectionString: leerVariable(variable) });
await cliente.connect();
try {
  const aplicadas = await migrar(cliente);
  if (aplicadas.length === 0) {
    console.log('El esquema ya estaba al día.');
  } else {
    for (const archivo of aplicadas) console.log(`Aplicada: ${archivo}`);
  }
} finally {
  await cliente.end();
}

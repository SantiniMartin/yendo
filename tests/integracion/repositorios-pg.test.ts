import pg from 'pg';
import { afterAll, beforeAll } from 'vitest';
import { CalificacionRepositorioPg } from '../../src/infra/db/calificacion-repositorio-pg.js';
import { CobroRepositorioPg } from '../../src/infra/db/cobro-repositorio-pg.js';
import { ChoferRepositorioPg } from '../../src/infra/db/chofer-repositorio-pg.js';
import { DeduplicadorPg } from '../../src/infra/db/deduplicador-pg.js';
import { IdempotenciaRepositorioPg } from '../../src/infra/db/idempotencia-repositorio-pg.js';
import { migrar } from '../../src/infra/db/migrar.js';
import { OutboxPg } from '../../src/infra/db/outbox-pg.js';
import { UbicacionRepositorioPgIngenua } from '../../src/infra/db/ubicacion-repositorio-pg-ingenua.js';
import { UbicacionRepositorioPg } from '../../src/infra/db/ubicacion-repositorio-pg.js';
import { UsuarioRepositorioPg } from '../../src/infra/db/usuario-repositorio-pg.js';
import { ViajeRepositorioPg } from '../../src/infra/db/viaje-repositorio-pg.js';
import { probarContratoCalificacionRepositorio } from '../contratos/calificacion-repositorio.js';
import { probarContratoCobroRepositorio } from '../contratos/cobro-repositorio.js';
import { probarContratoChoferRepositorio } from '../contratos/chofer-repositorio.js';
import { probarContratoDeduplicador } from '../contratos/deduplicador.js';
import { probarContratoOutbox } from '../contratos/outbox.js';
import { probarContratoUbicacionRepositorio } from '../contratos/ubicacion-repositorio.js';
import { probarContratoIdempotenciaRepositorio } from '../contratos/idempotencia-repositorio.js';
import { probarContratoUsuarioRepositorio } from '../contratos/usuario-repositorio.js';
import { probarContratoViajeRepositorio } from '../contratos/viaje-repositorio.js';

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error('Falta TEST_DATABASE_URL. Copiá .env.example a .env.');

// max 10: el test de aceptaciones simultáneas abre una conexión por chofer.
const pool = new pg.Pool({ connectionString: url, max: 10 });

beforeAll(async () => {
  const cliente = await pool.connect();
  try {
    await migrar(cliente);
  } finally {
    cliente.release();
  }
});

afterAll(async () => {
  await pool.end();
});

// CASCADE: vacía también choferes, vehículos, viajes y ubicaciones, que dependen de usuarios.
// Los eventos no tienen clave foránea a nada: se vacían aparte.
async function vaciar() {
  await pool.query('TRUNCATE usuarios, eventos_outbox, eventos_procesados CASCADE');
}

probarContratoUsuarioRepositorio('PostgreSQL', async () => {
  await vaciar();
  return new UsuarioRepositorioPg(pool);
});

probarContratoChoferRepositorio('PostgreSQL', async () => {
  await vaciar();
  return { choferes: new ChoferRepositorioPg(pool), usuarios: new UsuarioRepositorioPg(pool) };
});

probarContratoViajeRepositorio('PostgreSQL', async () => {
  await vaciar();
  return {
    viajes: new ViajeRepositorioPg(pool),
    choferes: new ChoferRepositorioPg(pool),
    usuarios: new UsuarioRepositorioPg(pool),
  };
});

probarContratoUbicacionRepositorio('PostgreSQL', async () => {
  await vaciar();
  return {
    ubicaciones: new UbicacionRepositorioPg(pool),
    choferes: new ChoferRepositorioPg(pool),
    usuarios: new UsuarioRepositorioPg(pool),
    viajes: new ViajeRepositorioPg(pool),
  };
});

// La versión ingenua (#23) tiene que dar los mismos resultados que la del índice.
probarContratoUbicacionRepositorio('PostgreSQL, búsqueda ingenua', async () => {
  await vaciar();
  return {
    ubicaciones: new UbicacionRepositorioPgIngenua(pool),
    choferes: new ChoferRepositorioPg(pool),
    usuarios: new UsuarioRepositorioPg(pool),
    viajes: new ViajeRepositorioPg(pool),
  };
});

probarContratoOutbox('PostgreSQL', async () => {
  await vaciar();
  return {
    outbox: new OutboxPg(pool),
    viajes: new ViajeRepositorioPg(pool),
    choferes: new ChoferRepositorioPg(pool),
    usuarios: new UsuarioRepositorioPg(pool),
  };
});

probarContratoDeduplicador('PostgreSQL', async () => {
  await vaciar();
  return new DeduplicadorPg(pool);
});

probarContratoIdempotenciaRepositorio('PostgreSQL', async () => {
  await vaciar();
  return { idempotencia: new IdempotenciaRepositorioPg(pool), usuarios: new UsuarioRepositorioPg(pool) };
});

probarContratoCalificacionRepositorio('PostgreSQL', async () => {
  await vaciar();
  return {
    calificaciones: new CalificacionRepositorioPg(pool),
    outbox: new OutboxPg(pool),
    viajes: new ViajeRepositorioPg(pool),
    choferes: new ChoferRepositorioPg(pool),
    usuarios: new UsuarioRepositorioPg(pool),
  };
});

probarContratoCobroRepositorio('PostgreSQL', async () => {
  await vaciar();
  return {
    cobros: new CobroRepositorioPg(pool),
    outbox: new OutboxPg(pool),
    viajes: new ViajeRepositorioPg(pool),
    choferes: new ChoferRepositorioPg(pool),
    usuarios: new UsuarioRepositorioPg(pool),
  };
});

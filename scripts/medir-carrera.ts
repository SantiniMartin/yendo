// Medición de la condición de carrera principal (6.3, docs/mediciones.md):
// muchos choferes aceptan el mismo viaje al mismo tiempo, contra PostgreSQL.
//
//   npm run medir:carrera -- --choferes 50 --rondas 100
//
// Compara dos versiones de la aceptación:
//
// - final: ViajeRepositorioPg.aceptar(), que bloquea el viaje con SELECT ...
//   FOR UPDATE (ADR-004).
// - ingenua: leer el estado, chequear y escribir, sin bloqueo. Es lo que
//   pasaría si no existiera el ADR-004.
//
// En cada ronda cuenta cuántos choferes "creen que ganaron" (recibieron un
// sí) y cuántos quedaron asignados de verdad. Usa la base de TESTS
// (TEST_DATABASE_URL), porque borra todo al empezar.

import { parseArgs } from 'node:util';
import pg from 'pg';
import { ChoferRepositorioPg } from '../src/infra/db/chofer-repositorio-pg.js';
import { migrar } from '../src/infra/db/migrar.js';
import { UsuarioRepositorioPg } from '../src/infra/db/usuario-repositorio-pg.js';
import { ViajeRepositorioPg } from '../src/infra/db/viaje-repositorio-pg.js';
import { leerVariable } from './entorno.js';
import { percentil } from './simulador.js';

const { values: opciones } = parseArgs({
  options: {
    choferes: { type: 'string', default: '50' },
    rondas: { type: 'string', default: '100' },
  },
});
const CHOFERES = Number(opciones.choferes);
const RONDAS = Number(opciones.rondas);

const pool = new pg.Pool({ connectionString: leerVariable('TEST_DATABASE_URL'), max: CHOFERES + 5 });
const usuarios = new UsuarioRepositorioPg(pool);
const choferesRepo = new ChoferRepositorioPg(pool);
const viajes = new ViajeRepositorioPg(pool);
const FECHA = new Date();

const cliente = await pool.connect();
await migrar(cliente);
cliente.release();
await pool.query('TRUNCATE usuarios, eventos_outbox, eventos_procesados CASCADE');

const pasajero = await usuarios.crear({ email: 'carrera@yendo.test', nombre: 'P', passwordHash: 'h', rol: 'pasajero' });
const ids: string[] = [];
for (let i = 0; i < CHOFERES; i++) {
  const { usuario } = await choferesRepo.registrar(
    { email: `carrera${i}@yendo.test`, nombre: `C${i}`, passwordHash: 'h', rol: 'chofer' },
    { patente: `CA${String(i).padStart(3, '0')}RR`, marca: 'F', modelo: 'C', color: 'G' },
  );
  await choferesRepo.habilitar(usuario.id, FECHA);
  await choferesRepo.cambiarDisponibilidad(usuario.id, true);
  ids.push(usuario.id);
}
// Todas las conexiones abiertas antes de empezar, así compiten de verdad.
const abiertas = await Promise.all(Array.from({ length: CHOFERES }, () => pool.connect()));
for (const c of abiertas) c.release();

const nuevoViaje = () =>
  viajes.crear({
    pasajeroId: pasajero.id,
    origen: { lat: -27.4514, lng: -58.9867 },
    destino: { lat: -27.4664, lng: -58.985 },
    estimacion: { metros: 1700, segundos: 245, tarifaCentavos: 170_793 },
    solicitadoEn: FECHA,
  });
// Los que ganaron la ronda anterior quedan libres para la siguiente.
const liberar = () => pool.query(`UPDATE viajes SET estado = 'finalizado' WHERE estado = 'asignado'`);

// La versión ingenua: leer, chequear y escribir, cada uno por su lado.
async function aceptarIngenuo(viajeId: string, choferId: string): Promise<boolean> {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const { rows } = await c.query('SELECT estado FROM viajes WHERE id = $1', [viajeId]);
    if (rows[0].estado !== 'solicitado') {
      await c.query('ROLLBACK');
      return false;
    }
    await c.query(`UPDATE viajes SET estado = 'asignado', chofer_id = $2 WHERE id = $1`, [viajeId, choferId]);
    await c.query('COMMIT');
    return true;
  } catch {
    await c.query('ROLLBACK').catch(() => {});
    return false;
  } finally {
    c.release();
  }
}

async function medir(version: 'final' | 'ingenua') {
  const tiemposMs: number[] = [];
  let rondasConMasDeUnGanador = 0;
  let creyeronGanar = 0;
  for (let ronda = 0; ronda < RONDAS; ronda++) {
    await liberar();
    const viaje = await nuevoViaje();
    const inicio = performance.now();
    const resultados = await Promise.all(
      ids.map((choferId) =>
        version === 'final'
          ? viajes.aceptar(viaje.id, choferId, FECHA).then(
              () => true,
              () => false,
            )
          : aceptarIngenuo(viaje.id, choferId),
      ),
    );
    tiemposMs.push(performance.now() - inicio);
    const ganadores = resultados.filter(Boolean).length;
    creyeronGanar += ganadores;
    if (ganadores > 1) rondasConMasDeUnGanador++;
  }
  const r = (ms: number) => Math.round(ms * 10) / 10;
  return {
    version,
    rondas: RONDAS,
    rondasConMasDeUnGanador,
    promedioDeGanadoresPorRonda: Math.round((creyeronGanar / RONDAS) * 100) / 100,
    rondaP50Ms: r(percentil(tiemposMs, 50)),
    rondaP95Ms: r(percentil(tiemposMs, 95)),
    rondaP99Ms: r(percentil(tiemposMs, 99)),
  };
}

console.log(`${CHOFERES} choferes aceptan el mismo viaje a la vez, ${RONDAS} rondas por versión.`);
console.table([await medir('final'), await medir('ingenua')]);
await pool.end();

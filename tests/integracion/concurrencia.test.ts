import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ChoferNoDisponible } from '../../src/dominio/chofer.js';
import { ViajeNoDisponible } from '../../src/dominio/viaje.js';
import { ChoferRepositorioPg } from '../../src/infra/db/chofer-repositorio-pg.js';
import { migrar } from '../../src/infra/db/migrar.js';
import { UsuarioRepositorioPg } from '../../src/infra/db/usuario-repositorio-pg.js';
import { ViajeRepositorioPg } from '../../src/infra/db/viaje-repositorio-pg.js';
import { ESTIMACION_DE_PRUEBA } from '../ayudantes/viajes.js';

// Tests concurrentes del problema central (#17), contra PostgreSQL de verdad:
// cada aceptación usa su propia conexión, así que las transacciones corren
// en paralelo y compiten por los bloqueos como en producción (ADR-004).

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error('Falta TEST_DATABASE_URL. Copiá .env.example a .env.');

// El enunciado (6.3) pide al menos 50 aceptaciones simultáneas del mismo viaje.
const CHOFERES_POR_CARRERA = 50;
const RONDAS = 10;

// Una conexión por chofer, para que ninguna aceptación espere al pool en vez
// de esperar el bloqueo. 55 conexiones entran en las 100 que PostgreSQL
// acepta por defecto (los archivos de integración corren de a uno).
const pool = new pg.Pool({ connectionString: url, max: CHOFERES_POR_CARRERA + 5 });
const usuarios = new UsuarioRepositorioPg(pool);
const choferes = new ChoferRepositorioPg(pool);
const viajes = new ViajeRepositorioPg(pool);
const FECHA = new Date('2026-11-09T15:00:00Z');

let pasajeroId: string;
let siguiente = 0;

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

beforeEach(async () => {
  await pool.query('TRUNCATE usuarios CASCADE');
  pasajeroId = (await usuarios.crear({ email: 'paula@yendo.test', nombre: 'Paula', passwordHash: 'h', rol: 'pasajero' }))
    .id;
  await calentarPool();
});

// Abre todas las conexiones antes de la carrera: si no, las primeras
// aceptaciones arrancan antes que las otras, mientras se conectan.
async function calentarPool() {
  const clientes = await Promise.all(Array.from({ length: CHOFERES_POR_CARRERA }, () => pool.connect()));
  for (const cliente of clientes) cliente.release();
}

async function crearChoferes(cantidad: number): Promise<string[]> {
  const ids: string[] = [];
  for (let i = 0; i < cantidad; i++) {
    const numero = ++siguiente;
    const { usuario } = await choferes.registrar(
      { email: `chofer${numero}@yendo.test`, nombre: `Chofer ${numero}`, passwordHash: 'h', rol: 'chofer' },
      { patente: `AA${String(numero).padStart(3, '0')}BB`, marca: 'Fiat', modelo: 'Cronos', color: 'Gris' },
    );
    await choferes.habilitar(usuario.id, FECHA);
    await choferes.cambiarDisponibilidad(usuario.id, true);
    ids.push(usuario.id);
  }
  return ids;
}

function crearViaje() {
  return viajes.crear({
    pasajeroId,
    origen: { lat: -34.6037, lng: -58.3816 },
    destino: { lat: -34.5986, lng: -58.4202 },
    estimacion: ESTIMACION_DE_PRUEBA,
    solicitadoEn: FECHA,
  });
}

function separar<T>(resultados: PromiseSettledResult<T>[]) {
  return {
    ganadores: resultados.filter((r): r is PromiseFulfilledResult<T> => r.status === 'fulfilled').map((r) => r.value),
    errores: resultados.filter((r): r is PromiseRejectedResult => r.status === 'rejected').map((r) => r.reason),
  };
}

describe('aceptación concurrente (invariantes 4 y 5)', () => {
  it(`${CHOFERES_POR_CARRERA} choferes aceptan el mismo viaje a la vez: gana uno solo (${RONDAS} rondas)`, async () => {
    const ids = await crearChoferes(CHOFERES_POR_CARRERA);

    for (let ronda = 0; ronda < RONDAS; ronda++) {
      const viaje = await crearViaje();
      // Los choferes que ganaron rondas anteriores siguen ocupados: se libera
      // el viaje anterior para que todos compitan en igualdad.
      await pool.query(`UPDATE viajes SET estado = 'finalizado' WHERE estado = 'asignado'`);

      const { ganadores, errores } = separar(
        await Promise.allSettled(ids.map((choferId) => viajes.aceptar(viaje.id, choferId, FECHA))),
      );

      expect(ganadores).toHaveLength(1);
      expect(errores).toHaveLength(CHOFERES_POR_CARRERA - 1);
      for (const error of errores) expect(error).toBeInstanceOf(ViajeNoDisponible);

      // Lo que quedó en la base coincide con el ganador, y el historial tiene
      // una sola asignación: nadie pisó a nadie.
      const final = await viajes.buscarPorId(viaje.id);
      expect(final?.choferId).toBe(ganadores[0]!.choferId);
      expect(final?.historial.filter((c) => c.hacia === 'asignado')).toHaveLength(1);
    }
  });

  it('un chofer acepta varios viajes a la vez: se queda con uno solo', async () => {
    const [choferId] = await crearChoferes(1);
    const pedidos = await Promise.all(Array.from({ length: CHOFERES_POR_CARRERA }, () => crearViaje()));

    const { ganadores, errores } = separar(
      await Promise.allSettled(pedidos.map((viaje) => viajes.aceptar(viaje.id, choferId!, FECHA))),
    );

    expect(ganadores).toHaveLength(1);
    for (const error of errores) expect(error).toBeInstanceOf(ChoferNoDisponible);
    const { rows } = await pool.query(`SELECT count(*)::int AS activos FROM viajes WHERE chofer_id = $1`, [choferId]);
    expect(rows[0].activos).toBe(1);
  });

  it('muchos choferes contra muchos viajes, en órdenes cruzados: sin deadlocks ni dobles asignaciones', async () => {
    const ids = await crearChoferes(5);
    const pedidos = await Promise.all(Array.from({ length: 5 }, () => crearViaje()));
    // Cada chofer intenta todos los viajes, la mitad en un orden y la mitad
    // en el orden inverso: el caso clásico de deadlock si los bloqueos no
    // siguieran siempre el mismo orden (viaje → chofer).
    const intentos = ids.flatMap((choferId, i) => {
      const orden = i % 2 === 0 ? pedidos : [...pedidos].reverse();
      return orden.map((viaje) => () => viajes.aceptar(viaje.id, choferId, FECHA));
    });

    const { ganadores, errores } = separar(await Promise.allSettled(intentos.map((intento) => intento())));

    // Un deadlock aparecería como un error de PostgreSQL (código 40P01), no
    // como uno de estos dos.
    for (const error of errores) {
      expect(error instanceof ViajeNoDisponible || error instanceof ChoferNoDisponible).toBe(true);
    }
    const viajesGanados = ganadores.map((v) => v.id);
    const choferesGanadores = ganadores.map((v) => v.choferId);
    expect(new Set(viajesGanados).size).toBe(ganadores.length);
    expect(new Set(choferesGanadores).size).toBe(ganadores.length);
    expect(ganadores.length).toBeGreaterThan(0);
  });

  it('cancelación y aceptación a la vez: siempre uno de los dos resultados definidos', async () => {
    const [choferId] = await crearChoferes(1);
    const resultados = { aceptoPrimero: 0, canceloPrimero: 0 };

    for (let ronda = 0; ronda < RONDAS * 2; ronda++) {
      const viaje = await crearViaje();

      const [aceptacion, cancelacion] = await Promise.allSettled([
        viajes.aceptar(viaje.id, choferId!, FECHA),
        viajes.cambiarEstado(viaje.id, {
          hacia: 'cancelado_por_pasajero',
          actor: 'pasajero',
          fecha: FECHA,
          motivo: 'Ya no lo necesito',
        }),
      ]);

      // La cancelación siempre gana: se puede cancelar tanto solicitado como
      // asignado. Lo que cambia es si el chofer llegó a tenerlo.
      expect(cancelacion.status).toBe('fulfilled');
      const final = (await viajes.buscarPorId(viaje.id))!;
      expect(final.estado).toBe('cancelado_por_pasajero');

      if (aceptacion.status === 'fulfilled') {
        resultados.aceptoPrimero++;
        expect(final.choferId).toBe(choferId);
        expect(final.historial.map((c) => c.hacia)).toEqual(['asignado', 'cancelado_por_pasajero']);
      } else {
        resultados.canceloPrimero++;
        expect(aceptacion.reason).toBeInstanceOf(ViajeNoDisponible);
        expect(final.choferId).toBeNull();
        expect(final.historial.map((c) => c.hacia)).toEqual(['cancelado_por_pasajero']);
      }
    }

    // En cualquiera de los dos casos el chofer termina libre.
    const otro = await crearViaje();
    expect((await viajes.aceptar(otro.id, choferId!, FECHA)).choferId).toBe(choferId);
    expect(resultados.aceptoPrimero + resultados.canceloPrimero).toBe(RONDAS * 2);
  });
});

// Por qué hace falta FOR UPDATE: la misma aceptación escrita "ingenua" (leer,
// chequear, escribir) con las dos transacciones intercaladas a propósito.
describe('la versión sin bloqueo', () => {
  async function aceptarIngenuo(viajeId: string, choferId: string, esperarSegundos: number, conBloqueo: boolean) {
    const cliente = await pool.connect();
    try {
      await cliente.query('BEGIN');
      const { rows } = await cliente.query(
        `SELECT estado FROM viajes WHERE id = $1 ${conBloqueo ? 'FOR UPDATE' : ''}`,
        [viajeId],
      );
      // La pausa abre la ventana entre leer y escribir: con pedidos reales
      // pasa lo mismo, solo que con menos probabilidad en cada pedido.
      await cliente.query('SELECT pg_sleep($1)', [esperarSegundos]);
      if (rows[0].estado !== 'solicitado') {
        await cliente.query('ROLLBACK');
        return false;
      }
      await cliente.query(`UPDATE viajes SET estado = 'asignado', chofer_id = $2 WHERE id = $1`, [viajeId, choferId]);
      await cliente.query('COMMIT');
      return true;
    } finally {
      cliente.release();
    }
  }

  it('sin FOR UPDATE, los dos choferes creen que ganaron y el segundo pisa al primero', async () => {
    const [primero, segundo] = await crearChoferes(2);
    const viaje = await crearViaje();

    const resultados = await Promise.all([
      aceptarIngenuo(viaje.id, primero!, 0.3, false),
      aceptarIngenuo(viaje.id, segundo!, 0.3, false),
    ]);

    expect(resultados).toEqual([true, true]);
  });

  it('con FOR UPDATE, el segundo espera, ve el viaje asignado y no lo toma', async () => {
    const [primero, segundo] = await crearChoferes(2);
    const viaje = await crearViaje();

    const resultados = await Promise.all([
      aceptarIngenuo(viaje.id, primero!, 0.3, true),
      aceptarIngenuo(viaje.id, segundo!, 0.3, true),
    ]);

    expect(resultados.filter(Boolean)).toHaveLength(1);
  });
});

// Si un error de código se saltea el bloqueo, la base frena lo que rompería
// las invariantes.
describe('restricciones de la base (segunda línea de defensa)', () => {
  it('no deja que un chofer tenga dos viajes activos', async () => {
    const [choferId] = await crearChoferes(1);
    const primero = await crearViaje();
    const segundo = await crearViaje();
    await pool.query(`UPDATE viajes SET estado = 'asignado', chofer_id = $2 WHERE id = $1`, [primero.id, choferId]);

    await expect(
      pool.query(`UPDATE viajes SET estado = 'en_curso', chofer_id = $2 WHERE id = $1`, [segundo.id, choferId]),
    ).rejects.toThrow(/viajes_un_activo_por_chofer/);
  });

  it('no deja un viaje asignado sin chofer, ni uno solicitado con chofer', async () => {
    const [choferId] = await crearChoferes(1);
    const viaje = await crearViaje();

    await expect(pool.query(`UPDATE viajes SET estado = 'asignado' WHERE id = $1`, [viaje.id])).rejects.toThrow(
      /viajes_chofer_segun_estado/,
    );
    await expect(pool.query(`UPDATE viajes SET chofer_id = $2 WHERE id = $1`, [viaje.id, choferId])).rejects.toThrow(
      /viajes_chofer_segun_estado/,
    );
  });

  it('no deja disponible a un chofer sin habilitar', async () => {
    const [choferId] = await crearChoferes(1);

    await expect(
      pool.query(`UPDATE choferes SET habilitado = false, habilitado_en = NULL WHERE usuario_id = $1`, [choferId]),
    ).rejects.toThrow(/choferes_disponible_si_habilitado/);
  });
});

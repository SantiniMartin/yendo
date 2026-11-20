import { setTimeout as esperar } from 'node:timers/promises';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Evento } from '../../src/dominio/eventos.js';
import { DeduplicadorPg } from '../../src/infra/db/deduplicador-pg.js';
import { migrar } from '../../src/infra/db/migrar.js';
import { OutboxPg } from '../../src/infra/db/outbox-pg.js';

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error('Falta TEST_DATABASE_URL. Copiá .env.example a .env.');

// Lo que pasa con varias conexiones a la vez (#41): varias instancias del
// servidor despachando la misma outbox y el mismo evento entregado dos veces
// al mismo tiempo.
const pool = new pg.Pool({ connectionString: url, max: 20 });
const FECHA = new Date('2026-11-20T15:00:00Z');

beforeAll(async () => {
  const cliente = await pool.connect();
  try {
    await migrar(cliente);
  } finally {
    cliente.release();
  }
});

beforeEach(async () => {
  await pool.query('TRUNCATE eventos_outbox, eventos_procesados');
});

afterAll(async () => {
  await pool.end();
});

// Eventos cargados directo en la tabla: acá no importa de dónde vienen.
async function cargarEventos(cantidad: number): Promise<void> {
  await pool.query(
    `INSERT INTO eventos_outbox (tipo, datos, ocurrido_en)
     SELECT 'ViajeFinalizado', jsonb_build_object('viajeId', n::text, 'pasajeroId', 'p', 'choferId', 'c'), $2
     FROM generate_series(1, $1) AS n`,
    [cantidad, FECHA],
  );
}

describe('outbox con varios despachadores a la vez', () => {
  it('cada evento se entrega una sola vez, aunque tres instancias despachen juntas', async () => {
    await cargarEventos(60);
    const entregas: string[] = [];
    const porInstancia = [0, 0, 0];
    // Cada entrega tarda un poco, como un consumidor real: así las tres
    // instancias están despachando al mismo tiempo.
    const instancia = (numero: number) => async () => {
      const outbox = new OutboxPg(pool);
      let entregados: number;
      do {
        ({ entregados } = await outbox.despachar(
          5,
          async (evento: Evento) => {
            await esperar(5);
            entregas.push(evento.id);
            porInstancia[numero]!++;
          },
          FECHA,
        ));
      } while (entregados > 0);
    };

    await Promise.all([instancia(0)(), instancia(1)(), instancia(2)()]);

    expect(entregas).toHaveLength(60);
    expect(new Set(entregas).size).toBe(60);
    // SKIP LOCKED: ninguna se quedó esperando a las otras, todas trabajaron.
    for (const cantidad of porInstancia) expect(cantidad).toBeGreaterThan(0);
    const { rows } = await pool.query('SELECT count(*)::int AS pendientes FROM eventos_outbox WHERE publicado_en IS NULL');
    expect(rows[0].pendientes).toBe(0);
  });
});

describe('deduplicador con entregas simultáneas', () => {
  it('el mismo evento entregado diez veces a la vez produce un solo efecto', async () => {
    const deduplicador = new DeduplicadorPg(pool);
    const eventoId = '4f1d2c3b-5a6e-4f70-8a91-b2c3d4e5f607';
    let efectos = 0;

    const resultados = await Promise.all(
      Array.from({ length: 10 }, () =>
        deduplicador.procesarUnaVez('notificaciones', eventoId, async () => {
          // Mientras el primero corre, los demás llegan y esperan en la clave primaria.
          await esperar(50);
          efectos++;
        }),
      ),
    );

    expect(efectos).toBe(1);
    expect(resultados.filter(Boolean)).toHaveLength(1);
  });

  it('si el primero falla, uno de los que esperaban lo hace', async () => {
    const deduplicador = new DeduplicadorPg(pool);
    const eventoId = '4f1d2c3b-5a6e-4f70-8a91-b2c3d4e5f608';
    let intentos = 0;
    let efectos = 0;

    const resultados = await Promise.allSettled(
      Array.from({ length: 3 }, () =>
        deduplicador.procesarUnaVez('notificaciones', eventoId, async () => {
          await esperar(30);
          if (++intentos === 1) throw new Error('falla el primero');
          efectos++;
        }),
      ),
    );

    expect(resultados.filter((r) => r.status === 'rejected')).toHaveLength(1);
    expect(efectos).toBe(1);
  });
});

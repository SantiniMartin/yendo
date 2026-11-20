import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrar } from '../../src/infra/db/migrar.js';
import { UbicacionRepositorioPg } from '../../src/infra/db/ubicacion-repositorio-pg.js';

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error('Falta TEST_DATABASE_URL. Copiá .env.example a .env.');

// Que la búsqueda de cercanos use el índice espacial (#19, ADR-006). Con
// pocas filas PostgreSQL prefiere leer la tabla entera, así que se cargan
// miles de choferes repartidos por la ciudad, como en una hora pico.
const CHOFERES = 5000;
const pool = new pg.Pool({ connectionString: url });

beforeAll(async () => {
  const cliente = await pool.connect();
  try {
    await migrar(cliente);
  } finally {
    cliente.release();
  }
  await pool.query('TRUNCATE usuarios CASCADE');

  // Todo en SQL: con generate_series se crean los usuarios, los choferes y sus
  // ubicaciones en un cuadrado de unos 30 km de lado alrededor del Obelisco.
  await pool.query(
    `WITH nuevos AS (
       INSERT INTO usuarios (email, nombre, password_hash, rol)
       SELECT 'chofer' || n || '@yendo.test', 'Chofer ' || n, 'h', 'chofer' FROM generate_series(1, $1) AS n
       RETURNING id
     ), choferes_nuevos AS (
       INSERT INTO choferes (usuario_id, habilitado, habilitado_en, disponible)
       SELECT id, true, now(), true FROM nuevos
       RETURNING usuario_id
     )
     INSERT INTO ubicaciones_actuales (chofer_id, punto, registrada_en)
     SELECT usuario_id,
            ST_SetSRID(ST_MakePoint(-58.3816 + (random() - 0.5) * 0.3, -34.6037 + (random() - 0.5) * 0.3), 4326)::geography,
            now()
     FROM choferes_nuevos`,
    [CHOFERES],
  );
  // Que el planificador sepa cuántas filas hay y cómo se reparten.
  await pool.query('ANALYZE usuarios, choferes, ubicaciones_actuales');
});

afterAll(async () => {
  await pool.query('TRUNCATE usuarios CASCADE');
  await pool.end();
});

interface NodoDelPlan {
  'Node Type': string;
  'Relation Name'?: string;
  'Index Name'?: string;
  Plans?: NodoDelPlan[];
}

// Todos los pasos del plan, aplanados (cada paso puede tener sub-pasos).
function pasos(nodo: NodoDelPlan): NodoDelPlan[] {
  return [nodo, ...(nodo.Plans ?? []).flatMap(pasos)];
}

// Ejecuta la búsqueda real del repositorio, pero le pide a PostgreSQL el plan
// en vez del resultado: se intercepta la consulta y se le antepone EXPLAIN.
async function planDeBusqueda(radioMetros: number): Promise<NodoDelPlan[]> {
  let plan: NodoDelPlan[] = [];
  const espia = {
    query: async (sql: string, parametros: unknown[]) => {
      const { rows } = await pool.query(`EXPLAIN (FORMAT JSON) ${sql}`, parametros);
      plan = pasos(rows[0]['QUERY PLAN'][0].Plan);
      return { rows: [] };
    },
  } as unknown as pg.Pool;

  await new UbicacionRepositorioPg(espia).buscarCercanos({
    punto: { lat: -34.6037, lng: -58.3816 },
    radioMetros,
    limite: 10,
    desde: new Date(Date.now() - 60_000),
  });
  return plan;
}

describe('búsqueda de cercanos con el índice espacial', () => {
  it('usa el índice GiST en vez de recorrer todas las ubicaciones', async () => {
    const plan = await planDeBusqueda(3000);

    expect(plan.map((paso) => paso['Index Name'])).toContain('ubicaciones_actuales_punto');
    const recorridos = plan.filter((paso) => paso['Node Type'] === 'Seq Scan').map((paso) => paso['Relation Name']);
    expect(recorridos).not.toContain('ubicaciones_actuales');
  });

  it('encuentra los cercanos entre todos los choferes cargados', async () => {
    const cercanos = await new UbicacionRepositorioPg(pool).buscarCercanos({
      punto: { lat: -34.6037, lng: -58.3816 },
      radioMetros: 3000,
      limite: 10,
      desde: new Date(Date.now() - 60_000),
    });

    // 5000 choferes en 900 km²: en un círculo de 3 km de radio (28 km²) hay
    // unos 150, así que siempre se llenan los 10 lugares.
    expect(cercanos).toHaveLength(10);
    const distancias = cercanos.map((c) => c.distanciaMetros);
    expect(distancias).toEqual([...distancias].sort((a, b) => a - b));
    expect(Math.max(...distancias)).toBeLessThanOrEqual(3000);
  });
});

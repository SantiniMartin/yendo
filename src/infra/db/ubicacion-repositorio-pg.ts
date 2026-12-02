import type { Pool } from 'pg';
import type { Punto } from '../../dominio/puertos/distancias.js';
import type { UbicacionRepositorio } from '../../dominio/puertos/ubicaciones.js';
import type { ResultadoRetencion, ResumenDiario } from '../../dominio/retencion.js';
import type { ChoferCercano, CriterioCercanos, UbicacionRegistrada } from '../../dominio/ubicacion.js';
import { ESTADOS_ACTIVOS } from '../../dominio/viaje.js';
import { esUuid } from './errores-pg.js';

export interface FilaUbicacion {
  chofer_id: string;
  lat: number;
  lng: number;
  registrada_en: Date;
}

interface FilaCercano extends FilaUbicacion {
  distancia_metros: number;
}

// PostGIS guarda el punto como (longitud, latitud): X es lng e Y es lat.
export const columnas = (tabla: string) =>
  `${tabla}.chofer_id, ST_Y(${tabla}.punto::geometry) AS lat, ST_X(${tabla}.punto::geometry) AS lng, ${tabla}.registrada_en`;
const PUNTO = (lat: string, lng: string) => `ST_SetSRID(ST_MakePoint(${lng}, ${lat}), 4326)::geography`;

export class UbicacionRepositorioPg implements UbicacionRepositorio {
  // protected: lo usa la versión ingenua (ubicacion-repositorio-pg-ingenua.ts).
  constructor(protected readonly pool: Pool) {}

  async registrar(choferId: string, punto: Punto, fecha: Date): Promise<void> {
    // Una sola sentencia, así el historial y la última posición no pueden
    // quedar distintos. El WHERE del ON CONFLICT hace que una ubicación más
    // vieja que la guardada (un pedido que llegó tarde) no la pise.
    await this.pool.query(
      `WITH historial AS (
         INSERT INTO ubicaciones (chofer_id, punto, registrada_en)
         VALUES ($1, ${PUNTO('$2', '$3')}, $4)
       )
       INSERT INTO ubicaciones_actuales (chofer_id, punto, registrada_en)
       VALUES ($1, ${PUNTO('$2', '$3')}, $4)
       ON CONFLICT (chofer_id) DO UPDATE
         SET punto = EXCLUDED.punto, registrada_en = EXCLUDED.registrada_en
         WHERE ubicaciones_actuales.registrada_en <= EXCLUDED.registrada_en`,
      [choferId, punto.lat, punto.lng, fecha],
    );
  }

  async ultima(choferId: string): Promise<UbicacionRegistrada | null> {
    if (!esUuid(choferId)) return null;

    const { rows } = await this.pool.query<FilaUbicacion>(
      `SELECT ${columnas('u')} FROM ubicaciones_actuales u WHERE u.chofer_id = $1`,
      [choferId],
    );
    return rows[0] ? aUbicacion(rows[0]) : null;
  }

  async buscarCercanos(criterio: CriterioCercanos): Promise<ChoferCercano[]> {
    // ST_DWithin usa el índice espacial para quedarse solo con los que están
    // dentro del radio; recién a esos se les calcula la distancia para ordenar.
    //
    // "Disponible" y "sin viaje activo" van como subconsultas escalares, que se
    // resuelven por cada chofer del radio con su índice (la clave primaria de
    // choferes y viajes_un_activo_por_chofer). No van como JOIN / NOT EXISTS a
    // propósito: PostgreSQL no sabe estimar cuántos quedan dentro del radio de
    // ST_DWithin (calcula 1), y con un JOIN elegía recorrer la tabla choferes
    // entera por cada uno. Con 5.000 choferes y 5 km de radio eso tardaba unos
    // 700 ms en vez de 12 (docs/mediciones.md, "Lo que encontramos midiendo").
    const { rows } = await this.pool.query<FilaCercano>(
      `SELECT ${columnas('u')}, ST_Distance(u.punto, ${PUNTO('$1', '$2')}) AS distancia_metros
       FROM ubicaciones_actuales u
       WHERE ST_DWithin(u.punto, ${PUNTO('$1', '$2')}, $3)
         AND u.registrada_en >= $4
         AND (SELECT c.disponible FROM choferes c WHERE c.usuario_id = u.chofer_id)
         AND NOT (SELECT EXISTS (
           SELECT 1 FROM viajes v WHERE v.chofer_id = u.chofer_id AND v.estado = ANY($5)
         ))
       ORDER BY distancia_metros, u.chofer_id
       LIMIT $6`,
      [criterio.punto.lat, criterio.punto.lng, criterio.radioMetros, criterio.desde, ESTADOS_ACTIVOS, criterio.limite],
    );
    return rows.map((fila) => ({ ...aUbicacion(fila), distanciaMetros: fila.distancia_metros }));
  }

  // PostGIS arma una línea con las ubicaciones del tramo, en orden, y mide su
  // largo en metros (ST_Length sobre geography mide sobre la Tierra). Usa el
  // índice ubicaciones_por_chofer (chofer_id, registrada_en).
  async metrosRecorridos(choferId: string, desde: Date, hasta: Date): Promise<number | null> {
    if (!esUuid(choferId)) return null;

    const { rows } = await this.pool.query<{ puntos: number; metros: number | null }>(
      `SELECT count(*)::int AS puntos,
              ST_Length(ST_MakeLine(punto::geometry ORDER BY registrada_en, id)::geography) AS metros
       FROM ubicaciones
       WHERE chofer_id = $1 AND registrada_en BETWEEN $2 AND $3`,
      [choferId, desde, hasta],
    );
    const fila = rows[0]!;
    return fila.puntos < 2 || fila.metros === null ? null : fila.metros;
  }

  // Retención (#22, docs/retencion.md). Una sola sentencia: el DELETE
  // devuelve los puntos que borró (RETURNING) y el INSERT los resume. Si algo
  // falla, PostgreSQL no hace ninguna de las dos cosas: nunca se borran puntos
  // sin resumir.
  //
  // - Encuentra los puntos viejos con el índice BRIN por fecha (0014).
  // - Deja los de los choferes con un viaje activo (la misma condición que
  //   buscarCercanos).
  // - El día se cuenta en la hora de Argentina.
  // - Con un solo punto en el día no hay recorrido: 0 metros.
  // - Si el día ya tenía resumen (quedaron puntos de un viaje que terminó
  //   después), ON CONFLICT le suma lo nuevo. La suma de metros es
  //   aproximada: le falta el tramo entre la última parte y la nueva.
  //
  // Si dos procesos la corren a la vez, el segundo espera los bloqueos del
  // DELETE del primero y después ya no encuentra esas filas: ningún punto se
  // resume dos veces.
  async aplicarRetencion(corte: Date): Promise<ResultadoRetencion> {
    const { rows } = await this.pool.query<{ borradas: number; dias: number }>(
      `WITH viejas AS (
         DELETE FROM ubicaciones u
         WHERE u.registrada_en < $1
           AND NOT EXISTS (SELECT 1 FROM viajes v WHERE v.chofer_id = u.chofer_id AND v.estado = ANY($2))
         RETURNING u.id, u.chofer_id, u.punto, u.registrada_en
       ),
       resumidas AS (
         INSERT INTO ubicaciones_resumen_diario AS r (chofer_id, dia, puntos, metros, primera, ultima)
         SELECT chofer_id,
                (registrada_en AT TIME ZONE 'America/Argentina/Buenos_Aires')::date,
                count(*),
                CASE WHEN count(*) < 2 THEN 0
                     ELSE round(ST_Length(ST_MakeLine(punto::geometry ORDER BY registrada_en, id)::geography))
                END,
                min(registrada_en),
                max(registrada_en)
         FROM viejas
         GROUP BY 1, 2
         ON CONFLICT (chofer_id, dia) DO UPDATE SET
           puntos = r.puntos + EXCLUDED.puntos,
           metros = r.metros + EXCLUDED.metros,
           primera = LEAST(r.primera, EXCLUDED.primera),
           ultima = GREATEST(r.ultima, EXCLUDED.ultima)
         RETURNING 1
       )
       SELECT (SELECT count(*) FROM viejas)::int AS borradas, (SELECT count(*) FROM resumidas)::int AS dias`,
      [corte, ESTADOS_ACTIVOS],
    );
    return { ubicacionesBorradas: rows[0]!.borradas, diasResumidos: rows[0]!.dias };
  }

  async resumenesDiarios(choferId: string): Promise<ResumenDiario[]> {
    if (!esUuid(choferId)) return [];

    const { rows } = await this.pool.query<{
      chofer_id: string;
      dia: string;
      puntos: number;
      metros: number;
      primera: Date;
      ultima: Date;
    }>(
      // dia::text: si no, pg lo convierte a un Date en la hora local de Node.
      `SELECT chofer_id, dia::text AS dia, puntos, metros, primera, ultima
       FROM ubicaciones_resumen_diario WHERE chofer_id = $1 ORDER BY dia`,
      [choferId],
    );
    return rows.map((f) => ({
      choferId: f.chofer_id,
      dia: f.dia,
      puntos: f.puntos,
      metros: f.metros,
      primera: f.primera,
      ultima: f.ultima,
    }));
  }
}

export function aUbicacion(fila: FilaUbicacion): UbicacionRegistrada {
  return { choferId: fila.chofer_id, punto: { lat: fila.lat, lng: fila.lng }, registradaEn: fila.registrada_en };
}

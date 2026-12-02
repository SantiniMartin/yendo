import type { Pool } from 'pg';
import type { Punto } from '../../dominio/puertos/distancias.js';
import type { UbicacionRepositorio } from '../../dominio/puertos/ubicaciones.js';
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
}

export function aUbicacion(fila: FilaUbicacion): UbicacionRegistrada {
  return { choferId: fila.chofer_id, punto: { lat: fila.lat, lng: fila.lng }, registradaEn: fila.registrada_en };
}

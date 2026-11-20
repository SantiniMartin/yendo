import type { ChoferCercano, CriterioCercanos } from '../../dominio/ubicacion.js';
import { ESTADOS_ACTIVOS } from '../../dominio/viaje.js';
import { metrosEnLineaRecta } from '../externos/distancias-linea-recta.js';
import { aUbicacion, columnas, UbicacionRepositorioPg, type FilaUbicacion } from './ubicacion-repositorio-pg.js';

interface FilaIngenua extends FilaUbicacion {
  disponible: boolean;
  en_viaje: boolean;
}

// La versión ingenua de la búsqueda de cercanos (#23), solo para comparar con
// la del índice espacial (ADR-006): trae de la base la última ubicación de
// TODOS los choferes y hace el resto en JavaScript (filtrar, calcular la
// distancia a cada uno y ordenar). Registrar y leer la última son iguales.
//
// Se activa con BUSQUEDA_CERCANOS=ingenua. Su costo crece con la cantidad
// total de choferes, y la cuenta corre en el event loop: mientras calcula, el
// servidor no atiende otros pedidos.
export class UbicacionRepositorioPgIngenua extends UbicacionRepositorioPg {
  override async buscarCercanos(criterio: CriterioCercanos): Promise<ChoferCercano[]> {
    const { rows } = await this.pool.query<FilaIngenua>(
      `SELECT ${columnas('u')}, c.disponible,
              EXISTS (SELECT 1 FROM viajes v WHERE v.chofer_id = u.chofer_id AND v.estado = ANY($1)) AS en_viaje
       FROM ubicaciones_actuales u
       JOIN choferes c ON c.usuario_id = u.chofer_id`,
      [ESTADOS_ACTIVOS],
    );

    const cercanos: ChoferCercano[] = [];
    for (const fila of rows) {
      if (!fila.disponible || fila.en_viaje || fila.registrada_en < criterio.desde) continue;
      const ubicacion = aUbicacion(fila);
      const distanciaMetros = metrosEnLineaRecta(criterio.punto, ubicacion.punto);
      if (distanciaMetros <= criterio.radioMetros) cercanos.push({ ...ubicacion, distanciaMetros });
    }
    return cercanos
      .sort((a, b) => a.distanciaMetros - b.distanciaMetros || (a.choferId < b.choferId ? -1 : 1))
      .slice(0, criterio.limite);
  }
}

// Aplica a mano la retención de ubicaciones (#22, docs/retencion.md), la
// misma que el servidor corre una vez por hora.
//
//   npm run retencion                 → con los 7 días de la política
//   npm run retencion -- --dias 1     → con otro plazo, para probar
//
// Usa la base de desarrollo (DATABASE_URL).

import { parseArgs } from 'node:util';
import pg from 'pg';
import { RETENCION_DIAS } from '../src/dominio/retencion.js';
import { UbicacionRepositorioPg } from '../src/infra/db/ubicacion-repositorio-pg.js';
import { RelojSistema } from '../src/infra/reloj-sistema.js';
import { crearRegistro } from '../src/infra/registro.js';
import { TareaRetencion } from '../src/infra/tareas/retencion.js';
import { leerVariable } from './entorno.js';

const { values: opciones } = parseArgs({
  options: { dias: { type: 'string', default: String(RETENCION_DIAS) } },
});

const pool = new pg.Pool({ connectionString: leerVariable('DATABASE_URL') });
try {
  const tarea = new TareaRetencion(new UbicacionRepositorioPg(pool), new RelojSistema(), crearRegistro('silent'), {
    dias: Number(opciones.dias),
  });
  const resultado = await tarea.ejecutar();
  if (!resultado) {
    console.error('No se pudo aplicar la retención: ¿la base está levantada?');
    process.exitCode = 1;
  } else {
    console.log(
      `Retención de ${opciones.dias} días: ${resultado.ubicacionesBorradas} ubicaciones resumidas y borradas, ` +
        `${resultado.diasResumidos} resúmenes diarios creados o actualizados.`,
    );
  }
} finally {
  await pool.end();
}

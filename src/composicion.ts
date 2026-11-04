import pg from 'pg';
import type { Distancias } from './dominio/puertos/distancias.js';
import type { Notificador } from './dominio/puertos/notificador.js';
import type { Pagos } from './dominio/puertos/pagos.js';
import type { Reloj } from './dominio/puertos/reloj.js';
import type { UsuarioRepositorio } from './dominio/puertos/usuarios.js';
import { UsuarioRepositorioPg } from './infra/db/usuario-repositorio-pg.js';
import { DistanciasLineaRecta } from './infra/externos/distancias-linea-recta.js';
import { NotificadorMemoria } from './infra/memoria/notificador-memoria.js';
import { PagosSimulados } from './infra/memoria/pagos-simulados.js';
import { UsuarioRepositorioMemoria } from './infra/memoria/usuario-repositorio-memoria.js';
import { RelojSistema } from './infra/reloj-sistema.js';

// El único archivo que crea adaptadores concretos. El resto del código
// recibe estas dependencias ya armadas y solo conoce los puertos.

export interface Dependencias {
  reloj: Reloj;
  usuarios: UsuarioRepositorio;
  notificador: Notificador;
  pagos: Pagos;
  distancias: Distancias;
  // Libera lo que haya que liberar al apagar (el pool de conexiones).
  cerrar(): Promise<void>;
}

export const PERSISTENCIAS = ['memoria', 'postgres'] as const;
export type Persistencia = (typeof PERSISTENCIAS)[number];

export interface OpcionesComposicion {
  persistencia: Persistencia;
  // Obligatoria con persistencia 'postgres'.
  databaseUrl?: string;
}

export function crearDependencias(opciones: OpcionesComposicion): Dependencias {
  const reloj = new RelojSistema();

  // Por ahora no hay notificador real (llega con #21) ni proveedor de pagos
  // (el cobro es simulado): los dos modos usan los mismos.
  const comunes = {
    reloj,
    notificador: new NotificadorMemoria(),
    pagos: new PagosSimulados(),
    distancias: new DistanciasLineaRecta(),
  };

  if (opciones.persistencia === 'memoria') {
    return { ...comunes, usuarios: new UsuarioRepositorioMemoria(reloj), cerrar: async () => {} };
  }

  if (!opciones.databaseUrl) {
    throw new Error('La persistencia postgres necesita DATABASE_URL');
  }
  const pool = new pg.Pool({ connectionString: opciones.databaseUrl });
  return {
    ...comunes,
    usuarios: new UsuarioRepositorioPg(pool),
    cerrar: () => pool.end(),
  };
}

// Provisorio: la lectura y validación de variables pasa a la configuración
// con zod (#3). PERSISTENCIA elige el modo: memoria o postgres.
export function opcionesDesdeEntorno(entorno: NodeJS.ProcessEnv = process.env): OpcionesComposicion {
  const persistencia = entorno.PERSISTENCIA;
  if (!PERSISTENCIAS.includes(persistencia as Persistencia)) {
    throw new Error(`PERSISTENCIA tiene que ser ${PERSISTENCIAS.join(' o ')} (vino: ${persistencia ?? 'vacía'})`);
  }
  return { persistencia: persistencia as Persistencia, databaseUrl: entorno.DATABASE_URL };
}

import pg from 'pg';
import type { DependenciasAutenticacion } from './dominio/autenticacion.js';
import type { Distancias } from './dominio/puertos/distancias.js';
import type { Notificador } from './dominio/puertos/notificador.js';
import type { Pagos } from './dominio/puertos/pagos.js';
import { ChoferRepositorioPg } from './infra/db/chofer-repositorio-pg.js';
import { UsuarioRepositorioPg } from './infra/db/usuario-repositorio-pg.js';
import { DistanciasLineaRecta } from './infra/externos/distancias-linea-recta.js';
import { ChoferRepositorioMemoria } from './infra/memoria/chofer-repositorio-memoria.js';
import { NotificadorMemoria } from './infra/memoria/notificador-memoria.js';
import { PagosSimulados } from './infra/memoria/pagos-simulados.js';
import { UsuarioRepositorioMemoria } from './infra/memoria/usuario-repositorio-memoria.js';
import { RelojSistema } from './infra/reloj-sistema.js';
import { ContrasenasArgon2 } from './infra/seguridad/contrasenas-argon2.js';
import { TokensJwt } from './infra/seguridad/tokens-jwt.js';

// El único archivo que crea adaptadores concretos. El resto del código
// recibe estas dependencias ya armadas y solo conoce los puertos.

// Incluye usuarios, choferes, contraseñas, tokens y reloj (DependenciasAutenticacion).
export interface Dependencias extends DependenciasAutenticacion {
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
  // Al menos 32 caracteres (ver TokensJwt).
  jwtSecreto: string;
  jwtDuracionMinutos: number;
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
    contrasenas: new ContrasenasArgon2(),
    tokens: new TokensJwt(opciones.jwtSecreto, opciones.jwtDuracionMinutos, reloj),
  };

  if (opciones.persistencia === 'memoria') {
    const usuarios = new UsuarioRepositorioMemoria(reloj);
    return {
      ...comunes,
      usuarios,
      choferes: new ChoferRepositorioMemoria(usuarios),
      cerrar: async () => {},
    };
  }

  if (!opciones.databaseUrl) {
    throw new Error('La persistencia postgres necesita DATABASE_URL');
  }
  const pool = new pg.Pool({ connectionString: opciones.databaseUrl });
  return {
    ...comunes,
    usuarios: new UsuarioRepositorioPg(pool),
    choferes: new ChoferRepositorioPg(pool),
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

  const jwtDuracionMinutos = Number(entorno.JWT_DURACION_MINUTOS ?? 60);
  if (!Number.isInteger(jwtDuracionMinutos) || jwtDuracionMinutos <= 0) {
    throw new Error('JWT_DURACION_MINUTOS tiene que ser un número entero de minutos mayor a cero');
  }

  return {
    persistencia: persistencia as Persistencia,
    databaseUrl: entorno.DATABASE_URL,
    jwtSecreto: entorno.JWT_SECRETO ?? '',
    jwtDuracionMinutos,
  };
}

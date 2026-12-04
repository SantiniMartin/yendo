import { z } from 'zod';
import { BUSQUEDAS_CERCANOS, PERSISTENCIAS, type BusquedaCercanos, type Persistencia } from './composicion.js';
import { VENTANA_CALIFICACION_HORAS_POR_DEFECTO } from './dominio/calificacion.js';
import { PARAMETROS_TARIFA_POR_DEFECTO as TARIFA, type ParametrosTarifa } from './dominio/tarifa.js';
import { LIMITES_POR_DEFECTO, type LimitesDeTasa } from './infra/http/seguridad.js';
import { NIVELES_DE_LOG, type NivelDeLog } from './infra/registro.js';

// La configuración del servidor, leída y validada una sola vez al arrancar.
// Si falta algo o está mal, el servidor no arranca y dice qué variable arreglar:
// es mejor fallar al arrancar que descubrir el problema con el primer pedido.

// Lo que el resto del código recibe: ya validado y con los tipos correctos
// (las variables de entorno siempre llegan como texto).
export interface Config {
  puerto: number;
  persistencia: Persistencia;
  // Obligatoria cuando la persistencia es postgres.
  databaseUrl?: string;
  jwtSecreto: string;
  jwtDuracionMinutos: number;
  // Cuánto se espera a que terminen los pedidos en curso al apagar (#4).
  plazoApagadoMs: number;
  // Activa las rutas de /pruebas, solo para las demos (apagado y errores).
  rutasDePrueba: boolean;
  // Cuánto detalle se escribe en los logs.
  nivelLog: NivelDeLog;
  // Orígenes (páginas web) que pueden llamar a la API desde un navegador.
  origenesCors: string[];
  // Cuántos pedidos se aceptan por IP en cada ventana de tiempo.
  limites: LimitesDeTasa;
  // Cuántos proxies hay delante del servidor.
  proxiesDeConfianza: number;
  // Los precios con los que se calculan las tarifas.
  tarifa: ParametrosTarifa;
  // Con índice espacial o la versión ingenua, para comparar (#23).
  busquedaCercanos: BusquedaCercanos;
  // Cuántas horas después de finalizar el viaje se puede calificar (#25).
  ventanaCalificacionHoras: number;
  // El puerto interno donde se exponen las métricas para Grafana Alloy (#45).
  // 0: apagado, no se abre ningún puerto.
  puertoMetricas: number;
  // Un archivo donde copiar los logs, para que Alloy los lea (#45). Sin
  // definir: solo la salida estándar.
  archivoLog?: string;
}

// Un origen es como http://localhost:5173: protocolo, servidor y puerto, sin
// barra final ni ruta. Un comodín como * no es un origen: es "todos".
function esOrigenValido(texto: string): boolean {
  try {
    const url = new URL(texto);
    return (url.protocol === 'http:' || url.protocol === 'https:') && url.origin === texto;
  } catch {
    return false;
  }
}

// "a, b,c" -> ['a', 'b', 'c'], sin vacíos.
function separarPorComas(texto: string): string[] {
  return texto
    .split(',')
    .map((parte) => parte.trim())
    .filter((parte) => parte !== '');
}

// Un número entero mayor o igual a `minimo`, con su valor por defecto.
const entero = (porDefecto: number, minimo: number) =>
  z.coerce
    .number({ error: 'tiene que ser un número' })
    .int('tiene que ser un número entero')
    .min(minimo, minimo === 0 ? 'no puede ser negativo' : 'tiene que ser mayor a cero')
    .default(porDefecto);

// El esquema describe cada variable: su tipo, sus límites y su valor por
// defecto. z.coerce.number() convierte el texto "3000" en el número 3000.
const esquema = z
  .object({
    PORT: z.coerce
      .number({ error: 'tiene que ser un número' })
      .int('tiene que ser un número entero')
      .min(1, 'tiene que estar entre 1 y 65535')
      .max(65535, 'tiene que estar entre 1 y 65535')
      .default(3000),
    PERSISTENCIA: z.enum(PERSISTENCIAS, { error: `tiene que ser ${PERSISTENCIAS.join(' o ')}` }),
    DATABASE_URL: z.string().min(1).optional(),
    // No se muestra nunca el valor del secreto en los errores.
    JWT_SECRETO: z
      .string({ error: 'falta definirla' })
      .min(32, 'tiene que tener al menos 32 caracteres'),
    JWT_DURACION_MINUTOS: z.coerce
      .number({ error: 'tiene que ser un número' })
      .int('tiene que ser un número entero de minutos')
      .positive('tiene que ser mayor a cero')
      .default(60),
    PLAZO_APAGADO_MS: z.coerce
      .number({ error: 'tiene que ser un número' })
      .int('tiene que ser un número entero de milisegundos')
      .positive('tiene que ser mayor a cero')
      .default(10_000),
    // Las variables llegan como texto: solo "true" lo activa.
    RUTAS_DE_PRUEBA: z.enum(['true', 'false'], { error: 'tiene que ser true o false' }).default('false'),
    // Orígenes permitidos, separados por comas. Sin definir: ninguno.
    CORS_ORIGENES: z
      .string()
      .default('')
      .transform(separarPorComas)
      .pipe(
        z.array(
          z.string().refine(esOrigenValido, {
            error: 'cada origen tiene que ser como http://localhost:5173 (sin barra final y sin *)',
          }),
        ),
      ),
    // Cuántos pedidos por IP: en las ventanas de LIMITES_POR_DEFECTO.
    LIMITE_AUTENTICACION_MAX: entero(LIMITES_POR_DEFECTO.autenticacion.maxPedidos, 1),
    LIMITE_COSTOSOS_MAX: entero(LIMITES_POR_DEFECTO.costosos.maxPedidos, 1),
    LIMITE_GENERAL_MAX: entero(LIMITES_POR_DEFECTO.general.maxPedidos, 1),
    PROXIES_DE_CONFIANZA: entero(0, 0),
    // Tarifa: en centavos, y la distancia máxima en kilómetros.
    TARIFA_BASE_CENTAVOS: entero(TARIFA.baseCentavos, 0),
    TARIFA_POR_KM_CENTAVOS: entero(TARIFA.porKmCentavos, 0),
    TARIFA_POR_MINUTO_CENTAVOS: entero(TARIFA.porMinutoCentavos, 0),
    TARIFA_MINIMA_CENTAVOS: entero(TARIFA.minimaCentavos, 0),
    DISTANCIA_MAXIMA_KM: entero(TARIFA.distanciaMaximaMetros / 1000, 1),
    BUSQUEDA_CERCANOS: z
      .enum(BUSQUEDAS_CERCANOS, { error: `tiene que ser ${BUSQUEDAS_CERCANOS.join(' o ')}` })
      .default('indice'),
    CALIFICACION_VENTANA_HORAS: entero(VENTANA_CALIFICACION_HORAS_POR_DEFECTO, 1),
    // 0 (por defecto) la apaga. No puede ser el mismo que PORT (ver abajo).
    METRICAS_PUERTO: entero(0, 0).pipe(z.number().max(65535, 'tiene que estar entre 0 y 65535')),
    // Vacía es lo mismo que sin definir: solo la consola.
    LOG_ARCHIVO: z
      .string()
      .optional()
      .transform((archivo) => archivo?.trim() || undefined),
    LOG_LEVEL: z.enum(NIVELES_DE_LOG, { error: `tiene que ser ${NIVELES_DE_LOG.join(', ')}` }).default('info'),
  })
  // Una regla que mira dos variables a la vez.
  .refine((datos) => datos.PERSISTENCIA !== 'postgres' || datos.DATABASE_URL !== undefined, {
    path: ['DATABASE_URL'],
    error: 'es obligatoria cuando PERSISTENCIA es postgres',
  })
  .refine((datos) => datos.METRICAS_PUERTO !== datos.PORT, {
    path: ['METRICAS_PUERTO'],
    error: 'tiene que ser distinto de PORT: las métricas no van en el puerto público',
  });

// Se lanza cuando la configuración no es válida. El mensaje lista todas las
// variables con problemas, no solo la primera.
export class ConfiguracionInvalida extends Error {
  constructor(problemas: string[]) {
    super(`La configuración no es válida:\n${problemas.map((p) => `  - ${p}`).join('\n')}`);
    this.name = 'ConfiguracionInvalida';
  }
}

// Recibe las variables de entorno como parámetro (por defecto, las del
// proceso): así los tests le pasan las que quieran sin tocar process.env.
export function leerConfig(entorno: NodeJS.ProcessEnv = process.env): Config {
  const resultado = esquema.safeParse(entorno);
  if (!resultado.success) {
    throw new ConfiguracionInvalida(resultado.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`));
  }

  const datos = resultado.data;
  return {
    puerto: datos.PORT,
    persistencia: datos.PERSISTENCIA,
    databaseUrl: datos.DATABASE_URL,
    jwtSecreto: datos.JWT_SECRETO,
    jwtDuracionMinutos: datos.JWT_DURACION_MINUTOS,
    plazoApagadoMs: datos.PLAZO_APAGADO_MS,
    rutasDePrueba: datos.RUTAS_DE_PRUEBA === 'true',
    nivelLog: datos.LOG_LEVEL,
    origenesCors: datos.CORS_ORIGENES,
    limites: {
      autenticacion: { ...LIMITES_POR_DEFECTO.autenticacion, maxPedidos: datos.LIMITE_AUTENTICACION_MAX },
      costosos: { ...LIMITES_POR_DEFECTO.costosos, maxPedidos: datos.LIMITE_COSTOSOS_MAX },
      general: { ...LIMITES_POR_DEFECTO.general, maxPedidos: datos.LIMITE_GENERAL_MAX },
    },
    proxiesDeConfianza: datos.PROXIES_DE_CONFIANZA,
    tarifa: {
      baseCentavos: datos.TARIFA_BASE_CENTAVOS,
      porKmCentavos: datos.TARIFA_POR_KM_CENTAVOS,
      porMinutoCentavos: datos.TARIFA_POR_MINUTO_CENTAVOS,
      minimaCentavos: datos.TARIFA_MINIMA_CENTAVOS,
      distanciaMaximaMetros: datos.DISTANCIA_MAXIMA_KM * 1000,
    },
    busquedaCercanos: datos.BUSQUEDA_CERCANOS,
    ventanaCalificacionHoras: datos.CALIFICACION_VENTANA_HORAS,
    puertoMetricas: datos.METRICAS_PUERTO,
    archivoLog: datos.LOG_ARCHIVO,
  };
}

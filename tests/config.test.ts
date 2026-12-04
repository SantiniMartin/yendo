import { describe, expect, it } from 'vitest';
import { ConfiguracionInvalida, leerConfig } from '../src/config.js';
import { PARAMETROS_TARIFA_POR_DEFECTO } from '../src/dominio/tarifa.js';
import { LIMITES_POR_DEFECTO } from '../src/infra/http/seguridad.js';
import { SECRETO_TESTS } from './ayudantes/dependencias.js';

// Las variables mínimas para que la configuración sea válida.
const BASE = { PERSISTENCIA: 'memoria', JWT_SECRETO: SECRETO_TESTS };

// Devuelve el mensaje de error de una configuración inválida.
function mensajeDeError(entorno: NodeJS.ProcessEnv): string {
  try {
    leerConfig(entorno);
  } catch (error) {
    expect(error).toBeInstanceOf(ConfiguracionInvalida);
    return (error as Error).message;
  }
  throw new Error('tendría que haber lanzado ConfiguracionInvalida');
}

describe('leerConfig', () => {
  it('con lo mínimo usa los valores por defecto', () => {
    expect(leerConfig(BASE)).toEqual({
      puerto: 3000,
      persistencia: 'memoria',
      databaseUrl: undefined,
      jwtSecreto: SECRETO_TESTS,
      jwtDuracionMinutos: 60,
      plazoApagadoMs: 10_000,
      rutasDePrueba: false,
      nivelLog: 'info',
      origenesCors: [],
      limites: LIMITES_POR_DEFECTO,
      proxiesDeConfianza: 0,
      tarifa: PARAMETROS_TARIFA_POR_DEFECTO,
      busquedaCercanos: 'indice',
      ventanaCalificacionHoras: 24,
      puertoMetricas: 0,
      archivoLog: undefined,
    });
  });

  it('lee el puerto de las métricas y el archivo de los logs (#45)', () => {
    const config = leerConfig({ ...BASE, METRICAS_PUERTO: '9464', LOG_ARCHIVO: 'logs/yendo.log' });

    expect(config.puertoMetricas).toBe(9464);
    expect(config.archivoLog).toBe('logs/yendo.log');
  });

  it('LOG_ARCHIVO vacía es lo mismo que sin definir', () => {
    expect(leerConfig({ ...BASE, LOG_ARCHIVO: '' }).archivoLog).toBeUndefined();
  });

  it('rechaza las métricas en el mismo puerto que la API', () => {
    expect(mensajeDeError({ ...BASE, PORT: '3000', METRICAS_PUERTO: '3000' })).toContain('METRICAS_PUERTO');
  });

  it('rechaza un puerto de métricas fuera de rango', () => {
    expect(mensajeDeError({ ...BASE, METRICAS_PUERTO: '70000' })).toContain('METRICAS_PUERTO');
  });

  it('convierte el texto de las variables en números', () => {
    const config = leerConfig({
      ...BASE,
      PORT: '8080',
      JWT_DURACION_MINUTOS: '15',
      PLAZO_APAGADO_MS: '2500',
    });

    expect(config.puerto).toBe(8080);
    expect(config.jwtDuracionMinutos).toBe(15);
    expect(config.plazoApagadoMs).toBe(2500);
  });

  it('RUTAS_DE_PRUEBA solo se activa con true y rechaza otros valores', () => {
    expect(leerConfig({ ...BASE, RUTAS_DE_PRUEBA: 'true' }).rutasDePrueba).toBe(true);
    expect(leerConfig({ ...BASE, RUTAS_DE_PRUEBA: 'false' }).rutasDePrueba).toBe(false);
    expect(mensajeDeError({ ...BASE, RUTAS_DE_PRUEBA: 'si' })).toContain('RUTAS_DE_PRUEBA');
  });

  it('LOG_LEVEL acepta los niveles de pino y rechaza otros', () => {
    expect(leerConfig({ ...BASE, LOG_LEVEL: 'debug' }).nivelLog).toBe('debug');
    expect(mensajeDeError({ ...BASE, LOG_LEVEL: 'mucho' })).toContain('LOG_LEVEL');
  });

  describe('seguridad', () => {
    it('CORS_ORIGENES se separa por comas, sin espacios ni vacíos', () => {
      const { origenesCors } = leerConfig({
        ...BASE,
        CORS_ORIGENES: ' http://localhost:5173 , https://yendo.example.com ,, ',
      });

      expect(origenesCors).toEqual(['http://localhost:5173', 'https://yendo.example.com']);
    });

    it('CORS_ORIGENES no acepta un comodín ni algo que no es un origen', () => {
      const invalidos = ['*', 'localhost:5173', 'http://sitio.com/', 'http://sitio.com/ruta', 'ftp://sitio.com', 'sitio'];

      for (const valor of invalidos) {
        expect(mensajeDeError({ ...BASE, CORS_ORIGENES: valor }), valor).toContain('CORS_ORIGENES');
      }
      // Basta con uno malo en la lista.
      expect(mensajeDeError({ ...BASE, CORS_ORIGENES: 'http://localhost:5173,*' })).toContain('CORS_ORIGENES');
    });

    it('los límites de tasa se cambian con variables de entorno y conservan su ventana', () => {
      const { limites } = leerConfig({
        ...BASE,
        LIMITE_AUTENTICACION_MAX: '5',
        LIMITE_COSTOSOS_MAX: '60',
        LIMITE_GENERAL_MAX: '1000',
      });

      expect(limites.autenticacion).toEqual({ ...LIMITES_POR_DEFECTO.autenticacion, maxPedidos: 5 });
      expect(limites.costosos).toEqual({ ...LIMITES_POR_DEFECTO.costosos, maxPedidos: 60 });
      expect(limites.general).toEqual({ ...LIMITES_POR_DEFECTO.general, maxPedidos: 1000 });
    });

    it('rechaza un límite de tasa que no es un entero mayor a cero', () => {
      for (const variable of ['LIMITE_AUTENTICACION_MAX', 'LIMITE_COSTOSOS_MAX', 'LIMITE_GENERAL_MAX']) {
        for (const valor of ['0', '-1', '1.5', 'muchos']) {
          expect(mensajeDeError({ ...BASE, [variable]: valor }), `${variable}=${valor}`).toContain(variable);
        }
      }
    });

    it('PROXIES_DE_CONFIANZA es un entero de cero para arriba', () => {
      expect(leerConfig({ ...BASE, PROXIES_DE_CONFIANZA: '1' }).proxiesDeConfianza).toBe(1);
      for (const valor of ['-1', '1.5', 'uno']) {
        expect(mensajeDeError({ ...BASE, PROXIES_DE_CONFIANZA: valor }), valor).toContain('PROXIES_DE_CONFIANZA');
      }
    });
  });

  it('los parámetros de la tarifa se pueden cambiar con variables de entorno', () => {
    const { tarifa } = leerConfig({
      ...BASE,
      TARIFA_BASE_CENTAVOS: '100000',
      TARIFA_POR_KM_CENTAVOS: '40000',
      TARIFA_POR_MINUTO_CENTAVOS: '9000',
      TARIFA_MINIMA_CENTAVOS: '200000',
      DISTANCIA_MAXIMA_KM: '60',
    });

    expect(tarifa).toEqual({
      baseCentavos: 100_000,
      porKmCentavos: 40_000,
      porMinutoCentavos: 9000,
      minimaCentavos: 200_000,
      distanciaMaximaMetros: 60_000,
    });
  });

  it('rechaza parámetros de tarifa negativos, decimales o que no son números', () => {
    for (const variable of ['TARIFA_BASE_CENTAVOS', 'TARIFA_POR_KM_CENTAVOS', 'TARIFA_POR_MINUTO_CENTAVOS']) {
      for (const valor of ['-1', '1.5', 'barato']) {
        expect(mensajeDeError({ ...BASE, [variable]: valor }), `${variable}=${valor}`).toContain(variable);
      }
    }
    expect(mensajeDeError({ ...BASE, DISTANCIA_MAXIMA_KM: '0' })).toContain('DISTANCIA_MAXIMA_KM');
  });

  it('BUSQUEDA_CERCANOS elige la versión ingenua y rechaza otros valores', () => {
    expect(leerConfig({ ...BASE, BUSQUEDA_CERCANOS: 'ingenua' }).busquedaCercanos).toBe('ingenua');
    expect(mensajeDeError({ ...BASE, BUSQUEDA_CERCANOS: 'rapida' })).toContain('BUSQUEDA_CERCANOS');
  });

  it('con postgres lee DATABASE_URL', () => {
    const config = leerConfig({ ...BASE, PERSISTENCIA: 'postgres', DATABASE_URL: 'postgres://u:c@localhost/b' });

    expect(config.persistencia).toBe('postgres');
    expect(config.databaseUrl).toBe('postgres://u:c@localhost/b');
  });

  it('con postgres y sin DATABASE_URL no arranca', () => {
    expect(mensajeDeError({ ...BASE, PERSISTENCIA: 'postgres' })).toContain('DATABASE_URL');
  });

  it('rechaza una PERSISTENCIA desconocida o ausente', () => {
    expect(mensajeDeError({ ...BASE, PERSISTENCIA: 'mongo' })).toContain('memoria o postgres');
    expect(mensajeDeError({ JWT_SECRETO: SECRETO_TESTS })).toContain('PERSISTENCIA');
  });

  it('rechaza un puerto que no es un número entre 1 y 65535', () => {
    for (const valor of ['abc', '0', '70000', '30.5', '-1']) {
      expect(mensajeDeError({ ...BASE, PORT: valor }), `PORT=${valor}`).toContain('PORT');
    }
  });

  it('rechaza una duración de token que no es un entero positivo', () => {
    for (const valor of ['0', '-5', '1.5', 'una hora']) {
      expect(mensajeDeError({ ...BASE, JWT_DURACION_MINUTOS: valor }), valor).toContain('JWT_DURACION_MINUTOS');
    }
  });

  it('rechaza un plazo de apagado que no es un entero positivo', () => {
    expect(mensajeDeError({ ...BASE, PLAZO_APAGADO_MS: '0' })).toContain('PLAZO_APAGADO_MS');
  });

  it('exige un secreto de JWT de al menos 32 caracteres', () => {
    expect(mensajeDeError({ PERSISTENCIA: 'memoria' })).toContain('JWT_SECRETO');
    expect(mensajeDeError({ ...BASE, JWT_SECRETO: 'corto' })).toContain('32 caracteres');
  });

  it('nunca muestra el valor del secreto en el error', () => {
    const secretoCorto = 'secreto-que-no-debe-aparecer';

    expect(mensajeDeError({ ...BASE, JWT_SECRETO: secretoCorto })).not.toContain(secretoCorto);
  });

  it('lista todos los problemas juntos, no solo el primero', () => {
    const mensaje = mensajeDeError({ PERSISTENCIA: 'mongo', PORT: 'abc', JWT_SECRETO: 'corto' });

    expect(mensaje).toContain('PERSISTENCIA');
    expect(mensaje).toContain('PORT');
    expect(mensaje).toContain('JWT_SECRETO');
  });
});

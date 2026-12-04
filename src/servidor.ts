import { existsSync } from 'node:fs';
import { crearApp } from './app.js';
import { crearApagado } from './apagado.js';
import { crearDependencias } from './composicion.js';
import { ConfiguracionInvalida, leerConfig, type Config } from './config.js';
import { crearAppMetricas } from './infra/http/metricas.js';

// Punto de entrada: lee la configuración, arma todo y se pone a escuchar.
// Lo que se puede probar sin abrir un puerto está en app.ts, config.ts y apagado.ts.

// Lee .env si existe (en desarrollo). En producción las variables vienen del entorno.
if (existsSync('.env')) process.loadEnvFile('.env');

// Si la configuración está mal, todavía no hay registro (el nivel de los logs
// sale de la propia configuración): se muestra un texto legible con console y
// se sale con error, sin el stack: el problema es de configuración, no del
// código. Mostramos qué variable arreglar y salimos con
// error, sin el stack: el problema es de configuración, no del código.
let config: Config;
try {
  config = leerConfig();
} catch (error) {
  if (error instanceof ConfiguracionInvalida) {
    console.error(error.message);
    process.exit(1);
  }
  throw error;
}

const dependencias = crearDependencias(config);
const registro = dependencias.registro;
const app = crearApp(dependencias, {
  rutasDePrueba: config.rutasDePrueba,
  origenesCors: config.origenesCors,
  limites: config.limites,
  proxiesDeConfianza: config.proxiesDeConfianza,
});

// En Express 5 este callback también se llama si no se pudo abrir el
// puerto (por ejemplo, EADDRINUSE): en ese caso hay que salir con error.
const servidor = app.listen(config.puerto, (error) => {
  if (error) {
    registro.error({ err: error, puerto: config.puerto }, 'no se pudo escuchar en el puerto');
    process.exitCode = 1;
    void dependencias.cerrar();
    return;
  }
  registro.info({ puerto: config.puerto }, 'servidor escuchando');
  // Recién con el servidor arriba: entrega los eventos de la outbox (#41).
  dependencias.despachador.iniciar();
  // Y la retención de las ubicaciones viejas (#22), una vez por hora.
  dependencias.retencion.iniciar();
});

// Las métricas para Grafana Alloy (#45), en un puerto aparte del público. Si
// no se puede abrir, se avisa y el servidor sigue: la observabilidad nunca
// impide atender pedidos.
if (config.puertoMetricas !== 0) {
  const metricas = crearAppMetricas(dependencias.metricas).listen(config.puertoMetricas, (error) => {
    if (error) {
      registro.warn({ err: error, puerto: config.puertoMetricas }, 'no se pudo abrir el puerto de métricas: sigo sin ellas');
      return;
    }
    registro.info({ puerto: config.puertoMetricas }, 'métricas en /metrics');
  });
  // No mantiene vivo el proceso: al apagar, alcanza con cerrar la API.
  metricas.unref();
}

// SIGTERM la manda Docker al parar el contenedor; SIGINT es Ctrl+C.
const apagar = crearApagado({
  app,
  servidor,
  dependencias,
  plazoMs: config.plazoApagadoMs,
  salir: (codigo) => process.exit(codigo),
});
process.on('SIGTERM', () => void apagar('SIGTERM'));
process.on('SIGINT', () => void apagar('SIGINT'));

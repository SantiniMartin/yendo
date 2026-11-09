import { existsSync } from 'node:fs';
import { crearApp } from './app.js';
import { crearApagado } from './apagado.js';
import { crearDependencias } from './composicion.js';
import { ConfiguracionInvalida, leerConfig, type Config } from './config.js';

// Punto de entrada: lee la configuración, arma todo y se pone a escuchar.
// Lo que se puede probar sin abrir un puerto está en app.ts, config.ts y apagado.ts.

// Lee .env si existe (en desarrollo). En producción las variables vienen del entorno.
if (existsSync('.env')) process.loadEnvFile('.env');

// Si la configuración está mal, mostramos qué variable arreglar y salimos con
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
const app = crearApp(dependencias, { endpointLento: config.endpointLento });

// En Express 5 este callback también se llama si no se pudo abrir el
// puerto (por ejemplo, EADDRINUSE): en ese caso hay que salir con error.
const servidor = app.listen(config.puerto, (error) => {
  if (error) {
    console.error(`No se pudo escuchar en el puerto ${config.puerto}: ${error.message}`);
    process.exitCode = 1;
    void dependencias.cerrar();
    return;
  }
  console.log(`Servidor escuchando en el puerto ${config.puerto}`);
});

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

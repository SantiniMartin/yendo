import { existsSync } from 'node:fs';
import { crearApp } from './app.js';
import { crearDependencias, opcionesDesdeEntorno } from './composicion.js';

// Provisorio hasta la configuración validada con zod (#3): lee .env si
// existe, y el puerto y las dependencias salen de las variables de entorno.
if (existsSync('.env')) process.loadEnvFile('.env');
const puerto = Number(process.env.PORT ?? 3000);

const app = crearApp(crearDependencias(opcionesDesdeEntorno()));

// En Express 5 este callback también se llama si no se pudo abrir el
// puerto (por ejemplo, EADDRINUSE): en ese caso hay que salir con error.
app.listen(puerto, (error) => {
  if (error) {
    console.error(`No se pudo escuchar en el puerto ${puerto}: ${error.message}`);
    process.exitCode = 1;
    return;
  }
  console.log(`Servidor escuchando en el puerto ${puerto}`);
});

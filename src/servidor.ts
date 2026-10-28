import { crearApp } from './app.js';

// Provisorio: el puerto pasa a la configuración validada en el issue #3.
const puerto = Number(process.env.PORT ?? 3000);

const app = crearApp();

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

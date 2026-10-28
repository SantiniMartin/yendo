import { crearApp } from './app.js';

// Provisorio: el puerto pasa a la configuración validada en el issue #3.
const puerto = Number(process.env.PORT ?? 3000);

const app = crearApp();

app.listen(puerto, () => {
  console.log(`Servidor escuchando en el puerto ${puerto}`);
});

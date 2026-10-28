import express from 'express';

// Arma la aplicación sin ponerla a escuchar: así los tests la usan
// directamente con supertest, sin abrir un puerto.
export function crearApp() {
  const app = express();

  app.use(express.json());

  return app;
}

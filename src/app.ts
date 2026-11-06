import express from 'express';
import type { Dependencias } from './composicion.js';
import { manejarErrores } from './infra/http/errores.js';
import { rutasAuth } from './infra/http/rutas-auth.js';
import { rutasChoferes } from './infra/http/rutas-choferes.js';
import { rutasUsuarios } from './infra/http/rutas-usuarios.js';

// Arma la aplicación sin ponerla a escuchar: así los tests la usan
// directamente con supertest, sin abrir un puerto.
export function crearApp(dependencias: Dependencias) {
  const app = express();

  // Límite explícito del cuerpo: ningún pedido de esta API necesita más.
  app.use(express.json({ limit: '10kb' }));

  app.use('/auth', rutasAuth(dependencias));
  app.use('/usuarios', rutasUsuarios(dependencias));
  app.use('/choferes', rutasChoferes(dependencias));

  // Último: recibe los errores de todas las rutas.
  app.use(manejarErrores);

  return app;
}

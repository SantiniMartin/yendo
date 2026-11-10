import express from 'express';
import type { Dependencias } from './composicion.js';
import { manejarErrores } from './infra/http/errores.js';
import { rutasAuth } from './infra/http/rutas-auth.js';
import { rutasPruebas } from './infra/http/rutas-pruebas.js';
import { rutasChoferes } from './infra/http/rutas-choferes.js';
import { rutasSalud } from './infra/http/rutas-salud.js';
import { rutasUsuarios } from './infra/http/rutas-usuarios.js';
import { rutasViajes } from './infra/http/rutas-viajes.js';

// Arma la aplicación sin ponerla a escuchar: así los tests la usan
// directamente con supertest, sin abrir un puerto.
export interface OpcionesApp {
  // Activa GET /pruebas/lento. Apagado por defecto: no tiene que existir en producción.
  endpointLento?: boolean;
}

export function crearApp(dependencias: Dependencias, opciones: OpcionesApp = {}) {
  const app = express();

  // Pasa a true cuando llega la señal de apagado (src/apagado.ts): desde ahí
  // /ready responde 503 para que no manden más pedidos a este servidor.
  app.locals.cerrando = false;

  // Límite explícito del cuerpo: ningún pedido de esta API necesita más.
  app.use(express.json({ limit: '10kb' }));

  app.use(rutasSalud(dependencias));
  if (opciones.endpointLento) app.use('/pruebas', rutasPruebas());
  app.use('/auth', rutasAuth(dependencias));
  app.use('/usuarios', rutasUsuarios(dependencias));
  app.use('/choferes', rutasChoferes(dependencias));
  app.use('/viajes', rutasViajes(dependencias));

  // Último: recibe los errores de todas las rutas.
  app.use(manejarErrores);

  return app;
}

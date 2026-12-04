import express from 'express';
import type { Dependencias } from './composicion.js';
import { manejarErrores, rutaNoEncontrada } from './infra/http/errores.js';
import { marcarPrefijo, medirPedidos } from './infra/http/metricas.js';
import { asignarRequestId, registrarPedidos } from './infra/http/pedido.js';
import { rutasAuth } from './infra/http/rutas-auth.js';
import { rutasPruebas } from './infra/http/rutas-pruebas.js';
import { rutasChoferes } from './infra/http/rutas-choferes.js';
import { rutasSalud } from './infra/http/rutas-salud.js';
import { rutasUsuarios } from './infra/http/rutas-usuarios.js';
import { rutasViajes } from './infra/http/rutas-viajes.js';
import {
  corsRestringido,
  encabezadosDeSeguridad,
  LIMITES_POR_DEFECTO,
  limitarTasa,
  type LimitesDeTasa,
} from './infra/http/seguridad.js';

// Arma la aplicación sin ponerla a escuchar: así los tests la usan
// directamente con supertest, sin abrir un puerto.
export interface OpcionesApp {
  // Activa las rutas de /pruebas (lento, error y rechazar el próximo cobro). Apagado por defecto: no tiene que existir en producción.
  rutasDePrueba?: boolean;
  // Los orígenes (páginas web) que pueden llamar a la API desde un navegador.
  // Sin lista, ninguno. Nunca "*".
  origenesCors?: string[];
  // Cuántos pedidos se aceptan por IP. Por defecto, LIMITES_POR_DEFECTO.
  limites?: LimitesDeTasa;
  // Cuántos proxies (Nginx, un balanceador) hay delante del servidor. Con 0 la
  // IP del cliente es la de la conexión; con proxies hay que decírselo a Express
  // para que lea la IP real de X-Forwarded-For y no cuente a todos como uno.
  proxiesDeConfianza?: number;
}

export function crearApp(dependencias: Dependencias, opciones: OpcionesApp = {}) {
  const app = express();
  const limites = opciones.limites ?? LIMITES_POR_DEFECTO;

  if (opciones.proxiesDeConfianza) app.set('trust proxy', opciones.proxiesDeConfianza);

  // Pasa a true cuando llega la señal de apagado (src/apagado.ts): desde ahí
  // /ready responde 503 para que no manden más pedidos a este servidor.
  app.locals.cerrando = false;

  // Encabezados de seguridad y CORS, antes que nada: salen en todas las
  // respuestas, también en los errores y en los 429.
  app.use(encabezadosDeSeguridad());
  app.use(corsRestringido(opciones.origenesCors ?? []));

  // Después, para que hasta los errores de lectura del cuerpo (un JSON mal
  // formado) y los rechazos por límite de tasa salgan con requestId y queden
  // registrados.
  app.use(asignarRequestId);
  app.use(registrarPedidos(dependencias.registro));
  // Las métricas (#45), por la misma razón: también cuentan los 429 y los 400.
  app.use(medirPedidos(dependencias.metricas));

  // Límite de tasa. Antes de leer el cuerpo: a un pedido rechazado no se le
  // gasta trabajo. El general vale para todo; el de autenticación suma un tope
  // más estricto a login y registro, y el de costosos a los POST de viajes.
  app.use(limitarTasa(limites.general));
  app.use(['/auth/login', '/auth/registro'], limitarTasa(limites.autenticacion));
  const limiteCostosos = limitarTasa(limites.costosos);
  app.use('/viajes', (req, res, next) => (req.method === 'POST' ? limiteCostosos(req, res, next) : next()));

  // Límite explícito del cuerpo: ningún pedido de esta API necesita más.
  app.use(express.json({ limit: '10kb' }));

  app.use(rutasSalud(dependencias));
  if (opciones.rutasDePrueba) app.use('/pruebas', marcarPrefijo('/pruebas'), rutasPruebas(dependencias.pagos));
  // marcarPrefijo: para que las métricas sepan la ruta completa ('/viajes/:id').
  app.use('/auth', marcarPrefijo('/auth'), rutasAuth(dependencias));
  app.use('/usuarios', marcarPrefijo('/usuarios'), rutasUsuarios(dependencias));
  app.use('/choferes', marcarPrefijo('/choferes'), rutasChoferes(dependencias));
  app.use('/viajes', marcarPrefijo('/viajes'), rutasViajes(dependencias));

  // Los dos últimos, en este orden: una ruta que no existe y el manejador
  // único que recibe los errores de todas las rutas.
  app.use(rutaNoEncontrada);
  app.use(manejarErrores(dependencias.registro));

  return app;
}

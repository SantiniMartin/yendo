import cors from 'cors';
import type { RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import { responderError } from './errores.js';

// La defensa de la capa HTTP (enunciado 4.5): encabezados de seguridad, CORS
// restringido y límite de tasa. Las configura crearApp (app.ts).

// ---------------------------------------------------------------------------
// Encabezados de seguridad
// ---------------------------------------------------------------------------

// helmet agrega encabezados que le piden al navegador cuidarse (no adivinar el
// tipo de contenido, no mostrar la página dentro de un iframe, usar siempre
// HTTPS...) y saca X-Powered-By, que le cuenta a cualquiera que usamos Express.
//
// Content-Security-Policy (CSP): la lista de lo que el navegador puede cargar o
// ejecutar desde una respuesta. Esta API solo devuelve JSON, nunca una página,
// así que la política es "nada": ni scripts, ni estilos, ni imágenes, ni
// formularios, ni mostrarse dentro de un iframe de otro sitio. Si algún día un
// atacante lograra que el navegador abra una respuesta de la API como HTML (por
// ejemplo, con un texto suyo adentro), no se ejecutaría nada.
//
// La CSP de la página web (la que sí carga scripts) está en web/vite.config.ts.
export const CSP_DE_LA_API = {
  defaultSrc: ["'none'"],
  baseUri: ["'none'"],
  formAction: ["'none'"],
  frameAncestors: ["'none'"],
};

export function encabezadosDeSeguridad(): RequestHandler {
  return helmet({
    contentSecurityPolicy: { useDefaults: false, directives: CSP_DE_LA_API },
    // Lo mismo que frame-ancestors 'none', para navegadores viejos.
    frameguard: { action: 'deny' },
  });
}

// ---------------------------------------------------------------------------
// CORS
// ---------------------------------------------------------------------------

// CORS decide qué páginas web (orígenes) pueden llamar a la API desde un
// navegador. Solo los orígenes de la lista: nunca "*". Con la lista vacía
// ninguna página de otro origen puede usarla (las llamadas de servidor a
// servidor, curl o k6 no pasan por CORS y siguen andando).
//
// No se permiten cookies (credentials): la sesión viaja en el encabezado
// Authorization, que el navegador no manda solo.
export function corsRestringido(origenesPermitidos: string[]): RequestHandler {
  return cors({
    origin: origenesPermitidos,
    // Los encabezados que el cliente puede mandar y leer: sin esta lista el
    // navegador no deja pasar Authorization ni Idempotency-Key.
    allowedHeaders: ['Authorization', 'Content-Type', 'Idempotency-Key', 'X-Request-Id'],
    exposedHeaders: ['X-Request-Id', 'Idempotent-Replayed', 'RateLimit', 'RateLimit-Policy', 'Retry-After'],
    // El navegador puede recordar la respuesta del chequeo previo 10 minutos.
    maxAge: 600,
  });
}

// ---------------------------------------------------------------------------
// Límite de tasa
// ---------------------------------------------------------------------------

// Cuántos pedidos se aceptan en una ventana de tiempo, por dirección IP.
export interface LimiteDeTasa {
  maxPedidos: number;
  ventanaMs: number;
}

// Tres niveles, de más estricto a más flexible:
// - autenticacion: login y registro. Frena la fuerza bruta de contraseñas, y
//   cada intento le cuesta CPU al servidor (argon2 es lento a propósito).
// - costosos: los que crean viajes o los calculan.
// - general: todo lo demás, para que nadie sature el servidor.
export interface LimitesDeTasa {
  autenticacion: LimiteDeTasa;
  costosos: LimiteDeTasa;
  general: LimiteDeTasa;
}

export const LIMITES_POR_DEFECTO: LimitesDeTasa = {
  autenticacion: { maxPedidos: 10, ventanaMs: 15 * 60_000 },
  costosos: { maxPedidos: 30, ventanaMs: 60_000 },
  general: { maxPedidos: 300, ventanaMs: 60_000 },
};

// Cuando se pasa del límite responde 429 con el formato de error de la API.
// Además manda los encabezados RateLimit y RateLimit-Policy (cuánto queda y
// cuándo se reinicia) y Retry-After (cuántos segundos esperar).
//
// Los pedidos que se rechazan también cuentan: insistir no ayuda.
//
// El contador está en la memoria de este proceso: con varias instancias del
// servidor, cada una cuenta por su lado (ver README, sección Seguridad).
export function limitarTasa(limite: LimiteDeTasa): RequestHandler {
  return rateLimit({
    windowMs: limite.ventanaMs,
    limit: limite.maxPedidos,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: (_req, res) => {
      responderError(res, 429, 'demasiados_pedidos', 'Hiciste demasiados pedidos: esperá un momento y reintentá');
    },
  });
}

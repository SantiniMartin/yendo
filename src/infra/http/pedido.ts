import { randomUUID } from 'node:crypto';
import type { RequestHandler } from 'express';
import { conRequestId } from '../contexto.js';
import type { Registro } from '../registro.js';

// Dos middlewares que van al principio de la cadena y le dan a cada pedido
// su identificador y su línea de registro.

// Solo se acepta un X-Request-Id entrante si es corto y de caracteres
// simples. Si no, un cliente podría meter saltos de línea o texto enorme en
// nuestros logs (inyección de logs).
const REQUEST_ID_VALIDO = /^[A-Za-z0-9._-]{1,64}$/;

// Le pone un requestId a cada pedido: el que mande el cliente en el
// encabezado X-Request-Id (si es válido) o uno nuevo. Lo guarda de dos formas:
//
// - En el contexto de AsyncLocalStorage: lo lee el registro para sus líneas.
// - En res.locals: lo lee la respuesta de error, que ya tiene `res` a mano.
//
// Además lo devuelve en el encabezado X-Request-Id, para que el cliente
// pueda citarlo cuando reporta un problema.
export const asignarRequestId: RequestHandler = (req, res, next) => {
  const entrante = req.get('x-request-id');
  const requestId = entrante !== undefined && REQUEST_ID_VALIDO.test(entrante) ? entrante : randomUUID();

  res.locals.requestId = requestId;
  res.setHeader('X-Request-Id', requestId);
  conRequestId(requestId, next);
};

// Escribe una línea cuando el pedido termina, con el método, la ruta, el
// estado de la respuesta y cuánto tardó. No guarda el cuerpo ni los
// encabezados: pueden traer contraseñas y tokens.
export function registrarPedidos(registro: Registro): RequestHandler {
  return (req, res, next) => {
    const inicio = performance.now();

    res.on('finish', () => {
      registro.info(
        {
          metodo: req.method,
          // Sin la parte de ?consulta: puede traer datos que no queremos guardar.
          ruta: req.originalUrl.split('?')[0],
          estado: res.statusCode,
          duracionMs: Math.round(performance.now() - inicio),
        },
        'pedido',
      );
    });

    next();
  };
}

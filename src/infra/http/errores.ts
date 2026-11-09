import type { ErrorRequestHandler, Response } from 'express';
import { ZodError } from 'zod';
import { ChoferNoEncontrado, CredencialesInvalidas } from '../../dominio/autenticacion.js';
import { PatenteYaRegistrada } from '../../dominio/puertos/choferes.js';
import { EmailYaRegistrado } from '../../dominio/puertos/usuarios.js';

// Provisorio hasta el middleware único de errores (#5): traduce los errores
// del dominio a respuestas HTTP con un formato fijo. Cuando entre #5, esta
// tabla se mueve ahí.

export function responderError(res: Response, estado: number, codigo: string, mensaje: string, detalles?: unknown) {
  res.status(estado).json({ error: { codigo, mensaje, ...(detalles === undefined ? {} : { detalles }) } });
}

// Express reconoce un manejador de errores porque recibe cuatro parámetros:
// _next no se usa, pero no se puede sacar.
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export const manejarErrores: ErrorRequestHandler = (error, _req, res, _next) => {
  if (error instanceof ZodError) {
    const detalles = error.issues.map((i) => ({ campo: i.path.join('.'), mensaje: i.message }));
    return responderError(res, 400, 'datos_invalidos', 'Los datos enviados no son válidos', detalles);
  }
  if (error instanceof EmailYaRegistrado) return responderError(res, 409, 'email_registrado', error.message);
  if (error instanceof PatenteYaRegistrada) return responderError(res, 409, 'patente_registrada', error.message);
  if (error instanceof CredencialesInvalidas) return responderError(res, 401, 'credenciales_invalidas', error.message);
  if (error instanceof ChoferNoEncontrado) return responderError(res, 404, 'no_encontrado', 'No encontrado');

  // Errores de Express con estado propio, como un JSON mal formado (400) o
  // un cuerpo demasiado grande (413).
  const estado = typeof error?.status === 'number' ? error.status : 500;
  if (estado >= 400 && estado < 500) return responderError(res, estado, 'pedido_invalido', 'El pedido no es válido');

  // Nunca se devuelve el mensaje ni el stack de un error inesperado: pueden
  // filtrar detalles internos (consultas, rutas de archivos).
  console.error(error);
  return responderError(res, 500, 'error_interno', 'Ocurrió un error inesperado');
};

import type { Request, RequestHandler } from 'express';
import { z } from 'zod';

// Validación de lo que no es el cuerpo del pedido: los parámetros de la ruta
// (/viajes/:id) y la consulta (?ms=100). Igual que en el cuerpo, un campo que
// no está declarado se rechaza con 400 en vez de ignorarse en silencio.
// (Los encabezados relevantes los valida cada uno donde se usa: Authorization
// en autenticar, Idempotency-Key en idempotente y X-Request-Id en pedido.ts.)

// El único parámetro de ruta de esta API: un id, que es un UUID.
const esquemaParametrosConId = z.strictObject({ id: z.uuid('El id no es válido') });

// Devuelve el :id de la ruta ya validado, o lanza un ZodError (400).
// Un id mal formado ni siquiera llega a la base de datos.
export function idDeRuta(req: Request): string {
  return esquemaParametrosConId.parse(req.params).id;
}

// La mayoría de las rutas no tiene ningún parámetro de consulta: si llega
// alguno (?admin=true), es un error del cliente o un intento de probar la API.
const esquemaSinConsulta = z.strictObject({});

export const sinConsulta: RequestHandler = (req, _res, next) => {
  esquemaSinConsulta.parse(req.query);
  next();
};

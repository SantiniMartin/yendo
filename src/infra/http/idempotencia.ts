import { createHash } from 'node:crypto';
import type { Request, RequestHandler, Response } from 'express';
import type { IdempotenciaRepositorio, RespuestaGuardada } from '../../dominio/puertos/idempotencia.js';
import type { Reloj } from '../../dominio/puertos/reloj.js';
import { usuarioAutenticado } from './autenticacion.js';
import { responderError } from './errores.js';

// Idempotency-Key (#18). El cliente manda un encabezado con un valor único por
// intención ("quiero pedir ESTE viaje"). Si la red falla y reintenta con la
// misma clave, el servidor no repite la operación: devuelve la respuesta que
// ya había dado.
//
// Se usa envolviendo la operación de una ruta, que devuelve la respuesta en
// vez de enviarla (para poder guardarla antes de mandarla):
//
//   rutas.post('/', idempotente(deps, async (req, res) => {
//     ...
//     return { estado: 201, cuerpo: ... };
//   }));
//
// Va después de autenticar(): la clave es de cada usuario.
//
// En POST /viajes la clave es obligatoria. En las demás rutas que cambian un
// viaje (aceptar, en camino, iniciar, finalizar, calificar) es opcional: si el
// cliente la manda, un reintento recibe la misma respuesta (por ejemplo, el
// chofer que aceptó y no vio la respuesta recibe 200 y no un 409 "ya lo tomó
// otro"). Si no la manda, la ruta funciona igual que siempre.

export interface DependenciasIdempotencia {
  idempotencia: IdempotenciaRepositorio;
  reloj: Reloj;
}

// Letras, números y . _ - : de 8 a 128 caracteres. Un UUID cumple.
const CLAVE_VALIDA = /^[A-Za-z0-9._:-]{8,128}$/;

export function idempotente(
  deps: DependenciasIdempotencia,
  operacion: (req: Request, res: Response) => Promise<RespuestaGuardada>,
  opciones: { obligatoria: boolean } = { obligatoria: true },
): RequestHandler {
  return async (req, res) => {
    const clave = req.get('idempotency-key');
    if (clave === undefined) {
      if (opciones.obligatoria) {
        return responderError(res, 400, 'idempotency_key_requerida', 'Falta el encabezado Idempotency-Key');
      }
      // Sin clave y opcional: se ejecuta una vez, sin guardar nada.
      const respuesta = await operacion(req, res);
      return res.status(respuesta.estado).json(respuesta.cuerpo);
    }
    if (!CLAVE_VALIDA.test(clave)) {
      return responderError(
        res,
        400,
        'idempotency_key_invalida',
        'Idempotency-Key tiene que tener de 8 a 128 caracteres: letras, números, punto, guion, guion bajo o dos puntos',
      );
    }

    const usuarioId = usuarioAutenticado(res).id;
    const reserva = await deps.idempotencia.reservar(usuarioId, clave, huellaDe(req), deps.reloj.ahora());

    switch (reserva.tipo) {
      case 'completada':
        // Se repite la respuesta de la primera vez, sin ejecutar nada.
        res.setHeader('Idempotent-Replayed', 'true');
        return res.status(reserva.respuesta.estado).json(reserva.respuesta.cuerpo);
      case 'en_proceso':
        return responderError(
          res,
          409,
          'pedido_en_proceso',
          'Ya hay un pedido con esa clave en ejecución: reintentá en unos segundos',
        );
      case 'otra_huella':
        return responderError(res, 422, 'idempotency_key_reutilizada', 'Esa clave ya se usó con un pedido distinto');
      case 'nueva':
        break;
    }

    // Le toca a este pedido ejecutar. Si falla (datos inválidos, un 409, un
    // error del servidor) se libera la clave: el cliente corrige y reintenta con
    // la misma. Solo se guardan las respuestas exitosas.
    let respuesta: RespuestaGuardada;
    try {
      respuesta = await operacion(req, res);
    } catch (error) {
      await deps.idempotencia.liberar(usuarioId, clave);
      throw error;
    }

    // Se guarda ANTES de responder: si el cliente reintenta apenas recibe la
    // respuesta, ya la encuentra.
    await deps.idempotencia.completar(usuarioId, clave, respuesta);
    res.status(respuesta.estado).json(respuesta.cuerpo);
  };
}

// Un resumen de la operación (método y ruta) y del cuerpo. Dos pedidos con la
// misma clave y la misma huella son el mismo pedido repetido; con distinta
// huella, el cliente reutilizó la clave para otra cosa.
function huellaDe(req: Request): string {
  const operacion = `${req.method} ${req.baseUrl}${req.path}`;
  return createHash('sha256')
    .update(operacion)
    .update('\n')
    .update(JSON.stringify(req.body ?? null))
    .digest('hex');
}

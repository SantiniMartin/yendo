import { Router, type Request, type RequestHandler, type Response } from 'express';
import type { DependenciasAutenticacion } from '../../dominio/autenticacion.js';
import type { RespuestaGuardada } from '../../dominio/puertos/idempotencia.js';
import { calificarViaje, type DependenciasCalificaciones } from '../../dominio/operaciones-calificacion.js';
import {
  puedeAceptarViajes,
  puedeCalificar,
  puedeCancelarComoPasajero,
  puedeConducirViajes,
  puedePedirViajes,
  puedeVerViaje,
  type Solicitante,
} from '../../dominio/autorizacion.js';
import {
  aceptarViaje,
  avanzarViaje,
  cancelarComoPasajero,
  estimarViaje,
  finalizarViaje,
  solicitarViaje,
  type DependenciasViajes,
} from '../../dominio/operaciones-viaje.js';
import { autenticar, usuarioAutenticado } from './autenticacion.js';
import { responderError } from './errores.js';
import { esquemaCalificacion, esquemaCancelacion, esquemaPedidoDeViaje } from './esquemas.js';
import { idempotente, type DependenciasIdempotencia } from './idempotencia.js';
import { calificacionPublica, estimacionPublica, viajePublico } from './respuestas.js';
import { idDeRuta, sinConsulta } from './validacion.js';

const SIN_PERMISO = 'No tenés permiso para esta operación';

// Corta con 403 si el rol no puede usar la ruta. Va antes de idempotente(),
// así un pedido sin permiso no llega a reservar la clave.
function soloSi(regla: (solicitante: Solicitante) => boolean): RequestHandler {
  return (_req, res, next) =>
    regla(usuarioAutenticado(res)) ? next() : responderError(res, 403, 'sin_permiso', SIN_PERMISO);
}

export function rutasViajes(
  deps: DependenciasAutenticacion & DependenciasViajes & DependenciasIdempotencia & DependenciasCalificaciones,
): Router {
  const rutas = Router();
  rutas.use(autenticar(deps));
  rutas.use(sinConsulta);

  // Cuánto costaría un viaje, sin pedirlo. Va antes de las rutas con :id.
  rutas.post('/estimar', async (req, res) => {
    if (!puedePedirViajes(usuarioAutenticado(res))) return responderError(res, 403, 'sin_permiso', SIN_PERMISO);

    const { origen, destino } = esquemaPedidoDeViaje.parse(req.body);
    res.json(estimacionPublica(await estimarViaje(deps, origen, destino)));
  });

  // Pide un viaje. La tarifa estimada la calcula el servidor y queda guardada
  // con el viaje; el pasajero es el del token. Pide Idempotency-Key (#18): si
  // la red falla y el pasajero reintenta con la misma clave, se le devuelve el
  // mismo viaje en vez de crear otro.
  rutas.post(
    '/',
    (_req, res, next) =>
      puedePedirViajes(usuarioAutenticado(res)) ? next() : responderError(res, 403, 'sin_permiso', SIN_PERMISO),
    idempotente(deps, async (req, res) => {
      const { origen, destino } = esquemaPedidoDeViaje.parse(req.body);
      const viaje = await solicitarViaje(deps, usuarioAutenticado(res).id, origen, destino);
      return { estado: 201, cuerpo: viajePublico(viaje) };
    }),
  );

  rutas.get('/:id', async (req, res) => {
    // A diferencia de /usuarios/:id, hay que buscar el viaje para saber de
    // quién es. Uno ajeno da la misma respuesta que uno que no existe.
    const viaje = await deps.viajes.buscarPorId(idDeRuta(req));
    if (!viaje || !puedeVerViaje(usuarioAutenticado(res), viaje)) {
      return responderError(res, 404, 'no_encontrado', 'No encontrado');
    }
    res.json(viajePublico(viaje));
  });

  // Las rutas que cambian un viaje aceptan Idempotency-Key opcional, para los
  // reintentos cuando se corta la conexión (ver idempotencia.ts).
  const conClaveOpcional = (operacion: (req: Request, res: Response) => Promise<RespuestaGuardada>) =>
    idempotente(deps, operacion, { obligatoria: false });

  rutas.post(
    '/:id/aceptar',
    soloSi(puedeAceptarViajes),
    conClaveOpcional(async (req, res) => ({
      estado: 200,
      cuerpo: viajePublico(await aceptarViaje(deps, usuarioAutenticado(res).id, idDeRuta(req))),
    })),
  );

  rutas.post('/:id/cancelar', async (req, res) => {
    const solicitante = usuarioAutenticado(res);
    if (!puedeCancelarComoPasajero(solicitante)) return responderError(res, 403, 'sin_permiso', SIN_PERMISO);

    const { motivo } = esquemaCancelacion.parse(req.body);
    res.json(viajePublico(await cancelarComoPasajero(deps, solicitante.id, idDeRuta(req), motivo)));
  });

  // El chofer asignado lleva el viaje: sale a buscar al pasajero, lo sube y
  // lo deja (#27). Ninguna de las tres recibe datos: la hora y la tarifa
  // final las pone el servidor.
  rutas.post(
    '/:id/en-camino',
    soloSi(puedeConducirViajes),
    conClaveOpcional(async (req, res) => ({
      estado: 200,
      cuerpo: viajePublico(await avanzarViaje(deps, usuarioAutenticado(res).id, idDeRuta(req), 'chofer_en_camino')),
    })),
  );

  rutas.post(
    '/:id/iniciar',
    soloSi(puedeConducirViajes),
    conClaveOpcional(async (req, res) => ({
      estado: 200,
      cuerpo: viajePublico(await avanzarViaje(deps, usuarioAutenticado(res).id, idDeRuta(req), 'en_curso')),
    })),
  );

  rutas.post(
    '/:id/finalizar',
    soloSi(puedeConducirViajes),
    conClaveOpcional(async (req, res) => ({
      estado: 200,
      cuerpo: viajePublico(await finalizarViaje(deps, usuarioAutenticado(res).id, idDeRuta(req))),
    })),
  );

  // Pasajero o chofer del viaje califican al otro (variante F, #25). Una vez
  // por viaje y por parte: el segundo intento (o el doble click) da 409.
  // Con Idempotency-Key, el reintento después de un corte recibe el mismo 201;
  // sin ella, el segundo envío da 409 (el doble click sigue frenado por la base).
  rutas.post(
    '/:id/calificacion',
    soloSi(puedeCalificar),
    conClaveOpcional(async (req, res) => {
      const { puntaje } = esquemaCalificacion.parse(req.body);
      const calificacion = await calificarViaje(deps, usuarioAutenticado(res).id, idDeRuta(req), puntaje);
      return { estado: 201, cuerpo: calificacionPublica(calificacion) };
    }),
  );

  return rutas;
}

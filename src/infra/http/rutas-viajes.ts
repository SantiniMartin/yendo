import { Router, type Request, type RequestHandler, type Response } from 'express';
import type { DependenciasAutenticacion } from '../../dominio/autenticacion.js';
import type { RespuestaGuardada } from '../../dominio/puertos/idempotencia.js';
import { calificarViaje, type DependenciasCalificaciones } from '../../dominio/operaciones-calificacion.js';
import { pagarViaje, type DependenciasCobro } from '../../dominio/saga-cobro.js';
import {
  puedeAceptarViajes,
  puedeAtenderViajes,
  puedeCalificar,
  puedeCancelarComoPasajero,
  puedeConducirViajes,
  puedePedirViajes,
  puedeVerViaje,
  tieneHistorial,
  type Solicitante,
} from '../../dominio/autorizacion.js';
import {
  aceptarViaje,
  avanzarViaje,
  cancelarComoOperador,
  cancelarComoPasajero,
  estimarViaje,
  finalizarViaje,
  historialDe,
  viajesSolicitados,
  viajesEnCurso,
  viajesRecientes,
  solicitarViaje,
  type DependenciasViajes,
} from '../../dominio/operaciones-viaje.js';
import { autenticar, usuarioAutenticado } from './autenticacion.js';
import { responderError } from './errores.js';
import {
  esquemaCalificacion,
  esquemaCancelacion,
  esquemaCancelacionOperador,
  esquemaPedidoDeViaje,
} from './esquemas.js';
import { idempotente, type DependenciasIdempotencia } from './idempotencia.js';
import { calificacionPublica, cobroPublico, estimacionPublica, viajePublico } from './respuestas.js';
import type { Registro } from '../registro.js';
import { abrirSse } from './sse.js';
import { idDeRuta, sinConsulta } from './validacion.js';
import type { Outbox } from '../../dominio/puertos/eventos.js';
import type { UbicacionRepositorio } from '../../dominio/puertos/ubicaciones.js';
import { esEstadoActivo, esEstadoFinal } from '../../dominio/viaje.js';
import type { Seguidor, SeguimientoViajes } from '../tiempo-real/seguimiento.js';

const SIN_PERMISO = 'No tenés permiso para esta operación';

// Corta con 403 si el rol no puede usar la ruta. Va antes de idempotente(),
// así un pedido sin permiso no llega a reservar la clave.
function soloSi(regla: (solicitante: Solicitante) => boolean): RequestHandler {
  return (_req, res, next) =>
    regla(usuarioAutenticado(res)) ? next() : responderError(res, 403, 'sin_permiso', SIN_PERMISO);
}

export function rutasViajes(
  deps: DependenciasAutenticacion &
    DependenciasViajes &
    DependenciasIdempotencia &
    DependenciasCalificaciones &
    DependenciasCobro & {
      outbox: Outbox;
      ubicaciones: UbicacionRepositorio;
      seguimiento: SeguimientoViajes;
      registro: Registro;
    },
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

  // Historial (#27): los viajes de quien pide, del más nuevo al más viejo.
  // Van antes de '/:id': si no, Express tomaría "mios" como un id.
  rutas.get('/mios', async (_req, res) => {
    const solicitante = usuarioAutenticado(res);
    if (!tieneHistorial(solicitante)) return responderError(res, 403, 'sin_permiso', SIN_PERMISO);

    const rol = solicitante.rol === 'pasajero' ? 'pasajero' : 'chofer';
    const viajes = await historialDe(deps, { id: solicitante.id, rol });
    res.json({ viajes: viajes.map(viajePublico) });
  });

  // Los viajes que esperan chofer (hasta que existan las ofertas, #20). Los ve
  // cualquier chofer; aceptarlo sigue pasando por la carrera de siempre.
  rutas.get('/solicitados', async (_req, res) => {
    if (!puedeAceptarViajes(usuarioAutenticado(res))) return responderError(res, 403, 'sin_permiso', SIN_PERMISO);

    res.json({ viajes: (await viajesSolicitados(deps)).map(viajePublico) });
  });

  // Panel del operador (#27): los viajes que todavía no terminaron.
  rutas.get('/activos', async (_req, res) => {
    if (!puedeAtenderViajes(usuarioAutenticado(res))) return responderError(res, 403, 'sin_permiso', SIN_PERMISO);

    res.json({ viajes: (await viajesEnCurso(deps)).map(viajePublico) });
  });

  // Historial del operador: los últimos 50 viajes de todos, en cualquier estado.
  rutas.get('/recientes', async (_req, res) => {
    if (!puedeAtenderViajes(usuarioAutenticado(res))) return responderError(res, 403, 'sin_permiso', SIN_PERMISO);

    res.json({ viajes: (await viajesRecientes(deps)).map(viajePublico) });
  });

  rutas.get('/:id', async (req, res) => {
    // A diferencia de /usuarios/:id, hay que buscar el viaje para saber de
    // quién es. Uno ajeno da la misma respuesta que uno que no existe.
    const viaje = await deps.viajes.buscarPorId(idDeRuta(req));
    if (!viaje || !puedeVerViaje(usuarioAutenticado(res), viaje)) {
      return responderError(res, 404, 'no_encontrado', 'No encontrado');
    }
    // Con el estado del cobro, si ya se intentó cobrar (#27).
    const cobro = await deps.cobros.buscarPorViaje(viaje.id);
    res.json({ ...viajePublico(viaje), cobro: cobro && cobroPublico(cobro) });
  });

  // Las rutas que cambian un viaje aceptan Idempotency-Key opcional, para los
  // reintentos cuando se corta la conexión (ver idempotencia.ts).
  const conClaveOpcional = (operacion: (req: Request, res: Response) => Promise<RespuestaGuardada>) =>
    idempotente(deps, operacion, { obligatoria: false });

  // Seguimiento en tiempo real con Server-Sent Events (#21). Lo pueden abrir
  // los mismos que pueden ver el viaje. Manda, en este orden:
  //
  //   1. event: viaje      el viaje completo, como GET /viajes/:id
  //   2. event: estado     los cambios que el cliente se perdió, si se
  //                        reconecta con Last-Event-ID (lo manda el navegador solo)
  //   3. event: estado     cada cambio nuevo, en vivo
  //      event: ubicacion  dónde está el chofer, mientras el viaje está activo
  //
  // Cuando el viaje termina (finalizado o cancelado), se cierra.
  rutas.get('/:id/seguimiento', async (req, res) => {
    const solicitante = usuarioAutenticado(res);
    const viajeId = idDeRuta(req);
    const viaje = await deps.viajes.buscarPorId(viajeId);
    if (!viaje || !puedeVerViaje(solicitante, viaje)) return responderError(res, 404, 'no_encontrado', 'No encontrado');
    if (!deps.seguimiento.puedeConectar(solicitante.id)) {
      return responderError(res, 429, 'demasiadas_conexiones', 'Tenés demasiados seguimientos abiertos a la vez');
    }

    let seguidor: Seguidor | null = null;
    let cerrada = false;
    const canal = abrirSse(res, {
      latidoMs: deps.seguimiento.opciones.latidoMs,
      reintentoMs: deps.seguimiento.opciones.reintentoMs,
      alCerrar: () => {
        cerrada = true;
        if (seguidor) deps.seguimiento.quitar(seguidor);
      },
    });
    // El cliente ya se había ido (abrirSse lo detecta): no se registra, así no
    // ocupa uno de sus lugares (maximoPorUsuario).
    if (cerrada) return;
    // Primero se registra y después se lee: lo que pase mientras tanto espera
    // en el seguidor y no se pierde (ver SeguimientoViajes.agregar).
    seguidor = deps.seguimiento.agregar({ viajeId, usuarioId: solicitante.id, choferId: viaje.choferId, canal });

    try {
      const actual = (await deps.viajes.buscarPorId(viajeId))!;
      canal.enviar({ evento: 'viaje', datos: viajePublico(actual) });
      if (esEstadoFinal(actual.estado)) return canal.cerrar();

      const ultimoId = req.get('last-event-id') ?? null;
      const perdidos = ultimoId ? await deps.outbox.delViaje(viajeId, ultimoId) : [];
      const ubicacion =
        actual.choferId && esEstadoActivo(actual.estado) ? await deps.ubicaciones.ultima(actual.choferId) : null;
      deps.seguimiento.listo(seguidor, perdidos, ubicacion);
    } catch (error) {
      // La respuesta ya empezó: no se puede mandar un error con su código. Se
      // corta, y el navegador se reconecta solo.
      deps.registro.error({ err: error }, 'falló el seguimiento de un viaje');
      canal.cerrar();
    }
  });

  rutas.post(
    '/:id/aceptar',
    soloSi(puedeAceptarViajes),
    conClaveOpcional(async (req, res) => ({
      estado: 200,
      cuerpo: viajePublico(await aceptarViaje(deps, usuarioAutenticado(res).id, idDeRuta(req))),
    })),
  );

  // El operador cancela con motivo y a pedido de quién (#27).
  rutas.post('/:id/cancelar-operador', async (req, res) => {
    if (!puedeAtenderViajes(usuarioAutenticado(res))) return responderError(res, 403, 'sin_permiso', SIN_PERMISO);

    const { motivo, aPedidoDe } = esquemaCancelacionOperador.parse(req.body);
    res.json(viajePublico(await cancelarComoOperador(deps, idDeRuta(req), motivo, aPedidoDe)));
  });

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

  // El pasajero paga un viaje cuyo cobro se rechazó (la salida de la
  // compensación de la saga, #27). Con Idempotency-Key, un reintento después de
  // un corte recibe la misma respuesta.
  rutas.post(
    '/:id/pagar',
    soloSi(puedePedirViajes),
    conClaveOpcional(async (req, res) => ({
      estado: 200,
      cuerpo: await pagarViaje(deps, usuarioAutenticado(res).id, idDeRuta(req)),
    })),
  );

  return rutas;
}

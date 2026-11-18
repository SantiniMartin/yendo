import { Router } from 'express';
import type { DependenciasAutenticacion } from '../../dominio/autenticacion.js';
import { puedeAceptarViajes, puedeCancelarComoPasajero, puedeVerViaje } from '../../dominio/autorizacion.js';
import { aceptarViaje, cancelarComoPasajero, type DependenciasViajes } from '../../dominio/operaciones-viaje.js';
import { autenticar, usuarioAutenticado } from './autenticacion.js';
import { responderError } from './errores.js';
import { esquemaCancelacion } from './esquemas.js';
import { viajePublico } from './respuestas.js';
import { idDeRuta, sinConsulta } from './validacion.js';

const SIN_PERMISO = 'No tenés permiso para esta operación';

// POST /viajes (pedir un viaje con su tarifa estimada) llega con #15.
export function rutasViajes(deps: DependenciasAutenticacion & DependenciasViajes): Router {
  const rutas = Router();
  rutas.use(autenticar(deps));
  rutas.use(sinConsulta);

  rutas.get('/:id', async (req, res) => {
    // A diferencia de /usuarios/:id, hay que buscar el viaje para saber de
    // quién es. Uno ajeno da la misma respuesta que uno que no existe.
    const viaje = await deps.viajes.buscarPorId(idDeRuta(req));
    if (!viaje || !puedeVerViaje(usuarioAutenticado(res), viaje)) {
      return responderError(res, 404, 'no_encontrado', 'No encontrado');
    }
    res.json(viajePublico(viaje));
  });

  rutas.post('/:id/aceptar', async (req, res) => {
    const solicitante = usuarioAutenticado(res);
    if (!puedeAceptarViajes(solicitante)) return responderError(res, 403, 'sin_permiso', SIN_PERMISO);

    res.json(viajePublico(await aceptarViaje(deps, solicitante.id, idDeRuta(req))));
  });

  rutas.post('/:id/cancelar', async (req, res) => {
    const solicitante = usuarioAutenticado(res);
    if (!puedeCancelarComoPasajero(solicitante)) return responderError(res, 403, 'sin_permiso', SIN_PERMISO);

    const { motivo } = esquemaCancelacion.parse(req.body);
    res.json(viajePublico(await cancelarComoPasajero(deps, solicitante.id, idDeRuta(req), motivo)));
  });

  return rutas;
}

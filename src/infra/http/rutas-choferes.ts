import { Router } from 'express';
import { habilitarChofer, type DependenciasAutenticacion } from '../../dominio/autenticacion.js';
import {
  puedeCambiarDisponibilidad,
  puedeHabilitarChoferes,
  puedeListarChoferesPendientes,
  puedeVerChofer,
} from '../../dominio/autorizacion.js';
import { cambiarDisponibilidad, type DependenciasViajes } from '../../dominio/operaciones-viaje.js';
import { autenticar, usuarioAutenticado } from './autenticacion.js';
import { responderError } from './errores.js';
import { esquemaDisponibilidad } from './esquemas.js';
import { choferPublico } from './respuestas.js';

const SIN_PERMISO = 'No tenés permiso para esta operación';

export function rutasChoferes(deps: DependenciasAutenticacion & DependenciasViajes): Router {
  const rutas = Router();
  rutas.use(autenticar(deps));

  // Va antes de /:id: si no, Express tomaría "pendientes" como un id.
  rutas.get('/pendientes', async (_req, res) => {
    // Acá no hay un recurso de otro que esconder: la operación entera es
    // solo para admins, así que se responde 403.
    if (!puedeListarChoferesPendientes(usuarioAutenticado(res))) {
      return responderError(res, 403, 'sin_permiso', SIN_PERMISO);
    }
    res.json((await deps.choferes.listarPendientes()).map(choferPublico));
  });

  rutas.get('/:id', async (req, res) => {
    if (!puedeVerChofer(usuarioAutenticado(res), req.params.id)) {
      return responderError(res, 404, 'no_encontrado', 'No encontrado');
    }

    const chofer = await deps.choferes.buscarPorUsuarioId(req.params.id);
    if (!chofer) return responderError(res, 404, 'no_encontrado', 'No encontrado');
    res.json(choferPublico(chofer));
  });

  rutas.post('/:id/habilitar', async (req, res) => {
    if (!puedeHabilitarChoferes(usuarioAutenticado(res))) {
      return responderError(res, 403, 'sin_permiso', SIN_PERMISO);
    }
    res.json(choferPublico(await habilitarChofer(deps, req.params.id)));
  });

  rutas.put('/:id/disponibilidad', async (req, res) => {
    const solicitante = usuarioAutenticado(res);
    if (!puedeCambiarDisponibilidad(solicitante, req.params.id)) {
      // El personal puede ver al chofer, pero no decidir por él: 403. Para el
      // resto es un recurso ajeno: 404.
      return puedeVerChofer(solicitante, req.params.id)
        ? responderError(res, 403, 'sin_permiso', SIN_PERMISO)
        : responderError(res, 404, 'no_encontrado', 'No encontrado');
    }

    const { disponible } = esquemaDisponibilidad.parse(req.body);
    res.json(choferPublico(await cambiarDisponibilidad(deps, req.params.id, disponible)));
  });

  return rutas;
}

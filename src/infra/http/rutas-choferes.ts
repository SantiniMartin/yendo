import { Router } from 'express';
import { habilitarChofer, type DependenciasAutenticacion } from '../../dominio/autenticacion.js';
import {
  puedeHabilitarChoferes,
  puedeListarChoferesPendientes,
  puedeVerChofer,
} from '../../dominio/autorizacion.js';
import { autenticar, usuarioAutenticado } from './autenticacion.js';
import { responderError } from './errores.js';
import { choferPublico } from './respuestas.js';

const SIN_PERMISO = 'No tenés permiso para esta operación';

export function rutasChoferes(deps: DependenciasAutenticacion): Router {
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

  return rutas;
}

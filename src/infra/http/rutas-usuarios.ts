import { Router } from 'express';
import type { DependenciasAutenticacion } from '../../dominio/autenticacion.js';
import { puedeVerUsuario } from '../../dominio/autorizacion.js';
import { autenticar, usuarioAutenticado } from './autenticacion.js';
import { responderError } from './errores.js';
import { usuarioPublico } from './respuestas.js';

export function rutasUsuarios(deps: DependenciasAutenticacion): Router {
  const rutas = Router();
  rutas.use(autenticar(deps));

  rutas.get('/yo', (_req, res) => {
    res.json(usuarioPublico(usuarioAutenticado(res)));
  });

  rutas.get('/:id', async (req, res) => {
    // Se chequea antes de buscar: un usuario ajeno da 404, igual que uno que
    // no existe, así cambiar el id en la URL no revela qué ids existen.
    if (!puedeVerUsuario(usuarioAutenticado(res), req.params.id)) {
      return responderError(res, 404, 'no_encontrado', 'No encontrado');
    }

    const usuario = await deps.usuarios.buscarPorId(req.params.id);
    if (!usuario) return responderError(res, 404, 'no_encontrado', 'No encontrado');
    res.json(usuarioPublico(usuario));
  });

  return rutas;
}

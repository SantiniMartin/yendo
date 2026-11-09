import type { RequestHandler, Response } from 'express';
import { usuarioDelToken, type DependenciasAutenticacion } from '../../dominio/autenticacion.js';
import type { Usuario } from '../../dominio/usuario.js';
import { responderError } from './errores.js';

// Exige un token válido en "Authorization: Bearer <token>" y deja al usuario
// en res.locals. Sin token, o con uno inválido o vencido: 401.
export function autenticar(deps: DependenciasAutenticacion): RequestHandler {
  return async (req, res, next) => {
    const [esquema, token] = (req.headers.authorization ?? '').split(' ');
    if (esquema !== 'Bearer' || !token) {
      return responderError(res, 401, 'no_autenticado', 'Falta el token de acceso');
    }

    const usuario = await usuarioDelToken(deps, token);
    if (!usuario) {
      return responderError(res, 401, 'no_autenticado', 'El token es inválido o está vencido');
    }

    res.locals.usuario = usuario;
    next();
  };
}

// Solo para rutas que pasaron por autenticar().
export function usuarioAutenticado(res: Response): Usuario {
  return res.locals.usuario as Usuario;
}

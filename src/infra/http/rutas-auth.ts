import { Router } from 'express';
import {
  iniciarSesion,
  registrarChofer,
  registrarPasajero,
  type DependenciasAutenticacion,
} from '../../dominio/autenticacion.js';
import { esquemaLogin, esquemaRegistro } from './esquemas.js';
import { sinConsulta } from './validacion.js';
import { choferPublico, usuarioPublico } from './respuestas.js';

export function rutasAuth(deps: DependenciasAutenticacion): Router {
  const rutas = Router();
  rutas.use(sinConsulta);

  // POST /auth/registro: alta de pasajeros y choferes. Los choferes quedan
  // pendientes hasta que un admin los habilite.
  rutas.post('/registro', async (req, res) => {
    const datos = esquemaRegistro.parse(req.body);

    if (datos.rol === 'chofer') {
      const chofer = await registrarChofer(deps, datos);
      res.status(201).json(choferPublico(chofer));
    } else {
      const usuario = await registrarPasajero(deps, datos);
      res.status(201).json(usuarioPublico(usuario));
    }
  });

  // POST /auth/login: devuelve un JWT que vence (ver ADR-003).
  rutas.post('/login', async (req, res) => {
    const { email, contrasena } = esquemaLogin.parse(req.body);
    const sesion = await iniciarSesion(deps, email, contrasena);

    res.json({
      token: sesion.token,
      expiraEn: sesion.expiraEn.toISOString(),
      usuario: usuarioPublico(sesion.usuario),
    });
  });

  return rutas;
}

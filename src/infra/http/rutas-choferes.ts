import { Router } from 'express';
import { habilitarChofer, type DependenciasAutenticacion } from '../../dominio/autenticacion.js';
import {
  puedeBuscarChoferesCercanos,
  puedeCambiarDisponibilidad,
  puedeEnviarUbicacion,
  puedeHabilitarChoferes,
  puedeListarChoferesPendientes,
  puedeVerChofer,
} from '../../dominio/autorizacion.js';
import {
  buscarChoferesCercanos,
  registrarLoteDeUbicaciones,
  registrarUbicacion,
  type DependenciasUbicaciones,
} from '../../dominio/operaciones-ubicacion.js';
import { cambiarDisponibilidad, type DependenciasViajes } from '../../dominio/operaciones-viaje.js';
import { autenticar, usuarioAutenticado } from './autenticacion.js';
import { responderError } from './errores.js';
import {
  esquemaBusquedaCercanos,
  esquemaDisponibilidad,
  esquemaLoteDeUbicaciones,
  esquemaUbicacion,
} from './esquemas.js';
import { choferCercanoPublico, choferPublico, ubicacionPublica } from './respuestas.js';
import { idDeRuta, sinConsulta } from './validacion.js';
import type { SeguimientoViajes } from '../tiempo-real/seguimiento.js';

const SIN_PERMISO = 'No tenés permiso para esta operación';

export function rutasChoferes(
  deps: DependenciasAutenticacion & DependenciasViajes & DependenciasUbicaciones & { seguimiento: SeguimientoViajes },
): Router {
  const rutas = Router();
  rutas.use(autenticar(deps));

  // La única ruta de /choferes con parámetros de consulta: va antes de
  // sinConsulta, que los rechaza en todas las demás. Y antes de /:id, para que
  // Express no tome "cercanos" como un id.
  rutas.get('/cercanos', async (req, res) => {
    if (!puedeBuscarChoferesCercanos(usuarioAutenticado(res))) {
      return responderError(res, 403, 'sin_permiso', SIN_PERMISO);
    }

    const { lat, lng, radioMetros, limite } = esquemaBusquedaCercanos.parse(req.query);
    const cercanos = await buscarChoferesCercanos(deps, { lat, lng }, { radioMetros, limite });
    res.json(cercanos.map(choferCercanoPublico));
  });

  rutas.use(sinConsulta);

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
    if (!puedeVerChofer(usuarioAutenticado(res), idDeRuta(req))) {
      return responderError(res, 404, 'no_encontrado', 'No encontrado');
    }

    const chofer = await deps.choferes.buscarPorUsuarioId(idDeRuta(req));
    if (!chofer) return responderError(res, 404, 'no_encontrado', 'No encontrado');
    res.json(choferPublico(chofer));
  });

  rutas.post('/:id/habilitar', async (req, res) => {
    if (!puedeHabilitarChoferes(usuarioAutenticado(res))) {
      return responderError(res, 403, 'sin_permiso', SIN_PERMISO);
    }
    res.json(choferPublico(await habilitarChofer(deps, idDeRuta(req))));
  });

  rutas.put('/:id/disponibilidad', async (req, res) => {
    const solicitante = usuarioAutenticado(res);
    if (!puedeCambiarDisponibilidad(solicitante, idDeRuta(req))) {
      // El personal puede ver al chofer, pero no decidir por él: 403. Para el
      // resto es un recurso ajeno: 404.
      return puedeVerChofer(solicitante, idDeRuta(req))
        ? responderError(res, 403, 'sin_permiso', SIN_PERMISO)
        : responderError(res, 404, 'no_encontrado', 'No encontrado');
    }

    const { disponible } = esquemaDisponibilidad.parse(req.body);
    res.json(choferPublico(await cambiarDisponibilidad(deps, idDeRuta(req), disponible)));
  });

  // La aplicación del chofer la manda cada pocos segundos. Reemplaza la
  // anterior: por eso PUT, igual que la disponibilidad.
  rutas.put('/:id/ubicacion', async (req, res) => {
    const solicitante = usuarioAutenticado(res);
    if (!puedeEnviarUbicacion(solicitante, idDeRuta(req))) {
      return puedeVerChofer(solicitante, idDeRuta(req))
        ? responderError(res, 403, 'sin_permiso', SIN_PERMISO)
        : responderError(res, 404, 'no_encontrado', 'No encontrado');
    }

    const punto = esquemaUbicacion.parse(req.body);
    const ubicacion = await registrarUbicacion(deps, idDeRuta(req), punto);
    // A los que siguen un viaje de este chofer en tiempo real (#21).
    deps.seguimiento.alUbicacion(ubicacion);
    res.json(ubicacionPublica(ubicacion));
  });

  // Las ubicaciones que el chofer juntó mientras no tenía señal, todas juntas.
  // Responde cuántas se guardaron y cuántas se descartaron por viejas.
  rutas.post('/:id/ubicaciones', async (req, res) => {
    const solicitante = usuarioAutenticado(res);
    if (!puedeEnviarUbicacion(solicitante, idDeRuta(req))) {
      return puedeVerChofer(solicitante, idDeRuta(req))
        ? responderError(res, 403, 'sin_permiso', SIN_PERMISO)
        : responderError(res, 404, 'no_encontrado', 'No encontrado');
    }

    const { ubicaciones } = esquemaLoteDeUbicaciones.parse(req.body);
    const lote = ubicaciones.map(({ lat, lng, tomadaEn }) => ({ punto: { lat, lng }, tomadaEn: new Date(tomadaEn) }));
    const resultado = await registrarLoteDeUbicaciones(deps, idDeRuta(req), lote);
    // Al seguimiento solo le sirve la más nueva.
    const ultima = await deps.ubicaciones.ultima(idDeRuta(req));
    if (ultima && resultado.guardadas > 0) deps.seguimiento.alUbicacion(ultima);
    res.json(resultado);
  });

  return rutas;
}

import type { Calificacion } from '../../dominio/calificacion.js';
import type { Chofer } from '../../dominio/chofer.js';
import type { CobroRegistrado } from '../../dominio/cobro.js';
import { promedio, type Candidato } from '../../dominio/promedio.js';
import type { Usuario } from '../../dominio/usuario.js';
import { explicarDiferencia, type Estimacion } from '../../dominio/tarifa.js';
import type { ChoferCercano, UbicacionRegistrada } from '../../dominio/ubicacion.js';
import type { Viaje } from '../../dominio/viaje.js';

// Lo que se devuelve al cliente. Se arma campo por campo (en vez de sacar
// passwordHash con un spread) para que un campo nuevo en el dominio no
// termine en las respuestas sin que nadie lo decida.

export function usuarioPublico(usuario: Usuario) {
  return {
    id: usuario.id,
    email: usuario.email,
    nombre: usuario.nombre,
    rol: usuario.rol,
    creadoEn: usuario.creadoEn.toISOString(),
  };
}

export function choferPublico(chofer: Chofer) {
  return {
    ...usuarioPublico(chofer.usuario),
    habilitado: chofer.habilitado,
    habilitadoEn: chofer.habilitadoEn?.toISOString() ?? null,
    disponible: chofer.disponible,
    vehiculo: { ...chofer.vehiculo },
  };
}

export function estimacionPublica(estimacion: Estimacion) {
  return {
    distanciaMetros: estimacion.metros,
    duracionSegundos: estimacion.segundos,
    tarifaCentavos: estimacion.tarifaCentavos,
  };
}

export function viajePublico(viaje: Viaje) {
  return {
    id: viaje.id,
    pasajeroId: viaje.pasajeroId,
    choferId: viaje.choferId,
    estado: viaje.estado,
    origen: { ...viaje.origen },
    destino: { ...viaje.destino },
    estimacion: estimacionPublica(viaje.estimacion),
    // null hasta que el viaje se finaliza. La diferencia con la estimación va
    // explicada, así el pasajero entiende por qué pagó otra cosa (#27).
    tarifaFinal: viaje.tarifaFinal && {
      ...estimacionPublica(viaje.tarifaFinal),
      diferencia: explicarDiferencia(viaje.estimacion, viaje.tarifaFinal),
    },
    historial: viaje.historial.map((cambio) => ({
      desde: cambio.desde,
      hacia: cambio.hacia,
      actor: cambio.actor,
      fecha: cambio.fecha.toISOString(),
      motivo: cambio.motivo,
    })),
  };
}

export function ubicacionPublica(ubicacion: UbicacionRegistrada) {
  return {
    choferId: ubicacion.choferId,
    lat: ubicacion.punto.lat,
    lng: ubicacion.punto.lng,
    registradaEn: ubicacion.registradaEn.toISOString(),
  };
}

// En metros enteros: los decimales no le dicen nada a nadie. El promedio va
// con dos decimales y con cuántas calificaciones lo forman; nunca quién las
// puso. Solo lo ve el personal (GET /choferes/cercanos), ver Anonimato en el
// README.
export function choferCercanoPublico(cercano: Candidato<ChoferCercano>) {
  const valor = promedio(cercano.calificaciones);
  return {
    ...ubicacionPublica(cercano),
    distanciaMetros: Math.round(cercano.distanciaMetros),
    promedio: valor === null ? null : Math.round(valor * 100) / 100,
    cantidadCalificaciones: cercano.calificaciones.cantidad,
  };
}

// Sin los ids de quién califica ni de quién es calificado: el que pidió ya
// sabe quién es, y así la respuesta no sirve para armar quién calificó a quién.
export function calificacionPublica(calificacion: Calificacion) {
  return {
    viajeId: calificacion.viajeId,
    parte: calificacion.parte,
    puntaje: calificacion.puntaje,
    creadaEn: calificacion.creadaEn.toISOString(),
  };
}

// El estado del cobro de un viaje. Sin el motivo del rechazo ni el número de
// operación: el motivo le llega al pasajero en su aviso, y el chofer no tiene
// por qué saber por qué no se pudo cobrar.
export function cobroPublico(cobro: CobroRegistrado) {
  return { estado: cobro.estado, montoCentavos: cobro.montoCentavos };
}

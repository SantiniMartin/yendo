// Reglas de autorización por recurso (#13): quién puede ver o hacer qué.
// Son funciones puras: reciben quién pide y sobre qué recurso, y responden
// sí o no. Cada endpoint las consulta en el servidor; nunca se confía en que
// el cliente "no muestre el botón".

import type { Rol } from './usuario.js';

export interface Solicitante {
  id: string;
  rol: Rol;
}

// Operador y admin atienden a los usuarios: ven los datos de todos.
function esPersonal(solicitante: Solicitante): boolean {
  return solicitante.rol === 'operador' || solicitante.rol === 'admin';
}

export function puedeVerUsuario(solicitante: Solicitante, usuarioId: string): boolean {
  return solicitante.id === usuarioId || esPersonal(solicitante);
}

export function puedeVerChofer(solicitante: Solicitante, choferId: string): boolean {
  return solicitante.id === choferId || esPersonal(solicitante);
}

// Solo el admin: el operador atiende viajes, pero no decide quién maneja.
export function puedeHabilitarChoferes(solicitante: Solicitante): boolean {
  return solicitante.rol === 'admin';
}

export function puedeListarChoferesPendientes(solicitante: Solicitante): boolean {
  return solicitante.rol === 'admin';
}

// Solo el propio chofer dice si está trabajando: ni el personal lo hace por él.
export function puedeCambiarDisponibilidad(solicitante: Solicitante, choferId: string): boolean {
  return solicitante.rol === 'chofer' && solicitante.id === choferId;
}

// Solo el propio chofer manda su ubicación: nadie puede ubicar a otro.
export function puedeEnviarUbicacion(solicitante: Solicitante, choferId: string): boolean {
  return solicitante.rol === 'chofer' && solicitante.id === choferId;
}

// Solo el personal. La posición de los choferes es un dato sensible: un
// pasajero no tiene por qué saber dónde está cada uno. Las ofertas (#20) usan
// la búsqueda desde el servidor, sin pasar por esta regla.
export function puedeBuscarChoferesCercanos(solicitante: Solicitante): boolean {
  return esPersonal(solicitante);
}

// Cualquier chofer puede intentar aceptar un viaje solicitado; si está
// habilitado y libre lo decide el dominio con el chofer bloqueado. Cuando
// lleguen las ofertas (#20), solo podrá aceptar el chofer al que se le ofreció.
export function puedeAceptarViajes(solicitante: Solicitante): boolean {
  return solicitante.rol === 'chofer';
}

// Solo los choferes llevan viajes (salir, arrancar, finalizar). Que sea el
// chofer asignado a ese viaje lo chequea el caso de uso (operaciones-viaje.ts).
export function puedeConducirViajes(solicitante: Solicitante): boolean {
  return solicitante.rol === 'chofer';
}

// Califican los que viajan: pasajeros y choferes (variante F, #25). Que haya
// participado de ese viaje lo chequea prepararCalificacion (calificacion.ts).
export function puedeCalificar(solicitante: Solicitante): boolean {
  return solicitante.rol === 'pasajero' || solicitante.rol === 'chofer';
}

// El historial propio lo tienen los que viajan: pasajeros y choferes.
export function tieneHistorial(solicitante: Solicitante): boolean {
  return solicitante.rol === 'pasajero' || solicitante.rol === 'chofer';
}

// El panel de viajes en curso y la cancelación a pedido de una de las partes
// son del personal que atiende los viajes.
export function puedeAtenderViajes(solicitante: Solicitante): boolean {
  return esPersonal(solicitante);
}

// Solo los pasajeros piden viajes. El pasajero del viaje sale del token, nunca
// del cuerpo del pedido.
export function puedePedirViajes(solicitante: Solicitante): boolean {
  return solicitante.rol === 'pasajero';
}

// Que el viaje sea suyo lo chequea cancelarComoPasajero. La cancelación del
// chofer y la del operador (que elige a pedido de quién) quedan para después.
export function puedeCancelarComoPasajero(solicitante: Solicitante): boolean {
  return solicitante.rol === 'pasajero';
}

// Un viaje lo ven su pasajero, su chofer asignado y el personal.
export function puedeVerViaje(
  solicitante: Solicitante,
  viaje: { pasajeroId: string; choferId: string | null },
): boolean {
  return (
    solicitante.id === viaje.pasajeroId ||
    (viaje.choferId !== null && solicitante.id === viaje.choferId) ||
    esPersonal(solicitante)
  );
}

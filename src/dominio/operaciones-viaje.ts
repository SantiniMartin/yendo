// Casos de uso de los viajes: pedirlos con su estimación de tarifa (#15) y,
// desde #16, la disponibilidad del chofer, aceptar y cancelar. Solo usan puertos: se prueban con los adaptadores en
// memoria. La autorización (quién puede pedir cada cosa) la chequea la ruta
// con las reglas de autorizacion.ts, igual que en autenticacion.ts.

import { ChoferNoEncontrado } from './autenticacion.js';
import type { Chofer } from './chofer.js';
import type { ChoferRepositorio } from './puertos/choferes.js';
import type { Distancias, Punto } from './puertos/distancias.js';
import type { Reloj } from './puertos/reloj.js';
import { ViajeNoEncontrado, type ViajeRepositorio } from './puertos/viajes.js';
import { estimarViaje as calcularEstimacion, type Estimacion, type ParametrosTarifa } from './tarifa.js';
import type { Viaje } from './viaje.js';

export interface DependenciasViajes {
  viajes: ViajeRepositorio;
  choferes: ChoferRepositorio;
  reloj: Reloj;
  distancias: Distancias;
  parametrosTarifa: ParametrosTarifa;
}

export async function cambiarDisponibilidad(
  deps: DependenciasViajes,
  choferId: string,
  disponible: boolean,
): Promise<Chofer> {
  const chofer = await deps.choferes.cambiarDisponibilidad(choferId, disponible);
  if (!chofer) throw new ChoferNoEncontrado(choferId);
  return chofer;
}

// Toda la regla y el bloqueo están en el repositorio (ADR-004): acá solo se
// le pasa la hora del servidor.
export async function aceptarViaje(deps: DependenciasViajes, choferId: string, viajeId: string): Promise<Viaje> {
  return deps.viajes.aceptar(viajeId, choferId, deps.reloj.ahora());
}

// El pasajero cancela su propio viaje. Puede llegar al mismo tiempo que una
// aceptación: el que bloquea el viaje primero gana, y los dos resultados
// posibles están descritos en el ADR-004.
export async function cancelarComoPasajero(
  deps: DependenciasViajes,
  pasajeroId: string,
  viajeId: string,
  motivo: string,
): Promise<Viaje> {
  // El pasajero de un viaje nunca cambia, así que se puede chequear antes de
  // bloquear. Un viaje ajeno da el mismo error que uno que no existe.
  const viaje = await deps.viajes.buscarPorId(viajeId);
  if (!viaje || viaje.pasajeroId !== pasajeroId) throw new ViajeNoEncontrado(viajeId);

  return deps.viajes.cambiarEstado(viajeId, {
    hacia: 'cancelado_por_pasajero',
    actor: 'pasajero',
    fecha: deps.reloj.ahora(),
    motivo,
  });
}

// Cuánto costaría ir de un punto a otro, sin pedir el viaje. Es la misma
// cuenta que se guarda al pedirlo (solicitarViaje), así el pasajero ve antes
// el mismo precio que después queda en su viaje.
export async function estimarViaje(deps: DependenciasViajes, origen: Punto, destino: Punto): Promise<Estimacion> {
  const trayecto = await deps.distancias.entre(origen, destino);
  return calcularEstimacion(trayecto, deps.parametrosTarifa);
}

// El pasajero pide un viaje. La tarifa se calcula acá, en el servidor: el
// pedido no trae ningún precio, así que el cliente no puede elegirlo.
export async function solicitarViaje(
  deps: DependenciasViajes,
  pasajeroId: string,
  origen: Punto,
  destino: Punto,
): Promise<Viaje> {
  const estimacion = await estimarViaje(deps, origen, destino);
  return deps.viajes.crear({ pasajeroId, origen, destino, estimacion, solicitadoEn: deps.reloj.ahora() });
}

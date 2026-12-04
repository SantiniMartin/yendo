// Casos de uso de los viajes: pedirlos con su estimación de tarifa (#15), la
// disponibilidad del chofer, aceptar y cancelar (#16) y llevar el viaje hasta
// el final con su tarifa final (#27). Solo usan puertos: se prueban con los
// adaptadores en memoria. La autorización (quién puede pedir cada cosa) la chequea la ruta
// con las reglas de autorizacion.ts, igual que en autenticacion.ts.

import { ChoferNoEncontrado } from './autenticacion.js';
import type { Chofer } from './chofer.js';
import { PagoPendiente } from './cobro.js';
import type { ChoferRepositorio } from './puertos/choferes.js';
import type { CobroRepositorio } from './puertos/cobros.js';
import type { Distancias, Punto } from './puertos/distancias.js';
import type { Reloj } from './puertos/reloj.js';
import type { UbicacionRepositorio } from './puertos/ubicaciones.js';
import { ViajeNoEncontrado, type ViajeRepositorio } from './puertos/viajes.js';
import {
  calcularTarifaFinal,
  estimarViaje as calcularEstimacion,
  type Estimacion,
  type ParametrosTarifa,
} from './tarifa.js';
import { inicioDelRecorrido, TransicionInvalida, type Viaje } from './viaje.js';

export interface DependenciasViajes {
  viajes: ViajeRepositorio;
  choferes: ChoferRepositorio;
  ubicaciones: UbicacionRepositorio;
  // Para no dejar pedir un viaje a quien debe otro (compensación de la saga, #27).
  cobros: CobroRepositorio;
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

// Cuántos viajes devuelve como mucho el historial o el panel.
export const LIMITE_LISTADO = 50;

// El historial de quien pide (#27): el pasajero ve los viajes que pidió y el
// chofer los que llevó. Nadie ve los de otro.
export async function historialDe(
  deps: DependenciasViajes,
  usuario: { id: string; rol: 'pasajero' | 'chofer' },
): Promise<Viaje[]> {
  const filtro = usuario.rol === 'pasajero' ? { pasajeroId: usuario.id } : { choferId: usuario.id };
  return deps.viajes.listar({ ...filtro, limite: LIMITE_LISTADO });
}

// El panel del operador (#27): los viajes que todavía no terminaron.
export async function viajesEnCurso(deps: DependenciasViajes): Promise<Viaje[]> {
  return deps.viajes.listar({ soloEnCurso: true, limite: LIMITE_LISTADO });
}

// El historial del operador: los últimos viajes de todos, en cualquier
// estado, del más nuevo al más viejo.
export async function viajesRecientes(deps: DependenciasViajes): Promise<Viaje[]> {
  return deps.viajes.listar({ limite: LIMITE_LISTADO });
}

// Los viajes que esperan chofer, del más nuevo al más viejo. Es lo que ve el
// chofer para elegir cuál aceptar mientras no existan las ofertas (#20), que
// le van a mostrar solo los cercanos y por un tiempo limitado.
export async function viajesSolicitados(deps: DependenciasViajes): Promise<Viaje[]> {
  return deps.viajes.listar({ soloSolicitados: true, limite: 20 });
}

// El operador cancela un viaje con motivo, indicando a pedido de quién (la
// decisión del 05/11). La tabla de transiciones le permite cancelar desde
// cualquier estado que no sea final, incluso en curso.
export async function cancelarComoOperador(
  deps: DependenciasViajes,
  viajeId: string,
  motivo: string,
  aPedidoDe: 'pasajero' | 'chofer',
): Promise<Viaje> {
  return deps.viajes.cambiarEstado(viajeId, {
    hacia: aPedidoDe === 'pasajero' ? 'cancelado_por_pasajero' : 'cancelado_por_chofer',
    actor: 'operador',
    fecha: deps.reloj.ahora(),
    motivo,
  });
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
  // Compensación de la saga del cobro (saga-cobro.ts): si el cobro de un viaje
  // anterior se rechazó, primero tiene que pagarlo.
  if (await deps.cobros.tienePagoPendiente(pasajeroId)) throw new PagoPendiente();

  const estimacion = await estimarViaje(deps, origen, destino);
  return deps.viajes.crear({ pasajeroId, origen, destino, estimacion, solicitadoEn: deps.reloj.ahora() });
}

// El viaje de un chofer. El chofer de un viaje no cambia una vez asignado, así
// que se puede chequear antes de bloquear. Uno ajeno da el mismo error que uno
// que no existe, igual que con el pasajero.
async function viajeDelChofer(deps: DependenciasViajes, choferId: string, viajeId: string): Promise<Viaje> {
  const viaje = await deps.viajes.buscarPorId(viajeId);
  if (!viaje || viaje.choferId !== choferId) throw new ViajeNoEncontrado(viajeId);
  return viaje;
}

// Los dos pasos del medio: el chofer sale a buscar al pasajero
// (chofer_en_camino) y lo sube (en_curso). La tabla de transiciones decide si
// se puede: por ejemplo, no se puede arrancar sin haber salido.
export async function avanzarViaje(
  deps: DependenciasViajes,
  choferId: string,
  viajeId: string,
  hacia: 'chofer_en_camino' | 'en_curso',
): Promise<Viaje> {
  await viajeDelChofer(deps, choferId, viajeId);
  return deps.viajes.cambiarEstado(viajeId, { hacia, actor: 'chofer', fecha: deps.reloj.ahora() });
}

// El chofer termina el viaje (#27). La tarifa final la calcula el servidor con
// la misma función que la estimación (invariante 7), pero con lo que pasó de
// verdad:
//
// - el tiempo, desde que el viaje pasó a en_curso hasta ahora;
// - la distancia, uniendo las ubicaciones que mandó el chofer en ese tramo.
//   Si no mandó al menos dos (por ejemplo, sin el simulador), no hay con qué
//   medirla y se usa la estimada.
export async function finalizarViaje(deps: DependenciasViajes, choferId: string, viajeId: string): Promise<Viaje> {
  const viaje = await viajeDelChofer(deps, choferId, viajeId);
  const inicio = inicioDelRecorrido(viaje);
  // Todavía no arrancó: la misma respuesta que daría la tabla de transiciones.
  if (!inicio) throw new TransicionInvalida(viaje.estado, 'finalizado', 'chofer');

  const fin = deps.reloj.ahora();
  const segundos = Math.max(0, Math.round((fin.getTime() - inicio.getTime()) / 1000));
  const medidos = await deps.ubicaciones.metrosRecorridos(choferId, inicio, fin);
  const metros = medidos === null ? viaje.estimacion.metros : Math.round(medidos);

  const tarifaFinal = calcularTarifaFinal({ metros, segundos }, deps.parametrosTarifa);
  // Si dos pedidos de finalizar llegan a la vez, el repositorio bloquea el
  // viaje: el segundo lo encuentra finalizado y recibe TransicionInvalida.
  return deps.viajes.finalizar(viajeId, tarifaFinal, fin);
}

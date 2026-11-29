// Máquina de estados del viaje (enunciado 6.2) con su historial de cambios.
// Es dominio puro: no conoce Express ni la base de datos, así que todas las
// reglas se prueban sin levantar nada (tests/dominio/viaje.test.ts).

import { ChoferNoDisponible, ChoferNoHabilitado } from './chofer.js';
import type { Punto } from './puertos/distancias.js';
import type { Estimacion } from './tarifa.js';

// Los ocho estados que pide el enunciado.
export type EstadoViaje =
  | 'solicitado'
  | 'asignado'
  | 'chofer_en_camino'
  | 'en_curso'
  | 'finalizado'
  | 'cancelado_por_pasajero'
  | 'cancelado_por_chofer'
  | 'sin_choferes_disponibles';

// Quién pide el cambio. 'sistema' es el propio servidor, por ejemplo cuando
// se agota la lista de choferes candidatos.
export type Actor = 'pasajero' | 'chofer' | 'operador' | 'sistema';

// Un cambio de estado que ya ocurrió. El historial solo crece: una entrada
// nunca se edita ni se borra, así siempre se puede reconstruir qué pasó.
export interface CambioDeEstado {
  desde: EstadoViaje;
  hacia: EstadoViaje;
  actor: Actor;
  fecha: Date;
  motivo: string | null;
}

// El viaje tiene la estimación que se calculó al pedirlo y, cuando termina,
// la tarifa final con la distancia y el tiempo reales (src/dominio/tarifa.ts).
export interface Viaje {
  id: string;
  pasajeroId: string;
  // null hasta que un chofer lo acepta (#16). Una vez asignado no cambia.
  choferId: string | null;
  origen: Punto;
  destino: Punto;
  estimacion: Estimacion;
  // null hasta que se finaliza (#27). Tiene la misma forma que la estimación,
  // así se comparan campo por campo (explicarDiferencia en tarifa.ts).
  tarifaFinal: Estimacion | null;
  estado: EstadoViaje;
  historial: CambioDeEstado[];
}

export interface DatosViajeNuevo {
  id: string;
  pasajeroId: string;
  origen: Punto;
  destino: Punto;
  estimacion: Estimacion;
}

// Una fila de la tabla de transiciones: desde qué estado, hacia cuál y
// quiénes pueden pedirlo.
interface Transicion {
  desde: EstadoViaje;
  hacia: EstadoViaje;
  actores: Actor[];
}

// La tabla completa. Si un cambio no está acá, no se puede hacer.
// Decisiones del grupo (5/11/2026):
// - Un viaje en curso solo termina: ni el pasajero ni el chofer lo cancelan.
// - El operador puede cancelar con motivo desde cualquier estado no final,
//   indicando si fue a pedido del pasajero o del chofer.
const TRANSICIONES: Transicion[] = [
  { desde: 'solicitado', hacia: 'asignado', actores: ['chofer'] },
  { desde: 'solicitado', hacia: 'sin_choferes_disponibles', actores: ['sistema'] },
  { desde: 'solicitado', hacia: 'cancelado_por_pasajero', actores: ['pasajero', 'operador'] },

  { desde: 'asignado', hacia: 'chofer_en_camino', actores: ['chofer'] },
  { desde: 'asignado', hacia: 'cancelado_por_pasajero', actores: ['pasajero', 'operador'] },
  { desde: 'asignado', hacia: 'cancelado_por_chofer', actores: ['chofer', 'operador'] },

  { desde: 'chofer_en_camino', hacia: 'en_curso', actores: ['chofer'] },
  { desde: 'chofer_en_camino', hacia: 'cancelado_por_pasajero', actores: ['pasajero', 'operador'] },
  { desde: 'chofer_en_camino', hacia: 'cancelado_por_chofer', actores: ['chofer', 'operador'] },

  { desde: 'en_curso', hacia: 'finalizado', actores: ['chofer'] },
  { desde: 'en_curso', hacia: 'cancelado_por_pasajero', actores: ['operador'] },
  { desde: 'en_curso', hacia: 'cancelado_por_chofer', actores: ['operador'] },
];

// Desde estos estados no se sale: el viaje ya terminó.
const ESTADOS_FINALES: EstadoViaje[] = [
  'finalizado',
  'cancelado_por_pasajero',
  'cancelado_por_chofer',
  'sin_choferes_disponibles',
];

// Llegar a estos estados exige un motivo escrito: son las cancelaciones.
const ESTADOS_CON_MOTIVO: EstadoViaje[] = ['cancelado_por_pasajero', 'cancelado_por_chofer'];

// Un chofer con un viaje en alguno de estos estados está ocupado: no puede
// aceptar otro (invariante 5).
export const ESTADOS_ACTIVOS: EstadoViaje[] = ['asignado', 'chofer_en_camino', 'en_curso'];

export function esEstadoFinal(estado: EstadoViaje): boolean {
  return ESTADOS_FINALES.includes(estado);
}

export function esEstadoActivo(estado: EstadoViaje): boolean {
  return ESTADOS_ACTIVOS.includes(estado);
}

// Responde si `actor` puede llevar un viaje del estado `desde` al `hacia`,
// buscando la fila correspondiente en la tabla.
export function puedeCambiar(desde: EstadoViaje, hacia: EstadoViaje, actor: Actor): boolean {
  for (const transicion of TRANSICIONES) {
    if (transicion.desde === desde && transicion.hacia === hacia) {
      return transicion.actores.includes(actor);
    }
  }
  return false;
}

// Un viaje recién pedido: arranca en 'solicitado', sin chofer y sin historial.
export function crearViaje(datos: DatosViajeNuevo): Viaje {
  return { ...datos, choferId: null, tarifaFinal: null, estado: 'solicitado', historial: [] };
}

export interface PedidoDeCambio {
  hacia: EstadoViaje;
  actor: Actor;
  // La da el puerto Reloj, no new Date(): así los tests fijan la hora.
  fecha: Date;
  motivo?: string;
}

// Valida y aplica un cambio de estado. No modifica el viaje que recibe:
// devuelve uno nuevo, con el estado cambiado y una entrada más en el
// historial. Si el cambio no se puede hacer, lanza un error y no cambia nada.
export function cambiarEstado(viaje: Viaje, pedido: PedidoDeCambio): Viaje {
  if (!puedeCambiar(viaje.estado, pedido.hacia, pedido.actor)) {
    throw new TransicionInvalida(viaje.estado, pedido.hacia, pedido.actor);
  }

  // Un motivo con solo espacios cuenta como si no hubiera motivo.
  const motivo = (pedido.motivo ?? '').trim();
  if (ESTADOS_CON_MOTIVO.includes(pedido.hacia) && motivo === '') {
    throw new MotivoObligatorio(pedido.hacia);
  }

  const cambio: CambioDeEstado = {
    desde: viaje.estado,
    hacia: pedido.hacia,
    actor: pedido.actor,
    fecha: pedido.fecha,
    motivo: motivo === '' ? null : motivo,
  };

  return { ...viaje, estado: pedido.hacia, historial: [...viaje.historial, cambio] };
}

// Lo que hace falta saber del chofer para decidir si puede aceptar. Los
// repositorios lo leen con el chofer bloqueado, así no cambia en el medio.
export interface ChoferQueAcepta {
  id: string;
  habilitado: boolean;
  disponible: boolean;
  tieneViajeActivo: boolean;
}

// La regla de la aceptación (#16): el viaje tiene que seguir solicitado y el
// chofer, habilitado, disponible y libre. Es pura: no sabe de bloqueos. Que
// dos aceptaciones simultáneas no pasen las dos lo garantiza el repositorio,
// que la llama con el viaje y el chofer bloqueados (ADR-004).
export function asignarChofer(viaje: Viaje, chofer: ChoferQueAcepta, fecha: Date): Viaje {
  if (viaje.estado !== 'solicitado') throw new ViajeNoDisponible(viaje.id, viaje.estado);
  if (!chofer.habilitado) throw new ChoferNoHabilitado(chofer.id);
  if (!chofer.disponible || chofer.tieneViajeActivo) throw new ChoferNoDisponible(chofer.id);

  const asignado = cambiarEstado(viaje, { hacia: 'asignado', actor: 'chofer', fecha });
  return { ...asignado, choferId: chofer.id };
}

// Cuándo arrancó el recorrido: la fecha en que el viaje pasó a en_curso, o
// null si todavía no arrancó. De ahí se mide el tiempo real (#27).
export function inicioDelRecorrido(viaje: Viaje): Date | null {
  return viaje.historial.find((cambio) => cambio.hacia === 'en_curso')?.fecha ?? null;
}

// Finaliza el viaje y le deja la tarifa final. La valida la misma tabla de
// transiciones: solo el chofer, y solo desde en_curso.
export function finalizarConTarifa(viaje: Viaje, tarifaFinal: Estimacion, fecha: Date): Viaje {
  const finalizado = cambiarEstado(viaje, { hacia: 'finalizado', actor: 'chofer', fecha });
  return { ...finalizado, tarifaFinal: { ...tarifaFinal } };
}

// El viaje ya no se puede aceptar: lo tomó otro chofer o se canceló. Es la
// respuesta que recibe el que pierde la carrera.
export class ViajeNoDisponible extends Error {
  estado: EstadoViaje;

  constructor(viajeId: string, estado: EstadoViaje) {
    super(`El viaje ${viajeId} ya no se puede aceptar: está en ${estado}`);
    this.name = 'ViajeNoDisponible';
    this.estado = estado;
  }
}

// Se lanza cuando la tabla no permite el cambio. La capa web lo traduce a
// una respuesta HTTP (409 Conflict) en #5; el dominio no sabe de HTTP.
export class TransicionInvalida extends Error {
  desde: EstadoViaje;
  hacia: EstadoViaje;
  actor: Actor;

  constructor(desde: EstadoViaje, hacia: EstadoViaje, actor: Actor) {
    const mensaje = esEstadoFinal(desde)
      ? `El viaje está en ${desde}, que es un estado final: no puede pasar a ${hacia}`
      : `El ${actor} no puede pasar un viaje de ${desde} a ${hacia}`;
    super(mensaje);
    this.name = 'TransicionInvalida';
    this.desde = desde;
    this.hacia = hacia;
    this.actor = actor;
  }
}

export class MotivoObligatorio extends Error {
  constructor(hacia: EstadoViaje) {
    super(`Para pasar a ${hacia} hay que indicar un motivo`);
    this.name = 'MotivoObligatorio';
  }
}

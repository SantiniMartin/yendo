// Máquina de estados del viaje (enunciado 6.2) con su historial de cambios.
// Es dominio puro: no conoce Express ni la base de datos, así que todas las
// reglas se prueban sin levantar nada (tests/dominio/viaje.test.ts).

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

// Por ahora el viaje tiene solo lo que usa la máquina de estados. Origen,
// destino, tarifa y chofer asignado se suman en #15 y #16.
export interface Viaje {
  id: string;
  estado: EstadoViaje;
  historial: CambioDeEstado[];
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

export function esEstadoFinal(estado: EstadoViaje): boolean {
  return ESTADOS_FINALES.includes(estado);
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

// Un viaje recién pedido: arranca en 'solicitado' y sin historial.
export function crearViaje(id: string): Viaje {
  return { id, estado: 'solicitado', historial: [] };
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

import type { PedidoDeCambio, Viaje } from '../viaje.js';
import type { Estimacion } from '../tarifa.js';
import type { Punto } from './distancias.js';

export interface NuevoViaje {
  pasajeroId: string;
  origen: Punto;
  destino: Punto;
  estimacion: Estimacion;
  // La hora del servidor al pedirlo. Es también la del evento ViajeSolicitado.
  solicitadoEn: Date;
}

// Cada operación que cambia un viaje es atómica: lee el viaje bloqueado,
// aplica la regla del dominio y guarda, sin que otro pedido se meta en el
// medio (ADR-004). Por eso no hay un "guardar(viaje)" genérico: leer, cambiar
// y guardar por separado deja una ventana para que dos pedidos se pisen.
//
// Cada operación que cambia un viaje guarda además su evento (eventos.ts) en
// la outbox, dentro de la misma transacción (#41, ADR-007).
export interface ViajeRepositorio {
  crear(datos: NuevoViaje): Promise<Viaje>;
  buscarPorId(id: string): Promise<Viaje | null>;
  // Asigna el chofer con asignarChofer() y deja el cambio en el historial.
  // Bloquea siempre primero el viaje y después el chofer. Lanza
  // ViajeNoEncontrado, ViajeNoDisponible, ChoferNoHabilitado o ChoferNoDisponible.
  aceptar(viajeId: string, choferId: string, fecha: Date): Promise<Viaje>;
  // Cualquier otro cambio de estado (cancelar, en camino, en curso),
  // validado con cambiarEstado(). Para asignar un chofer se usa aceptar() y
  // para finalizar, finalizar(). Lanza ViajeNoEncontrado, TransicionInvalida
  // o MotivoObligatorio.
  cambiarEstado(viajeId: string, pedido: PedidoDeCambio): Promise<Viaje>;
  // Finaliza el viaje con finalizarConTarifa() y guarda la tarifa final en el
  // mismo cambio (#27). Lanza ViajeNoEncontrado o TransicionInvalida.
  finalizar(viajeId: string, tarifaFinal: Estimacion, fecha: Date): Promise<Viaje>;
  // Los viajes que cumplen el filtro, del más nuevo al más viejo, hasta
  // `limite` (#27: historial del pasajero y del chofer, y panel del operador).
  listar(filtro: FiltroViajes): Promise<Viaje[]>;
}

export interface FiltroViajes {
  pasajeroId?: string;
  choferId?: string;
  // Solo los que todavía no terminaron: solicitados y activos.
  soloEnCurso?: boolean;
  // Solo los que esperan chofer.
  soloSolicitados?: boolean;
  limite: number;
}

export class ViajeNoEncontrado extends Error {
  constructor(viajeId: string) {
    super(`No existe el viaje ${viajeId}`);
    this.name = 'ViajeNoEncontrado';
  }
}

// Un error de programación, no del usuario: asignar sin pasar por aceptar()
// se saltearía los chequeos del chofer.
export class AsignarSinAceptar extends Error {
  constructor() {
    super('Para asignar un chofer se usa aceptar(), no cambiarEstado()');
    this.name = 'AsignarSinAceptar';
  }
}

// También un error de programación: finalizar con cambiarEstado() dejaría un
// viaje terminado sin tarifa final.
export class FinalizarSinTarifa extends Error {
  constructor() {
    super('Para finalizar un viaje se usa finalizar(), no cambiarEstado()');
    this.name = 'FinalizarSinTarifa';
  }
}

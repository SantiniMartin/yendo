import { randomUUID } from 'node:crypto';
import { ChoferNoHabilitado } from '../../dominio/chofer.js';
import { eventoDeCambio, eventoDeSolicitud } from '../../dominio/eventos.js';
import {
  AsignarSinAceptar,
  FinalizarSinTarifa,
  ViajeNoEncontrado,
  type FiltroViajes,
  type NuevoViaje,
  type ViajeRepositorio,
} from '../../dominio/puertos/viajes.js';
import {
  asignarChofer,
  cambiarEstado,
  crearViaje,
  esEstadoActivo,
  esEstadoFinal,
  finalizarConTarifa,
  type PedidoDeCambio,
  type Viaje,
} from '../../dominio/viaje.js';
import type { Estimacion } from '../../dominio/tarifa.js';
import type { ChoferRepositorioMemoria } from './chofer-repositorio-memoria.js';
import type { OutboxMemoria } from './outbox-memoria.js';

// En memoria no hay bloqueos: la atomicidad sale de que aceptar() y
// cambiarEstado() no tienen ningún await entre leer y guardar. Node corre un
// solo pedido a la vez hasta el próximo await, así que dos aceptaciones
// simultáneas no se pueden intercalar (el mismo test de contrato lo prueba).
// Lo mismo vale para el evento: se agrega a la outbox antes del próximo await.
export class ViajeRepositorioMemoria implements ViajeRepositorio {
  private readonly porId = new Map<string, Viaje>();

  constructor(
    private readonly choferes: ChoferRepositorioMemoria,
    private readonly outbox: OutboxMemoria,
  ) {}

  async crear(datos: NuevoViaje): Promise<Viaje> {
    const { solicitadoEn, ...resto } = structuredClone(datos);
    const viaje = crearViaje({ ...resto, id: randomUUID() });
    this.porId.set(viaje.id, viaje);
    this.outbox.agregar(eventoDeSolicitud(viaje, solicitadoEn));
    return structuredClone(viaje);
  }

  async buscarPorId(id: string): Promise<Viaje | null> {
    const viaje = this.porId.get(id);
    return viaje ? structuredClone(viaje) : null;
  }

  async aceptar(viajeId: string, choferId: string, fecha: Date): Promise<Viaje> {
    const viaje = this.porId.get(viajeId);
    if (!viaje) throw new ViajeNoEncontrado(viajeId);
    const chofer = this.choferes.estadoParaAceptar(choferId);
    if (!chofer) throw new ChoferNoHabilitado(choferId);

    const asignado = asignarChofer(
      viaje,
      { id: choferId, ...chofer, tieneViajeActivo: this.tieneViajeActivo(choferId) },
      new Date(fecha),
    );
    this.guardar(asignado);
    return structuredClone(asignado);
  }

  async cambiarEstado(viajeId: string, pedido: PedidoDeCambio): Promise<Viaje> {
    if (pedido.hacia === 'asignado') throw new AsignarSinAceptar();
    if (pedido.hacia === 'finalizado') throw new FinalizarSinTarifa();
    const viaje = this.porId.get(viajeId);
    if (!viaje) throw new ViajeNoEncontrado(viajeId);

    const cambiado = cambiarEstado(viaje, { ...pedido, fecha: new Date(pedido.fecha) });
    this.guardar(cambiado);
    return structuredClone(cambiado);
  }

  async finalizar(viajeId: string, tarifaFinal: Estimacion, fecha: Date): Promise<Viaje> {
    const viaje = this.porId.get(viajeId);
    if (!viaje) throw new ViajeNoEncontrado(viajeId);

    const finalizado = finalizarConTarifa(viaje, tarifaFinal, new Date(fecha));
    this.guardar(finalizado);
    return structuredClone(finalizado);
  }

  // El Map recuerda el orden en que se crearon: al revés, del más nuevo al más viejo.
  async listar(filtro: FiltroViajes): Promise<Viaje[]> {
    return [...this.porId.values()]
      .reverse()
      .filter(
        (v) =>
          (filtro.pasajeroId === undefined || v.pasajeroId === filtro.pasajeroId) &&
          (filtro.choferId === undefined || v.choferId === filtro.choferId) &&
          (!filtro.soloEnCurso || !esEstadoFinal(v.estado)) &&
          (!filtro.soloSolicitados || v.estado === 'solicitado'),
      )
      .slice(0, filtro.limite)
      .map((v) => structuredClone(v));
  }

  // No es parte del puerto: lo usa UbicacionRepositorioMemoria para dejar
  // afuera de la búsqueda a los choferes que ya están en un viaje.
  tieneViajeActivo(choferId: string): boolean {
    return [...this.porId.values()].some((v) => v.choferId === choferId && esEstadoActivo(v.estado));
  }

  private guardar(viaje: Viaje): void {
    this.porId.set(viaje.id, viaje);
    const evento = eventoDeCambio(viaje);
    if (evento) this.outbox.agregar(evento);
  }
}

import { randomUUID } from 'node:crypto';
import { ChoferNoHabilitado } from '../../dominio/chofer.js';
import {
  AsignarSinAceptar,
  ViajeNoEncontrado,
  type NuevoViaje,
  type ViajeRepositorio,
} from '../../dominio/puertos/viajes.js';
import {
  asignarChofer,
  cambiarEstado,
  crearViaje,
  esEstadoActivo,
  type PedidoDeCambio,
  type Viaje,
} from '../../dominio/viaje.js';
import type { ChoferRepositorioMemoria } from './chofer-repositorio-memoria.js';

// En memoria no hay bloqueos: la atomicidad sale de que aceptar() y
// cambiarEstado() no tienen ningún await entre leer y guardar. Node corre un
// solo pedido a la vez hasta el próximo await, así que dos aceptaciones
// simultáneas no se pueden intercalar (el mismo test de contrato lo prueba).
export class ViajeRepositorioMemoria implements ViajeRepositorio {
  private readonly porId = new Map<string, Viaje>();

  constructor(private readonly choferes: ChoferRepositorioMemoria) {}

  async crear(datos: NuevoViaje): Promise<Viaje> {
    const viaje = crearViaje({ ...structuredClone(datos), id: randomUUID() });
    this.porId.set(viaje.id, viaje);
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
    this.porId.set(viajeId, asignado);
    return structuredClone(asignado);
  }

  async cambiarEstado(viajeId: string, pedido: PedidoDeCambio): Promise<Viaje> {
    if (pedido.hacia === 'asignado') throw new AsignarSinAceptar();
    const viaje = this.porId.get(viajeId);
    if (!viaje) throw new ViajeNoEncontrado(viajeId);

    const cambiado = cambiarEstado(viaje, { ...pedido, fecha: new Date(pedido.fecha) });
    this.porId.set(viajeId, cambiado);
    return structuredClone(cambiado);
  }

  // No es parte del puerto: lo usa UbicacionRepositorioMemoria para dejar
  // afuera de la búsqueda a los choferes que ya están en un viaje.
  tieneViajeActivo(choferId: string): boolean {
    return [...this.porId.values()].some((v) => v.choferId === choferId && esEstadoActivo(v.estado));
  }
}

import type { CobroRegistrado, Liquidacion } from '../../dominio/cobro.js';
import { eventoDeCobro } from '../../dominio/eventos.js';
import type { CobroRepositorio } from '../../dominio/puertos/cobros.js';
import type { OutboxMemoria } from './outbox-memoria.js';

// Igual que los otros repositorios en memoria: entre chequear y guardar no hay
// ningún await, así que dos registros del mismo viaje no se pueden intercalar.
export class CobroRepositorioMemoria implements CobroRepositorio {
  private readonly cobros = new Map<string, CobroRegistrado>();
  private readonly liquidaciones = new Map<string, Liquidacion>();

  constructor(private readonly outbox: OutboxMemoria) {}

  async buscarPorViaje(viajeId: string): Promise<CobroRegistrado | null> {
    const cobro = this.cobros.get(viajeId);
    return cobro ? structuredClone(cobro) : null;
  }

  async registrar(cobro: CobroRegistrado): Promise<boolean> {
    if (this.cobros.has(cobro.viajeId)) return false;
    this.cobros.set(cobro.viajeId, structuredClone(cobro));
    this.outbox.agregar(eventoDeCobro(cobro));
    return true;
  }

  async aprobarReintento(viajeId: string, operacionId: string, intentos: number, fecha: Date): Promise<boolean> {
    const cobro = this.cobros.get(viajeId);
    if (!cobro || cobro.estado !== 'rechazado') return false;
    const aprobado: CobroRegistrado = {
      ...cobro,
      estado: 'aprobado',
      operacionId,
      motivo: null,
      intentos,
      registradoEn: new Date(fecha),
    };
    this.cobros.set(viajeId, aprobado);
    this.outbox.agregar(eventoDeCobro(aprobado));
    return true;
  }

  async liquidar(liquidacion: Liquidacion): Promise<boolean> {
    if (this.liquidaciones.has(liquidacion.viajeId)) return false;
    this.liquidaciones.set(liquidacion.viajeId, structuredClone(liquidacion));
    return true;
  }

  async buscarLiquidacion(viajeId: string): Promise<Liquidacion | null> {
    const liquidacion = this.liquidaciones.get(viajeId);
    return liquidacion ? structuredClone(liquidacion) : null;
  }

  async tienePagoPendiente(pasajeroId: string): Promise<boolean> {
    return [...this.cobros.values()].some((c) => c.pasajeroId === pasajeroId && c.estado === 'rechazado');
  }
}

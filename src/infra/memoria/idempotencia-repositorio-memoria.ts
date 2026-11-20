import {
  PLAZO_EN_PROCESO_MS,
  type IdempotenciaRepositorio,
  type RespuestaGuardada,
  type ResultadoReserva,
} from '../../dominio/puertos/idempotencia.js';

interface Registro {
  huella: string;
  iniciadaEn: Date;
  // undefined mientras se está ejecutando.
  respuesta?: RespuestaGuardada;
}

// En memoria no hay una restricción única de base de datos: la atomicidad de
// reservar() sale de que no tiene ningún await entre mirar y guardar. Node
// corre un solo pedido a la vez hasta el próximo await, así que dos reservas
// no se pueden intercalar (el mismo test de contrato lo prueba).
export class IdempotenciaRepositorioMemoria implements IdempotenciaRepositorio {
  private readonly registros = new Map<string, Registro>();

  async reservar(usuarioId: string, clave: string, huella: string, ahora: Date): Promise<ResultadoReserva> {
    const llave = llaveDe(usuarioId, clave);
    const existente = this.registros.get(llave);

    if (!existente) {
      this.registros.set(llave, { huella, iniciadaEn: new Date(ahora) });
      return { tipo: 'nueva' };
    }
    if (existente.huella !== huella) return { tipo: 'otra_huella' };
    if (existente.respuesta) return { tipo: 'completada', respuesta: structuredClone(existente.respuesta) };

    // Sigue en proceso. Si lleva demasiado, se supone que se cayó y se toma.
    if (ahora.getTime() - existente.iniciadaEn.getTime() >= PLAZO_EN_PROCESO_MS) {
      existente.iniciadaEn = new Date(ahora);
      return { tipo: 'nueva' };
    }
    return { tipo: 'en_proceso' };
  }

  async completar(usuarioId: string, clave: string, respuesta: RespuestaGuardada): Promise<void> {
    const registro = this.registros.get(llaveDe(usuarioId, clave));
    if (registro) registro.respuesta = structuredClone(respuesta);
  }

  async liberar(usuarioId: string, clave: string): Promise<void> {
    this.registros.delete(llaveDe(usuarioId, clave));
  }
}

// La clave es por usuario: dos usuarios pueden usar la misma sin pisarse.
function llaveDe(usuarioId: string, clave: string): string {
  return `${usuarioId}\u0000${clave}`;
}

import { CalificacionDuplicada, type Calificacion } from '../../dominio/calificacion.js';
import { eventoDeCalificacion } from '../../dominio/eventos.js';
import type { CalificacionRepositorio } from '../../dominio/puertos/calificaciones.js';
import type { OutboxMemoria } from './outbox-memoria.js';

// La clave "viaje + parte" hace de restricción UNIQUE. Entre que se chequea si
// ya existe y se guarda no hay ningún await, así que dos registros simultáneos
// no se pueden intercalar: el segundo ya encuentra al primero (el mismo test
// de contrato lo prueba contra PostgreSQL).
export class CalificacionRepositorioMemoria implements CalificacionRepositorio {
  private readonly porViajeYParte = new Map<string, Calificacion>();

  constructor(private readonly outbox: OutboxMemoria) {}

  async registrar(calificacion: Calificacion): Promise<Calificacion> {
    const clave = `${calificacion.viajeId}:${calificacion.parte}`;
    if (this.porViajeYParte.has(clave)) throw new CalificacionDuplicada(calificacion.viajeId, calificacion.parte);

    const copia = { ...calificacion, creadaEn: new Date(calificacion.creadaEn) };
    this.porViajeYParte.set(clave, copia);
    this.outbox.agregar(eventoDeCalificacion(copia));
    return { ...copia, creadaEn: new Date(copia.creadaEn) };
  }
}

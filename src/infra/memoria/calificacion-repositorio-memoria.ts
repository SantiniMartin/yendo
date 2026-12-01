import { CalificacionDuplicada, type Calificacion } from '../../dominio/calificacion.js';
import { eventoDeCalificacion } from '../../dominio/eventos.js';
import type { CalificacionRepositorio } from '../../dominio/puertos/calificaciones.js';
import type { ResumenCalificaciones } from '../../dominio/promedio.js';
import type { OutboxMemoria } from './outbox-memoria.js';

// La clave "viaje + parte" hace de restricción UNIQUE. Entre que se chequea si
// ya existe y se guarda no hay ningún await, así que dos registros simultáneos
// no se pueden intercalar: el segundo ya encuentra al primero (el mismo test
// de contrato lo prueba contra PostgreSQL). Lo mismo con el promedio: sumar
// la calificación nueva no espera nada, así que no se puede perder ninguna.
export class CalificacionRepositorioMemoria implements CalificacionRepositorio {
  private readonly porViajeYParte = new Map<string, Calificacion>();
  private readonly porCalificado = new Map<string, ResumenCalificaciones>();

  constructor(private readonly outbox: OutboxMemoria) {}

  async registrar(calificacion: Calificacion): Promise<Calificacion> {
    const clave = `${calificacion.viajeId}:${calificacion.parte}`;
    if (this.porViajeYParte.has(clave)) throw new CalificacionDuplicada(calificacion.viajeId, calificacion.parte);

    const copia = { ...calificacion, creadaEn: new Date(calificacion.creadaEn) };
    this.porViajeYParte.set(clave, copia);
    const anterior = this.porCalificado.get(copia.calificadoId) ?? { cantidad: 0, suma: 0 };
    this.porCalificado.set(copia.calificadoId, {
      cantidad: anterior.cantidad + 1,
      suma: anterior.suma + copia.puntaje,
    });
    this.outbox.agregar(eventoDeCalificacion(copia));
    return { ...copia, creadaEn: new Date(copia.creadaEn) };
  }

  async resumenes(usuarioIds: readonly string[]): Promise<Map<string, ResumenCalificaciones>> {
    const resumenes = new Map<string, ResumenCalificaciones>();
    for (const id of usuarioIds) {
      const resumen = this.porCalificado.get(id);
      if (resumen) resumenes.set(id, { ...resumen });
    }
    return resumenes;
  }
}

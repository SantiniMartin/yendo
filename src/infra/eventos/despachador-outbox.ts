import type { Outbox, PublicadorEventos } from '../../dominio/puertos/eventos.js';
import type { Reloj } from '../../dominio/puertos/reloj.js';
import type { Registro } from '../registro.js';

export interface OpcionesDespachador {
  // Cada cuánto mira si hay eventos nuevos. Por defecto, medio segundo.
  intervaloMs?: number;
  // Cuántos eventos toma por pasada. Por defecto, 100.
  lote?: number;
}

// El proceso que lee la outbox y entrega los eventos a los suscriptores (#41).
// Corre dentro del servidor: lo arranca servidor.ts y lo frena el apagado
// ordenado (Dependencias.cerrar), antes de cerrar la base.
//
// Mira la outbox cada `intervaloMs` (polling, ADR-007). Si en una pasada llenó
// el lote, sigue enseguida con la próxima: puede haber más esperando.
export class DespachadorOutbox {
  private readonly intervaloMs: number;
  private readonly lote: number;
  private temporizador: NodeJS.Timeout | null = null;
  private pasadaEnCurso: Promise<void> | null = null;
  private detenido = true;

  constructor(
    private readonly outbox: Outbox,
    private readonly publicador: PublicadorEventos,
    private readonly reloj: Reloj,
    private readonly registro: Registro,
    opciones: OpcionesDespachador = {},
  ) {
    this.intervaloMs = opciones.intervaloMs ?? 500;
    this.lote = opciones.lote ?? 100;
  }

  iniciar(): void {
    if (!this.detenido) return;
    this.detenido = false;
    this.programar(0);
  }

  // Deja de programar pasadas y espera a que termine la que está en curso,
  // así no queda una consulta a medias cuando se cierra la base.
  async detener(): Promise<void> {
    this.detenido = true;
    if (this.temporizador) clearTimeout(this.temporizador);
    this.temporizador = null;
    await this.pasadaEnCurso;
  }

  // Una pasada: entrega hasta un lote de eventos y devuelve cuántos entregó.
  // La usan los tests para no depender del tiempo. Nunca lanza: si algo falla,
  // lo registra y el evento queda pendiente para la próxima.
  async procesar(): Promise<number> {
    try {
      const resultado = await this.outbox.despachar(
        this.lote,
        (evento) => this.publicador.publicar(evento),
        this.reloj.ahora(),
      );
      if (resultado.fallido) {
        const { id, tipo, error, descartado } = resultado.fallido;
        this.registro.error(
          { eventoId: id, tipo, mensaje: error, descartado },
          descartado
            ? 'un evento falló demasiadas veces y se descartó'
            : 'no se pudo entregar un evento: se reintenta en la próxima pasada',
        );
      }
      return resultado.entregados;
    } catch (error) {
      // La base no contesta, por ejemplo. No hay nada que hacer más que esperar.
      this.registro.error({ err: error }, 'no se pudo leer la outbox');
      return 0;
    }
  }

  private programar(esperaMs: number): void {
    if (this.detenido) return;
    this.temporizador = setTimeout(() => {
      this.pasadaEnCurso = this.procesar().then((entregados) => {
        this.pasadaEnCurso = null;
        this.programar(entregados >= this.lote ? 0 : this.intervaloMs);
      });
    }, esperaMs);
    // Este temporizador no mantiene vivo el proceso por sí solo.
    this.temporizador.unref();
  }
}

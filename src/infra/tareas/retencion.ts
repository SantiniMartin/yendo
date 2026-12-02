import type { Reloj } from '../../dominio/puertos/reloj.js';
import type { UbicacionRepositorio } from '../../dominio/puertos/ubicaciones.js';
import { corteDeRetencion, RETENCION_DIAS, type ResultadoRetencion } from '../../dominio/retencion.js';
import type { Registro } from '../registro.js';

export interface OpcionesTareaRetencion {
  // Cada cuánto se aplica. Por defecto, una hora. El corte es a la
  // medianoche, así que alcanzaría con un par de veces por día, pero más
  // seguido hace que cada pasada borre menos de una vez.
  intervaloMs?: number;
  // Por defecto, RETENCION_DIAS.
  dias?: number;
}

// La tarea programada de la retención de ubicaciones (#22, docs/retencion.md).
// Corre dentro del servidor, como el despachador de eventos: la arranca
// servidor.ts y la frena el apagado ordenado (Dependencias.cerrar), antes de
// cerrar la base. También se puede correr a mano con `npm run retencion`.
//
// Si hay varias instancias del servidor, cada una corre la suya y no pasa
// nada: aplicarRetencion nunca resume dos veces el mismo punto.
export class TareaRetencion {
  private readonly intervaloMs: number;
  private readonly dias: number;
  private temporizador: NodeJS.Timeout | null = null;
  private pasadaEnCurso: Promise<unknown> | null = null;
  private detenida = true;

  constructor(
    private readonly ubicaciones: UbicacionRepositorio,
    private readonly reloj: Reloj,
    private readonly registro: Registro,
    opciones: OpcionesTareaRetencion = {},
  ) {
    this.intervaloMs = opciones.intervaloMs ?? 60 * 60 * 1000;
    this.dias = opciones.dias ?? RETENCION_DIAS;
  }

  // La primera pasada es enseguida: si el servidor estuvo apagado varios
  // días, no espera una hora para ponerse al día.
  iniciar(): void {
    if (!this.detenida) return;
    this.detenida = false;
    this.programar(0);
  }

  // Deja de programar pasadas y espera a que termine la que está en curso,
  // así no queda una consulta a medias cuando se cierra la base.
  async detener(): Promise<void> {
    this.detenida = true;
    if (this.temporizador) clearTimeout(this.temporizador);
    this.temporizador = null;
    await this.pasadaEnCurso;
  }

  // Una pasada. La usan los tests y el script. Nunca lanza: si la base no
  // contesta, lo registra y devuelve null. La próxima pasada lo vuelve a
  // intentar, porque los puntos siguen ahí.
  async ejecutar(): Promise<ResultadoRetencion | null> {
    const corte = corteDeRetencion(this.reloj.ahora(), this.dias);
    try {
      const resultado = await this.ubicaciones.aplicarRetencion(corte);
      if (resultado.ubicacionesBorradas > 0) {
        this.registro.info({ corte, ...resultado }, 'retención de ubicaciones aplicada');
      }
      return resultado;
    } catch (error) {
      this.registro.error({ err: error, corte }, 'no se pudo aplicar la retención de ubicaciones');
      return null;
    }
  }

  private programar(esperaMs: number): void {
    if (this.detenida) return;
    this.temporizador = setTimeout(() => {
      this.pasadaEnCurso = this.ejecutar().then(() => {
        this.pasadaEnCurso = null;
        this.programar(this.intervaloMs);
      });
    }, esperaMs);
    // Este temporizador no mantiene vivo el proceso por sí solo.
    this.temporizador.unref();
  }
}

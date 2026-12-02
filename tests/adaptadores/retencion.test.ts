import { setTimeout as esperar } from 'node:timers/promises';
import { describe, expect, it } from 'vitest';
import type { UbicacionRepositorio } from '../../src/dominio/puertos/ubicaciones.js';
import type { ResultadoRetencion } from '../../src/dominio/retencion.js';
import { RelojFijo } from '../../src/infra/memoria/reloj-fijo.js';
import { crearRegistro } from '../../src/infra/registro.js';
import { TareaRetencion } from '../../src/infra/tareas/retencion.js';
import type { LineaDeLog } from '../ayudantes/registro.js';

// La tarea programada de la retención de ubicaciones (#22). La política en sí
// (qué se resume y qué se borra) la prueba el contrato de UbicacionRepositorio.

// El 20/11 a las 15 h de Argentina.
const AHORA = new Date('2026-11-20T18:00:00Z');

// Un repositorio que solo anota los cortes que le pidieron.
function repositorioQueAnota(falla = false) {
  const cortes: Date[] = [];
  const repo = {
    aplicarRetencion: async (corte: Date): Promise<ResultadoRetencion> => {
      cortes.push(corte);
      if (falla) throw new Error('la base no contesta');
      return { ubicacionesBorradas: 5, diasResumidos: 2 };
    },
  } as unknown as UbicacionRepositorio;
  return { repo, cortes };
}

function armar(repo: UbicacionRepositorio, opciones = {}) {
  const lineas: LineaDeLog[] = [];
  const registro = crearRegistro('info', { write: (linea: string) => void lineas.push(JSON.parse(linea)) });
  const tarea = new TareaRetencion(repo, new RelojFijo(AHORA), registro, opciones);
  return { tarea, lineas };
}

describe('TareaRetencion', () => {
  it('ejecutar() aplica la retención con el corte de hace 7 días y lo registra', async () => {
    const { repo, cortes } = repositorioQueAnota();
    const { tarea, lineas } = armar(repo);

    expect(await tarea.ejecutar()).toEqual({ ubicacionesBorradas: 5, diasResumidos: 2 });

    // La medianoche de Argentina del 13/11.
    expect(cortes).toEqual([new Date('2026-11-13T03:00:00Z')]);
    expect(lineas.at(-1)).toMatchObject({ msg: 'retención de ubicaciones aplicada', ubicacionesBorradas: 5 });
  });

  it('usa los días que se le configuran', async () => {
    const { repo, cortes } = repositorioQueAnota();
    const { tarea } = armar(repo, { dias: 1 });

    await tarea.ejecutar();

    expect(cortes).toEqual([new Date('2026-11-19T03:00:00Z')]);
  });

  it('si la base falla, no lanza: lo registra y devuelve null', async () => {
    const { repo } = repositorioQueAnota(true);
    const { tarea, lineas } = armar(repo);

    expect(await tarea.ejecutar()).toBeNull();

    expect(lineas.at(-1)).toMatchObject({ level: 'error', msg: 'no se pudo aplicar la retención de ubicaciones' });
  });

  it('iniciar() corre una pasada enseguida y después cada intervalo; detener() la frena', async () => {
    const { repo, cortes } = repositorioQueAnota();
    const { tarea } = armar(repo, { intervaloMs: 20 });

    tarea.iniciar();
    await esperar(70);
    await tarea.detener();
    const pasadas = cortes.length;

    expect(pasadas).toBeGreaterThanOrEqual(2);
    await esperar(50);
    expect(cortes.length).toBe(pasadas);
  });
});

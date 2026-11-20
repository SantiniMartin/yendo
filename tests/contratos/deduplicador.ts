import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Deduplicador } from '../../src/dominio/puertos/eventos.js';

// Contrato del Deduplicador (#41): lo corren la versión en memoria y la de
// PostgreSQL. Las entregas simultáneas contra PostgreSQL están en
// tests/integracion/eventos.test.ts.
export function probarContratoDeduplicador(nombre: string, crear: () => Promise<Deduplicador>) {
  describe(`Deduplicador (${nombre})`, () => {
    let deduplicador: Deduplicador;
    let eventoId: string;
    let efectos: number;
    const efecto = async () => {
      efectos++;
    };

    beforeEach(async () => {
      deduplicador = await crear();
      eventoId = randomUUID();
      efectos = 0;
    });

    it('la primera vez corre el efecto y devuelve true', async () => {
      expect(await deduplicador.procesarUnaVez('notificaciones', eventoId, efecto)).toBe(true);
      expect(efectos).toBe(1);
    });

    it('la segunda vez no lo repite y devuelve false', async () => {
      await deduplicador.procesarUnaVez('notificaciones', eventoId, efecto);

      expect(await deduplicador.procesarUnaVez('notificaciones', eventoId, efecto)).toBe(false);
      expect(efectos).toBe(1);
    });

    it('otro consumidor procesa el mismo evento por su cuenta', async () => {
      await deduplicador.procesarUnaVez('notificaciones', eventoId, efecto);

      expect(await deduplicador.procesarUnaVez('promedio-chofer', eventoId, efecto)).toBe(true);
      expect(efectos).toBe(2);
    });

    it('otro evento del mismo consumidor se procesa', async () => {
      await deduplicador.procesarUnaVez('notificaciones', eventoId, efecto);

      expect(await deduplicador.procesarUnaVez('notificaciones', randomUUID(), efecto)).toBe(true);
    });

    it('si el efecto falla, no queda anotado y se puede reintentar', async () => {
      const falla = async () => {
        throw new Error('no se pudo avisar');
      };

      await expect(deduplicador.procesarUnaVez('notificaciones', eventoId, falla)).rejects.toThrow('no se pudo avisar');

      expect(await deduplicador.procesarUnaVez('notificaciones', eventoId, efecto)).toBe(true);
      expect(efectos).toBe(1);
    });
  });
}

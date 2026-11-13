import { describe, expect, it } from 'vitest';
import { conRequestId, requestIdActual } from '../src/infra/contexto.js';

const esperar = (ms: number) => new Promise((resolver) => setTimeout(resolver, ms));

describe('contexto del pedido (AsyncLocalStorage)', () => {
  it('fuera de un pedido no hay requestId', () => {
    expect(requestIdActual()).toBeUndefined();
  });

  it('dentro de un pedido se ve el requestId, también después de un await y en un temporizador', async () => {
    const vistos = await new Promise<(string | undefined)[]>((resolver) => {
      conRequestId('pedido-A', async () => {
        const antes = requestIdActual();
        await esperar(5);
        const despuesDelAwait = requestIdActual();
        setTimeout(() => resolver([antes, despuesDelAwait, requestIdActual()]), 5);
      });
    });

    expect(vistos).toEqual(['pedido-A', 'pedido-A', 'pedido-A']);
  });

  it('pedidos que se superponen no se mezclan', async () => {
    // Cada pedido espera un tiempo distinto, así sus continuaciones se intercalan.
    function pedido(id: string, demoraMs: number): Promise<(string | undefined)[]> {
      return new Promise((resolver) => {
        conRequestId(id, async () => {
          const antes = requestIdActual();
          await esperar(demoraMs);
          resolver([antes, requestIdActual()]);
        });
      });
    }

    const [a, b, c] = await Promise.all([pedido('A', 30), pedido('B', 10), pedido('C', 20)]);

    expect(a).toEqual(['A', 'A']);
    expect(b).toEqual(['B', 'B']);
    expect(c).toEqual(['C', 'C']);
  });

  // Este es el motivo por el que no se usa una variable global.
  it('una variable global se pisa entre pedidos que se superponen', async () => {
    let idGlobal: string | undefined;
    async function pedido(id: string, demoraMs: number): Promise<string | undefined> {
      idGlobal = id;
      await esperar(demoraMs);
      return idGlobal;
    }

    const [a, b] = await Promise.all([pedido('A', 20), pedido('B', 5)]);

    // B pisó el valor de A mientras A esperaba: A lee el id de B.
    expect(a).toBe('B');
    expect(b).toBe('B');
  });
});

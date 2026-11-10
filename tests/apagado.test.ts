import type { Server } from 'node:http';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { crearApp } from '../src/app.js';
import { crearApagado } from '../src/apagado.js';
import { dependenciasDePrueba } from './ayudantes/dependencias.js';

// Estos tests levantan un servidor de verdad (en un puerto libre que elige el
// sistema) para probar qué pasa con los pedidos en curso al apagar.

const servidores: Server[] = [];

afterEach(() => {
  // Si algún test dejó un pedido colgado a propósito, se corta acá.
  for (const servidor of servidores) servidor.closeAllConnections();
  servidores.length = 0;
});

// Arma una app donde GET /ready tarda `demoraMs` en responder (la base
// "contesta" despacio). Ese es el pedido en curso. Devuelve todo lo necesario
// para apagar y mirar el resultado.
function armar(plazoMs: number, demoraMs: number) {
  let avisarPedido!: () => void;
  const llegoElPedido = new Promise<void>((resolver) => {
    avisarPedido = resolver;
  });
  const dependencias = {
    ...dependenciasDePrueba(),
    cerrar: vi.fn(async () => {}),
    baseLista: () => {
      avisarPedido();
      return new Promise<boolean>((resolver) => setTimeout(() => resolver(true), demoraMs));
    },
  };
  const app = crearApp(dependencias);
  const servidor = app.listen(0);
  servidores.push(servidor);
  const salir = vi.fn();
  const apagar = crearApagado({ app, servidor, dependencias, plazoMs, salir });
  return { app, servidor, dependencias, salir, apagar, llegoElPedido };
}

describe('apagado ordenado', () => {
  it('deja terminar el pedido en curso y después cierra y sale con 0', async () => {
    const { app, servidor, dependencias, salir, apagar, llegoElPedido } = armar(5000, 200);
    const pedido = request(servidor)
      .get('/ready')
      .then((respuesta) => respuesta);
    await llegoElPedido;

    const apagado = apagar('SIGTERM');

    // Apenas llega la señal: se marca el cierre y no se aceptan conexiones nuevas...
    expect(app.locals.cerrando).toBe(true);
    expect(servidor.listening).toBe(false);
    // ...pero la base todavía no se cerró: hay un pedido en curso.
    expect(dependencias.cerrar).not.toHaveBeenCalled();

    // El pedido en curso termina bien.
    const respuesta = await pedido;
    expect(respuesta.status).toBe(200);
    expect(respuesta.body).toEqual({ estado: 'listo' });

    await apagado;
    expect(dependencias.cerrar).toHaveBeenCalledTimes(1);
    expect(salir).toHaveBeenCalledExactlyOnceWith(0);
  });

  it('sale con 1 si el pedido no termina dentro del plazo', async () => {
    const { salir, apagar, llegoElPedido, servidor } = armar(100, 60_000);
    request(servidor)
      .get('/ready')
      .then(
        () => {},
        () => {},
      );
    await llegoElPedido;

    void apagar('SIGTERM');

    await vi.waitFor(() => expect(salir).toHaveBeenCalledWith(1), { timeout: 2000 });
  });

  it('una segunda señal no repite el apagado', async () => {
    const { dependencias, salir, apagar } = armar(5000, 0);

    await apagar('SIGTERM');
    await apagar('SIGINT');

    expect(dependencias.cerrar).toHaveBeenCalledTimes(1);
    expect(salir).toHaveBeenCalledTimes(1);
  });

  it('sale con 1 si no se puede cerrar la base', async () => {
    const { dependencias, salir, apagar } = armar(5000, 0);
    dependencias.cerrar.mockRejectedValueOnce(new Error('la base no responde'));

    await apagar('SIGTERM');

    expect(salir).toHaveBeenCalledExactlyOnceWith(1);
  });
});

import type { Server } from 'node:http';
import type { Application } from 'express';
import type { Dependencias } from './composicion.js';

// Apagado ordenado. Cuando el sistema (Docker, un deploy) quiere parar el
// servidor le manda la señal SIGTERM. Si el proceso muriera en el acto, los
// pedidos en curso se cortarían a la mitad. En cambio hacemos esto:
//
//   1. Marcamos que estamos cerrando: /ready pasa a responder 503.
//   2. Dejamos de aceptar conexiones nuevas, pero los pedidos que ya
//      estaban en curso terminan normalmente.
//   3. Cuando no queda ninguno, cerramos la base de datos.
//   4. Salimos con código 0 (todo bien).
//
// Si pasado el plazo todavía quedan pedidos sin terminar, salimos igual con
// código 1: es mejor cortar que quedar colgados para siempre.

export interface OpcionesApagado {
  app: Application;
  servidor: Server;
  dependencias: Dependencias;
  // Cuánto esperamos a los pedidos en curso, en milisegundos.
  plazoMs: number;
  // En producción es process.exit; los tests pasan una función espía.
  salir: (codigo: number) => void;
}

// Devuelve la función que hay que llamar cuando llega una señal.
export function crearApagado(opciones: OpcionesApagado): (senal: string) => Promise<void> {
  const { app, servidor, dependencias, plazoMs, salir } = opciones;
  const registro = dependencias.registro;
  let apagando = false;

  return async (senal) => {
    // Si llega una segunda señal (por ejemplo, Ctrl+C dos veces) se ignora:
    // el apagado ya está en marcha.
    if (apagando) return;
    apagando = true;

    registro.info({ senal }, 'llegó la señal de apagado: dejo de aceptar pedidos y termino los que están en curso');
    app.locals.cerrando = true;
    // Las conexiones del seguimiento en tiempo real (#21) no terminan nunca
    // solas: si no se cierran ahora, servidor.close() las esperaría hasta el
    // plazo. Los clientes se reconectan (a otra instancia, en producción).
    dependencias.seguimiento.cerrarTodas();

    // Red de seguridad por si algún pedido no termina nunca.
    const temporizador = setTimeout(() => {
      registro.error({ plazoMs }, 'pasó el plazo y quedan pedidos sin terminar: salgo igual');
      salir(1);
    }, plazoMs);
    // unref: este temporizador por sí solo no mantiene vivo el proceso.
    temporizador.unref();

    try {
      // close() deja de aceptar conexiones y avisa cuando ya no queda ninguna abierta.
      await new Promise<void>((resolver, rechazar) => {
        servidor.close((error) => (error ? rechazar(error) : resolver()));
      });
      await dependencias.cerrar();
      clearTimeout(temporizador);
      registro.info('apagado completo');
      salir(0);
    } catch (error) {
      clearTimeout(temporizador);
      registro.error({ err: error }, 'falló el apagado');
      salir(1);
    }
  };
}

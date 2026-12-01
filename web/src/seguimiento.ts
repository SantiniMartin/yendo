// El seguimiento del viaje en tiempo real (#21), del lado del navegador.
//
// El servidor manda Server-Sent Events. El navegador tiene EventSource para
// leerlos, pero EventSource no deja mandar el encabezado Authorization con el
// token. Por eso se lee con fetch, de a pedazos, y la reconexión se hace acá:
//
// - Se recuerda el id del último evento recibido.
// - Si la conexión se corta (sin internet, el servidor se reinicia), se espera
//   un poco y se vuelve a conectar mandando Last-Event-ID: el servidor manda
//   el viaje y los eventos que nos perdimos, y ninguno repetido.
// - Si el viaje terminó, el servidor cierra la conexión y no se reconecta.

import { avisarConexion, type Sesion } from './api';

export interface MensajeSeguimiento {
  evento: 'viaje' | 'estado' | 'ubicacion';
  datos: Record<string, unknown>;
}

export interface Seguimiento {
  detener(): void;
}

export function seguirViaje(
  viajeId: string,
  sesion: Sesion,
  alMensaje: (mensaje: MensajeSeguimiento) => void,
  alTerminar: () => void,
): Seguimiento {
  let ultimoId: string | null = null;
  let detenido = false;
  let control: AbortController | null = null;
  let espera = 1000;

  async function conectar(): Promise<void> {
    while (!detenido) {
      control = new AbortController();
      const encabezados: Record<string, string> = { Authorization: `Bearer ${sesion.token}` };
      if (ultimoId) encabezados['Last-Event-ID'] = ultimoId;

      let terminoElViaje = false;
      try {
        const respuesta = await fetch(`/api/viajes/${viajeId}/seguimiento`, {
          headers: encabezados,
          signal: control.signal,
        });
        if (!respuesta.ok || !respuesta.body) throw new Error(`El seguimiento respondió ${respuesta.status}`);
        avisarConexion(true);
        espera = 1000;

        terminoElViaje = await leer(respuesta.body, (mensaje, id) => {
          if (id) ultimoId = id;
          alMensaje(mensaje);
        });
      } catch {
        if (detenido) return;
        avisarConexion(false);
      }

      if (terminoElViaje) {
        alTerminar();
        return;
      }
      // Se cortó: se reconecta con espera creciente, hasta 10 s.
      await new Promise((resolver) => setTimeout(resolver, espera));
      espera = Math.min(espera * 2, 10_000);
    }
  }

  void conectar();
  return {
    detener() {
      detenido = true;
      control?.abort();
    },
  };
}

// Lee el flujo hasta que se cierra. Devuelve true si el viaje terminó (el
// último estado es final): en ese caso el cierre es normal y no hay que
// reconectarse.
async function leer(
  cuerpo: ReadableStream<Uint8Array>,
  alMensaje: (mensaje: MensajeSeguimiento, id: string | null) => void,
): Promise<boolean> {
  const lector = cuerpo.getReader();
  const decodificador = new TextDecoder();
  let resto = '';
  let terminado = false;

  for (;;) {
    const { done, value } = await lector.read();
    if (done) return terminado;
    resto += decodificador.decode(value, { stream: true });

    // Cada mensaje termina con una línea vacía.
    let fin = resto.indexOf('\n\n');
    while (fin !== -1) {
      const bloque = resto.slice(0, fin);
      resto = resto.slice(fin + 2);
      fin = resto.indexOf('\n\n');

      let evento = '';
      let id: string | null = null;
      let datos = '';
      for (const linea of bloque.split('\n')) {
        if (linea.startsWith('event: ')) evento = linea.slice(7);
        else if (linea.startsWith('id: ')) id = linea.slice(4);
        else if (linea.startsWith('data: ')) datos = linea.slice(6);
        // Las líneas que empiezan con ":" son el latido: no traen nada.
      }
      if (!datos) continue;
      const mensaje = { evento, datos: JSON.parse(datos) } as MensajeSeguimiento;
      const estado = String(mensaje.datos.estado ?? '');
      if (estado === 'finalizado' || estado.startsWith('cancelado') || estado === 'sin_choferes_disponibles') {
        terminado = true;
      }
      alMensaje(mensaje, id);
    }
  }
}

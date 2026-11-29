import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Application } from 'express';

// Un cliente de Server-Sent Events para los tests. supertest espera a que la
// respuesta termine, y el seguimiento no termina: por eso se levanta el
// servidor de verdad en un puerto libre y se lee con fetch, de a pedazos,
// como hace el navegador.

export interface MensajeRecibido {
  evento: string;
  id?: string;
  datos: unknown;
}

export interface ConexionSse {
  estado: number;
  encabezados: Headers;
  mensajes: MensajeRecibido[];
  // Las líneas de comentario (": latido").
  comentarios: string[];
  // Lo de "retry:", si vino.
  reintentoMs?: number;
  // Se resuelve cuando el servidor cierra la conexión.
  terminada: Promise<void>;
  // Espera a que llegue un mensaje que cumpla la condición (o falla a los 2 s).
  esperar(condicion: (m: MensajeRecibido) => boolean): Promise<MensajeRecibido>;
  cerrar(): void;
}

export async function levantar(app: Application): Promise<{ url: string; cerrar: () => Promise<void> }> {
  const servidor: Server = await new Promise((resolver) => {
    const s = app.listen(0, () => resolver(s));
  });
  const { port } = servidor.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    cerrar: () =>
      new Promise((resolver) => {
        servidor.closeAllConnections();
        servidor.close(() => resolver());
      }),
  };
}

export async function abrirSse(url: string, token: string, ultimoId?: string): Promise<ConexionSse> {
  const control = new AbortController();
  const encabezados: Record<string, string> = { Authorization: `Bearer ${token}`, Accept: 'text/event-stream' };
  if (ultimoId) encabezados['Last-Event-ID'] = ultimoId;
  const respuesta = await fetch(url, { headers: encabezados, signal: control.signal });

  const conexion: ConexionSse = {
    estado: respuesta.status,
    encabezados: respuesta.headers,
    mensajes: [],
    comentarios: [],
    terminada: Promise.resolve(),
    esperar: async () => {
      throw new Error('sin cuerpo');
    },
    cerrar: () => control.abort(),
  };
  if (!respuesta.body || !respuesta.headers.get('content-type')?.startsWith('text/event-stream')) {
    await respuesta.text().catch(() => '');
    return conexion;
  }

  const avisos: (() => void)[] = [];
  const lector = respuesta.body.getReader();
  const decodificador = new TextDecoder();
  conexion.terminada = (async () => {
    let resto = '';
    try {
      for (;;) {
        const { done, value } = await lector.read();
        if (done) break;
        resto += decodificador.decode(value, { stream: true });
        // Cada mensaje termina con una línea vacía.
        let fin = resto.indexOf('\n\n');
        while (fin !== -1) {
          leerBloque(conexion, resto.slice(0, fin));
          resto = resto.slice(fin + 2);
          fin = resto.indexOf('\n\n');
        }
        for (const avisar of avisos.splice(0)) avisar();
      }
    } catch {
      // El test cortó la conexión con cerrar().
    }
    for (const avisar of avisos.splice(0)) avisar();
  })();

  conexion.esperar = async (condicion) => {
    const limite = Date.now() + 2000;
    for (;;) {
      const encontrado = conexion.mensajes.find(condicion);
      if (encontrado) return encontrado;
      if (Date.now() > limite) throw new Error(`No llegó el mensaje. Llegaron: ${JSON.stringify(conexion.mensajes)}`);
      await new Promise<void>((resolver) => {
        avisos.push(resolver);
        setTimeout(resolver, 50);
      });
    }
  };
  return conexion;
}

function leerBloque(conexion: ConexionSse, bloque: string): void {
  let evento = 'message';
  let id: string | undefined;
  let datos: string | undefined;
  for (const linea of bloque.split('\n')) {
    if (linea.startsWith(':')) conexion.comentarios.push(linea.slice(1).trim());
    else if (linea.startsWith('retry: ')) conexion.reintentoMs = Number(linea.slice(7));
    else if (linea.startsWith('event: ')) evento = linea.slice(7);
    else if (linea.startsWith('id: ')) id = linea.slice(4);
    else if (linea.startsWith('data: ')) datos = linea.slice(6);
  }
  if (datos !== undefined) conexion.mensajes.push({ evento, id, datos: JSON.parse(datos) });
}

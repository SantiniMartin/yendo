// El cliente de la API. Todo pasa por acá, así el manejo de los cortes de red
// está en un solo lugar:
//
// - Si el pedido no llega (sin internet, el servidor no contesta), se
//   reintenta con espera creciente: 1 s, 2 s, 4 s... hasta 8 s, unas 5 veces.
// - Los pedidos que cambian algo llevan una Idempotency-Key, y los reintentos
//   usan LA MISMA: si el primero había llegado y solo se perdió la respuesta,
//   el servidor devuelve la misma respuesta sin repetir la operación.
// - Mientras se reintenta, la pantalla muestra "Sin conexión, reintentando…"
//   (ver estadoConexion).

export interface Sesion {
  token: string;
  usuario: { id: string; email: string; nombre: string; rol: 'pasajero' | 'chofer' | 'operador' | 'admin' };
}

// Un error que contestó el servidor: tiene el formato único de la API
// ({ error: { codigo, mensaje } }). Estos no se reintentan: reintentar un 409
// "ya lo tomó otro chofer" da lo mismo.
export class ErrorApi extends Error {
  constructor(
    public estado: number,
    public codigo: string,
    mensaje: string,
  ) {
    super(mensaje);
  }
}

// --- Estado de la conexión, para el aviso de arriba de la pantalla ---

type Escucha = (conectado: boolean) => void;
const escuchas = new Set<Escucha>();
let conectado = true;

export function estadoConexion(escucha: Escucha): () => void {
  escuchas.add(escucha);
  escucha(conectado);
  return () => escuchas.delete(escucha);
}

export function avisarConexion(ahora: boolean): void {
  if (ahora === conectado) return;
  conectado = ahora;
  for (const escucha of escuchas) escucha(conectado);
}

// --- Pedidos ---

let sesion: Sesion | null = null;

export function usarSesion(nueva: Sesion | null): void {
  sesion = nueva;
}

const esperar = (ms: number) => new Promise((resolver) => setTimeout(resolver, ms));

export function nuevaClave(): string {
  return crypto.randomUUID();
}

interface Opciones {
  metodo?: 'GET' | 'POST' | 'PUT';
  cuerpo?: unknown;
  // Para los pedidos que cambian algo. Los reintentos usan la misma.
  clave?: string;
}

export async function pedir<T>(ruta: string, opciones: Opciones = {}): Promise<T> {
  const encabezados: Record<string, string> = {};
  if (opciones.cuerpo !== undefined) encabezados['Content-Type'] = 'application/json';
  if (sesion) encabezados.Authorization = `Bearer ${sesion.token}`;
  if (opciones.clave) encabezados['Idempotency-Key'] = opciones.clave;

  const INTENTOS = 5;
  for (let intento = 1; ; intento++) {
    let respuesta: Response;
    try {
      respuesta = await fetch(`/api${ruta}`, {
        method: opciones.metodo ?? 'GET',
        headers: encabezados,
        body: opciones.cuerpo === undefined ? undefined : JSON.stringify(opciones.cuerpo),
      });
    } catch (error) {
      // No hubo respuesta: la red. Se reintenta con la misma clave.
      avisarConexion(false);
      if (intento === INTENTOS) throw error;
      await esperar(Math.min(1000 * 2 ** (intento - 1), 8000));
      continue;
    }

    // 502, 503 y 504: el servidor (o el proxy) está, pero no puede atender
    // ahora. También se reintenta.
    if ([502, 503, 504].includes(respuesta.status) && intento < INTENTOS) {
      avisarConexion(false);
      await esperar(Math.min(1000 * 2 ** (intento - 1), 8000));
      continue;
    }

    avisarConexion(true);
    const cuerpo = respuesta.status === 204 ? null : await respuesta.json().catch(() => null);
    if (!respuesta.ok) {
      throw new ErrorApi(
        respuesta.status,
        cuerpo?.error?.codigo ?? 'desconocido',
        cuerpo?.error?.mensaje ?? 'Algo salió mal',
      );
    }
    return cuerpo as T;
  }
}

// Pesos a partir de centavos: 264333 → "$2.643,33".
export function pesos(centavos: number): string {
  return (centavos / 100).toLocaleString('es-AR', { style: 'currency', currency: 'ARS' });
}

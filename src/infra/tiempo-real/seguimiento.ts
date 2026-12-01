import type { Evento } from '../../dominio/eventos.js';
import type { UbicacionRegistrada } from '../../dominio/ubicacion.js';
import type { CanalSse, MensajeSse } from '../http/sse.js';

// El seguimiento de los viajes en tiempo real (#21). Guarda quién está
// mirando cada viaje y le manda lo que pasa:
//
// - Los cambios de estado. Llegan desde la outbox (ADR-007), como cualquier
//   consumidor de eventos, unos 500 ms después del cambio. Tienen id: si el
//   cliente se desconecta, al volver pide los que se perdió.
// - La ubicación del chofer, cada vez que la manda. No pasa por la outbox:
//   son muchas y solo importa la última. No tiene id: al reconectarse, el
//   cliente recibe la última que haya.
//
// Vive en la memoria de este proceso. Con dos instancias del servidor, un
// cliente conectado a la instancia A no recibe en el momento un evento que
// entregó la instancia B. Lo recibe igual cuando se reconecta, porque los
// eventos se piden a la base. Para que llegue en el momento haría falta
// repartir los eventos entre instancias (LISTEN/NOTIFY de PostgreSQL o Redis,
// ADR-007).

export interface OpcionesSeguimiento {
  latidoMs: number;
  reintentoMs: number;
  // Cuántas conexiones abiertas puede tener a la vez un mismo usuario. Una
  // pestaña por viaje alcanza; el límite evita que alguien abra miles.
  maximoPorUsuario: number;
}

export const OPCIONES_SEGUIMIENTO_POR_DEFECTO: OpcionesSeguimiento = {
  latidoMs: 15_000,
  reintentoMs: 3000,
  maximoPorUsuario: 5,
};

export interface Seguidor {
  viajeId: string;
  usuarioId: string;
  // El chofer del viaje, para saber de quién mandar la ubicación. Es null hasta
  // que alguien lo acepta.
  choferId: string | null;
  canal: CanalSse;
  // Los ids de los eventos ya mandados: un evento puede llegar dos veces (de la
  // base al reconectarse y de la outbox en vivo, o entregado dos veces por la
  // outbox), y el cliente lo recibe una sola.
  enviados: Set<string>;
  // Mientras se arma la conexión (se lee el viaje, se piden los eventos
  // perdidos), lo que llega en vivo espera acá para no mandarse antes de tiempo.
  // null cuando ya está lista.
  enEspera: Evento[] | null;
}

export class SeguimientoViajes {
  private readonly seguidores = new Set<Seguidor>();

  // Una copia: así cambiar las opciones de un seguimiento (los tests acortan
  // el latido) no cambia las de todos.
  readonly opciones: OpcionesSeguimiento;

  constructor(opciones: OpcionesSeguimiento = OPCIONES_SEGUIMIENTO_POR_DEFECTO) {
    this.opciones = { ...opciones };
  }

  puedeConectar(usuarioId: string): boolean {
    let abiertas = 0;
    for (const seguidor of this.seguidores) if (seguidor.usuarioId === usuarioId) abiertas++;
    return abiertas < this.opciones.maximoPorUsuario;
  }

  // Se registra ANTES de leer el viaje: así ningún evento que pase mientras se
  // lee se pierde (queda en espera). Lo peor que puede pasar es que llegue uno
  // que ya está en el viaje leído, y eso no hace daño.
  agregar(datos: { viajeId: string; usuarioId: string; choferId: string | null; canal: CanalSse }): Seguidor {
    const seguidor: Seguidor = { ...datos, enviados: new Set(), enEspera: [] };
    this.seguidores.add(seguidor);
    return seguidor;
  }

  quitar(seguidor: Seguidor): void {
    this.seguidores.delete(seguidor);
  }

  // La conexión ya mandó el estado del viaje: ahora van los eventos que el
  // cliente se perdió (si se reconectó), después los que llegaron en vivo
  // mientras tanto, y por último la ubicación del chofer.
  listo(seguidor: Seguidor, perdidos: Evento[], ubicacion: UbicacionRegistrada | null): void {
    const enEspera = seguidor.enEspera ?? [];
    seguidor.enEspera = null;
    for (const evento of [...perdidos, ...enEspera]) this.mandar(seguidor, evento);
    if (ubicacion && this.seguidores.has(seguidor)) seguidor.canal.enviar(mensajeDeUbicacion(ubicacion));
  }

  // Lo llama el publicador de eventos (composicion.ts) con cada evento.
  alEvento(evento: Evento): void {
    for (const seguidor of [...this.seguidores]) {
      if (seguidor.viajeId !== evento.datos.viajeId) continue;
      if (evento.tipo === 'ViajeAsignado') seguidor.choferId = evento.datos.choferId;
      if (seguidor.enEspera) seguidor.enEspera.push(evento);
      else this.mandar(seguidor, evento);
    }
  }

  // Lo llaman las rutas de ubicación cuando un chofer manda dónde está. Solo la
  // reciben los que siguen un viaje de ese chofer: nadie más ve dónde está.
  alUbicacion(ubicacion: UbicacionRegistrada): void {
    for (const seguidor of this.seguidores) {
      if (seguidor.choferId === ubicacion.choferId && seguidor.enEspera === null) {
        seguidor.canal.enviar(mensajeDeUbicacion(ubicacion));
      }
    }
  }

  // Al apagar el servidor: si quedaran abiertas, el apagado esperaría a que
  // terminen y nunca terminan. Los clientes se reconectan a otra instancia.
  cerrarTodas(): void {
    for (const seguidor of [...this.seguidores]) seguidor.canal.cerrar();
    this.seguidores.clear();
  }

  cantidad(): number {
    return this.seguidores.size;
  }

  private mandar(seguidor: Seguidor, evento: Evento): void {
    if (seguidor.enviados.has(evento.id)) return;
    const mensaje = mensajeDeEvento(evento);
    if (!mensaje) return;
    seguidor.enviados.add(evento.id);
    seguidor.canal.enviar(mensaje);
    // El viaje terminó: no va a pasar nada más, se cierra la conexión.
    if (evento.tipo === 'ViajeFinalizado' || evento.tipo === 'ViajeCancelado') {
      seguidor.canal.cerrar();
      this.quitar(seguidor);
    }
  }
}

// Lo que ve el cliente de cada evento. Se arma campo por campo, igual que las
// respuestas de la API: un dato nuevo en un evento no sale hacia afuera sin que
// nadie lo decida. CalificacionRegistrada y ViajeSolicitado no se mandan: la
// calificación tiene que ser anónima (variante F) y la solicitud la hizo el
// mismo pasajero.
export function mensajeDeEvento(evento: Evento): MensajeSse | null {
  const base = { tipo: evento.tipo, viajeId: evento.datos.viajeId, ocurridoEn: evento.ocurridoEn.toISOString() };
  switch (evento.tipo) {
    case 'ViajeAsignado':
      return { id: evento.id, evento: 'estado', datos: { ...base, estado: 'asignado', choferId: evento.datos.choferId } };
    case 'ChoferEnCamino':
      return { id: evento.id, evento: 'estado', datos: { ...base, estado: 'chofer_en_camino' } };
    case 'ViajeIniciado':
      return { id: evento.id, evento: 'estado', datos: { ...base, estado: 'en_curso' } };
    case 'ViajeFinalizado':
      return {
        id: evento.id,
        evento: 'estado',
        datos: { ...base, estado: 'finalizado', tarifaFinalCentavos: evento.datos.tarifaFinalCentavos },
      };
    case 'ViajeCancelado':
      return {
        id: evento.id,
        evento: 'estado',
        datos: { ...base, estado: evento.datos.estado, motivo: evento.datos.motivo },
      };
    default:
      return null;
  }
}

function mensajeDeUbicacion(ubicacion: UbicacionRegistrada): MensajeSse {
  return {
    evento: 'ubicacion',
    datos: { lat: ubicacion.punto.lat, lng: ubicacion.punto.lng, registradaEn: ubicacion.registradaEn.toISOString() },
  };
}

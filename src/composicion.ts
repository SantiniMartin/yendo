import pg from 'pg';
import type { DependenciasAutenticacion } from './dominio/autenticacion.js';
import { VENTANA_CALIFICACION_HORAS_POR_DEFECTO } from './dominio/calificacion.js';
import type { CalificacionRepositorio } from './dominio/puertos/calificaciones.js';
import type { CobroRepositorio } from './dominio/puertos/cobros.js';
import { cobrarAlFinalizar, liquidarAlChofer } from './dominio/saga-cobro.js';
import type { Distancias } from './dominio/puertos/distancias.js';
import type { Deduplicador, Outbox } from './dominio/puertos/eventos.js';
import type { IdempotenciaRepositorio } from './dominio/puertos/idempotencia.js';
import type { Notificador } from './dominio/puertos/notificador.js';
import type { Reloj } from './dominio/puertos/reloj.js';
import type { Pagos } from './dominio/puertos/pagos.js';
import { PARAMETROS_TARIFA_POR_DEFECTO, type ParametrosTarifa } from './dominio/tarifa.js';
import type { UbicacionRepositorio } from './dominio/puertos/ubicaciones.js';
import type { ViajeRepositorio } from './dominio/puertos/viajes.js';
import { idempotente, notificarViajes } from './dominio/suscriptores.js';
import { CalificacionRepositorioPg } from './infra/db/calificacion-repositorio-pg.js';
import { ChoferRepositorioPg } from './infra/db/chofer-repositorio-pg.js';
import { CobroRepositorioPg } from './infra/db/cobro-repositorio-pg.js';
import { DeduplicadorPg } from './infra/db/deduplicador-pg.js';
import { migracionesPendientes } from './infra/db/migrar.js';
import { OutboxPg } from './infra/db/outbox-pg.js';
import { UbicacionRepositorioPgIngenua } from './infra/db/ubicacion-repositorio-pg-ingenua.js';
import { UbicacionRepositorioPg } from './infra/db/ubicacion-repositorio-pg.js';
import { IdempotenciaRepositorioPg } from './infra/db/idempotencia-repositorio-pg.js';
import { UsuarioRepositorioPg } from './infra/db/usuario-repositorio-pg.js';
import { ViajeRepositorioPg } from './infra/db/viaje-repositorio-pg.js';
import { DespachadorOutbox } from './infra/eventos/despachador-outbox.js';
import { PublicadorEventosMemoria } from './infra/eventos/publicador-memoria.js';
import { DistanciasLineaRecta } from './infra/externos/distancias-linea-recta.js';
import { CalificacionRepositorioMemoria } from './infra/memoria/calificacion-repositorio-memoria.js';
import { ChoferRepositorioMemoria } from './infra/memoria/chofer-repositorio-memoria.js';
import { CobroRepositorioMemoria } from './infra/memoria/cobro-repositorio-memoria.js';
import { DeduplicadorMemoria } from './infra/memoria/deduplicador-memoria.js';
import { IdempotenciaRepositorioMemoria } from './infra/memoria/idempotencia-repositorio-memoria.js';
import { NotificadorMemoria } from './infra/memoria/notificador-memoria.js';
import { OutboxMemoria } from './infra/memoria/outbox-memoria.js';
import { PagosSimulados } from './infra/memoria/pagos-simulados.js';
import { UbicacionRepositorioMemoria } from './infra/memoria/ubicacion-repositorio-memoria.js';
import { UsuarioRepositorioMemoria } from './infra/memoria/usuario-repositorio-memoria.js';
import { ViajeRepositorioMemoria } from './infra/memoria/viaje-repositorio-memoria.js';
import { crearMetricas, type Metricas } from './infra/metricas.js';
import { RelojSistema } from './infra/reloj-sistema.js';
import { crearRegistro, salidaConArchivo, type NivelDeLog, type Registro } from './infra/registro.js';
import { ContrasenasArgon2 } from './infra/seguridad/contrasenas-argon2.js';
import { TokensJwt } from './infra/seguridad/tokens-jwt.js';
import { TareaRetencion } from './infra/tareas/retencion.js';
import { SeguimientoViajes } from './infra/tiempo-real/seguimiento.js';

// El único archivo que crea adaptadores concretos. El resto del código
// recibe estas dependencias ya armadas y solo conoce los puertos.

// Incluye usuarios, choferes, contraseñas, tokens y reloj (DependenciasAutenticacion).
export interface Dependencias extends DependenciasAutenticacion {
  viajes: ViajeRepositorio;
  // Dónde está cada chofer y la búsqueda de cercanos (#19).
  ubicaciones: UbicacionRepositorio;
  // Guarda las claves de Idempotency-Key y las respuestas dadas.
  idempotencia: IdempotenciaRepositorio;
  // Los precios con los que se calculan las tarifas.
  parametrosTarifa: ParametrosTarifa;
  // Las calificaciones mutuas y su plazo (variante F, #25).
  calificaciones: CalificacionRepositorio;
  ventanaCalificacionHoras: number;
  notificador: Notificador;
  pagos: Pagos;
  // Los cobros y las liquidaciones de la saga del cierre del viaje (#27).
  cobros: CobroRepositorio;
  distancias: Distancias;
  // Los eventos (#41, ADR-007): dónde se suscriben los consumidores y el
  // proceso que los entrega. servidor.ts lo arranca y cerrar() lo frena.
  eventos: PublicadorEventosMemoria;
  despachador: DespachadorOutbox;
  // Dónde se leen los eventos de un viaje al reconectarse el seguimiento (#21).
  outbox: Outbox;
  // Quién sigue cada viaje en tiempo real (#21). cerrar() y el apagado ordenado
  // cierran sus conexiones.
  seguimiento: SeguimientoViajes;
  // La retención de las ubicaciones históricas (#22): servidor.ts la arranca
  // y cerrar() la frena.
  retencion: TareaRetencion;
  // Escribe los logs en JSON. Va en las dependencias para que los tests
  // puedan leer lo que se escribió.
  registro: Registro;
  // Las métricas en formato Prometheus (#45): las anota app.ts en cada pedido
  // y las expone servidor.ts en el puerto interno. Van en las dependencias por
  // lo mismo que el registro: los tests las leen.
  metricas: Metricas;
  // Responde si la base contesta y tiene todas las migraciones aplicadas. Sin
  // base (modo memoria) siempre es true. Nunca lanza un error: si algo falla,
  // devuelve false. Lo usa /ready.
  baseLista(): Promise<boolean>;
  // Libera lo que haya que liberar al apagar: frena el despachador de eventos
  // y la retención, y después cierra el pool de conexiones.
  cerrar(): Promise<void>;
}

export const PERSISTENCIAS = ['memoria', 'postgres'] as const;
export type Persistencia = (typeof PERSISTENCIAS)[number];

// Cómo se buscan los choferes cercanos con PostgreSQL: con el índice espacial
// (ADR-006) o con la versión ingenua, que existe solo para comparar (#23). En
// memoria siempre es la ingenua.
export const BUSQUEDAS_CERCANOS = ['indice', 'ingenua'] as const;
export type BusquedaCercanos = (typeof BUSQUEDAS_CERCANOS)[number];

export interface OpcionesComposicion {
  persistencia: Persistencia;
  // Obligatoria con persistencia 'postgres'.
  databaseUrl?: string;
  // Al menos 32 caracteres (ver TokensJwt).
  jwtSecreto: string;
  jwtDuracionMinutos: number;
  // Cuánto detalle se escribe en los logs. Por defecto 'info'.
  nivelLog?: NivelDeLog;
  // Si está, los logs se escriben además en este archivo, para que Grafana
  // Alloy los lea cuando el servidor corre fuera de Docker (#45).
  archivoLog?: string;
  // Los parámetros de la tarifa. Por defecto, PARAMETROS_TARIFA_POR_DEFECTO.
  tarifa?: ParametrosTarifa;
  // Por defecto, 'indice'.
  busquedaCercanos?: BusquedaCercanos;
  // Por defecto, VENTANA_CALIFICACION_HORAS_POR_DEFECTO.
  ventanaCalificacionHoras?: number;
}

// Conecta los consumidores de eventos con el despachador. Es la misma para los
// dos modos y para las dependencias de los tests: solo cambian la outbox y el
// deduplicador.
export function armarEventos(partes: {
  outbox: Outbox;
  deduplicador: Deduplicador;
  notificador: Notificador;
  pagos: Pagos;
  cobros: CobroRepositorio;
  reloj: Reloj;
  registro: Registro;
}): { eventos: PublicadorEventosMemoria; despachador: DespachadorOutbox; outbox: Outbox; seguimiento: SeguimientoViajes } {
  const eventos = new PublicadorEventosMemoria();
  // Cada consumidor con su nombre: el deduplicador recuerda qué procesó cada uno.
  eventos.suscribir('*', idempotente('notificaciones', partes.deduplicador, notificarViajes(partes.notificador)));
  // El seguimiento no pasa por el deduplicador: si un evento le llega dos
  // veces, él mismo no lo repite (recuerda los ids que mandó a cada conexión).
  // La saga del cierre del viaje (#27, ADR-010): cobrar y, si se aprueba,
  // liquidar. Cada paso con su nombre en el deduplicador.
  eventos.suscribir('ViajeFinalizado', idempotente('cobros', partes.deduplicador, cobrarAlFinalizar(partes)));
  eventos.suscribir('CobroAprobado', idempotente('liquidaciones', partes.deduplicador, liquidarAlChofer(partes)));
  const seguimiento = new SeguimientoViajes();
  eventos.suscribir('*', async (evento) => seguimiento.alEvento(evento));
  const despachador = new DespachadorOutbox(partes.outbox, eventos, partes.reloj, partes.registro);
  return { eventos, despachador, outbox: partes.outbox, seguimiento };
}

export function crearDependencias(opciones: OpcionesComposicion): Dependencias {
  const reloj = new RelojSistema();
  const registro = crearRegistro(
    opciones.nivelLog,
    opciones.archivoLog ? salidaConArchivo(opciones.archivoLog) : undefined,
  );

  // Por ahora no hay notificador real (llega con #21) ni proveedor de pagos
  // (el cobro es simulado): los dos modos usan los mismos.
  const notificador = new NotificadorMemoria();
  const pagos = new PagosSimulados();
  const comunes = {
    reloj,
    notificador,
    pagos,
    distancias: new DistanciasLineaRecta(),
    registro,
    metricas: crearMetricas(),
    parametrosTarifa: opciones.tarifa ?? PARAMETROS_TARIFA_POR_DEFECTO,
    ventanaCalificacionHoras: opciones.ventanaCalificacionHoras ?? VENTANA_CALIFICACION_HORAS_POR_DEFECTO,
    contrasenas: new ContrasenasArgon2(),
    tokens: new TokensJwt(opciones.jwtSecreto, opciones.jwtDuracionMinutos, reloj),
  };

  if (opciones.persistencia === 'memoria') {
    const usuarios = new UsuarioRepositorioMemoria(reloj);
    const choferes = new ChoferRepositorioMemoria(usuarios);
    const outbox = new OutboxMemoria();
    const cobros = new CobroRepositorioMemoria(outbox);
    const { eventos, despachador, seguimiento } = armarEventos({
      outbox,
      deduplicador: new DeduplicadorMemoria(),
      notificador,
      pagos,
      cobros,
      reloj,
      registro,
    });
    const viajes = new ViajeRepositorioMemoria(choferes, outbox);
    const ubicaciones = new UbicacionRepositorioMemoria(choferes, viajes);
    const retencion = new TareaRetencion(ubicaciones, reloj, registro);
    return {
      ...comunes,
      usuarios,
      choferes,
      viajes,
      ubicaciones,
      retencion,
      calificaciones: new CalificacionRepositorioMemoria(outbox),
      cobros,
      eventos,
      despachador,
      outbox,
      seguimiento,
      idempotencia: new IdempotenciaRepositorioMemoria(),
      baseLista: async () => true,
      cerrar: async () => {
        seguimiento.cerrarTodas();
        await despachador.detener();
        await retencion.detener();
      },
    };
  }

  if (!opciones.databaseUrl) {
    throw new Error('La persistencia postgres necesita DATABASE_URL');
  }
  // Si la base no contesta en 2 segundos, falla: así /ready no se queda colgado.
  const pool = new pg.Pool({ connectionString: opciones.databaseUrl, connectionTimeoutMillis: 2000 });
  // Si PostgreSQL corta una conexión que estaba sin usar (se reinicia, se
  // cae), el pool avisa con un evento 'error'. Sin este manejador Node lo
  // trata como error no capturado y mata el proceso. Acá solo se registra: la
  // próxima consulta abre una conexión nueva, y mientras tanto /ready da 503.
  pool.on('error', (error) => {
    // Solo el mensaje: el error de pg trae adjunto el objeto `client`, con los
    // parámetros de la conexión, que no tienen que ir a los logs.
    registro.error({ mensaje: error.message }, 'se perdió una conexión inactiva con la base');
  });
  const outbox = new OutboxPg(pool);
  const cobros = new CobroRepositorioPg(pool);
  const { eventos, despachador, seguimiento } = armarEventos({
    outbox,
    deduplicador: new DeduplicadorPg(pool),
    notificador,
    pagos,
    cobros,
    reloj,
    registro,
  });
  const ubicaciones =
    opciones.busquedaCercanos === 'ingenua' ? new UbicacionRepositorioPgIngenua(pool) : new UbicacionRepositorioPg(pool);
  const retencion = new TareaRetencion(ubicaciones, reloj, registro);
  return {
    ...comunes,
    usuarios: new UsuarioRepositorioPg(pool),
    choferes: new ChoferRepositorioPg(pool),
    viajes: new ViajeRepositorioPg(pool),
    ubicaciones,
    retencion,
    idempotencia: new IdempotenciaRepositorioPg(pool),
    calificaciones: new CalificacionRepositorioPg(pool),
    cobros,
    baseLista: async () => {
      try {
        return (await migracionesPendientes(pool)).length === 0;
      } catch {
        return false;
      }
    },
    eventos,
    despachador,
    outbox,
    seguimiento,
    cerrar: async () => {
      seguimiento.cerrarTodas();
      await despachador.detener();
      await retencion.detener();
      await pool.end();
    },
  };
}

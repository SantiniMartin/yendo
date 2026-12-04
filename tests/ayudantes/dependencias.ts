import { armarEventos, type Dependencias } from '../../src/composicion.js';
import { PARAMETROS_TARIFA_POR_DEFECTO } from '../../src/dominio/tarifa.js';
import { DistanciasLineaRecta } from '../../src/infra/externos/distancias-linea-recta.js';
import { VENTANA_CALIFICACION_HORAS_POR_DEFECTO } from '../../src/dominio/calificacion.js';
import { CalificacionRepositorioMemoria } from '../../src/infra/memoria/calificacion-repositorio-memoria.js';
import { CobroRepositorioMemoria } from '../../src/infra/memoria/cobro-repositorio-memoria.js';
import { ChoferRepositorioMemoria } from '../../src/infra/memoria/chofer-repositorio-memoria.js';
import { ContrasenasFalsas } from '../../src/infra/memoria/contrasenas-falsas.js';
import { DeduplicadorMemoria } from '../../src/infra/memoria/deduplicador-memoria.js';
import { IdempotenciaRepositorioMemoria } from '../../src/infra/memoria/idempotencia-repositorio-memoria.js';
import { NotificadorMemoria } from '../../src/infra/memoria/notificador-memoria.js';
import { OutboxMemoria } from '../../src/infra/memoria/outbox-memoria.js';
import { PagosSimulados } from '../../src/infra/memoria/pagos-simulados.js';
import { RelojFijo } from '../../src/infra/memoria/reloj-fijo.js';
import { UbicacionRepositorioMemoria } from '../../src/infra/memoria/ubicacion-repositorio-memoria.js';
import { UsuarioRepositorioMemoria } from '../../src/infra/memoria/usuario-repositorio-memoria.js';
import { ViajeRepositorioMemoria } from '../../src/infra/memoria/viaje-repositorio-memoria.js';
import { crearMetricas } from '../../src/infra/metricas.js';
import { crearRegistro } from '../../src/infra/registro.js';
import { TokensJwt } from '../../src/infra/seguridad/tokens-jwt.js';
import { TareaRetencion } from '../../src/infra/tareas/retencion.js';

export const SECRETO_TESTS = 'secreto-solo-para-tests-de-32-caracteres-o-mas';
export const DURACION_TOKEN_MINUTOS = 60;

// Dependencias en memoria para los tests: contraseñas falsas (instantáneas)
// y un reloj fijo, que se puede adelantar para probar el vencimiento.
// Los tokens son los reales: firmar y verificar un JWT es rápido.
// El despachador de eventos no arranca solo: los tests llaman a
// despachador.procesar() cuando quieren que se entreguen. Lo mismo la
// retención: los tests llaman a retencion.ejecutar().
export function dependenciasDePrueba(): Dependencias & {
  reloj: RelojFijo;
  notificador: NotificadorMemoria;
  outbox: OutboxMemoria;
  pagos: PagosSimulados;
  cobros: CobroRepositorioMemoria;
} {
  // (El seguimiento en tiempo real sale de armarEventos, como en la app.)
  const reloj = new RelojFijo(new Date('2026-11-06T12:00:00Z'));
  const usuarios = new UsuarioRepositorioMemoria(reloj);
  const choferes = new ChoferRepositorioMemoria(usuarios);
  const outbox = new OutboxMemoria();
  const notificador = new NotificadorMemoria();
  // Silencioso: los tests no llenan la consola. Los que leen logs arman el suyo.
  const registro = crearRegistro('silent');
  const viajes = new ViajeRepositorioMemoria(choferes, outbox);
  const pagos = new PagosSimulados();
  const cobros = new CobroRepositorioMemoria(outbox);
  const ubicaciones = new UbicacionRepositorioMemoria(choferes, viajes);
  return {
    reloj,
    usuarios,
    choferes,
    viajes,
    ubicaciones,
    retencion: new TareaRetencion(ubicaciones, reloj, registro),
    calificaciones: new CalificacionRepositorioMemoria(outbox),
    ventanaCalificacionHoras: VENTANA_CALIFICACION_HORAS_POR_DEFECTO,
    ...armarEventos({ outbox, deduplicador: new DeduplicadorMemoria(), notificador, pagos, cobros, reloj, registro }),
    cobros,
    // Después de armarEventos: los tests usan la versión en memoria, con todos().
    outbox,
    idempotencia: new IdempotenciaRepositorioMemoria(),
    contrasenas: new ContrasenasFalsas(),
    tokens: new TokensJwt(SECRETO_TESTS, DURACION_TOKEN_MINUTOS, reloj),
    notificador,
    pagos,
    distancias: new DistanciasLineaRecta(),
    registro,
    // Sin las del proceso: cada test arrancaría sus propios medidores de Node.
    metricas: crearMetricas({ delProceso: false }),
    parametrosTarifa: PARAMETROS_TARIFA_POR_DEFECTO,
    baseLista: async () => true,
    cerrar: async () => {},
  };
}

import type { Dependencias } from '../../src/composicion.js';
import { PARAMETROS_TARIFA_POR_DEFECTO } from '../../src/dominio/tarifa.js';
import { DistanciasLineaRecta } from '../../src/infra/externos/distancias-linea-recta.js';
import { ChoferRepositorioMemoria } from '../../src/infra/memoria/chofer-repositorio-memoria.js';
import { ContrasenasFalsas } from '../../src/infra/memoria/contrasenas-falsas.js';
import { NotificadorMemoria } from '../../src/infra/memoria/notificador-memoria.js';
import { PagosSimulados } from '../../src/infra/memoria/pagos-simulados.js';
import { RelojFijo } from '../../src/infra/memoria/reloj-fijo.js';
import { UbicacionRepositorioMemoria } from '../../src/infra/memoria/ubicacion-repositorio-memoria.js';
import { UsuarioRepositorioMemoria } from '../../src/infra/memoria/usuario-repositorio-memoria.js';
import { ViajeRepositorioMemoria } from '../../src/infra/memoria/viaje-repositorio-memoria.js';
import { crearRegistro } from '../../src/infra/registro.js';
import { TokensJwt } from '../../src/infra/seguridad/tokens-jwt.js';

export const SECRETO_TESTS = 'secreto-solo-para-tests-de-32-caracteres-o-mas';
export const DURACION_TOKEN_MINUTOS = 60;

// Dependencias en memoria para los tests: contraseñas falsas (instantáneas)
// y un reloj fijo, que se puede adelantar para probar el vencimiento.
// Los tokens son los reales: firmar y verificar un JWT es rápido.
export function dependenciasDePrueba(): Dependencias & { reloj: RelojFijo } {
  const reloj = new RelojFijo(new Date('2026-11-06T12:00:00Z'));
  const usuarios = new UsuarioRepositorioMemoria(reloj);
  const choferes = new ChoferRepositorioMemoria(usuarios);
  const viajes = new ViajeRepositorioMemoria(choferes);
  return {
    reloj,
    usuarios,
    choferes,
    viajes,
    ubicaciones: new UbicacionRepositorioMemoria(choferes, viajes),
    contrasenas: new ContrasenasFalsas(),
    tokens: new TokensJwt(SECRETO_TESTS, DURACION_TOKEN_MINUTOS, reloj),
    notificador: new NotificadorMemoria(),
    pagos: new PagosSimulados(),
    distancias: new DistanciasLineaRecta(),
    // Silencioso: los tests no llenan la consola. Los que leen logs arman el suyo.
    registro: crearRegistro('silent'),
    parametrosTarifa: PARAMETROS_TARIFA_POR_DEFECTO,
    baseLista: async () => true,
    cerrar: async () => {},
  };
}

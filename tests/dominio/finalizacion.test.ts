import { describe, expect, it } from 'vitest';
import { avanzarViaje, finalizarViaje } from '../../src/dominio/operaciones-viaje.js';
import { ViajeNoEncontrado } from '../../src/dominio/puertos/viajes.js';
import {
  calcularTarifa,
  calcularTarifaFinal,
  explicarDiferencia,
  type Estimacion,
  type ParametrosTarifa,
} from '../../src/dominio/tarifa.js';
import { inicioDelRecorrido, TransicionInvalida } from '../../src/dominio/viaje.js';
import { dependenciasDePrueba } from '../ayudantes/dependencias.js';
import { DESTINO_DE_PRUEBA, ORIGEN_DE_PRUEBA } from '../ayudantes/viajes.js';

// La tarifa final y los pasos del chofer hasta finalizar el viaje (#27).

// Los mismos números redondos que tests/dominio/tarifa.test.ts:
// base $10, $5 por km, $1 por minuto, mínimo $15 y máximo 50 km.
const PARAMETROS: ParametrosTarifa = {
  baseCentavos: 1000,
  porKmCentavos: 500,
  porMinutoCentavos: 100,
  minimaCentavos: 1500,
  distanciaMaximaMetros: 50_000,
};

describe('calcularTarifaFinal', () => {
  it('usa la misma cuenta que la estimación (invariante 7)', () => {
    const recorrido = { metros: 10_000, segundos: 1200 };

    expect(calcularTarifaFinal(recorrido, PARAMETROS)).toEqual({
      ...recorrido,
      tarifaCentavos: calcularTarifa(recorrido, PARAMETROS),
    });
  });

  it('un viaje que ya se hizo se cobra aunque supere la distancia máxima', () => {
    // 60 km y 1 h: 1000 + 60 x 500 + 60 x 100 = 37000
    expect(calcularTarifaFinal({ metros: 60_000, segundos: 3600 }, PARAMETROS).tarifaCentavos).toBe(37_000);
  });

  it('si el chofer no se movió, cobra la mínima', () => {
    expect(calcularTarifaFinal({ metros: 0, segundos: 0 }, PARAMETROS).tarifaCentavos).toBe(1500);
  });
});

describe('explicarDiferencia', () => {
  const ESTIMADA: Estimacion = { metros: 10_000, segundos: 1200, tarifaCentavos: 8000 };

  it('si costó lo mismo, lo dice', () => {
    expect(explicarDiferencia(ESTIMADA, ESTIMADA)).toEqual({
      centavos: 0,
      metros: 0,
      segundos: 0,
      explicacion: 'Costó lo mismo que la estimación.',
    });
  });

  it('más largo y más lento: costó más, y dice por qué', () => {
    // 12 km y 25 min: 1000 + 6000 + 2500 = 9500, $15 más.
    const final = calcularTarifaFinal({ metros: 12_000, segundos: 1500 }, PARAMETROS);

    expect(explicarDiferencia(ESTIMADA, final)).toEqual({
      centavos: 1500,
      metros: 2000,
      segundos: 300,
      explicacion: 'Costó $15,00 más que la estimación: el recorrido fue 2,0 km más largo y duró 5 min más.',
    });
  });

  it('más corto: costó menos', () => {
    // 8 km y 20 min: 1000 + 4000 + 2000 = 7000, $10 menos.
    const final = calcularTarifaFinal({ metros: 8000, segundos: 1200 }, PARAMETROS);

    expect(explicarDiferencia(ESTIMADA, final).explicacion).toBe(
      'Costó $10,00 menos que la estimación: el recorrido fue 2,0 km más corto.',
    );
  });

  it('no menciona diferencias que no se notan (menos de 100 m o de un minuto)', () => {
    // 10,05 km y 20 min 20 s: 1000 + 5025 + 2033 = 8058
    const final = calcularTarifaFinal({ metros: 10_050, segundos: 1220 }, PARAMETROS);

    expect(explicarDiferencia(ESTIMADA, final).explicacion).toBe('Costó $0,58 más que la estimación.');
  });
});

describe('pasos del chofer hasta finalizar', () => {
  // Un pasajero, un chofer listo y un viaje aceptado por ese chofer, todo en
  // memoria con el reloj fijo de los tests.
  async function preparar() {
    const deps = { ...dependenciasDePrueba(), parametrosTarifa: PARAMETROS };
    const pasajero = await deps.usuarios.crear({ email: 'p@yendo.test', nombre: 'P', passwordHash: 'h', rol: 'pasajero' });
    const registrar = async (n: number) => {
      const { usuario } = await deps.choferes.registrar(
        { email: `c${n}@yendo.test`, nombre: `C${n}`, passwordHash: 'h', rol: 'chofer' },
        { patente: `AA00${n}BB`, marca: 'Fiat', modelo: 'Cronos', color: 'Gris' },
      );
      await deps.choferes.habilitar(usuario.id, deps.reloj.ahora());
      await deps.choferes.cambiarDisponibilidad(usuario.id, true);
      return usuario.id;
    };
    const choferId = await registrar(1);
    const otroChoferId = await registrar(2);
    const viaje = await deps.viajes.crear({
      pasajeroId: pasajero.id,
      origen: ORIGEN_DE_PRUEBA,
      destino: DESTINO_DE_PRUEBA,
      estimacion: { metros: 10_000, segundos: 1200, tarifaCentavos: 8000 },
      solicitadoEn: deps.reloj.ahora(),
    });
    await deps.viajes.aceptar(viaje.id, choferId, deps.reloj.ahora());
    return { deps, viajeId: viaje.id, choferId, otroChoferId };
  }

  it('en camino, en curso y finalizado, con la hora de cada paso en el historial', async () => {
    const { deps, viajeId, choferId } = await preparar();

    await avanzarViaje(deps, choferId, viajeId, 'chofer_en_camino');
    deps.reloj.adelantar(5 * 60_000);
    const enCurso = await avanzarViaje(deps, choferId, viajeId, 'en_curso');
    deps.reloj.adelantar(25 * 60_000);
    const finalizado = await finalizarViaje(deps, choferId, viajeId);

    expect(finalizado.historial.map((c) => c.hacia)).toEqual(['asignado', 'chofer_en_camino', 'en_curso', 'finalizado']);
    expect(inicioDelRecorrido(enCurso)).toEqual(enCurso.historial.at(-1)!.fecha);
  });

  it('el tiempo real va desde en_curso hasta finalizar, y la distancia sale de las ubicaciones', async () => {
    const { deps, viajeId, choferId } = await preparar();
    await avanzarViaje(deps, choferId, viajeId, 'chofer_en_camino');
    await avanzarViaje(deps, choferId, viajeId, 'en_curso');
    // Una ubicación al arrancar y otra a los 25 min, 0,1 grados de latitud
    // más al norte: unos 11,1 km.
    await deps.ubicaciones.registrar(choferId, ORIGEN_DE_PRUEBA, deps.reloj.ahora());
    deps.reloj.adelantar(25 * 60_000);
    await deps.ubicaciones.registrar(
      choferId,
      { lat: ORIGEN_DE_PRUEBA.lat + 0.1, lng: ORIGEN_DE_PRUEBA.lng },
      deps.reloj.ahora(),
    );

    const finalizado = await finalizarViaje(deps, choferId, viajeId);

    expect(finalizado.tarifaFinal?.segundos).toBe(1500);
    expect(finalizado.tarifaFinal?.metros).toBeGreaterThan(11_100);
    expect(finalizado.tarifaFinal?.metros).toBeLessThan(11_150);
    expect(finalizado.tarifaFinal?.tarifaCentavos).toBe(calcularTarifa(finalizado.tarifaFinal!, PARAMETROS));
  });

  it('si el chofer no mandó ubicaciones, usa la distancia estimada', async () => {
    const { deps, viajeId, choferId } = await preparar();
    await avanzarViaje(deps, choferId, viajeId, 'chofer_en_camino');
    await avanzarViaje(deps, choferId, viajeId, 'en_curso');
    deps.reloj.adelantar(20 * 60_000);

    const finalizado = await finalizarViaje(deps, choferId, viajeId);

    // 10 km y 20 min: lo mismo que la estimación.
    expect(finalizado.tarifaFinal).toEqual({ metros: 10_000, segundos: 1200, tarifaCentavos: 8000 });
  });

  it('no se puede finalizar sin haber arrancado', async () => {
    const { deps, viajeId, choferId } = await preparar();
    await avanzarViaje(deps, choferId, viajeId, 'chofer_en_camino');

    await expect(finalizarViaje(deps, choferId, viajeId)).rejects.toBeInstanceOf(TransicionInvalida);
  });

  it('no se puede arrancar sin haber salido a buscar al pasajero', async () => {
    const { deps, viajeId, choferId } = await preparar();

    await expect(avanzarViaje(deps, choferId, viajeId, 'en_curso')).rejects.toBeInstanceOf(TransicionInvalida);
  });

  it('otro chofer no puede llevar el viaje: es como si no existiera', async () => {
    const { deps, viajeId, otroChoferId } = await preparar();

    await expect(avanzarViaje(deps, otroChoferId, viajeId, 'chofer_en_camino')).rejects.toBeInstanceOf(
      ViajeNoEncontrado,
    );
    await expect(finalizarViaje(deps, otroChoferId, viajeId)).rejects.toBeInstanceOf(ViajeNoEncontrado);
  });
});

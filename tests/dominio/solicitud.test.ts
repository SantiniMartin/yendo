import { describe, expect, it, vi } from 'vitest';
import { estimarViaje, solicitarViaje, type DependenciasViajes } from '../../src/dominio/operaciones-viaje.js';
import type { Distancias, Trayecto } from '../../src/dominio/puertos/distancias.js';
import { ViajeDemasiadoLargo, ViajeSinDistancia, type ParametrosTarifa } from '../../src/dominio/tarifa.js';
import { dependenciasDePrueba } from '../ayudantes/dependencias.js';
import { DESTINO_DE_PRUEBA, ORIGEN_DE_PRUEBA } from '../ayudantes/viajes.js';

// Pedir un viaje y estimarlo, con los repositorios en memoria y un recorrido
// fijo para que las cuentas sean exactas.

const PARAMETROS: ParametrosTarifa = {
  baseCentavos: 1000,
  porKmCentavos: 500,
  porMinutoCentavos: 100,
  minimaCentavos: 1500,
  distanciaMaximaMetros: 50_000,
};

function dependenciasConRecorrido(trayecto: Trayecto): DependenciasViajes {
  const distancias: Distancias = { entre: async () => trayecto };
  return { ...dependenciasDePrueba(), distancias, parametrosTarifa: PARAMETROS };
}

describe('solicitarViaje', () => {
  it('crea un viaje solicitado con la tarifa estimada por el servidor', async () => {
    const deps = dependenciasConRecorrido({ metros: 10_000, segundos: 1200 });

    const viaje = await solicitarViaje(deps, 'pasajero-1', ORIGEN_DE_PRUEBA, DESTINO_DE_PRUEBA);

    expect(viaje).toMatchObject({
      pasajeroId: 'pasajero-1',
      choferId: null,
      estado: 'solicitado',
      origen: ORIGEN_DE_PRUEBA,
      destino: DESTINO_DE_PRUEBA,
      estimacion: { metros: 10_000, segundos: 1200, tarifaCentavos: 8000 },
    });
    expect(await deps.viajes.buscarPorId(viaje.id)).toEqual(viaje);
  });

  it('un viaje del mismo punto al mismo punto se rechaza y no se crea nada', async () => {
    const deps = dependenciasConRecorrido({ metros: 0, segundos: 0 });
    const crear = vi.spyOn(deps.viajes, 'crear');

    await expect(solicitarViaje(deps, 'pasajero-1', ORIGEN_DE_PRUEBA, ORIGEN_DE_PRUEBA)).rejects.toThrow(
      ViajeSinDistancia,
    );
    expect(crear).not.toHaveBeenCalled();
  });

  it('un viaje que supera la distancia máxima se rechaza y no se crea nada', async () => {
    const deps = dependenciasConRecorrido({ metros: 50_001, segundos: 4000 });
    const crear = vi.spyOn(deps.viajes, 'crear');

    await expect(solicitarViaje(deps, 'pasajero-1', ORIGEN_DE_PRUEBA, DESTINO_DE_PRUEBA)).rejects.toThrow(
      ViajeDemasiadoLargo,
    );
    expect(crear).not.toHaveBeenCalled();
  });
});

describe('estimarViaje', () => {
  it('da la misma estimación que queda guardada al pedir el viaje', async () => {
    const deps = dependenciasConRecorrido({ metros: 10_000, segundos: 1200 });

    const estimacion = await estimarViaje(deps, ORIGEN_DE_PRUEBA, DESTINO_DE_PRUEBA);
    const viaje = await solicitarViaje(deps, 'pasajero-1', ORIGEN_DE_PRUEBA, DESTINO_DE_PRUEBA);

    expect(estimacion).toEqual(viaje.estimacion);
  });

  it('no crea ningún viaje', async () => {
    const deps = dependenciasConRecorrido({ metros: 10_000, segundos: 1200 });
    const crear = vi.spyOn(deps.viajes, 'crear');

    await estimarViaje(deps, ORIGEN_DE_PRUEBA, DESTINO_DE_PRUEBA);

    expect(crear).not.toHaveBeenCalled();
  });

  it('usa los parámetros de la configuración', async () => {
    const trayecto = { metros: 10_000, segundos: 1200 };
    const barato = dependenciasConRecorrido(trayecto);
    const caro = { ...dependenciasConRecorrido(trayecto), parametrosTarifa: { ...PARAMETROS, porKmCentavos: 1000 } };

    const tarifaBarata = (await estimarViaje(barato, ORIGEN_DE_PRUEBA, DESTINO_DE_PRUEBA)).tarifaCentavos;
    const tarifaCara = (await estimarViaje(caro, ORIGEN_DE_PRUEBA, DESTINO_DE_PRUEBA)).tarifaCentavos;

    expect(tarifaCara).toBe(tarifaBarata + 5000);
  });
});

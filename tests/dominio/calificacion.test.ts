import { describe, expect, it } from 'vitest';
import {
  FueraDeVentana,
  prepararCalificacion,
  PuntajeInvalido,
  ViajeNoCalificable,
} from '../../src/dominio/calificacion.js';
import { ViajeNoEncontrado } from '../../src/dominio/puertos/viajes.js';
import {
  asignarChofer,
  cambiarEstado,
  crearViaje,
  finalizarConTarifa,
  type EstadoViaje,
  type Viaje,
} from '../../src/dominio/viaje.js';
import { ESTIMACION_DE_PRUEBA } from '../ayudantes/viajes.js';

// Las reglas de la calificación mutua (variante F, #25), sin base ni HTTP.

const FIN = new Date('2026-11-29T15:00:00Z');
const horasDespues = (horas: number) => new Date(FIN.getTime() + horas * 3_600_000);
const VENTANA = 24;

function viajeFinalizado(): Viaje {
  const solicitado = crearViaje({
    id: 'v1',
    pasajeroId: 'p1',
    origen: { lat: -34.6037, lng: -58.3816 },
    destino: { lat: -34.5986, lng: -58.4202 },
    estimacion: ESTIMACION_DE_PRUEBA,
  });
  const asignado = asignarChofer(
    solicitado,
    { id: 'c1', habilitado: true, disponible: true, tieneViajeActivo: false },
    FIN,
  );
  const enCamino = cambiarEstado(asignado, { hacia: 'chofer_en_camino', actor: 'chofer', fecha: FIN });
  const enCurso = cambiarEstado(enCamino, { hacia: 'en_curso', actor: 'chofer', fecha: FIN });
  return finalizarConTarifa(enCurso, ESTIMACION_DE_PRUEBA, FIN);
}

describe('prepararCalificacion', () => {
  it('el pasajero califica al chofer', () => {
    expect(prepararCalificacion(viajeFinalizado(), 'p1', 5, FIN, VENTANA)).toEqual({
      viajeId: 'v1',
      parte: 'pasajero',
      calificadorId: 'p1',
      calificadoId: 'c1',
      puntaje: 5,
      creadaEn: FIN,
    });
  });

  it('el chofer califica al pasajero', () => {
    expect(prepararCalificacion(viajeFinalizado(), 'c1', 3, FIN, VENTANA)).toMatchObject({
      parte: 'chofer',
      calificadorId: 'c1',
      calificadoId: 'p1',
    });
  });

  it('alguien que no viajó no lo puede calificar: es como si el viaje no existiera', () => {
    expect(() => prepararCalificacion(viajeFinalizado(), 'otro', 5, FIN, VENTANA)).toThrow(ViajeNoEncontrado);
  });

  it.each<EstadoViaje>(['asignado', 'en_curso', 'cancelado_por_pasajero'])(
    'un viaje en %s no se hizo (o todavía no terminó): no se califica',
    (estado) => {
      const viaje = { ...viajeFinalizado(), estado };

      expect(() => prepararCalificacion(viaje, 'p1', 5, FIN, VENTANA)).toThrow(ViajeNoCalificable);
    },
  );

  describe('ventana de tiempo', () => {
    it('justo al cierre de la ventana todavía se puede', () => {
      expect(prepararCalificacion(viajeFinalizado(), 'p1', 5, horasDespues(24), VENTANA).puntaje).toBe(5);
    });

    it('un momento después, ya no', () => {
      const tarde = new Date(horasDespues(24).getTime() + 1);

      expect(() => prepararCalificacion(viajeFinalizado(), 'p1', 5, tarde, VENTANA)).toThrow(FueraDeVentana);
    });

    it('la ventana es configurable', () => {
      expect(() => prepararCalificacion(viajeFinalizado(), 'p1', 5, horasDespues(3), 2)).toThrow(FueraDeVentana);
      expect(prepararCalificacion(viajeFinalizado(), 'p1', 5, horasDespues(3), 4).puntaje).toBe(5);
    });
  });

  it.each([0, 6, 4.5, -1, Number.NaN])('rechaza el puntaje %s: tiene que ser un entero de 1 a 5', (puntaje) => {
    expect(() => prepararCalificacion(viajeFinalizado(), 'p1', puntaje, FIN, VENTANA)).toThrow(PuntajeInvalido);
  });
});

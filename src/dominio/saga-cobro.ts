// La saga del cierre del viaje (#27, ADR-010). Cerrar un viaje son varios
// pasos que tocan sistemas distintos (nuestra base y el proveedor de pagos),
// y no se pueden meter todos en una sola transacción:
//
//   1. Finalizar el viaje          (nuestra base: ViajeRepositorio.finalizar)
//   2. Cobrarle al pasajero        (el proveedor de pagos, afuera)
//   3. Liquidarle al chofer        (nuestra base)
//   4. Avisarles                   (notificaciones)
//
// Cada paso es una transacción local que, al terminar, deja un evento en la
// outbox; el evento dispara el paso siguiente (coreografía: no hay un
// "director", cada consumidor sabe qué hacer cuando le llega su evento).
//
//   ViajeFinalizado ──► cobrarAlFinalizar ──► CobroAprobado ──► liquidarAlChofer
//                                        └──► CobroRechazado ──► (compensación)
//
// La compensación. El viaje ya se hizo: no se puede "desfinalizar". Si el
// cobro se rechaza, se compensa así:
//   - No se liquida al chofer (liquidarAlChofer solo escucha CobroAprobado).
//   - Se le avisa al pasajero (suscriptores.ts, 'pago-rechazado').
//   - El pasajero no puede pedir otro viaje hasta pagar este (PagoPendiente).
//   - Cuando paga (pagarViaje), se emite CobroAprobado y la saga sigue igual
//     que si se hubiera aprobado la primera vez.
//
// Cada paso tiene que poder ejecutarse dos veces sin efecto doble: la outbox
// entrega "al menos una vez" y reintenta si un paso falla.

import { calcularLiquidacion, claveDeCobro, CobroNoRechazado } from './cobro.js';
import type { CobroRepositorio } from './puertos/cobros.js';
import type { Manejador } from './puertos/eventos.js';
import type { Pagos } from './puertos/pagos.js';
import type { Reloj } from './puertos/reloj.js';
import { ViajeNoEncontrado, type ViajeRepositorio } from './puertos/viajes.js';

export interface DependenciasCobro {
  pagos: Pagos;
  cobros: CobroRepositorio;
  reloj: Reloj;
}

// Paso 2: cobrar. Se suscribe a ViajeFinalizado.
//
// Tres casos:
// - Ya hay un cobro para el viaje (el evento llegó dos veces): no hace nada.
// - El proveedor contesta (aprobado o rechazado): se guarda el resultado con
//   su evento, y ese evento dispara el paso siguiente.
// - El proveedor no contesta (lanza): el error sigue de largo, el evento queda
//   pendiente en la outbox y se reintenta. El reintento usa la MISMA clave, así
//   que si el proveedor había cobrado, no cobra de nuevo: devuelve el mismo
//   resultado.
export function cobrarAlFinalizar(deps: DependenciasCobro): Manejador {
  return async (evento) => {
    if (evento.tipo !== 'ViajeFinalizado') return;
    const { viajeId, pasajeroId, choferId, tarifaFinalCentavos } = evento.datos;
    if (await deps.cobros.buscarPorViaje(viajeId)) return;

    const intentos = 1;
    const resultado = await deps.pagos.cobrar({
      viajeId,
      pasajeroId,
      montoCentavos: tarifaFinalCentavos,
      clave: claveDeCobro(viajeId, intentos),
    });

    // Si otra instancia lo registró mientras tanto, registrar() devuelve false
    // y no pasa nada: el proveedor le dio a las dos el mismo resultado.
    await deps.cobros.registrar({
      viajeId,
      pasajeroId,
      choferId,
      montoCentavos: tarifaFinalCentavos,
      estado: resultado.aprobado ? 'aprobado' : 'rechazado',
      operacionId: resultado.aprobado ? resultado.operacionId : null,
      motivo: resultado.aprobado ? null : resultado.motivo,
      intentos,
      registradoEn: deps.reloj.ahora(),
    });
  };
}

// Paso 3: liquidar al chofer. Se suscribe a CobroAprobado (que sale del cobro
// automático o del pago del pasajero después de un rechazo).
export function liquidarAlChofer(deps: { cobros: CobroRepositorio; reloj: Reloj }): Manejador {
  return async (evento) => {
    if (evento.tipo !== 'CobroAprobado') return;
    await deps.cobros.liquidar(calcularLiquidacion(evento.datos, deps.reloj.ahora()));
  };
}

// La salida de la compensación: el pasajero paga un viaje cuyo cobro se
// rechazó. Es un intento nuevo, con una clave nueva.
export async function pagarViaje(
  deps: DependenciasCobro & { viajes: ViajeRepositorio },
  pasajeroId: string,
  viajeId: string,
): Promise<{ estado: 'aprobado' | 'rechazado'; motivo: string | null }> {
  const viaje = await deps.viajes.buscarPorId(viajeId);
  if (!viaje || viaje.pasajeroId !== pasajeroId) throw new ViajeNoEncontrado(viajeId);

  const cobro = await deps.cobros.buscarPorViaje(viajeId);
  if (!cobro || cobro.estado !== 'rechazado') throw new CobroNoRechazado(viajeId);

  const intentos = cobro.intentos + 1;
  const resultado = await deps.pagos.cobrar({
    viajeId,
    pasajeroId,
    montoCentavos: cobro.montoCentavos,
    clave: claveDeCobro(viajeId, intentos),
  });
  if (!resultado.aprobado) return { estado: 'rechazado', motivo: resultado.motivo };

  // Si dos pagos llegan a la vez, los dos usan la misma clave (mismo número de
  // intento): el proveedor cobra una vez, y solo uno de los dos cambia el
  // estado y emite el evento.
  await deps.cobros.aprobarReintento(viajeId, resultado.operacionId, intentos, deps.reloj.ahora());
  return { estado: 'aprobado', motivo: null };
}

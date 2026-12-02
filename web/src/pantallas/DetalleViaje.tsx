import { useEffect, useState } from 'react';
import { ErrorApi, nuevaClave, pedir, pesos, type Sesion } from '../api';
import { seguirViaje } from '../seguimiento';
import { esFinal, NOMBRE_ESTADO, nombreLugar, type Punto, type Viaje } from '../tipos';

// Un viaje: su estado en vivo (si todavía no terminó), la ubicación del
// chofer, la tarifa final con la diferencia explicada, el cobro, y las
// acciones que correspondan (cancelar, calificar, pagar). La usan el pasajero
// y el chofer.
export function DetalleViaje({
  viajeId,
  sesion,
  acciones,
}: {
  viajeId: string;
  sesion: Sesion;
  // Los botones del chofer (en camino, iniciar, finalizar), si los hay.
  acciones?: (viaje: Viaje, recargar: () => void) => React.ReactNode;
}) {
  const [viaje, setViaje] = useState<Viaje | null>(null);
  const [ubicacion, setUbicacion] = useState<Punto | null>(null);
  const [enVivo, setEnVivo] = useState(false);
  const [mensaje, setMensaje] = useState<string | null>(null);

  async function recargar() {
    try {
      setViaje(await pedir<Viaje>(`/viajes/${viajeId}`));
    } catch (e) {
      setMensaje(e instanceof ErrorApi ? e.message : 'No se pudo cargar el viaje');
    }
  }

  // El seguimiento en tiempo real: cada mensaje actualiza la pantalla.
  useEffect(() => {
    setEnVivo(true);
    const seguimiento = seguirViaje(
      viajeId,
      sesion,
      (m) => {
        if (m.evento === 'viaje') setViaje((anterior) => ({ ...anterior, ...(m.datos as unknown as Viaje) }));
        if (m.evento === 'estado') {
          setViaje((anterior) => (anterior ? { ...anterior, estado: String(m.datos.estado) } : anterior));
          // El viaje completo (tarifa final, cobro) se pide de nuevo al cambiar.
          void recargar();
        }
        if (m.evento === 'ubicacion') setUbicacion({ lat: Number(m.datos.lat), lng: Number(m.datos.lng) });
      },
      () => {
        setEnVivo(false);
        // El cobro sale unos instantes después de finalizar (la saga, #27).
        setTimeout(() => void recargar(), 1500);
      },
    );
    void recargar();
    return () => seguimiento.detener();
  }, [viajeId]);

  if (!viaje) return <div className="tarjeta text-slate-500">Cargando viaje…</div>;
  const soyPasajero = sesion.usuario.id === viaje.pasajeroId;

  return (
    <div className="tarjeta space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <p className="text-sm text-slate-500">
            {nombreLugar(viaje.origen)} → {nombreLugar(viaje.destino)}
          </p>
          <p className="text-lg font-semibold">{NOMBRE_ESTADO[viaje.estado] ?? viaje.estado}</p>
        </div>
        {enVivo && !esFinal(viaje.estado) && (
          <span className="flex items-center gap-2 text-xs text-emerald-700">
            <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-500" /> En vivo
          </span>
        )}
      </div>

      <Progreso estado={viaje.estado} />

      {ubicacion && !esFinal(viaje.estado) && (
        <p className="text-sm text-slate-600">
          El chofer está en {ubicacion.lat.toFixed(4)}, {ubicacion.lng.toFixed(4)}
        </p>
      )}

      <div className="grid grid-cols-2 gap-3 text-sm">
        <div className="rounded-lg bg-slate-50 p-3">
          <p className="text-slate-500">Estimado</p>
          <p className="font-semibold">{pesos(viaje.estimacion.tarifaCentavos)}</p>
          <p className="text-xs text-slate-500">{(viaje.estimacion.distanciaMetros / 1000).toFixed(1)} km</p>
        </div>
        {viaje.tarifaFinal && (
          <div className="rounded-lg bg-emerald-50 p-3">
            <p className="text-emerald-700">Final</p>
            <p className="font-semibold">{pesos(viaje.tarifaFinal.tarifaCentavos)}</p>
            <p className="text-xs text-slate-500">{(viaje.tarifaFinal.distanciaMetros / 1000).toFixed(1)} km</p>
          </div>
        )}
      </div>
      {viaje.tarifaFinal && <p className="text-sm text-slate-600">{viaje.tarifaFinal.diferencia.explicacion}</p>}

      {viaje.cobro && (
        <p className={`text-sm font-medium ${viaje.cobro.estado === 'aprobado' ? 'text-emerald-700' : 'text-red-600'}`}>
          {viaje.cobro.estado === 'aprobado' ? 'Pago aprobado' : 'El pago fue rechazado'} ·{' '}
          {pesos(viaje.cobro.montoCentavos)}
        </p>
      )}

      {mensaje && <p className="text-sm text-red-600">{mensaje}</p>}

      <div className="flex flex-wrap gap-2">
        {soyPasajero && ['solicitado', 'asignado', 'chofer_en_camino'].includes(viaje.estado) && (
          <Cancelar viajeId={viaje.id} alTerminar={recargar} />
        )}
        {soyPasajero && viaje.cobro?.estado === 'rechazado' && (
          <Pagar viajeId={viaje.id} alTerminar={recargar} alError={setMensaje} />
        )}
        {acciones?.(viaje, () => void recargar())}
      </div>

      {viaje.estado === 'finalizado' && <Calificar viajeId={viaje.id} />}
    </div>
  );
}

const PASOS = ['solicitado', 'asignado', 'chofer_en_camino', 'en_curso', 'finalizado'];

function Progreso({ estado }: { estado: string }) {
  if (estado.startsWith('cancelado') || estado === 'sin_choferes_disponibles') return null;
  const actual = PASOS.indexOf(estado);
  return (
    <div className="flex gap-1">
      {PASOS.map((paso, i) => (
        <div key={paso} className={`h-1.5 flex-1 rounded ${i <= actual ? 'bg-emerald-500' : 'bg-slate-200'}`} />
      ))}
    </div>
  );
}

function Cancelar({ viajeId, alTerminar }: { viajeId: string; alTerminar: () => void }) {
  const [abierto, setAbierto] = useState(false);
  const [motivo, setMotivo] = useState('');
  if (!abierto) {
    return (
      <button className="boton-secundario" onClick={() => setAbierto(true)}>
        Cancelar viaje
      </button>
    );
  }
  return (
    <form
      className="flex w-full gap-2"
      onSubmit={async (e) => {
        e.preventDefault();
        await pedir(`/viajes/${viajeId}/cancelar`, { metodo: 'POST', cuerpo: { motivo } }).catch(() => {});
        alTerminar();
      }}
    >
      <input className="campo" placeholder="¿Por qué?" value={motivo} onChange={(e) => setMotivo(e.target.value)} />
      <button className="boton" disabled={motivo.trim() === ''}>
        Confirmar
      </button>
    </form>
  );
}

function Pagar({
  viajeId,
  alTerminar,
  alError,
}: {
  viajeId: string;
  alTerminar: () => void;
  alError: (mensaje: string) => void;
}) {
  const [pagando, setPagando] = useState(false);
  return (
    <button
      className="boton"
      disabled={pagando}
      onClick={async () => {
        setPagando(true);
        try {
          // Una clave por intento de pago: si se corta y se reintenta, no se cobra dos veces.
          const resultado = await pedir<{ estado: string; motivo: string | null }>(`/viajes/${viajeId}/pagar`, {
            metodo: 'POST',
            clave: nuevaClave(),
          });
          if (resultado.estado === 'rechazado') alError(`Se rechazó de nuevo: ${resultado.motivo}`);
          alTerminar();
        } catch (e) {
          alError(e instanceof ErrorApi ? e.message : 'No se pudo pagar');
        } finally {
          setPagando(false);
        }
      }}
    >
      Pagar ahora
    </button>
  );
}

// Variante F: de 1 a 5 estrellas, una vez. El doble click lo frena el servidor.
function Calificar({ viajeId }: { viajeId: string }) {
  const [resultado, setResultado] = useState<string | null>(null);
  const [clave] = useState(nuevaClave);

  async function calificar(puntaje: number) {
    try {
      await pedir(`/viajes/${viajeId}/calificacion`, { metodo: 'POST', cuerpo: { puntaje }, clave });
      setResultado(`¡Gracias! Calificaste con ${puntaje} estrella${puntaje === 1 ? '' : 's'}.`);
    } catch (e) {
      setResultado(e instanceof ErrorApi ? e.message : 'No se pudo calificar');
    }
  }

  if (resultado) return <p className="text-sm text-slate-600">{resultado}</p>;
  return (
    <div className="space-y-1">
      <p className="text-sm text-slate-600">¿Cómo estuvo el viaje?</p>
      <div className="flex gap-1">
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            key={n}
            className="text-2xl text-amber-400 hover:scale-110"
            // El texto del botón es solo "★": esto dice cuántas son (lectores de pantalla y e2e).
            aria-label={`${n} estrella${n === 1 ? '' : 's'}`}
            onClick={() => calificar(n)}
          >
            ★
          </button>
        ))}
      </div>
    </div>
  );
}

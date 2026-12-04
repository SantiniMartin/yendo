import { useEffect, useState } from 'react';
import { ErrorApi, nuevaClave, pedir, pesos, type Sesion } from '../api';
import { seguirViaje } from '../seguimiento';
import { esFinal, NOMBRE_ESTADO, nombreLugar, type Punto, type Viaje } from '../tipos';
import { IconoAlerta, IconoCheck, IconoEstrella, IconoUbicacion } from './Iconos';
import { MiniMapa } from './MiniMapa';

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
  const terminado = esFinal(viaje.estado);
  // El auto se dibuja donde está el chofer; al llegar, en el destino.
  const auto = viaje.estado === 'finalizado' ? viaje.destino : terminado ? null : ubicacion;

  return (
    <div className="tarjeta space-y-4 overflow-hidden p-0">
      <div className="relative">
        <MiniMapa origen={viaje.origen} destino={viaje.destino} auto={auto} />
        {enVivo && !terminado && (
          <span className="absolute right-3 top-3 flex items-center gap-1.5 rounded-full bg-white/90 px-2.5 py-1 text-xs font-semibold text-tinta-900 shadow">
            <span className="h-2 w-2 animate-pulse rounded-full bg-red-500" /> En vivo
          </span>
        )}
      </div>

      <div className="space-y-4 px-4 pb-4">
        <div>
          <p className="text-xl font-bold">{NOMBRE_ESTADO[viaje.estado] ?? viaje.estado}</p>
          <p className="text-sm text-slate-500">{DESCRIPCION_ESTADO[viaje.estado] ?? ''}</p>
        </div>

        <Progreso estado={viaje.estado} />

        <Recorrido origen={nombreLugar(viaje.origen)} destino={nombreLugar(viaje.destino)} />

        {ubicacion && !terminado && (
          <p className="etiqueta">
            <IconoUbicacion className="h-3.5 w-3.5" /> Chofer en {ubicacion.lat.toFixed(4)}, {ubicacion.lng.toFixed(4)}
          </p>
        )}

        <div className="grid grid-cols-2 gap-3 text-sm">
          <div className="rounded-xl bg-slate-50 p-3">
            <p className="text-slate-500">Estimado</p>
            <p className="text-lg font-bold">{pesos(viaje.estimacion.tarifaCentavos)}</p>
            <p className="text-xs text-slate-500">{(viaje.estimacion.distanciaMetros / 1000).toFixed(1)} km</p>
          </div>
          {viaje.tarifaFinal && (
            <div className="rounded-xl bg-marca-50 p-3 ring-1 ring-marca-400">
              <p className="text-tinta-800">Final</p>
              <p className="text-lg font-bold">{pesos(viaje.tarifaFinal.tarifaCentavos)}</p>
              <p className="text-xs text-slate-500">{(viaje.tarifaFinal.distanciaMetros / 1000).toFixed(1)} km</p>
            </div>
          )}
        </div>
        {viaje.tarifaFinal && <p className="text-sm text-slate-600">{viaje.tarifaFinal.diferencia.explicacion}</p>}

        {viaje.cobro?.estado === 'aprobado' && (
          <p className="flex items-center gap-2 rounded-xl bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-700">
            <IconoCheck className="h-5 w-5" /> Pago aprobado · {pesos(viaje.cobro.montoCentavos)}
          </p>
        )}
        {viaje.cobro?.estado === 'rechazado' && (
          <div className="space-y-2 rounded-xl bg-red-50 p-3">
            <p className="flex items-center gap-2 text-sm font-semibold text-red-700">
              <IconoAlerta className="h-5 w-5" /> El pago fue rechazado · {pesos(viaje.cobro.montoCentavos)}
            </p>
            {soyPasajero && (
              <>
                <p className="text-xs text-red-700">Hasta que lo pagues no vas a poder pedir otro viaje.</p>
                <Pagar viajeId={viaje.id} monto={viaje.cobro.montoCentavos} alTerminar={recargar} alError={setMensaje} />
              </>
            )}
          </div>
        )}

        {mensaje && <p className="text-sm text-red-600">{mensaje}</p>}

        <div className="flex flex-wrap items-center gap-2">
          {soyPasajero && ['solicitado', 'asignado', 'chofer_en_camino'].includes(viaje.estado) && (
            <Cancelar viajeId={viaje.id} alTerminar={recargar} />
          )}
          {acciones?.(viaje, () => void recargar())}
        </div>

        {/* Califican solo el pasajero y el chofer del viaje, no el personal. */}
        {viaje.estado === 'finalizado' && (soyPasajero || sesion.usuario.id === viaje.choferId) && (
          <Calificar viajeId={viaje.id} />
        )}
      </div>
    </div>
  );
}

const DESCRIPCION_ESTADO: Record<string, string> = {
  solicitado: 'Estamos buscando un chofer cerca tuyo',
  asignado: 'Un chofer aceptó el viaje',
  chofer_en_camino: 'El chofer está yendo al punto de partida',
  en_curso: 'Van camino al destino',
  finalizado: 'Llegaron a destino',
  cancelado_por_pasajero: 'El pasajero canceló el viaje',
  cancelado_por_chofer: 'El viaje se canceló',
  sin_choferes_disponibles: 'No encontramos chofer. Probá de nuevo en unos minutos',
};

// Origen y destino uno arriba del otro, unidos por una línea, como en las apps de viajes.
export function Recorrido({ origen, destino }: { origen: string; destino: string }) {
  return (
    <div className="flex gap-3">
      <div className="flex flex-col items-center pt-1.5">
        <span className="h-2.5 w-2.5 rounded-full bg-marca-500 ring-2 ring-tinta-900" />
        <span className="my-1 w-px flex-1 bg-slate-300" />
        <span className="h-2.5 w-2.5 rounded-sm bg-tinta-900" />
      </div>
      <div className="space-y-3 text-sm">
        <p>
          <span className="block text-xs text-slate-500">Desde</span>
          <span className="font-medium">{origen}</span>
        </p>
        <p>
          <span className="block text-xs text-slate-500">Hasta</span>
          <span className="font-medium">{destino}</span>
        </p>
      </div>
    </div>
  );
}

const PASOS = ['solicitado', 'asignado', 'chofer_en_camino', 'en_curso', 'finalizado'];
const NOMBRE_PASO = ['Pedido', 'Asignado', 'En camino', 'En viaje', 'Llegada'];

function Progreso({ estado }: { estado: string }) {
  if (estado.startsWith('cancelado') || estado === 'sin_choferes_disponibles') return null;
  const actual = PASOS.indexOf(estado);
  return (
    <div className="grid grid-cols-5 gap-1">
      {PASOS.map((paso, i) => (
        <div key={paso} className="space-y-1">
          <div className={`h-1.5 rounded-full transition-colors ${i <= actual ? 'bg-marca-500' : 'bg-slate-200'}`} />
          <p className={`text-[10px] ${i === actual ? 'font-semibold text-tinta-900' : 'text-slate-400'}`}>
            {NOMBRE_PASO[i]}
          </p>
        </div>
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

// También la usa la pantalla principal del pasajero, en el aviso de pago pendiente.
export function Pagar({
  viajeId,
  monto,
  alTerminar,
  alError,
}: {
  viajeId: string;
  monto: number;
  alTerminar: () => void;
  alError: (mensaje: string) => void;
}) {
  const [pagando, setPagando] = useState(false);
  return (
    <button
      className="boton-grande w-full bg-red-600 hover:bg-red-700"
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
      {pagando ? 'Pagando…' : `Pagar ${pesos(monto)}`}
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
            className="text-slate-300 transition hover:scale-110 hover:text-marca-500"
            aria-label={`${n} estrella${n === 1 ? '' : 's'}`}
            onClick={() => calificar(n)}
          >
            <IconoEstrella />
          </button>
        ))}
      </div>
    </div>
  );
}

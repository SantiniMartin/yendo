import { useEffect, useRef, useState } from 'react';
import { ErrorApi, nuevaClave, pedir, pesos, type Sesion } from '../api';
import { esFinal, NOMBRE_ESTADO, nombreLugar, type Punto, type Viaje } from '../tipos';
import { COMISION_PORCENTAJE } from './comision';
import { DetalleViaje, Recorrido } from './DetalleViaje';
import { IconoVolver } from './Iconos';

// El chofer: se pone disponible, ve los viajes que esperan chofer, acepta uno
// y lo lleva. Mientras está en un viaje, manda su ubicación cada 2 segundos.
//
// Cortes de red: si una ubicación no se puede mandar, se guarda en una cola y,
// cuando vuelve la conexión, se mandan todas juntas con su hora
// (POST /choferes/:id/ubicaciones). El interruptor "Simular sin señal" hace lo
// mismo a propósito, para mostrarlo en la demo.
export function Chofer({ sesion }: { sesion: Sesion }) {
  const choferId = sesion.usuario.id;
  const [disponible, setDisponible] = useState(false);
  const [solicitados, setSolicitados] = useState<Viaje[]>([]);
  const [actual, setActual] = useState<string | null>(null);
  const [historial, setHistorial] = useState<Viaje[]>([]);
  const [mensaje, setMensaje] = useState<string | null>(null);

  async function cargar(elegirEnCurso = false) {
    const chofer = await pedir<{ disponible: boolean }>(`/choferes/${choferId}`);
    setDisponible(chofer.disponible);
    const { viajes } = await pedir<{ viajes: Viaje[] }>('/viajes/mios');
    setHistorial(viajes);
    const enCurso = viajes.find((v) => !esFinal(v.estado));
    if (elegirEnCurso && enCurso) setActual(enCurso.id);
  }

  useEffect(() => {
    void cargar(true).catch(() => {});
  }, []);

  // Los viajes que esperan chofer, cada 5 segundos (hasta que existan las ofertas, #20).
  useEffect(() => {
    if (!disponible || actual) return;
    const buscar = () =>
      pedir<{ viajes: Viaje[] }>('/viajes/solicitados')
        .then((r) => setSolicitados(r.viajes))
        .catch(() => {});
    void buscar();
    const intervalo = setInterval(buscar, 5000);
    return () => clearInterval(intervalo);
  }, [disponible, actual]);

  async function cambiarDisponibilidad() {
    try {
      const chofer = await pedir<{ disponible: boolean }>(`/choferes/${choferId}/disponibilidad`, {
        metodo: 'PUT',
        cuerpo: { disponible: !disponible },
      });
      setDisponible(chofer.disponible);
    } catch (e) {
      setMensaje(e instanceof ErrorApi ? e.message : 'No se pudo cambiar');
    }
  }

  async function aceptar(viajeId: string) {
    setMensaje(null);
    try {
      await pedir(`/viajes/${viajeId}/aceptar`, { metodo: 'POST', clave: nuevaClave() });
      setActual(viajeId);
    } catch (e) {
      // 409: otro chofer lo tomó primero (la carrera del ADR-004).
      setMensaje(e instanceof ErrorApi ? e.message : 'No se pudo aceptar');
    }
  }

  // Lo que ganó hoy: el 80% de la tarifa final de cada viaje terminado (la
  // plataforma se queda con la comisión, ver src/dominio/cobro.ts).
  const hoy = new Date().toDateString();
  const deHoy = historial.filter(
    (v) => v.estado === 'finalizado' && new Date(v.historial[v.historial.length - 1]?.fecha ?? 0).toDateString() === hoy,
  );
  const ganadoHoy = deHoy.reduce(
    (suma, v) => suma + Math.round(((v.tarifaFinal?.tarifaCentavos ?? 0) * (100 - COMISION_PORCENTAJE)) / 100),
    0,
  );

  return (
    // El chofer maneja: pantalla oscura, letras grandes y botones grandes.
    <div className="space-y-5 text-white">
      <div className="flex items-center justify-between rounded-2xl bg-white/5 p-4 ring-1 ring-white/10">
        <div className="flex items-center gap-3">
          <span className={`h-3 w-3 rounded-full ${disponible ? 'animate-pulse bg-marca-500' : 'bg-slate-500'}`} />
          <div>
            <p className="text-lg font-bold">{disponible ? 'En línea' : 'Desconectado'}</p>
            <p className="text-sm text-slate-400">
              {disponible ? 'Te van a llegar los viajes cercanos.' : 'Conectate para recibir viajes.'}
            </p>
          </div>
        </div>
        <button
          className={
            disponible
              ? 'rounded-xl bg-white/10 px-4 py-2.5 font-semibold hover:bg-white/20'
              : 'rounded-xl bg-marca-500 px-4 py-2.5 font-semibold text-tinta-900 hover:bg-marca-400'
          }
          onClick={cambiarDisponibilidad}
        >
          {disponible ? 'Desconectarme' : 'Conectarme'}
        </button>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div className="rounded-2xl bg-marca-500 p-4 text-tinta-900">
          <p className="text-xs font-semibold uppercase tracking-wide">Ganaste hoy</p>
          <p className="text-2xl font-extrabold">{pesos(ganadoHoy)}</p>
        </div>
        <div className="rounded-2xl bg-white/5 p-4 ring-1 ring-white/10">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Viajes hoy</p>
          <p className="text-2xl font-extrabold">{deHoy.length}</p>
        </div>
      </div>

      {mensaje && <p className="rounded-xl bg-red-500/15 px-3 py-2 text-sm text-red-300">{mensaje}</p>}

      {actual ? (
        <div className="space-y-2 text-tinta-900">
          <DetalleViaje
            viajeId={actual}
            sesion={sesion}
            acciones={(viaje, recargar) => <Acciones viaje={viaje} choferId={choferId} alCambiar={recargar} />}
          />
          <button
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-white/10 px-4 py-2.5 font-medium text-white hover:bg-white/20"
            onClick={() => {
              setActual(null);
              void cargar().catch(() => {});
            }}
          >
            <IconoVolver className="h-4 w-4" /> Volver a los pedidos
          </button>
        </div>
      ) : (
        <>
          {disponible && (
            <section className="space-y-3">
              <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-400">Pedidos cerca tuyo</h2>
              {solicitados.length === 0 && (
                <div className="flex items-center gap-3 rounded-2xl bg-white/5 p-4 text-sm text-slate-400 ring-1 ring-white/10">
                  <span className="h-2 w-2 animate-ping rounded-full bg-marca-500" /> Buscando pedidos…
                </div>
              )}
              {solicitados.map((v) => (
                <div key={v.id} className="space-y-4 rounded-2xl bg-white p-4 text-tinta-900">
                  <div className="flex items-start justify-between gap-3">
                    <Recorrido origen={nombreLugar(v.origen)} destino={nombreLugar(v.destino)} />
                    <div className="text-right">
                      <p className="text-2xl font-extrabold">{pesos(v.estimacion.tarifaCentavos)}</p>
                      <p className="text-xs text-slate-500">
                        {(v.estimacion.distanciaMetros / 1000).toFixed(1)} km · {Math.round(v.estimacion.duracionSegundos / 60)} min
                      </p>
                    </div>
                  </div>
                  <button
                    className="w-full rounded-2xl bg-marca-500 px-4 py-3.5 text-base font-bold text-tinta-900 hover:bg-marca-400"
                    onClick={() => aceptar(v.id)}
                  >
                    Aceptar viaje
                  </button>
                </div>
              ))}
            </section>
          )}

          <section className="space-y-2">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-400">Tus últimos viajes</h2>
            {historial.length === 0 && <p className="text-sm text-slate-400">Todavía no hiciste ninguno.</p>}
            <div className="divide-y divide-white/10 overflow-hidden rounded-2xl bg-white/5 ring-1 ring-white/10">
              {historial.slice(0, 8).map((v) => (
                <button
                  key={v.id}
                  className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-white/5"
                  onClick={() => setActual(v.id)}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">
                      {nombreLugar(v.origen)} → {nombreLugar(v.destino)}
                    </span>
                    <span className="text-xs text-slate-400">{NOMBRE_ESTADO[v.estado] ?? v.estado}</span>
                  </span>
                  <span className="text-sm font-semibold">{pesos((v.tarifaFinal ?? v.estimacion).tarifaCentavos)}</span>
                </button>
              ))}
            </div>
          </section>
        </>
      )}
    </div>
  );
}

const SIGUIENTE: Record<string, { ruta: string; texto: string }> = {
  asignado: { ruta: 'en-camino', texto: 'Voy a buscarlo' },
  chofer_en_camino: { ruta: 'iniciar', texto: 'Subió el pasajero' },
  en_curso: { ruta: 'finalizar', texto: 'Finalizar viaje' },
};

function Acciones({ viaje, choferId, alCambiar }: { viaje: Viaje; choferId: string; alCambiar: () => void }) {
  const siguiente = SIGUIENTE[viaje.estado];
  const [sinSenal, setSinSenal] = useState(false);
  const [enCola, setEnCola] = useState(0);

  // Mientras el viaje está activo, el "GPS" avanza del origen al destino y
  // manda la posición cada 2 s.
  useRecorrido(viaje, choferId, sinSenal, setEnCola);

  if (!siguiente) return null;
  return (
    <>
      <button
        className="boton-grande w-full"
        onClick={async () => {
          await pedir(`/viajes/${viaje.id}/${siguiente.ruta}`, { metodo: 'POST', clave: nuevaClave() }).catch(() => {});
          alCambiar();
        }}
      >
        {siguiente.texto}
      </button>
      <label className="flex items-center gap-2 text-sm text-slate-600">
        <input type="checkbox" checked={sinSenal} onChange={(e) => setSinSenal(e.target.checked)} />
        Simular sin señal {enCola > 0 && `(${enCola} ubicaciones guardadas)`}
      </label>
    </>
  );
}

interface UbicacionGuardada extends Punto {
  tomadaEn: string;
}

function useRecorrido(
  viaje: Viaje,
  choferId: string,
  sinSenal: boolean,
  alCambiarCola: (cantidad: number) => void,
) {
  const paso = useRef(0);
  const cola = useRef<UbicacionGuardada[]>([]);
  const sinSenalRef = useRef(sinSenal);
  sinSenalRef.current = sinSenal;
  const activo = ['asignado', 'chofer_en_camino', 'en_curso'].includes(viaje.estado);

  useEffect(() => {
    if (!activo) return;
    const PASOS = 30;
    const intervalo = setInterval(async () => {
      // Del origen al destino en 30 pasos (un minuto).
      const t = Math.min(paso.current / PASOS, 1);
      paso.current++;
      const punto = {
        lat: viaje.origen.lat + (viaje.destino.lat - viaje.origen.lat) * t,
        lng: viaje.origen.lng + (viaje.destino.lng - viaje.origen.lng) * t,
      };
      const ubicacion = { ...punto, tomadaEn: new Date().toISOString() };

      if (sinSenalRef.current) {
        cola.current.push(ubicacion);
        alCambiarCola(cola.current.length);
        return;
      }
      try {
        if (cola.current.length > 0) {
          // Volvió la señal: todo lo guardado junto, con su hora real.
          const lote = [...cola.current, ubicacion];
          await pedir(`/choferes/${choferId}/ubicaciones`, { metodo: 'POST', cuerpo: { ubicaciones: lote } });
          cola.current = [];
          alCambiarCola(0);
        } else {
          await pedir(`/choferes/${choferId}/ubicacion`, { metodo: 'PUT', cuerpo: punto });
        }
      } catch {
        // No se pudo mandar: queda en la cola para la próxima.
        cola.current.push(ubicacion);
        cola.current = cola.current.slice(-100);
        alCambiarCola(cola.current.length);
      }
    }, 2000);
    return () => clearInterval(intervalo);
  }, [activo, viaje.id]);
}

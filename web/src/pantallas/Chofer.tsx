import { useEffect, useRef, useState } from 'react';
import { ErrorApi, nuevaClave, pedir, pesos, type Sesion } from '../api';
import { esFinal, nombreLugar, type Punto, type Viaje } from '../tipos';
import { DetalleViaje } from './DetalleViaje';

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
  const [mensaje, setMensaje] = useState<string | null>(null);

  async function cargar() {
    const chofer = await pedir<{ disponible: boolean }>(`/choferes/${choferId}`);
    setDisponible(chofer.disponible);
    const { viajes } = await pedir<{ viajes: Viaje[] }>('/viajes/mios');
    const enCurso = viajes.find((v) => !esFinal(v.estado));
    if (enCurso) setActual(enCurso.id);
  }

  useEffect(() => {
    void cargar().catch(() => {});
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

  return (
    <div className="space-y-6">
      <div className="tarjeta flex items-center justify-between">
        <div>
          <p className="font-semibold">{disponible ? 'Estás disponible' : 'No estás disponible'}</p>
          <p className="text-sm text-slate-500">Para recibir viajes tenés que estar disponible.</p>
        </div>
        <button className={disponible ? 'boton-secundario' : 'boton'} onClick={cambiarDisponibilidad}>
          {disponible ? 'Dejar de trabajar' : 'Empezar a trabajar'}
        </button>
      </div>

      {mensaje && <p className="text-sm text-red-600">{mensaje}</p>}

      {actual ? (
        <div className="space-y-2">
          <DetalleViaje
            viajeId={actual}
            sesion={sesion}
            acciones={(viaje, recargar) => <Acciones viaje={viaje} choferId={choferId} alCambiar={recargar} />}
          />
          <button className="boton-secundario" onClick={() => setActual(null)}>
            Volver a la lista
          </button>
        </div>
      ) : (
        disponible && (
          <section className="space-y-2">
            <h2 className="font-semibold">Viajes que esperan chofer</h2>
            {solicitados.length === 0 && <p className="text-sm text-slate-500">Ninguno por ahora.</p>}
            {solicitados.map((v) => (
              <div key={v.id} className="tarjeta flex items-center justify-between">
                <span>
                  {nombreLugar(v.origen)} → {nombreLugar(v.destino)}
                  <span className="block text-xs text-slate-500">
                    {(v.estimacion.distanciaMetros / 1000).toFixed(1)} km · {pesos(v.estimacion.tarifaCentavos)}
                  </span>
                </span>
                <button className="boton" onClick={() => aceptar(v.id)}>
                  Aceptar
                </button>
              </div>
            ))}
          </section>
        )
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
        className="boton"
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

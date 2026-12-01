import { useEffect, useState } from 'react';
import { ErrorApi, nuevaClave, pedir, pesos, type Sesion } from '../api';
import { esFinal, LUGARES, NOMBRE_ESTADO, nombreLugar, type Estimacion, type Viaje } from '../tipos';
import { DetalleViaje } from './DetalleViaje';

// El pasajero: pide un viaje, lo sigue en vivo y ve su historial.
export function Pasajero({ sesion }: { sesion: Sesion }) {
  const [historial, setHistorial] = useState<Viaje[]>([]);
  const [elegido, setElegido] = useState<string | null>(null);

  async function cargarHistorial() {
    const { viajes } = await pedir<{ viajes: Viaje[] }>('/viajes/mios');
    setHistorial(viajes);
    // Si hay uno en curso, se muestra ese.
    const enCurso = viajes.find((v) => !esFinal(v.estado));
    if (enCurso) setElegido((actual) => actual ?? enCurso.id);
  }

  useEffect(() => {
    void cargarHistorial().catch(() => {});
  }, []);

  return (
    <div className="space-y-6">
      {elegido ? (
        <div className="space-y-2">
          <DetalleViaje viajeId={elegido} sesion={sesion} />
          <button
            className="boton-secundario"
            onClick={() => {
              setElegido(null);
              void cargarHistorial();
            }}
          >
            Volver
          </button>
        </div>
      ) : (
        <PedirViaje alPedir={(viaje) => setElegido(viaje.id)} />
      )}

      <section className="space-y-2">
        <h2 className="font-semibold">Mis viajes</h2>
        {historial.length === 0 && <p className="text-sm text-slate-500">Todavía no pediste ninguno.</p>}
        {historial.map((v) => (
          <button
            key={v.id}
            className="tarjeta flex w-full items-center justify-between text-left hover:border-emerald-300"
            onClick={() => setElegido(v.id)}
          >
            <span>
              {nombreLugar(v.origen)} → {nombreLugar(v.destino)}
              <span className="block text-xs text-slate-500">{NOMBRE_ESTADO[v.estado] ?? v.estado}</span>
            </span>
            <span className="font-medium">{pesos((v.tarifaFinal ?? v.estimacion).tarifaCentavos)}</span>
          </button>
        ))}
      </section>
    </div>
  );
}

function PedirViaje({ alPedir }: { alPedir: (viaje: Viaje) => void }) {
  const [origen, setOrigen] = useState(0);
  const [destino, setDestino] = useState(2);
  const [estimacion, setEstimacion] = useState<Estimacion | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pidiendo, setPidiendo] = useState(false);

  const cuerpo = () => ({ origen: LUGARES[origen]!.punto, destino: LUGARES[destino]!.punto });

  useEffect(() => {
    setEstimacion(null);
    setError(null);
    if (origen === destino) return;
    pedir<Estimacion>('/viajes/estimar', { metodo: 'POST', cuerpo: cuerpo() })
      .then(setEstimacion)
      .catch((e) => setError(e instanceof ErrorApi ? e.message : 'No se pudo estimar'));
  }, [origen, destino]);

  async function pedirViaje() {
    setPidiendo(true);
    setError(null);
    try {
      // Una clave por "quiero ESTE viaje": si se corta la conexión y se
      // reintenta, el servidor devuelve el mismo viaje en vez de crear otro.
      alPedir(await pedir<Viaje>('/viajes', { metodo: 'POST', cuerpo: cuerpo(), clave: nuevaClave() }));
    } catch (e) {
      setError(e instanceof ErrorApi ? e.message : 'No se pudo pedir el viaje. Revisá la conexión.');
    } finally {
      setPidiendo(false);
    }
  }

  const selector = (valor: number, cambiar: (n: number) => void, titulo: string) => (
    <label className="block space-y-1">
      <span className="text-sm text-slate-600">{titulo}</span>
      <select className="campo" value={valor} onChange={(e) => cambiar(Number(e.target.value))}>
        {LUGARES.map((lugar, i) => (
          <option key={lugar.nombre} value={i}>
            {lugar.nombre}
          </option>
        ))}
      </select>
    </label>
  );

  return (
    <div className="tarjeta space-y-4">
      <h2 className="text-lg font-semibold">¿A dónde vamos?</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        {selector(origen, setOrigen, 'Desde')}
        {selector(destino, setDestino, 'Hasta')}
      </div>
      {estimacion && (
        <p className="text-sm text-slate-600">
          {(estimacion.distanciaMetros / 1000).toFixed(1)} km · unos {Math.round(estimacion.duracionSegundos / 60)} min ·{' '}
          <span className="font-semibold text-slate-900">{pesos(estimacion.tarifaCentavos)}</span>
        </p>
      )}
      {error && <p className="text-sm text-red-600">{error}</p>}
      <button className="boton w-full" disabled={!estimacion || pidiendo} onClick={pedirViaje}>
        {pidiendo ? 'Pidiendo…' : 'Pedir viaje'}
      </button>
    </div>
  );
}

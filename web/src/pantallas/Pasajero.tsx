import { useEffect, useState } from 'react';
import { ErrorApi, nuevaClave, pedir, pesos, type Sesion } from '../api';
import { esFinal, LUGARES, NOMBRE_ESTADO, nombreLugar, type Estimacion, type Viaje } from '../tipos';
import { DetalleViaje, Pagar } from './DetalleViaje';
import { IconoAlerta, IconoAuto, IconoReloj, IconoRuta, IconoVolver } from './Iconos';

// El pasajero: pide un viaje, lo sigue en vivo y ve su historial.
export function Pasajero({ sesion }: { sesion: Sesion }) {
  const [historial, setHistorial] = useState<Viaje[]>([]);
  const [elegido, setElegido] = useState<string | null>(null);
  const [sinPagar, setSinPagar] = useState<Viaje | null>(null);

  async function cargarHistorial(elegirEnCurso = false) {
    const { viajes } = await pedir<{ viajes: Viaje[] }>('/viajes/mios');
    setHistorial(viajes);
    // Al entrar, si hay uno en curso, se muestra ese. Después no: si el
    // pasajero tocó "Volver", se queda en la lista.
    const enCurso = viajes.find((v) => !esFinal(v.estado));
    if (elegirEnCurso && enCurso) setElegido((actual) => actual ?? enCurso.id);
    await buscarPagoPendiente(viajes);
  }

  // La lista de viajes no trae el cobro (solo GET /viajes/:id lo trae), así
  // que se miran los últimos finalizados para encontrar uno rechazado. Con un
  // cobro rechazado el pasajero no puede pedir otro viaje (la saga, ADR-010),
  // así que hay que mostrarle cómo pagarlo apenas entra.
  async function buscarPagoPendiente(viajes: Viaje[]) {
    const finalizados = viajes.filter((v) => v.estado === 'finalizado').slice(0, 5);
    const completos = await Promise.all(finalizados.map((v) => pedir<Viaje>(`/viajes/${v.id}`).catch(() => null)));
    setSinPagar(completos.find((v) => v?.cobro?.estado === 'rechazado') ?? null);
  }

  useEffect(() => {
    void cargarHistorial(true).catch(() => {});
  }, []);

  return (
    <div className="space-y-5">
      {sinPagar && !elegido && (
        <AvisoPagoPendiente viaje={sinPagar} alPagar={() => void cargarHistorial().catch(() => {})} />
      )}

      {elegido ? (
        <div className="space-y-3">
          <DetalleViaje viajeId={elegido} sesion={sesion} />
          <button
            className="boton-secundario flex w-full items-center justify-center gap-2"
            onClick={() => {
              setElegido(null);
              void cargarHistorial().catch(() => {});
            }}
          >
            <IconoVolver className="h-4 w-4" /> Volver
          </button>
        </div>
      ) : (
        <PedirViaje
          alPedir={(viaje) => setElegido(viaje.id)}
          alPagoPendiente={() => void cargarHistorial().catch(() => {})}
        />
      )}

      <section className="space-y-2">
        <h2 className="px-1 text-sm font-semibold uppercase tracking-wide text-slate-500">Mis viajes</h2>
        {historial.length === 0 && <p className="px-1 text-sm text-slate-500">Todavía no pediste ninguno.</p>}
        <div className="tarjeta divide-y divide-slate-100 p-0">
          {historial.map((v) => (
            <button
              key={v.id}
              className="flex w-full items-center gap-3 px-4 py-3 text-left transition hover:bg-slate-50"
              onClick={() => setElegido(v.id)}
            >
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-marca-100 text-tinta-900">
                <IconoAuto className="h-5 w-5" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">
                  {nombreLugar(v.origen)} → {nombreLugar(v.destino)}
                </span>
                <span className={`block text-xs ${esFinal(v.estado) ? 'text-slate-500' : 'font-semibold text-tinta-800'}`}>
                  {NOMBRE_ESTADO[v.estado] ?? v.estado}
                </span>
              </span>
              <span className="text-sm font-semibold">{pesos((v.tarifaFinal ?? v.estimacion).tarifaCentavos)}</span>
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}

function AvisoPagoPendiente({ viaje, alPagar }: { viaje: Viaje; alPagar: () => void }) {
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="tarjeta space-y-3 bg-red-50 ring-red-200">
      <div>
        <p className="flex items-center gap-2 font-semibold text-red-700">
          <IconoAlerta className="h-5 w-5" /> Tenés un viaje sin pagar
        </p>
        <p className="text-sm text-red-700">
          {nombreLugar(viaje.origen)} → {nombreLugar(viaje.destino)}. El pago fue rechazado: pagalo para poder pedir otro
          viaje.
        </p>
      </div>
      {error && <p className="text-sm text-red-700">{error}</p>}
      <Pagar viajeId={viaje.id} monto={viaje.cobro!.montoCentavos} alTerminar={alPagar} alError={setError} />
    </div>
  );
}

function PedirViaje({ alPedir, alPagoPendiente }: { alPedir: (viaje: Viaje) => void; alPagoPendiente: () => void }) {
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
      if (e instanceof ErrorApi && e.codigo === 'pago_pendiente') {
        setError('Tenés un viaje sin pagar. Pagalo arriba para poder pedir otro.');
        alPagoPendiente();
      } else {
        setError(e instanceof ErrorApi ? e.message : 'No se pudo pedir el viaje. Revisá la conexión.');
      }
    } finally {
      setPidiendo(false);
    }
  }

  const selector = (valor: number, cambiar: (n: number) => void, titulo: string, marca: string) => (
    <label className="flex items-center gap-3 rounded-xl bg-slate-50 px-3 py-2 ring-1 ring-slate-200 focus-within:ring-marca-500">
      <span className={marca} />
      <span className="flex-1">
        <span className="block text-xs text-slate-500">{titulo}</span>
        <select
          className="w-full bg-transparent font-medium focus:outline-none"
          value={valor}
          onChange={(e) => cambiar(Number(e.target.value))}
        >
          {LUGARES.map((lugar, i) => (
            <option key={lugar.nombre} value={i}>
              {lugar.nombre}
            </option>
          ))}
        </select>
      </span>
    </label>
  );

  return (
    <div className="tarjeta space-y-4">
      <h2 className="text-2xl font-bold">¿A dónde vamos?</h2>
      <div className="space-y-2">
        {selector(origen, setOrigen, 'Desde', 'h-2.5 w-2.5 shrink-0 rounded-full bg-marca-500 ring-2 ring-tinta-900')}
        {selector(destino, setDestino, 'Hasta', 'h-2.5 w-2.5 shrink-0 rounded-sm bg-tinta-900')}
      </div>

      {origen === destino && <p className="text-sm text-slate-500">Elegí un destino distinto del origen.</p>}
      {estimacion && (
        <div className="flex items-center justify-between rounded-xl bg-marca-50 px-4 py-3 ring-1 ring-marca-400">
          <div className="flex items-center gap-3">
            <img src="/logo.png" alt="" className="h-10 w-10 rounded-xl" />
            <div>
              <p className="font-semibold">Yendo</p>
              <p className="flex items-center gap-3 text-xs text-slate-600">
                <span className="flex items-center gap-1">
                  <IconoRuta className="h-3.5 w-3.5" /> {(estimacion.distanciaMetros / 1000).toFixed(1)} km
                </span>
                <span className="flex items-center gap-1">
                  <IconoReloj className="h-3.5 w-3.5" /> unos {Math.round(estimacion.duracionSegundos / 60)} min
                </span>
              </p>
            </div>
          </div>
          <p className="text-lg font-bold">{pesos(estimacion.tarifaCentavos)}</p>
        </div>
      )}
      {error && <p className="text-sm text-red-600">{error}</p>}
      <button className="boton-grande w-full" disabled={!estimacion || pidiendo} onClick={pedirViaje}>
        {pidiendo ? 'Pidiendo…' : estimacion ? `Pedir Yendo · ${pesos(estimacion.tarifaCentavos)}` : 'Pedir viaje'}
      </button>
    </div>
  );
}

import { useEffect, useState } from 'react';
import { ErrorApi, pedir, pesos, type Sesion } from '../api';
import { esFinal, nombreLugar, type Viaje } from '../tipos';
import { DetalleViaje } from './DetalleViaje';
import { EtiquetaEstado, horaDelUltimoCambio, idCorto } from './Estado';
import { IconoAuto, IconoReloj, IconoRuta, IconoVolver } from './Iconos';

// El centro de control del personal (#27). El operador ve los viajes en curso
// y el historial de todos, abre cualquiera en vivo y puede cancelarlo con
// motivo, a pedido de una de las partes. El admin, además, habilita choferes.
// Los listados se actualizan cada 5 segundos.
export function Operador({ sesion }: { sesion: Sesion }) {
  const esAdmin = sesion.usuario.rol === 'admin';
  const [enCurso, setEnCurso] = useState<Viaje[]>([]);
  const [recientes, setRecientes] = useState<Viaje[]>([]);
  const [pestana, setPestana] = useState<'en_curso' | 'historial'>('en_curso');
  const [elegido, setElegido] = useState<string | null>(null);
  const [mensaje, setMensaje] = useState<string | null>(null);
  const [actualizado, setActualizado] = useState<Date | null>(null);

  async function cargar() {
    const [activos, todos] = await Promise.all([
      pedir<{ viajes: Viaje[] }>('/viajes/activos'),
      pedir<{ viajes: Viaje[] }>('/viajes/recientes'),
    ]);
    setEnCurso(activos.viajes);
    setRecientes(todos.viajes);
    setActualizado(new Date());
  }

  useEffect(() => {
    void cargar().catch(() => {});
    const intervalo = setInterval(() => void cargar().catch(() => {}), 5000);
    return () => clearInterval(intervalo);
  }, []);

  const contar = (estados: string[]) => enCurso.filter((v) => estados.includes(v.estado)).length;
  const lista = pestana === 'en_curso' ? enCurso : recientes;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
            {esAdmin ? 'Administración' : 'Operaciones'}
          </p>
          <h2 className="text-2xl font-bold">Centro de control</h2>
        </div>
        {actualizado && (
          <p className="flex items-center gap-1.5 text-xs text-slate-500">
            <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-500" />
            Actualizado {actualizado.toLocaleTimeString('es-AR', { hour12: false })}
          </p>
        )}
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Indicador titulo="Buscando chofer" valor={contar(['solicitado'])} color="text-sky-700" />
        <Indicador titulo="Chofer en camino" valor={contar(['asignado', 'chofer_en_camino'])} color="text-violet-700" />
        <Indicador titulo="En viaje" valor={contar(['en_curso'])} color="text-tinta-900" />
        <Indicador
          titulo="Finalizados (últimos 50)"
          valor={recientes.filter((v) => v.estado === 'finalizado').length}
          color="text-emerald-700"
        />
      </div>

      {esAdmin && <ChoferesPendientes />}

      {mensaje && <p className="text-sm text-red-600">{mensaje}</p>}

      <div className={`grid gap-4 ${elegido ? 'lg:grid-cols-[1fr_380px]' : ''}`}>
        <section className="tarjeta space-y-3 p-0">
          <div className="flex gap-1 border-b border-slate-100 px-3 pt-3">
            <Pestana activa={pestana === 'en_curso'} onClick={() => setPestana('en_curso')}>
              En curso ({enCurso.length})
            </Pestana>
            <Pestana activa={pestana === 'historial'} onClick={() => setPestana('historial')}>
              Historial
            </Pestana>
          </div>

          {lista.length === 0 && (
            <p className="px-4 pb-4 text-sm text-slate-500">
              {pestana === 'en_curso' ? 'No hay viajes en curso ahora.' : 'Todavía no hay viajes.'}
            </p>
          )}
          <div className="divide-y divide-slate-100">
            {lista.map((v) => (
              <FilaViaje
                key={v.id}
                viaje={v}
                elegido={v.id === elegido}
                alVer={() => setElegido(v.id)}
                alCancelar={async (motivo, aPedidoDe) => {
                  setMensaje(null);
                  try {
                    await pedir(`/viajes/${v.id}/cancelar-operador`, { metodo: 'POST', cuerpo: { motivo, aPedidoDe } });
                    await cargar();
                  } catch (e) {
                    setMensaje(e instanceof ErrorApi ? e.message : 'No se pudo cancelar');
                  }
                }}
              />
            ))}
          </div>
        </section>

        {elegido && (
          <aside className="space-y-2">
            <button
              className="boton-secundario flex w-full items-center justify-center gap-2"
              onClick={() => setElegido(null)}
            >
              <IconoVolver className="h-4 w-4" /> Cerrar detalle
            </button>
            {/* key: al elegir otro viaje se arma de cero, con su propio seguimiento. */}
            <DetalleViaje key={elegido} viajeId={elegido} sesion={sesion} />
          </aside>
        )}
      </div>
    </div>
  );
}

function Indicador({ titulo, valor, color }: { titulo: string; valor: number; color: string }) {
  return (
    <div className="tarjeta">
      <p className="text-xs text-slate-500">{titulo}</p>
      <p className={`text-3xl font-bold ${color}`}>{valor}</p>
    </div>
  );
}

function Pestana({ activa, onClick, children }: { activa: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      className={`-mb-px border-b-2 px-3 pb-2 text-sm font-semibold transition ${
        activa ? 'border-marca-500 text-tinta-900' : 'border-transparent text-slate-500 hover:text-tinta-900'
      }`}
    >
      {children}
    </button>
  );
}

function FilaViaje({
  viaje,
  elegido,
  alVer,
  alCancelar,
}: {
  viaje: Viaje;
  elegido: boolean;
  alVer: () => void;
  alCancelar: (motivo: string, aPedidoDe: 'pasajero' | 'chofer') => Promise<void>;
}) {
  const [abierto, setAbierto] = useState(false);
  const [motivo, setMotivo] = useState('');
  const [aPedidoDe, setAPedidoDe] = useState<'pasajero' | 'chofer'>('pasajero');

  return (
    <div className={`space-y-3 px-4 py-3 ${elegido ? 'bg-marca-50' : ''}`}>
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <EtiquetaEstado estado={viaje.estado} />
            {horaDelUltimoCambio(viaje) && (
              <span className="flex items-center gap-1 text-xs text-slate-500">
                <IconoReloj className="h-3.5 w-3.5" /> {horaDelUltimoCambio(viaje)}
              </span>
            )}
          </div>
          <p className="truncate text-sm font-medium">
            {nombreLugar(viaje.origen)} → {nombreLugar(viaje.destino)}
          </p>
          <p className="flex flex-wrap gap-x-3 text-xs text-slate-500">
            <span>Pasajero {idCorto(viaje.pasajeroId)}</span>
            <span className="flex items-center gap-1">
              <IconoAuto className="h-3.5 w-3.5" /> {viaje.choferId ? `Chofer ${idCorto(viaje.choferId)}` : 'Sin chofer'}
            </span>
            <span className="flex items-center gap-1">
              <IconoRuta className="h-3.5 w-3.5" /> {(viaje.estimacion.distanciaMetros / 1000).toFixed(1)} km
            </span>
          </p>
        </div>
        <p className="font-semibold">{pesos((viaje.tarifaFinal ?? viaje.estimacion).tarifaCentavos)}</p>
        <div className="flex gap-2">
          <button className="boton-secundario px-3 py-1.5 text-sm" onClick={alVer}>
            Ver
          </button>
          {!esFinal(viaje.estado) && !abierto && (
            <button
              className="rounded-xl px-3 py-1.5 text-sm font-medium text-red-600 hover:bg-red-50"
              onClick={() => setAbierto(true)}
            >
              Cancelar
            </button>
          )}
        </div>
      </div>
      {abierto && (
        <form
          className="flex flex-wrap gap-2 rounded-xl bg-red-50 p-3"
          onSubmit={(e) => {
            e.preventDefault();
            void alCancelar(motivo, aPedidoDe);
          }}
        >
          <input className="campo flex-1" placeholder="Motivo" value={motivo} onChange={(e) => setMotivo(e.target.value)} />
          <select
            className="campo w-auto"
            value={aPedidoDe}
            onChange={(e) => setAPedidoDe(e.target.value as 'pasajero' | 'chofer')}
          >
            <option value="pasajero">A pedido del pasajero</option>
            <option value="chofer">A pedido del chofer</option>
          </select>
          <button className="boton bg-red-600 text-white hover:bg-red-700" disabled={motivo.trim() === ''}>
            Cancelar viaje
          </button>
          <button type="button" className="boton-secundario" onClick={() => setAbierto(false)}>
            No
          </button>
        </form>
      )}
    </div>
  );
}

interface ChoferPendiente {
  id: string;
  nombre: string;
  email: string;
  vehiculo: { patente: string; marca: string; modelo: string; color: string };
}

// Solo el admin: los choferes que se registraron y esperan ser habilitados.
function ChoferesPendientes() {
  const [pendientes, setPendientes] = useState<ChoferPendiente[]>([]);
  const [mensaje, setMensaje] = useState<string | null>(null);

  async function cargar() {
    setPendientes(await pedir<ChoferPendiente[]>('/choferes/pendientes'));
  }
  useEffect(() => {
    void cargar().catch(() => {});
  }, []);

  if (pendientes.length === 0 && !mensaje) return null;
  return (
    <section className="tarjeta space-y-3">
      <h3 className="font-semibold">Choferes por habilitar ({pendientes.length})</h3>
      {mensaje && <p className="text-sm text-red-600">{mensaje}</p>}
      <div className="grid gap-3 sm:grid-cols-2">
        {pendientes.map((c) => (
          <div key={c.id} className="flex items-center gap-3 rounded-xl bg-slate-50 p-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-tinta-900 font-semibold text-marca-500">
              {c.nombre.charAt(0)}
            </span>
            <div className="min-w-0 flex-1 text-sm">
              <p className="font-medium">{c.nombre}</p>
              <p className="truncate text-xs text-slate-500">
                {c.vehiculo.marca} {c.vehiculo.modelo} · {c.vehiculo.color} · {c.vehiculo.patente}
              </p>
            </div>
            <button
              className="boton px-3 py-1.5 text-sm"
              onClick={async () => {
                setMensaje(null);
                try {
                  await pedir(`/choferes/${c.id}/habilitar`, { metodo: 'POST' });
                  await cargar();
                } catch (e) {
                  setMensaje(e instanceof ErrorApi ? e.message : 'No se pudo habilitar');
                }
              }}
            >
              Habilitar
            </button>
          </div>
        ))}
      </div>
    </section>
  );
}

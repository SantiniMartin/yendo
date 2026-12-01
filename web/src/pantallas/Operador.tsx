import { useEffect, useState } from 'react';
import { ErrorApi, pedir, pesos } from '../api';
import { NOMBRE_ESTADO, nombreLugar, type Viaje } from '../tipos';

// El panel del operador (#27): los viajes que no terminaron, cada 5 segundos,
// y la cancelación con motivo a pedido de una de las partes.
export function Operador() {
  const [viajes, setViajes] = useState<Viaje[]>([]);
  const [mensaje, setMensaje] = useState<string | null>(null);

  async function cargar() {
    const respuesta = await pedir<{ viajes: Viaje[] }>('/viajes/activos');
    setViajes(respuesta.viajes);
  }

  useEffect(() => {
    void cargar().catch(() => {});
    const intervalo = setInterval(() => void cargar().catch(() => {}), 5000);
    return () => clearInterval(intervalo);
  }, []);

  return (
    <section className="space-y-3">
      <h2 className="text-lg font-semibold">Viajes en curso ({viajes.length})</h2>
      {mensaje && <p className="text-sm text-red-600">{mensaje}</p>}
      {viajes.length === 0 && <p className="text-sm text-slate-500">No hay viajes en curso.</p>}
      {viajes.map((v) => (
        <FilaViaje
          key={v.id}
          viaje={v}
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
    </section>
  );
}

function FilaViaje({
  viaje,
  alCancelar,
}: {
  viaje: Viaje;
  alCancelar: (motivo: string, aPedidoDe: 'pasajero' | 'chofer') => Promise<void>;
}) {
  const [abierto, setAbierto] = useState(false);
  const [motivo, setMotivo] = useState('');
  const [aPedidoDe, setAPedidoDe] = useState<'pasajero' | 'chofer'>('pasajero');

  return (
    <div className="tarjeta space-y-3">
      <div className="flex items-center justify-between">
        <span>
          {nombreLugar(viaje.origen)} → {nombreLugar(viaje.destino)}
          <span className="block text-xs text-slate-500">
            {NOMBRE_ESTADO[viaje.estado] ?? viaje.estado} · {pesos(viaje.estimacion.tarifaCentavos)}
          </span>
        </span>
        {!abierto && (
          <button className="boton-secundario" onClick={() => setAbierto(true)}>
            Cancelar
          </button>
        )}
      </div>
      {abierto && (
        <form
          className="flex flex-wrap gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void alCancelar(motivo, aPedidoDe);
          }}
        >
          <input className="campo flex-1" placeholder="Motivo" value={motivo} onChange={(e) => setMotivo(e.target.value)} />
          <select className="campo w-auto" value={aPedidoDe} onChange={(e) => setAPedidoDe(e.target.value as 'pasajero' | 'chofer')}>
            <option value="pasajero">A pedido del pasajero</option>
            <option value="chofer">A pedido del chofer</option>
          </select>
          <button className="boton" disabled={motivo.trim() === ''}>
            Confirmar
          </button>
        </form>
      )}
    </div>
  );
}

import { NOMBRE_ESTADO, type Viaje } from '../tipos';

// El estado de un viaje como etiqueta de color. La usan el chofer y el panel
// del operador.
const COLOR: Record<string, string> = {
  solicitado: 'bg-sky-100 text-sky-800',
  asignado: 'bg-violet-100 text-violet-800',
  chofer_en_camino: 'bg-violet-100 text-violet-800',
  en_curso: 'bg-marca-100 text-tinta-900',
  finalizado: 'bg-emerald-100 text-emerald-800',
  cancelado_por_pasajero: 'bg-slate-200 text-slate-700',
  cancelado_por_chofer: 'bg-slate-200 text-slate-700',
  sin_choferes_disponibles: 'bg-red-100 text-red-800',
};

export function EtiquetaEstado({ estado }: { estado: string }) {
  return (
    <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${COLOR[estado] ?? 'bg-slate-100'}`}>
      {NOMBRE_ESTADO[estado] ?? estado}
    </span>
  );
}

// La hora del último cambio del viaje, por ejemplo "14:32".
export function horaDelUltimoCambio(viaje: Viaje): string {
  const ultimo = viaje.historial[viaje.historial.length - 1];
  if (!ultimo) return '';
  return new Date(ultimo.fecha).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false });
}

// Un id largo, recortado para mostrar en una tabla.
export function idCorto(id: string | null): string {
  return id ? id.slice(0, 8) : '—';
}

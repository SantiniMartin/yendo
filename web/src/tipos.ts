// Lo que devuelve la API (ver src/infra/http/respuestas.ts en el servidor).

export interface Punto {
  lat: number;
  lng: number;
}

export interface Estimacion {
  distanciaMetros: number;
  duracionSegundos: number;
  tarifaCentavos: number;
}

export interface Viaje {
  id: string;
  pasajeroId: string;
  choferId: string | null;
  estado: string;
  origen: Punto;
  destino: Punto;
  estimacion: Estimacion;
  tarifaFinal: (Estimacion & { diferencia: { explicacion: string } }) | null;
  historial: { desde: string; hacia: string; actor: string; fecha: string; motivo: string | null }[];
  // Solo en GET /viajes/:id.
  cobro?: { estado: 'aprobado' | 'rechazado'; montoCentavos: number } | null;
}

// Lugares para elegir sin escribir coordenadas.
export const LUGARES: { nombre: string; punto: Punto }[] = [
  { nombre: 'Obelisco', punto: { lat: -34.6037, lng: -58.3816 } },
  { nombre: 'UTN FRBA', punto: { lat: -34.5986, lng: -58.4202 } },
  { nombre: 'Palermo', punto: { lat: -34.5781, lng: -58.4265 } },
  { nombre: 'Aeroparque', punto: { lat: -34.5592, lng: -58.4156 } },
  { nombre: 'Constitución', punto: { lat: -34.6276, lng: -58.3811 } },
];

export const NOMBRE_ESTADO: Record<string, string> = {
  solicitado: 'Buscando chofer',
  asignado: 'Chofer asignado',
  chofer_en_camino: 'El chofer va a buscarte',
  en_curso: 'En viaje',
  finalizado: 'Finalizado',
  cancelado_por_pasajero: 'Cancelado por el pasajero',
  cancelado_por_chofer: 'Cancelado por el chofer',
  sin_choferes_disponibles: 'Sin choferes disponibles',
};

export function esFinal(estado: string): boolean {
  return estado === 'finalizado' || estado.startsWith('cancelado') || estado === 'sin_choferes_disponibles';
}

export function nombreLugar(punto: Punto): string {
  const lugar = LUGARES.find((l) => l.punto.lat === punto.lat && l.punto.lng === punto.lng);
  return lugar ? lugar.nombre : `${punto.lat.toFixed(4)}, ${punto.lng.toFixed(4)}`;
}

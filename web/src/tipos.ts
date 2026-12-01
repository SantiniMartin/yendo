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

// Lugares de Resistencia (Chaco) para elegir sin escribir coordenadas. Las
// coordenadas son aproximadas: alcanzan para calcular distancias y tarifas.
export const LUGARES: { nombre: string; punto: Punto }[] = [
  { nombre: 'Plaza 25 de Mayo', punto: { lat: -27.4514, lng: -58.9867 } },
  { nombre: 'UTN FRRe', punto: { lat: -27.4512, lng: -58.9797 } },
  { nombre: 'UNNE (Campus Resistencia)', punto: { lat: -27.4664, lng: -58.985 } },
  { nombre: 'Domo del Centenario', punto: { lat: -27.4721, lng: -58.9753 } },
  { nombre: 'Aeropuerto', punto: { lat: -27.4497, lng: -59.0561 } },
  { nombre: 'Barranqueras', punto: { lat: -27.4837, lng: -58.9353 } },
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

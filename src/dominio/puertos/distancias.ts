export interface Punto {
  lat: number;
  lng: number;
}

export interface Trayecto {
  metros: number;
  segundos: number;
}

// Cuánto hay entre dos puntos y cuánto se tarda. Lo usa la estimación de
// tarifa (#15). Hoy es una cuenta en línea recta; podría ser un servicio de mapas.
export interface Distancias {
  entre(origen: Punto, destino: Punto): Promise<Trayecto>;
}

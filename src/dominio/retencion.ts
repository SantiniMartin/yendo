// Política de retención de las ubicaciones históricas (#22, enunciado 6.4).
// La explicación completa está en docs/retencion.md.
//
// - La última ubicación de cada chofer (ubicaciones_actuales) no se borra:
//   es una fila por chofer y es la que se usa para buscar.
// - Los puntos crudos del historial se guardan RETENCION_DIAS días. Sirven
//   para medir el recorrido de un viaje al finalizarlo (#27) y para revisar
//   un reclamo por la tarifa.
// - Después se resumen en una fila por chofer y por día (ResumenDiario) y se
//   borran.
// - Nunca se tocan los puntos de un chofer que tiene un viaje activo: el
//   viaje todavía los necesita para calcular la tarifa final.

// 7 días: alcanza para que un pasajero reclame por la tarifa de un viaje de
// la semana, y limita lo que se guarda de dónde estuvo cada persona.
export const RETENCION_DIAS = 7;

// Argentina no tiene horario de verano: siempre UTC-3. Los días del resumen
// se cuentan en esta hora (ver la migración 0014).
export const HUSO_ARGENTINA_HORAS = -3;

const HORA_MS = 60 * 60 * 1000;
const DIA_MS = 24 * HORA_MS;

// Lo que queda de un día de un chofer cuando se borran sus puntos.
export interface ResumenDiario {
  choferId: string;
  // 'AAAA-MM-DD', en la hora de Argentina.
  dia: string;
  puntos: number;
  // Lo recorrido uniendo los puntos del día en orden, redondeado al metro.
  // Es aproximado: si el chofer apagó la app y la volvió a prender en otro
  // lado, cuenta la línea recta entre los dos puntos.
  metros: number;
  primera: Date;
  ultima: Date;
}

export interface ResultadoRetencion {
  ubicacionesBorradas: number;
  // Cuántas filas de resumen se crearon o se actualizaron.
  diasResumidos: number;
}

// El día de una fecha en la hora de Argentina, como 'AAAA-MM-DD'.
export function diaArgentino(fecha: Date): string {
  return new Date(fecha.getTime() + HUSO_ARGENTINA_HORAS * HORA_MS).toISOString().slice(0, 10);
}

// Desde dónde se conservan los puntos crudos: la medianoche (hora de
// Argentina) de hace `dias` días. Se corta en la medianoche y no a la hora
// exacta para que cada día se resuma entero de una sola vez.
//
// Ejemplo: el 20/11 a las 15 h, con 7 días, el corte es el 13/11 a las 0 h:
// se resumen y borran los puntos del 12/11 y anteriores.
export function corteDeRetencion(ahora: Date, dias: number = RETENCION_DIAS): Date {
  if (!Number.isInteger(dias) || dias < 1) {
    throw new Error('Los días de retención tienen que ser un entero mayor que 0');
  }
  const medianocheDeHoy = new Date(`${diaArgentino(ahora)}T00:00:00.000Z`).getTime() - HUSO_ARGENTINA_HORAS * HORA_MS;
  return new Date(medianocheDeHoy - dias * DIA_MS);
}

// Variante F (#26): el promedio de calificaciones de cada usuario y cómo el
// del chofer cambia el orden en que se le ofrecen los viajes. Es dominio puro:
// recibe la suma y la cantidad ya contadas y devuelve el orden. Que el conteo
// no pierda calificaciones que entran a la vez es cosa del repositorio
// (ver ADR-009).

// Lo que se guarda de las calificaciones que recibió un usuario: cuántas son
// y cuánto suman. Con enteros la cuenta es exacta; el promedio se calcula al
// leerlo, así no se acumulan errores de redondeo.
export interface ResumenCalificaciones {
  cantidad: number;
  suma: number;
}

export const SIN_CALIFICACIONES: ResumenCalificaciones = { cantidad: 0, suma: 0 };

// El promedio real, para mostrarlo, o null si todavía no tiene calificaciones.
export function promedio(resumen: ResumenCalificaciones): number | null {
  return resumen.cantidad === 0 ? null : resumen.suma / resumen.cantidad;
}

// Para ordenar no se usa el promedio real sino uno "ponderado" (promedio
// bayesiano): se hace de cuenta que todo chofer arranca con PESO_PREVIO
// calificaciones de PROMEDIO_PREVIO. Así:
//
// - Un chofer nuevo, sin calificaciones, queda en 4,0: ni primero ni último.
// - Un solo 5 no lo pone por encima de uno con cien calificaciones de 4,8, y
//   un solo 1 no lo hunde. Cuantas más calificaciones tiene, más pesa su
//   promedio real.
export const PROMEDIO_PREVIO = 4;
export const PESO_PREVIO = 5;

// Los choferes se agrupan por distancia en franjas de este ancho. El promedio
// solo decide dentro de la misma franja: un chofer muy bien calificado no le
// gana a uno que está varias cuadras más cerca, porque el pasajero esperaría
// más (ver la regla en ordenarCandidatos).
export const FRANJA_METROS = 500;

// Cuántos candidatos se traen para ordenar. La búsqueda los trae del más
// cercano al más lejano; el orden por promedio se aplica sobre estos, y
// después se devuelven los que se pidieron.
export const CANDIDATOS_A_ORDENAR = 50;

// Compara los promedios ponderados de dos resúmenes sin dividir:
//   (sa + P·N) / (ca + N)  vs  (sb + P·N) / (cb + N)
// multiplicando en cruz. Con enteros no hay empates falsos por redondeo.
// Negativo si `a` tiene mejor promedio que `b`.
function compararPromedios(a: ResumenCalificaciones, b: ResumenCalificaciones): number {
  const previo = PROMEDIO_PREVIO * PESO_PREVIO;
  const izquierda = (a.suma + previo) * (b.cantidad + PESO_PREVIO);
  const derecha = (b.suma + previo) * (a.cantidad + PESO_PREVIO);
  return derecha - izquierda;
}

export function promedioPonderado(resumen: ResumenCalificaciones): number {
  return (resumen.suma + PROMEDIO_PREVIO * PESO_PREVIO) / (resumen.cantidad + PESO_PREVIO);
}

export type Candidato<T> = T & { calificaciones: ResumenCalificaciones };

// La regla del orden de las ofertas (#26). Entre los choferes que pueden tomar
// el viaje:
//
// 1. Primero la franja de distancia: los que están a menos de 500 m, después
//    los de 500 a 1000 m, y así.
// 2. Dentro de la misma franja, el de mejor promedio ponderado.
// 3. Si empatan, el más cercano.
// 4. Si también empatan, por id, para que el orden no dependa de la base.
export function ordenarCandidatos<T extends { choferId: string; distanciaMetros: number }>(
  cercanos: T[],
  resumenes: ReadonlyMap<string, ResumenCalificaciones>,
): Candidato<T>[] {
  const franja = (metros: number) => Math.floor(metros / FRANJA_METROS);
  return cercanos
    .map((cercano) => ({
      ...cercano,
      calificaciones: { ...(resumenes.get(cercano.choferId) ?? SIN_CALIFICACIONES) },
    }))
    .sort(
      (a, b) =>
        franja(a.distanciaMetros) - franja(b.distanciaMetros) ||
        compararPromedios(a.calificaciones, b.calificaciones) ||
        a.distanciaMetros - b.distanciaMetros ||
        (a.choferId < b.choferId ? -1 : a.choferId > b.choferId ? 1 : 0),
    );
}

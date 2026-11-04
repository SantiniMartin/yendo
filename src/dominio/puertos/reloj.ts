// El dominio pide la hora a este puerto en vez de llamar a new Date():
// así los tests pueden fijarla y adelantarla (vencimiento de ofertas,
// ventana de calificación) sin esperar en tiempo real.
export interface Reloj {
  ahora(): Date;
}

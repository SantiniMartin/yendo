import type { Estimacion } from '../../src/dominio/tarifa.js';

// Datos de un viaje para los tests que solo necesitan "un viaje cualquiera":
// del Obelisco a UTN FRBA, con una estimación ya calculada.
export const ORIGEN_DE_PRUEBA = { lat: -34.6037, lng: -58.3816 };
export const DESTINO_DE_PRUEBA = { lat: -34.5986, lng: -58.4202 };

export const ESTIMACION_DE_PRUEBA: Estimacion = { metros: 3400, segundos: 490, tarifaCentavos: 330_000 };

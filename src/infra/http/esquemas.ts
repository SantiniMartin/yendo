import { z } from 'zod';
import {
  LIMITE_CERCANOS_MAXIMO,
  LIMITE_CERCANOS_POR_DEFECTO,
  LOTE_MAXIMO,
  RADIO_MAXIMO_METROS,
  RADIO_POR_DEFECTO_METROS,
} from '../../dominio/ubicacion.js';

// Validación de los cuerpos de los pedidos. Son objetos estrictos: un campo
// que no está en el esquema (por ejemplo "rol": "admin" o "__proto__") se
// rechaza con 400 en vez de ignorarse en silencio.

// Máximo 128: argon2 hashea lo que le llegue, y una contraseña de varios
// megas haría trabajar de más al servidor.
const contrasena = z.string().min(8, 'La contraseña tiene que tener al menos 8 caracteres').max(128);
const texto = (maximo: number) => z.string().trim().min(1).max(maximo);

const datosPersona = {
  email: z.email().max(254),
  nombre: texto(100),
  contrasena,
};

export const esquemaRegistroPasajero = z.strictObject({
  ...datosPersona,
  rol: z.literal('pasajero'),
});

export const esquemaRegistroChofer = z.strictObject({
  ...datosPersona,
  rol: z.literal('chofer'),
  vehiculo: z.strictObject({
    // Formatos argentinos: ABC123 (viejo) o AB123CD (Mercosur), con o sin espacios.
    patente: z
      .string()
      .trim()
      .regex(/^([A-Za-z]{3}\s?\d{3}|[A-Za-z]{2}\s?\d{3}\s?[A-Za-z]{2})$/, 'Patente inválida'),
    marca: texto(50),
    modelo: texto(50),
    color: texto(30),
  }),
});

// Solo pasajero y chofer: un rol distinto falla acá, antes de llegar al dominio.
export const esquemaRegistro = z.discriminatedUnion('rol', [esquemaRegistroPasajero, esquemaRegistroChofer]);

export const esquemaLogin = z.strictObject({
  email: z.string().max(254),
  contrasena: z.string().max(128),
});

export const esquemaDisponibilidad = z.strictObject({
  disponible: z.boolean(),
});

// El operador cancela indicando a pedido de quién (#27).
export const esquemaCancelacionOperador = z.strictObject({
  motivo: texto(500),
  aPedidoDe: z.enum(['pasajero', 'chofer']),
});

export const esquemaCancelacion = z.strictObject({
  motivo: texto(500),
});

// Un punto del mapa. Los rangos son los de las coordenadas geográficas; que un
// número sea finito lo exige zod (no acepta NaN ni Infinity).
const punto = z.strictObject({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});

// Sirve para pedir un viaje y para estimarlo. No trae precio ni pasajero: la
// tarifa la calcula el servidor y el pasajero sale del token.
// Un puntaje de 1 a 5, entero. Nada más: quién califica sale del token.
export const esquemaCalificacion = z.strictObject({
  puntaje: z.number().int('tiene que ser un número entero').min(1).max(5),
});

export const esquemaPedidoDeViaje = z.strictObject({
  origen: punto,
  destino: punto,
});

// La ubicación que manda el chofer. La fecha no viene en el pedido: la pone el servidor.
export const esquemaUbicacion = punto;

// Las ubicaciones que juntó el chofer sin señal, cada una con su hora en
// formato ISO (por ejemplo "2026-11-29T15:00:00.000Z").
export const esquemaLoteDeUbicaciones = z.strictObject({
  ubicaciones: z
    .array(z.strictObject({ ...punto.shape, tomadaEn: z.iso.datetime() }))
    .min(1)
    .max(LOTE_MAXIMO),
});

// GET /choferes/cercanos?lat=-27.45&lng=-58.98&radioMetros=3000&limite=10.
// La consulta llega como texto: z.coerce lo convierte en número. Un parámetro
// repetido (?lat=1&lat=2) llega como lista, no es un número y se rechaza.
export const esquemaBusquedaCercanos = z.strictObject({
  lat: z.coerce.number().min(-90).max(90),
  lng: z.coerce.number().min(-180).max(180),
  radioMetros: z.coerce.number().int().min(1).max(RADIO_MAXIMO_METROS).default(RADIO_POR_DEFECTO_METROS),
  limite: z.coerce.number().int().min(1).max(LIMITE_CERCANOS_MAXIMO).default(LIMITE_CERCANOS_POR_DEFECTO),
});

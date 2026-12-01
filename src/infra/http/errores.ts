import type { ErrorRequestHandler, RequestHandler, Response } from 'express';
import { ZodError } from 'zod';
import { ChoferNoEncontrado, CredencialesInvalidas } from '../../dominio/autenticacion.js';
import { CobroNoRechazado, PagoPendiente } from '../../dominio/cobro.js';
import {
  CalificacionDuplicada,
  FueraDeVentana,
  PuntajeInvalido,
  ViajeNoCalificable,
} from '../../dominio/calificacion.js';
import { ChoferNoDisponible, ChoferNoHabilitado } from '../../dominio/chofer.js';
import { PatenteYaRegistrada } from '../../dominio/puertos/choferes.js';
import { EmailYaRegistrado } from '../../dominio/puertos/usuarios.js';
import { ViajeNoEncontrado } from '../../dominio/puertos/viajes.js';
import { ViajeDemasiadoLargo, ViajeSinDistancia } from '../../dominio/tarifa.js';
import { MotivoObligatorio, TransicionInvalida, ViajeNoDisponible } from '../../dominio/viaje.js';
import type { Registro } from '../registro.js';

// Todas las respuestas de error de la API tienen este formato:
//
//   { "error": { "codigo": "viaje_no_disponible",
//                "mensaje": "Texto para una persona",
//                "requestId": "3f2a...",
//                "detalles": [...] } }      <- solo en errores de validación
//
// - `codigo` es estable: el cliente puede decidir qué hacer según él.
// - `requestId` es el mismo que va en el encabezado X-Request-Id y en las
//   líneas del registro: con él se encuentra el error en los logs.
// - Nunca incluye el stack ni el mensaje crudo de un error inesperado
//   (pueden mostrar consultas, rutas de archivos o datos de la base).
export function responderError(res: Response, estado: number, codigo: string, mensaje: string, detalles?: unknown) {
  res.status(estado).json({
    error: { codigo, mensaje, requestId: res.locals.requestId, ...(detalles === undefined ? {} : { detalles }) },
  });
}

// Rutas que no existen: va después de todas las rutas y antes del manejador de
// errores, así el 404 también tiene el formato único (en vez del HTML de Express).
export const rutaNoEncontrada: RequestHandler = (_req, res) => {
  responderError(res, 404, 'ruta_no_encontrada', 'La ruta no existe');
};

// El único manejador de errores, al final de la cadena. Los errores del
// dominio no saben nada de HTTP: acá se traducen a un estado y un código.
// Express 5 manda acá también los errores y los rechazos de los handlers
// asincrónicos, así que no hace falta un try/catch en cada ruta.
export function manejarErrores(registro: Registro): ErrorRequestHandler {
  return (error, _req, res, next) => {
    // Si ya se empezó a responder no se puede cambiar el estado: se lo deja a
    // Express, que corta la conexión.
    if (res.headersSent) return next(error);

    if (error instanceof ZodError) {
      const detalles = error.issues.map((i) => ({ campo: i.path.join('.'), mensaje: i.message }));
      return responderError(res, 400, 'datos_invalidos', 'Los datos enviados no son válidos', detalles);
    }
    if (error instanceof EmailYaRegistrado) return responderError(res, 409, 'email_registrado', error.message);
    if (error instanceof PatenteYaRegistrada) return responderError(res, 409, 'patente_registrada', error.message);
    if (error instanceof CredencialesInvalidas) {
      return responderError(res, 401, 'credenciales_invalidas', error.message);
    }
    if (error instanceof ChoferNoEncontrado) return responderError(res, 404, 'no_encontrado', 'No encontrado');
    if (error instanceof ViajeNoEncontrado) return responderError(res, 404, 'no_encontrado', 'No encontrado');
    // 409: el pedido es válido, pero choca con el estado actual (otro chofer
    // ganó la carrera, el viaje se canceló, el chofer ya está en un viaje).
    if (error instanceof ViajeNoDisponible) return responderError(res, 409, 'viaje_no_disponible', error.message);
    if (error instanceof ChoferNoDisponible) return responderError(res, 409, 'chofer_no_disponible', error.message);
    if (error instanceof TransicionInvalida) return responderError(res, 409, 'transicion_invalida', error.message);
    // Calificaciones (#25): ya calificó, el viaje no se hizo o pasó el plazo.
    if (error instanceof CalificacionDuplicada) return responderError(res, 409, 'calificacion_duplicada', error.message);
    if (error instanceof ViajeNoCalificable) return responderError(res, 409, 'viaje_no_calificable', error.message);
    if (error instanceof FueraDeVentana) return responderError(res, 409, 'fuera_de_ventana', error.message);
    if (error instanceof PuntajeInvalido) return responderError(res, 400, 'puntaje_invalido', error.message);
    // Cobro (#27): debe un viaje, o no hay nada que pagar.
    if (error instanceof PagoPendiente) return responderError(res, 409, 'pago_pendiente', error.message);
    if (error instanceof CobroNoRechazado) return responderError(res, 409, 'sin_pago_pendiente', error.message);
    if (error instanceof ChoferNoHabilitado) return responderError(res, 403, 'chofer_no_habilitado', error.message);
    if (error instanceof MotivoObligatorio) return responderError(res, 400, 'motivo_obligatorio', error.message);
    if (error instanceof ViajeSinDistancia) return responderError(res, 400, 'viaje_sin_distancia', error.message);
    if (error instanceof ViajeDemasiadoLargo) return responderError(res, 400, 'viaje_demasiado_largo', error.message);

    // Errores de Express con estado propio, como un JSON mal formado (400) o
    // un cuerpo demasiado grande (413).
    const estado = typeof error?.status === 'number' ? error.status : 500;
    if (estado >= 400 && estado < 500) return responderError(res, estado, 'pedido_invalido', 'El pedido no es válido');

    // Un error inesperado: el detalle completo va al registro (con el mismo
    // requestId que recibe el cliente) y el cliente solo ve un mensaje genérico.
    registro.error({ err: error }, 'error inesperado');
    return responderError(res, 500, 'error_interno', 'Ocurrió un error inesperado');
  };
}

import type { Chofer } from '../../dominio/chofer.js';
import type { Usuario } from '../../dominio/usuario.js';

// Lo que se devuelve al cliente. Se arma campo por campo (en vez de sacar
// passwordHash con un spread) para que un campo nuevo en el dominio no
// termine en las respuestas sin que nadie lo decida.

export function usuarioPublico(usuario: Usuario) {
  return {
    id: usuario.id,
    email: usuario.email,
    nombre: usuario.nombre,
    rol: usuario.rol,
    creadoEn: usuario.creadoEn.toISOString(),
  };
}

export function choferPublico(chofer: Chofer) {
  return {
    ...usuarioPublico(chofer.usuario),
    habilitado: chofer.habilitado,
    habilitadoEn: chofer.habilitadoEn?.toISOString() ?? null,
    vehiculo: { ...chofer.vehiculo },
  };
}

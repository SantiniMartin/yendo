// Casos de uso de registro, login y habilitación de choferes (#12).
// Solo usan puertos: se prueban con los adaptadores en memoria.

import { normalizarPatente, type Chofer, type Vehiculo } from './chofer.js';
import type { ChoferRepositorio } from './puertos/choferes.js';
import type { Contrasenas } from './puertos/contrasenas.js';
import type { Reloj } from './puertos/reloj.js';
import type { TokenEmitido, Tokens } from './puertos/tokens.js';
import type { UsuarioRepositorio } from './puertos/usuarios.js';
import type { Usuario } from './usuario.js';

export interface DependenciasAutenticacion {
  usuarios: UsuarioRepositorio;
  choferes: ChoferRepositorio;
  contrasenas: Contrasenas;
  tokens: Tokens;
  reloj: Reloj;
}

export interface DatosRegistro {
  email: string;
  nombre: string;
  contrasena: string;
}

// Solo pasajeros y choferes se registran solos. Operadores y admins los
// carga el seed: nadie puede darse a sí mismo un rol con más permisos.
export async function registrarPasajero(
  deps: DependenciasAutenticacion,
  datos: DatosRegistro,
): Promise<Usuario> {
  return deps.usuarios.crear({
    email: normalizarEmail(datos.email),
    nombre: datos.nombre.trim(),
    passwordHash: await deps.contrasenas.hashear(datos.contrasena),
    rol: 'pasajero',
  });
}

export async function registrarChofer(
  deps: DependenciasAutenticacion,
  datos: DatosRegistro & { vehiculo: Vehiculo },
): Promise<Chofer> {
  return deps.choferes.registrar(
    {
      email: normalizarEmail(datos.email),
      nombre: datos.nombre.trim(),
      passwordHash: await deps.contrasenas.hashear(datos.contrasena),
      rol: 'chofer',
    },
    {
      patente: normalizarPatente(datos.vehiculo.patente),
      marca: datos.vehiculo.marca.trim(),
      modelo: datos.vehiculo.modelo.trim(),
      color: datos.vehiculo.color.trim(),
    },
  );
}

export interface SesionIniciada extends TokenEmitido {
  usuario: Usuario;
}

export async function iniciarSesion(
  deps: DependenciasAutenticacion,
  email: string,
  contrasena: string,
): Promise<SesionIniciada> {
  const usuario = await deps.usuarios.buscarPorEmail(normalizarEmail(email));

  if (!usuario) {
    // Se hashea igual, aunque no haya con qué comparar: si no, responder
    // "no existe" sería mucho más rápido que "contraseña incorrecta", y
    // midiendo el tiempo se podría averiguar qué emails están registrados.
    await deps.contrasenas.hashear(contrasena);
    throw new CredencialesInvalidas();
  }
  if (!(await deps.contrasenas.verificar(usuario.passwordHash, contrasena))) {
    throw new CredencialesInvalidas();
  }

  const emitido = await deps.tokens.emitir({ usuarioId: usuario.id, rol: usuario.rol });
  return { ...emitido, usuario };
}

// Busca al usuario del token en cada pedido, en vez de confiar en el rol que
// viene adentro: si a alguien se le cambia el rol o se lo borra, deja de
// valer en el momento, sin esperar a que venza el token.
export async function usuarioDelToken(
  deps: DependenciasAutenticacion,
  token: string,
): Promise<Usuario | null> {
  const datos = await deps.tokens.verificar(token);
  if (!datos) return null;
  return deps.usuarios.buscarPorId(datos.usuarioId);
}

export async function habilitarChofer(
  deps: DependenciasAutenticacion,
  choferId: string,
): Promise<Chofer> {
  const chofer = await deps.choferes.habilitar(choferId, deps.reloj.ahora());
  if (!chofer) throw new ChoferNoEncontrado(choferId);
  return chofer;
}

function normalizarEmail(email: string): string {
  return email.trim().toLowerCase();
}

// El mismo error si el email no existe o si la contraseña está mal: así la
// respuesta no revela qué emails están registrados.
export class CredencialesInvalidas extends Error {
  constructor() {
    super('Email o contraseña incorrectos');
    this.name = 'CredencialesInvalidas';
  }
}

export class ChoferNoEncontrado extends Error {
  constructor(choferId: string) {
    super(`No existe el chofer ${choferId}`);
    this.name = 'ChoferNoEncontrado';
  }
}

import request from 'supertest';
import { crearApp } from '../../src/app.js';
import type { Usuario } from '../../src/dominio/usuario.js';
import { dependenciasDePrueba } from './dependencias.js';

export const CONTRASENA = 'clave-de-prueba';

export interface Sesion {
  usuario: Usuario;
  token: string;
}

// Arma una app en memoria y da formas cortas de crear usuarios de cada rol
// ya logueados. Operadores y admins no se pueden registrar por la API, así
// que se crean directo en el repositorio (como hace el seed).
export function appDePrueba() {
  const deps = dependenciasDePrueba();
  const app = crearApp(deps);
  let siguiente = 0;

  async function login(email: string): Promise<string> {
    const respuesta = await request(app).post('/auth/login').send({ email, contrasena: CONTRASENA });
    if (respuesta.status !== 200) throw new Error(`Login falló: ${JSON.stringify(respuesta.body)}`);
    return respuesta.body.token;
  }

  async function crearUsuario(rol: 'pasajero' | 'operador' | 'admin'): Promise<Sesion> {
    const email = `${rol}${++siguiente}@yendo.test`;
    const usuario = await deps.usuarios.crear({
      email,
      nombre: `${rol} ${siguiente}`,
      passwordHash: await deps.contrasenas.hashear(CONTRASENA),
      rol,
    });
    return { usuario, token: await login(email) };
  }

  async function crearChofer(): Promise<Sesion> {
    const numero = ++siguiente;
    const email = `chofer${numero}@yendo.test`;
    const { usuario } = await deps.choferes.registrar(
      { email, nombre: `chofer ${numero}`, passwordHash: await deps.contrasenas.hashear(CONTRASENA), rol: 'chofer' },
      { patente: `AA${String(numero).padStart(3, '0')}BB`, marca: 'Fiat', modelo: 'Cronos', color: 'Gris' },
    );
    return { usuario, token: await login(email) };
  }

  return { app, deps, crearUsuario, crearChofer };
}

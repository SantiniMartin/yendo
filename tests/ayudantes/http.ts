import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { crearApp } from '../../src/app.js';
import type { Usuario } from '../../src/dominio/usuario.js';
import type { Viaje } from '../../src/dominio/viaje.js';
import { dependenciasDePrueba } from './dependencias.js';
import { SIN_LIMITES } from './limites.js';
import { DESTINO_DE_PRUEBA, ORIGEN_DE_PRUEBA } from './viajes.js';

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
  const app = crearApp(deps, { limites: SIN_LIMITES });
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

  // listo: habilitado y disponible, en condiciones de aceptar viajes.
  async function crearChofer({ listo = false } = {}): Promise<Sesion> {
    const numero = ++siguiente;
    const email = `chofer${numero}@yendo.test`;
    const { usuario } = await deps.choferes.registrar(
      { email, nombre: `chofer ${numero}`, passwordHash: await deps.contrasenas.hashear(CONTRASENA), rol: 'chofer' },
      { patente: `AA${String(numero).padStart(3, '0')}BB`, marca: 'Fiat', modelo: 'Cronos', color: 'Gris' },
    );
    if (listo) {
      await deps.choferes.habilitar(usuario.id, deps.reloj.ahora());
      await deps.choferes.cambiarDisponibilidad(usuario.id, true);
    }
    return { usuario, token: await login(email) };
  }

  // Pide un viaje por la API, como lo haría el pasajero, y devuelve el viaje
  // del dominio (con sus fechas como Date).
  async function crearViaje(pasajero: Sesion): Promise<Viaje> {
    const respuesta = await request(app)
      .post('/viajes')
      .set('Authorization', `Bearer ${pasajero.token}`)
      .set('Idempotency-Key', randomUUID())
      .send({ origen: ORIGEN_DE_PRUEBA, destino: DESTINO_DE_PRUEBA });
    if (respuesta.status !== 201) throw new Error(`Pedir el viaje falló: ${JSON.stringify(respuesta.body)}`);

    const viaje = await deps.viajes.buscarPorId(respuesta.body.id);
    return viaje!;
  }

  return { app, deps, crearUsuario, crearChofer, crearViaje };
}

// Dos respuestas de error iguales solo difieren en el requestId, que es único
// por pedido. Para compararlas se lo saca.
export function sinRequestId(cuerpo: { error: Record<string, unknown> }) {
  return { error: Object.fromEntries(Object.entries(cuerpo.error).filter(([clave]) => clave !== 'requestId')) };
}

import { describe, expect, it } from 'vitest';
import { crearDependencias, opcionesDesdeEntorno } from '../src/composicion.js';
import { ChoferRepositorioPg } from '../src/infra/db/chofer-repositorio-pg.js';
import { UsuarioRepositorioPg } from '../src/infra/db/usuario-repositorio-pg.js';
import { ChoferRepositorioMemoria } from '../src/infra/memoria/chofer-repositorio-memoria.js';
import { UsuarioRepositorioMemoria } from '../src/infra/memoria/usuario-repositorio-memoria.js';
import { ContrasenasArgon2 } from '../src/infra/seguridad/contrasenas-argon2.js';
import { SECRETO_TESTS } from './ayudantes/dependencias.js';

const JWT = { jwtSecreto: SECRETO_TESTS, jwtDuracionMinutos: 60 };

describe('composición', () => {
  it('con persistencia memoria usa los repositorios en memoria', async () => {
    const dependencias = crearDependencias({ persistencia: 'memoria', ...JWT });

    expect(dependencias.usuarios).toBeInstanceOf(UsuarioRepositorioMemoria);
    expect(dependencias.choferes).toBeInstanceOf(ChoferRepositorioMemoria);
    await dependencias.cerrar();
  });

  it('con persistencia postgres usa los repositorios de PostgreSQL', async () => {
    // El pool no se conecta hasta la primera consulta: no hace falta una base levantada.
    const dependencias = crearDependencias({
      persistencia: 'postgres',
      databaseUrl: 'postgres://usuario:clave@localhost:1/base',
      ...JWT,
    });

    expect(dependencias.usuarios).toBeInstanceOf(UsuarioRepositorioPg);
    expect(dependencias.choferes).toBeInstanceOf(ChoferRepositorioPg);
    await dependencias.cerrar();
  });

  it('usa argon2 en los dos modos', () => {
    expect(crearDependencias({ persistencia: 'memoria', ...JWT }).contrasenas).toBeInstanceOf(ContrasenasArgon2);
  });

  it('con persistencia postgres exige DATABASE_URL', () => {
    expect(() => crearDependencias({ persistencia: 'postgres', ...JWT })).toThrow('DATABASE_URL');
  });

  it('no arranca con un secreto de JWT corto', () => {
    expect(() => crearDependencias({ persistencia: 'memoria', jwtSecreto: 'corto', jwtDuracionMinutos: 60 })).toThrow(
      '32 caracteres',
    );
  });

  it('lee las opciones de las variables de entorno', () => {
    expect(
      opcionesDesdeEntorno({ PERSISTENCIA: 'memoria', JWT_SECRETO: SECRETO_TESTS, JWT_DURACION_MINUTOS: '15' }),
    ).toEqual({ persistencia: 'memoria', databaseUrl: undefined, jwtSecreto: SECRETO_TESTS, jwtDuracionMinutos: 15 });
  });

  it('usa 60 minutos si no se indica la duración del token', () => {
    expect(opcionesDesdeEntorno({ PERSISTENCIA: 'memoria' }).jwtDuracionMinutos).toBe(60);
  });

  it('rechaza un valor de PERSISTENCIA desconocido o vacío', () => {
    expect(() => opcionesDesdeEntorno({ PERSISTENCIA: 'mongo' })).toThrow('memoria o postgres');
    expect(() => opcionesDesdeEntorno({})).toThrow('vacía');
  });

  it('rechaza una duración de token que no es un entero positivo', () => {
    for (const valor of ['0', '-5', '1.5', 'una hora']) {
      expect(() => opcionesDesdeEntorno({ PERSISTENCIA: 'memoria', JWT_DURACION_MINUTOS: valor })).toThrow(
        'JWT_DURACION_MINUTOS',
      );
    }
  });
});

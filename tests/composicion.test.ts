import { describe, expect, it } from 'vitest';
import { crearDependencias, opcionesDesdeEntorno } from '../src/composicion.js';
import { UsuarioRepositorioPg } from '../src/infra/db/usuario-repositorio-pg.js';
import { UsuarioRepositorioMemoria } from '../src/infra/memoria/usuario-repositorio-memoria.js';

describe('composición', () => {
  it('con persistencia memoria usa los repositorios en memoria', async () => {
    const dependencias = crearDependencias({ persistencia: 'memoria' });

    expect(dependencias.usuarios).toBeInstanceOf(UsuarioRepositorioMemoria);
    await dependencias.cerrar();
  });

  it('con persistencia postgres usa los repositorios de PostgreSQL', async () => {
    // El pool no se conecta hasta la primera consulta: no hace falta una base levantada.
    const dependencias = crearDependencias({
      persistencia: 'postgres',
      databaseUrl: 'postgres://usuario:clave@localhost:1/base',
    });

    expect(dependencias.usuarios).toBeInstanceOf(UsuarioRepositorioPg);
    await dependencias.cerrar();
  });

  it('con persistencia postgres exige DATABASE_URL', () => {
    expect(() => crearDependencias({ persistencia: 'postgres' })).toThrow('DATABASE_URL');
  });

  it('lee el modo de la variable PERSISTENCIA', () => {
    expect(opcionesDesdeEntorno({ PERSISTENCIA: 'memoria' })).toEqual({
      persistencia: 'memoria',
      databaseUrl: undefined,
    });
  });

  it('rechaza un valor de PERSISTENCIA desconocido o vacío', () => {
    expect(() => opcionesDesdeEntorno({ PERSISTENCIA: 'mongo' })).toThrow('memoria o postgres');
    expect(() => opcionesDesdeEntorno({})).toThrow('vacía');
  });
});

import { describe, expect, it } from 'vitest';
import { crearDependencias } from '../src/composicion.js';
import { ChoferRepositorioPg } from '../src/infra/db/chofer-repositorio-pg.js';
import { UbicacionRepositorioPgIngenua } from '../src/infra/db/ubicacion-repositorio-pg-ingenua.js';
import { UbicacionRepositorioPg } from '../src/infra/db/ubicacion-repositorio-pg.js';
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

  it('con postgres busca cercanos con el índice, salvo que se pida la versión ingenua (#23)', async () => {
    const base = { persistencia: 'postgres' as const, databaseUrl: 'postgres://usuario:clave@localhost:1/base', ...JWT };
    const conIndice = crearDependencias(base);
    const ingenua = crearDependencias({ ...base, busquedaCercanos: 'ingenua' });

    expect(conIndice.ubicaciones).toBeInstanceOf(UbicacionRepositorioPg);
    expect(conIndice.ubicaciones).not.toBeInstanceOf(UbicacionRepositorioPgIngenua);
    expect(ingenua.ubicaciones).toBeInstanceOf(UbicacionRepositorioPgIngenua);
    await conIndice.cerrar();
    await ingenua.cerrar();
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

  it('con persistencia memoria la base siempre está lista', async () => {
    const dependencias = crearDependencias({ persistencia: 'memoria', ...JWT });

    expect(await dependencias.baseLista()).toBe(true);
    await dependencias.cerrar();
  });

  it('con persistencia postgres, una base que no contesta no está lista', async () => {
    // El puerto 1 no tiene nada escuchando: la conexión falla y no debe lanzar un error.
    const dependencias = crearDependencias({
      persistencia: 'postgres',
      databaseUrl: 'postgres://usuario:clave@localhost:1/base',
      ...JWT,
    });

    expect(await dependencias.baseLista()).toBe(false);
    await dependencias.cerrar();
  });
});

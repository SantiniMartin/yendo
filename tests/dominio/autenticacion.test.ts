import { beforeEach, describe, expect, it } from 'vitest';
import {
  ChoferNoEncontrado,
  CredencialesInvalidas,
  habilitarChofer,
  iniciarSesion,
  registrarChofer,
  registrarPasajero,
  usuarioDelToken,
} from '../../src/dominio/autenticacion.js';
import { DURACION_TOKEN_MINUTOS, dependenciasDePrueba } from '../ayudantes/dependencias.js';

const PAULA = { email: 'Paula@Yendo.test', nombre: ' Paula ', contrasena: 'clave-segura' };
const CARLOS = {
  email: 'carlos@yendo.test',
  nombre: 'Carlos',
  contrasena: 'otra-clave-1',
  vehiculo: { patente: 'ab 123 cd', marca: 'Toyota', modelo: 'Etios', color: 'Blanco' },
};

describe('autenticación', () => {
  let deps: ReturnType<typeof dependenciasDePrueba>;

  beforeEach(() => {
    deps = dependenciasDePrueba();
  });

  describe('registro', () => {
    it('registra un pasajero con el email en minúsculas y la contraseña hasheada', async () => {
      const usuario = await registrarPasajero(deps, PAULA);

      expect(usuario).toMatchObject({ email: 'paula@yendo.test', nombre: 'Paula', rol: 'pasajero' });
      expect(usuario.passwordHash).not.toBe('clave-segura');
      expect(await deps.contrasenas.verificar(usuario.passwordHash, 'clave-segura')).toBe(true);
    });

    it('registra un chofer pendiente de habilitación, con la patente normalizada', async () => {
      const chofer = await registrarChofer(deps, CARLOS);

      expect(chofer.usuario.rol).toBe('chofer');
      expect(chofer.habilitado).toBe(false);
      expect(chofer.vehiculo.patente).toBe('AB123CD');
    });
  });

  describe('login', () => {
    beforeEach(async () => {
      await registrarPasajero(deps, PAULA);
    });

    it('devuelve un token que identifica al usuario y vence en el plazo configurado', async () => {
      const sesion = await iniciarSesion(deps, 'paula@yendo.test', 'clave-segura');

      expect(sesion.usuario.email).toBe('paula@yendo.test');
      expect(sesion.expiraEn).toEqual(new Date(deps.reloj.ahora().getTime() + DURACION_TOKEN_MINUTOS * 60_000));
      expect(await usuarioDelToken(deps, sesion.token)).toEqual(sesion.usuario);
    });

    it('acepta el email con otras mayúsculas o espacios', async () => {
      await expect(iniciarSesion(deps, '  PAULA@yendo.TEST ', 'clave-segura')).resolves.toBeDefined();
    });

    it('rechaza una contraseña incorrecta', async () => {
      await expect(iniciarSesion(deps, 'paula@yendo.test', 'otra')).rejects.toBeInstanceOf(CredencialesInvalidas);
    });

    it('da el mismo error si el email no existe, para no revelar quién está registrado', async () => {
      const error = await iniciarSesion(deps, 'nadie@yendo.test', 'clave-segura').catch((e) => e);
      const otroError = await iniciarSesion(deps, 'paula@yendo.test', 'otra').catch((e) => e);

      expect(error).toBeInstanceOf(CredencialesInvalidas);
      expect(error.message).toBe(otroError.message);
    });

    it('hashea la contraseña aunque el email no exista, para no revelarlo por el tiempo de respuesta', async () => {
      let hasheos = 0;
      const original = deps.contrasenas.hashear.bind(deps.contrasenas);
      deps.contrasenas.hashear = async (c) => {
        hasheos++;
        return original(c);
      };

      await iniciarSesion(deps, 'nadie@yendo.test', 'x').catch(() => {});

      expect(hasheos).toBe(1);
    });

    it('un chofer sin habilitar puede iniciar sesión (lo que no puede es trabajar)', async () => {
      await registrarChofer(deps, CARLOS);

      await expect(iniciarSesion(deps, CARLOS.email, CARLOS.contrasena)).resolves.toBeDefined();
    });
  });

  describe('token', () => {
    it('deja de valer cuando vence', async () => {
      await registrarPasajero(deps, PAULA);
      const { token } = await iniciarSesion(deps, PAULA.email, PAULA.contrasena);

      deps.reloj.adelantar(DURACION_TOKEN_MINUTOS * 60_000 - 1000);
      expect(await usuarioDelToken(deps, token)).not.toBeNull();

      deps.reloj.adelantar(2000);
      expect(await usuarioDelToken(deps, token)).toBeNull();
    });

    it('no vale si el usuario ya no existe', async () => {
      const { token } = await deps.tokens.emitir({ usuarioId: '8d0c6c1e-2b9a-4f43-9a51-6f7f3c1d2e4b', rol: 'admin' });

      expect(await usuarioDelToken(deps, token)).toBeNull();
    });

    it('toma el rol de la base y no el que dice el token', async () => {
      const paula = await registrarPasajero(deps, PAULA);
      // Un token (válido) que dice admin, para un usuario que es pasajero.
      const { token } = await deps.tokens.emitir({ usuarioId: paula.id, rol: 'admin' });

      expect((await usuarioDelToken(deps, token))?.rol).toBe('pasajero');
    });
  });

  describe('habilitación de choferes', () => {
    it('habilita al chofer con la hora del reloj', async () => {
      const { usuario } = await registrarChofer(deps, CARLOS);

      const chofer = await habilitarChofer(deps, usuario.id);

      expect(chofer).toMatchObject({ habilitado: true, habilitadoEn: deps.reloj.ahora() });
    });

    it('falla si el chofer no existe', async () => {
      await expect(habilitarChofer(deps, 'no-existe')).rejects.toBeInstanceOf(ChoferNoEncontrado);
    });
  });
});

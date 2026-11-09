import { SignJWT, UnsecuredJWT } from 'jose';
import { describe, expect, it } from 'vitest';
import { RelojFijo } from '../../src/infra/memoria/reloj-fijo.js';
import { ContrasenasArgon2 } from '../../src/infra/seguridad/contrasenas-argon2.js';
import { TokensJwt } from '../../src/infra/seguridad/tokens-jwt.js';
import { SECRETO_TESTS } from '../ayudantes/dependencias.js';

describe('ContrasenasArgon2', () => {
  const contrasenas = new ContrasenasArgon2();

  it('usa argon2id con el factor de costo declarado', async () => {
    const hash = await contrasenas.hashear('clave-segura');

    expect(hash).toMatch(/^\$argon2id\$v=19\$m=19456,p=1,t=2\$/);
  });

  it('verifica la contraseña correcta y rechaza otra', async () => {
    const hash = await contrasenas.hashear('clave-segura');

    expect(await contrasenas.verificar(hash, 'clave-segura')).toBe(true);
    expect(await contrasenas.verificar(hash, 'clave-Segura')).toBe(false);
  });

  it('dos hashes de la misma contraseña son distintos (sal aleatoria)', async () => {
    expect(await contrasenas.hashear('igual')).not.toBe(await contrasenas.hashear('igual'));
  });

  it('un hash con formato inválido no coincide con nada', async () => {
    expect(await contrasenas.verificar('no-es-un-hash', 'clave')).toBe(false);
  });
});

describe('TokensJwt', () => {
  const reloj = new RelojFijo(new Date('2026-11-06T12:00:00Z'));
  const tokens = new TokensJwt(SECRETO_TESTS, 60, reloj);
  const datos = { usuarioId: '8d0c6c1e-2b9a-4f43-9a51-6f7f3c1d2e4b', rol: 'pasajero' as const };

  it('verifica un token que emitió', async () => {
    const { token } = await tokens.emitir(datos);

    expect(await tokens.verificar(token)).toEqual(datos);
  });

  it('rechaza un token firmado con otro secreto', async () => {
    const otro = new TokensJwt('otro-secreto-distinto-de-32-caracteres-o-mas', 60, reloj);
    const { token } = await otro.emitir(datos);

    expect(await tokens.verificar(token)).toBeNull();
  });

  it('rechaza un token alterado (cambiar el rol rompe la firma)', async () => {
    const { token } = await tokens.emitir(datos);
    const [cabecera, , firma] = token.split('.');
    const cuerpo = Buffer.from(JSON.stringify({ sub: datos.usuarioId, rol: 'admin', iss: 'yendo', exp: 9e9 })).toString(
      'base64url',
    );

    expect(await tokens.verificar(`${cabecera}.${cuerpo}.${firma}`)).toBeNull();
  });

  it('rechaza un token sin firma ("alg": "none")', async () => {
    const token = new UnsecuredJWT({ rol: 'admin' }).setSubject(datos.usuarioId).setIssuer('yendo').setExpirationTime('1h').encode();

    expect(await tokens.verificar(token)).toBeNull();
  });

  it('rechaza un token de otro emisor aunque use el mismo secreto', async () => {
    const token = await new SignJWT({ rol: 'pasajero' })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(datos.usuarioId)
      .setIssuer('otro-sistema')
      .setExpirationTime('1h')
      .sign(new TextEncoder().encode(SECRETO_TESTS));

    expect(await tokens.verificar(token)).toBeNull();
  });

  it('rechaza un rol que no existe', async () => {
    const token = await new SignJWT({ rol: 'superusuario' })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(datos.usuarioId)
      .setIssuer('yendo')
      .setIssuedAt(Math.floor(reloj.ahora().getTime() / 1000))
      .setExpirationTime(Math.floor(reloj.ahora().getTime() / 1000) + 3600)
      .sign(new TextEncoder().encode(SECRETO_TESTS));

    expect(await tokens.verificar(token)).toBeNull();
  });

  it('rechaza basura', async () => {
    expect(await tokens.verificar('esto.no.es-un-jwt')).toBeNull();
    expect(await tokens.verificar('')).toBeNull();
  });
});

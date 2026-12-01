import { describe, expect, it } from 'vitest';
import { CalificacionRepositorioMemoria } from '../../src/infra/memoria/calificacion-repositorio-memoria.js';
import { CobroRepositorioMemoria } from '../../src/infra/memoria/cobro-repositorio-memoria.js';
import { ChoferRepositorioMemoria } from '../../src/infra/memoria/chofer-repositorio-memoria.js';
import { DeduplicadorMemoria } from '../../src/infra/memoria/deduplicador-memoria.js';
import { IdempotenciaRepositorioMemoria } from '../../src/infra/memoria/idempotencia-repositorio-memoria.js';
import { NotificadorMemoria } from '../../src/infra/memoria/notificador-memoria.js';
import { OutboxMemoria } from '../../src/infra/memoria/outbox-memoria.js';
import { PagosSimulados } from '../../src/infra/memoria/pagos-simulados.js';
import { RelojFijo } from '../../src/infra/memoria/reloj-fijo.js';
import { UbicacionRepositorioMemoria } from '../../src/infra/memoria/ubicacion-repositorio-memoria.js';
import { UsuarioRepositorioMemoria } from '../../src/infra/memoria/usuario-repositorio-memoria.js';
import { ViajeRepositorioMemoria } from '../../src/infra/memoria/viaje-repositorio-memoria.js';
import { probarContratoCalificacionRepositorio } from '../contratos/calificacion-repositorio.js';
import { probarContratoCobroRepositorio } from '../contratos/cobro-repositorio.js';
import { probarContratoChoferRepositorio } from '../contratos/chofer-repositorio.js';
import { probarContratoDeduplicador } from '../contratos/deduplicador.js';
import { probarContratoOutbox } from '../contratos/outbox.js';
import { probarContratoUbicacionRepositorio } from '../contratos/ubicacion-repositorio.js';
import { probarContratoIdempotenciaRepositorio } from '../contratos/idempotencia-repositorio.js';
import { probarContratoUsuarioRepositorio } from '../contratos/usuario-repositorio.js';
import { probarContratoViajeRepositorio } from '../contratos/viaje-repositorio.js';

probarContratoUsuarioRepositorio('memoria', async () => new UsuarioRepositorioMemoria());

probarContratoChoferRepositorio('memoria', async () => {
  const usuarios = new UsuarioRepositorioMemoria();
  return { usuarios, choferes: new ChoferRepositorioMemoria(usuarios) };
});

probarContratoViajeRepositorio('memoria', async () => {
  const usuarios = new UsuarioRepositorioMemoria();
  const choferes = new ChoferRepositorioMemoria(usuarios);
  return { usuarios, choferes, viajes: new ViajeRepositorioMemoria(choferes, new OutboxMemoria()) };
});

probarContratoUbicacionRepositorio('memoria', async () => {
  const usuarios = new UsuarioRepositorioMemoria();
  const choferes = new ChoferRepositorioMemoria(usuarios);
  const viajes = new ViajeRepositorioMemoria(choferes, new OutboxMemoria());
  return { usuarios, choferes, viajes, ubicaciones: new UbicacionRepositorioMemoria(choferes, viajes) };
});

probarContratoOutbox('memoria', async () => {
  const usuarios = new UsuarioRepositorioMemoria();
  const choferes = new ChoferRepositorioMemoria(usuarios);
  const outbox = new OutboxMemoria();
  return { usuarios, choferes, outbox, viajes: new ViajeRepositorioMemoria(choferes, outbox) };
});

probarContratoDeduplicador('memoria', async () => new DeduplicadorMemoria());

probarContratoIdempotenciaRepositorio('memoria', async () => ({
  idempotencia: new IdempotenciaRepositorioMemoria(),
  usuarios: new UsuarioRepositorioMemoria(),
}));

probarContratoCalificacionRepositorio('memoria', async () => {
  const usuarios = new UsuarioRepositorioMemoria();
  const choferes = new ChoferRepositorioMemoria(usuarios);
  const outbox = new OutboxMemoria();
  return {
    usuarios,
    choferes,
    outbox,
    viajes: new ViajeRepositorioMemoria(choferes, outbox),
    calificaciones: new CalificacionRepositorioMemoria(outbox),
  };
});

describe('RelojFijo', () => {
  it('marca la misma hora hasta que se lo adelanta', () => {
    const reloj = new RelojFijo(new Date('2026-11-04T10:00:00Z'));

    expect(reloj.ahora()).toEqual(new Date('2026-11-04T10:00:00Z'));
    reloj.adelantar(30_000);
    expect(reloj.ahora()).toEqual(new Date('2026-11-04T10:00:30Z'));
  });

  it('no deja cambiar la hora modificando la fecha devuelta', () => {
    const reloj = new RelojFijo(new Date('2026-11-04T10:00:00Z'));

    reloj.ahora().setFullYear(1999);

    expect(reloj.ahora()).toEqual(new Date('2026-11-04T10:00:00Z'));
  });
});

describe('NotificadorMemoria', () => {
  it('guarda las notificaciones de cada destinatario', async () => {
    const notificador = new NotificadorMemoria();

    await notificador.notificar({ destinatarioId: 'a', tipo: 'oferta-nueva', datos: { viajeId: 'v1' } });
    await notificador.notificar({ destinatarioId: 'b', tipo: 'viaje-aceptado', datos: {} });

    expect(notificador.para('a')).toEqual([
      { destinatarioId: 'a', tipo: 'oferta-nueva', datos: { viajeId: 'v1' } },
    ]);
  });
});

describe('PagosSimulados', () => {
  const cobro = { viajeId: 'v1', pasajeroId: 'p1', montoCentavos: 150_000, clave: 'viaje-v1-intento-1' };

  it('aprueba los cobros y los registra', async () => {
    const pagos = new PagosSimulados();

    const resultado = await pagos.cobrar(cobro);

    expect(resultado.aprobado).toBe(true);
    expect(pagos.intentos).toEqual([cobro]);
  });

  it('rechaza solo el próximo cobro cuando se le pide', async () => {
    const pagos = new PagosSimulados();
    pagos.rechazarProximo('Tarjeta vencida');

    expect(await pagos.cobrar(cobro)).toEqual({ aprobado: false, motivo: 'Tarjeta vencida' });
    expect((await pagos.cobrar({ ...cobro, clave: 'viaje-v1-intento-2' })).aprobado).toBe(true);
  });

  it('con la misma clave devuelve el mismo resultado y no cobra de nuevo', async () => {
    const pagos = new PagosSimulados();

    const primero = await pagos.cobrar(cobro);
    const repetido = await pagos.cobrar(cobro);

    expect(repetido).toEqual(primero);
    expect(pagos.intentos).toHaveLength(2);
    expect(pagos.cobrados).toHaveLength(1);
  });

  it('puede no contestar (timeout) y después contestar normalmente', async () => {
    const pagos = new PagosSimulados();
    pagos.fallarProximos(1);

    await expect(pagos.cobrar(cobro)).rejects.toThrow('timeout');
    expect((await pagos.cobrar(cobro)).aprobado).toBe(true);
  });
});

probarContratoCobroRepositorio('memoria', async () => {
  const usuarios = new UsuarioRepositorioMemoria();
  const choferes = new ChoferRepositorioMemoria(usuarios);
  const outbox = new OutboxMemoria();
  return {
    usuarios,
    choferes,
    outbox,
    viajes: new ViajeRepositorioMemoria(choferes, outbox),
    cobros: new CobroRepositorioMemoria(outbox),
  };
});

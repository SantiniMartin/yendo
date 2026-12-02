import { beforeEach, describe, expect, it } from 'vitest';
import type { ChoferRepositorio } from '../../src/dominio/puertos/choferes.js';
import type { Punto } from '../../src/dominio/puertos/distancias.js';
import type { UbicacionRepositorio } from '../../src/dominio/puertos/ubicaciones.js';
import type { UsuarioRepositorio } from '../../src/dominio/puertos/usuarios.js';
import type { ViajeRepositorio } from '../../src/dominio/puertos/viajes.js';
import type { CriterioCercanos } from '../../src/dominio/ubicacion.js';
import { DESTINO_DE_PRUEBA, ESTIMACION_DE_PRUEBA } from '../ayudantes/viajes.js';

export interface RepositoriosUbicaciones {
  ubicaciones: UbicacionRepositorio;
  choferes: ChoferRepositorio;
  usuarios: UsuarioRepositorio;
  viajes: ViajeRepositorio;
}

// Contrato de UbicacionRepositorio: lo corren la versión en memoria y la de
// PostgreSQL (#19). Las distancias no se comparan exactas: PostGIS mide sobre
// el elipsoide y la versión en memoria sobre una esfera.
export function probarContratoUbicacionRepositorio(nombre: string, crear: () => Promise<RepositoriosUbicaciones>) {
  const AHORA = new Date('2026-11-19T15:00:00Z');
  const ANTES = new Date('2026-11-19T14:59:00Z');
  // El Obelisco, y puntos hacia el norte: 0,001 grados de latitud son unos 111 m.
  const OBELISCO: Punto = { lat: -34.6037, lng: -58.3816 };
  const alNorte = (grados: number): Punto => ({ lat: OBELISCO.lat + grados, lng: OBELISCO.lng });

  describe(`UbicacionRepositorio (${nombre})`, () => {
    let repos: RepositoriosUbicaciones;
    let siguiente = 0;

    beforeEach(async () => {
      repos = await crear();
    });

    // Un chofer habilitado y disponible, que puede recibir viajes.
    async function choferListo(): Promise<string> {
      const numero = ++siguiente;
      const chofer = await repos.choferes.registrar(
        { email: `chofer${numero}@yendo.test`, nombre: `Chofer ${numero}`, passwordHash: 'h', rol: 'chofer' },
        { patente: `AB${String(numero).padStart(3, '0')}CD`, marca: 'Fiat', modelo: 'Cronos', color: 'Gris' },
      );
      await repos.choferes.habilitar(chofer.usuario.id, ANTES);
      await repos.choferes.cambiarDisponibilidad(chofer.usuario.id, true);
      return chofer.usuario.id;
    }

    const criterio = (cambios: Partial<CriterioCercanos> = {}): CriterioCercanos => ({
      punto: OBELISCO,
      radioMetros: 3000,
      limite: 10,
      desde: ANTES,
      ...cambios,
    });
    const idsCercanos = async (cambios?: Partial<CriterioCercanos>) =>
      (await repos.ubicaciones.buscarCercanos(criterio(cambios))).map((c) => c.choferId);

    describe('registrar y ultima', () => {
      it('un chofer que nunca mandó su ubicación no tiene última', async () => {
        expect(await repos.ubicaciones.ultima(await choferListo())).toBeNull();
      });

      it('devuelve null para un id inválido', async () => {
        expect(await repos.ubicaciones.ultima('no-es-un-uuid')).toBeNull();
      });

      it('guarda la ubicación con la fecha que se le pasa', async () => {
        const chofer = await choferListo();

        await repos.ubicaciones.registrar(chofer, OBELISCO, AHORA);

        expect(await repos.ubicaciones.ultima(chofer)).toEqual({ choferId: chofer, punto: OBELISCO, registradaEn: AHORA });
      });

      it('la nueva reemplaza a la anterior', async () => {
        const chofer = await choferListo();
        await repos.ubicaciones.registrar(chofer, OBELISCO, ANTES);

        await repos.ubicaciones.registrar(chofer, alNorte(0.01), AHORA);

        expect((await repos.ubicaciones.ultima(chofer))?.punto).toEqual(alNorte(0.01));
      });

      it('una ubicación que llega tarde, con fecha anterior, no pisa la más nueva', async () => {
        const chofer = await choferListo();
        await repos.ubicaciones.registrar(chofer, alNorte(0.01), AHORA);

        await repos.ubicaciones.registrar(chofer, OBELISCO, ANTES);

        expect(await repos.ubicaciones.ultima(chofer)).toEqual({
          choferId: chofer,
          punto: alNorte(0.01),
          registradaEn: AHORA,
        });
      });

      it('no deja cambiar lo guardado modificando lo devuelto', async () => {
        const chofer = await choferListo();
        await repos.ubicaciones.registrar(chofer, OBELISCO, AHORA);

        const ultima = (await repos.ubicaciones.ultima(chofer))!;
        ultima.punto.lat = 0;
        ultima.registradaEn.setFullYear(1999);

        expect(await repos.ubicaciones.ultima(chofer)).toEqual({ choferId: chofer, punto: OBELISCO, registradaEn: AHORA });
      });
    });

    describe('buscarCercanos', () => {
      it('devuelve los que están dentro del radio, del más cercano al más lejano', async () => {
        const [aMil, aQuinientos, aCinco] = [await choferListo(), await choferListo(), await choferListo()];
        await repos.ubicaciones.registrar(aMil, alNorte(0.009), AHORA);
        await repos.ubicaciones.registrar(aQuinientos, alNorte(0.0045), AHORA);
        await repos.ubicaciones.registrar(aCinco, alNorte(0.045), AHORA);

        const cercanos = await repos.ubicaciones.buscarCercanos(criterio());

        expect(cercanos.map((c) => c.choferId)).toEqual([aQuinientos, aMil]);
        expect(cercanos[0]).toMatchObject({ choferId: aQuinientos, punto: alNorte(0.0045), registradaEn: AHORA });
        // 0,0045 grados son unos 500 m, y 0,009 unos 1000 m (con 1% de margen).
        expect(Math.abs(cercanos[0]!.distanciaMetros - 499)).toBeLessThan(5);
        expect(Math.abs(cercanos[1]!.distanciaMetros - 999)).toBeLessThan(10);
      });

      it('un radio más grande incluye a los más lejanos', async () => {
        const chofer = await choferListo();
        await repos.ubicaciones.registrar(chofer, alNorte(0.045), AHORA);

        expect(await idsCercanos({ radioMetros: 3000 })).toEqual([]);
        expect(await idsCercanos({ radioMetros: 6000 })).toEqual([chofer]);
      });

      it('devuelve como mucho `limite`, los más cercanos', async () => {
        const choferes = [await choferListo(), await choferListo(), await choferListo()];
        for (const [i, chofer] of choferes.entries()) {
          await repos.ubicaciones.registrar(chofer, alNorte(0.001 * (i + 1)), AHORA);
        }

        expect(await idsCercanos({ limite: 2 })).toEqual(choferes.slice(0, 2));
      });

      it('a igual distancia, ordena por id', async () => {
        const choferes = [await choferListo(), await choferListo(), await choferListo()];
        for (const chofer of choferes) await repos.ubicaciones.registrar(chofer, alNorte(0.001), AHORA);

        expect(await idsCercanos()).toEqual([...choferes].sort());
      });

      it('deja afuera a los que no mandan su ubicación desde `desde`', async () => {
        const [reciente, viejo] = [await choferListo(), await choferListo()];
        await repos.ubicaciones.registrar(reciente, alNorte(0.002), AHORA);
        await repos.ubicaciones.registrar(viejo, alNorte(0.001), new Date('2026-11-19T14:50:00Z'));

        expect(await idsCercanos({ desde: ANTES })).toEqual([reciente]);
      });

      it('deja afuera a los que dejaron de estar disponibles', async () => {
        const [disponible, noDisponible] = [await choferListo(), await choferListo()];
        await repos.ubicaciones.registrar(disponible, alNorte(0.002), AHORA);
        await repos.ubicaciones.registrar(noDisponible, alNorte(0.001), AHORA);

        await repos.choferes.cambiarDisponibilidad(noDisponible, false);

        expect(await idsCercanos()).toEqual([disponible]);
      });

      it('deja afuera a los que están en un viaje, y los vuelve a incluir cuando termina', async () => {
        const [libre, enViaje] = [await choferListo(), await choferListo()];
        await repos.ubicaciones.registrar(libre, alNorte(0.002), AHORA);
        await repos.ubicaciones.registrar(enViaje, alNorte(0.001), AHORA);
        const pasajero = await repos.usuarios.crear({
          email: 'paula@yendo.test',
          nombre: 'Paula',
          passwordHash: 'h',
          rol: 'pasajero',
        });
        const viaje = await repos.viajes.crear({
          pasajeroId: pasajero.id,
          origen: OBELISCO,
          destino: DESTINO_DE_PRUEBA,
          estimacion: ESTIMACION_DE_PRUEBA,
          solicitadoEn: AHORA,
        });

        await repos.viajes.aceptar(viaje.id, enViaje, AHORA);
        expect(await idsCercanos()).toEqual([libre]);

        await repos.viajes.cambiarEstado(viaje.id, {
          hacia: 'cancelado_por_chofer',
          actor: 'chofer',
          fecha: AHORA,
          motivo: 'Se pinchó una goma',
        });
        expect(await idsCercanos()).toEqual([enViaje, libre]);
      });

      it('sin choferes cerca devuelve una lista vacía', async () => {
        expect(await idsCercanos()).toEqual([]);
      });
    });

    describe('metrosRecorridos (#27)', () => {
      const minuto = (n: number) => new Date(ANTES.getTime() + n * 60_000);

      it('suma los tramos entre ubicaciones, en el orden en que se registraron', async () => {
        const choferId = await choferListo();
        // Tres tramos de 0,001 grados hacia el norte: unos 333 m en total.
        // Se registran desordenados: el recorrido sigue las fechas.
        await repos.ubicaciones.registrar(choferId, alNorte(0.002), minuto(2));
        await repos.ubicaciones.registrar(choferId, OBELISCO, minuto(0));
        await repos.ubicaciones.registrar(choferId, alNorte(0.003), minuto(3));
        await repos.ubicaciones.registrar(choferId, alNorte(0.001), minuto(1));

        const metros = await repos.ubicaciones.metrosRecorridos(choferId, minuto(0), minuto(3));

        expect(metros).toBeGreaterThan(330);
        expect(metros).toBeLessThan(336);
      });

      it('si va y vuelve, cuenta la ida y la vuelta', async () => {
        const choferId = await choferListo();
        await repos.ubicaciones.registrar(choferId, OBELISCO, minuto(0));
        await repos.ubicaciones.registrar(choferId, alNorte(0.001), minuto(1));
        await repos.ubicaciones.registrar(choferId, OBELISCO, minuto(2));

        const metros = await repos.ubicaciones.metrosRecorridos(choferId, minuto(0), minuto(2));

        expect(metros).toBeGreaterThan(220);
        expect(metros).toBeLessThan(224);
      });

      it('solo cuenta las ubicaciones del tramo y de ese chofer', async () => {
        const choferId = await choferListo();
        const otro = await choferListo();
        await repos.ubicaciones.registrar(choferId, alNorte(0.01), minuto(-1));
        await repos.ubicaciones.registrar(choferId, OBELISCO, minuto(0));
        await repos.ubicaciones.registrar(choferId, alNorte(0.001), minuto(1));
        await repos.ubicaciones.registrar(choferId, alNorte(0.01), minuto(5));
        await repos.ubicaciones.registrar(otro, alNorte(0.005), minuto(1));

        const metros = await repos.ubicaciones.metrosRecorridos(choferId, minuto(0), minuto(1));

        expect(metros).toBeGreaterThan(110);
        expect(metros).toBeLessThan(112);
      });

      it('con menos de dos ubicaciones en el tramo no hay recorrido: null', async () => {
        const choferId = await choferListo();
        expect(await repos.ubicaciones.metrosRecorridos(choferId, minuto(0), minuto(3))).toBeNull();

        await repos.ubicaciones.registrar(choferId, OBELISCO, minuto(1));
        expect(await repos.ubicaciones.metrosRecorridos(choferId, minuto(0), minuto(3))).toBeNull();
      });
    });
    describe('aplicarRetencion y resumenesDiarios (#22)', () => {
      // Días viejos, en la hora de Argentina (UTC-3): el 10/11 a las 9, 10 y 11 h.
      const el10 = (hora: number, minuto = 0) => new Date(Date.UTC(2026, 10, 10, hora + 3, minuto));
      // El corte: el 13/11 a la medianoche de Argentina.
      const CORTE = new Date('2026-11-13T03:00:00Z');

      async function viajeAceptado(choferId: string) {
        const pasajero = await repos.usuarios.crear({
          email: `pasajero${++siguiente}@yendo.test`,
          nombre: 'Paula',
          passwordHash: 'h',
          rol: 'pasajero',
        });
        const viaje = await repos.viajes.crear({
          pasajeroId: pasajero.id,
          origen: OBELISCO,
          destino: DESTINO_DE_PRUEBA,
          estimacion: ESTIMACION_DE_PRUEBA,
          solicitadoEn: AHORA,
        });
        await repos.viajes.aceptar(viaje.id, choferId, AHORA);
        return viaje.id;
      }

      it('resume por día los puntos anteriores al corte y los borra; deja los posteriores', async () => {
        const choferId = await choferListo();
        // El 10/11: ida y vuelta de 0,001 grados (unos 222 m), desordenados.
        await repos.ubicaciones.registrar(choferId, alNorte(0.001), el10(10));
        await repos.ubicaciones.registrar(choferId, OBELISCO, el10(9));
        await repos.ubicaciones.registrar(choferId, OBELISCO, el10(11));
        // Uno después del corte: queda crudo.
        await repos.ubicaciones.registrar(choferId, OBELISCO, AHORA);

        const resultado = await repos.ubicaciones.aplicarRetencion(CORTE);

        expect(resultado).toEqual({ ubicacionesBorradas: 3, diasResumidos: 1 });
        const [resumen, ...otros] = await repos.ubicaciones.resumenesDiarios(choferId);
        expect(otros).toEqual([]);
        expect(resumen).toMatchObject({ choferId, dia: '2026-11-10', puntos: 3, primera: el10(9), ultima: el10(11) });
        expect(resumen!.metros).toBeGreaterThanOrEqual(221);
        expect(resumen!.metros).toBeLessThanOrEqual(223);
        // Los puntos del 10/11 ya no están; el de después del corte, sí.
        expect(await repos.ubicaciones.metrosRecorridos(choferId, el10(0), el10(23))).toBeNull();
        await repos.ubicaciones.registrar(choferId, alNorte(0.001), new Date(AHORA.getTime() + 60_000));
        expect(await repos.ubicaciones.metrosRecorridos(choferId, AHORA, new Date(AHORA.getTime() + 60_000))).toBeGreaterThan(100);
      });

      it('no toca la última ubicación de cada chofer, aunque sea vieja', async () => {
        const choferId = await choferListo();
        await repos.ubicaciones.registrar(choferId, OBELISCO, el10(9));

        await repos.ubicaciones.aplicarRetencion(CORTE);

        expect((await repos.ubicaciones.ultima(choferId))?.registradaEn).toEqual(el10(9));
      });

      it('cuenta el día en la hora de Argentina y separa por chofer', async () => {
        const [uno, otro] = [await choferListo(), await choferListo()];
        // 22 h del 10/11 en Argentina (01:00 UTC del 11/11) y 01 h del 11/11.
        await repos.ubicaciones.registrar(uno, OBELISCO, el10(22));
        await repos.ubicaciones.registrar(uno, OBELISCO, el10(25));
        await repos.ubicaciones.registrar(otro, OBELISCO, el10(9));

        const resultado = await repos.ubicaciones.aplicarRetencion(CORTE);

        expect(resultado).toEqual({ ubicacionesBorradas: 3, diasResumidos: 3 });
        expect((await repos.ubicaciones.resumenesDiarios(uno)).map((r) => [r.dia, r.puntos, r.metros])).toEqual([
          ['2026-11-10', 1, 0],
          ['2026-11-11', 1, 0],
        ]);
        expect((await repos.ubicaciones.resumenesDiarios(otro)).map((r) => r.dia)).toEqual(['2026-11-10']);
      });

      it('deja los puntos de un chofer con un viaje activo, y los resume cuando el viaje termina', async () => {
        const choferId = await choferListo();
        await repos.ubicaciones.registrar(choferId, OBELISCO, el10(9));
        await repos.ubicaciones.registrar(choferId, alNorte(0.001), el10(10));
        const viajeId = await viajeAceptado(choferId);

        expect(await repos.ubicaciones.aplicarRetencion(CORTE)).toEqual({ ubicacionesBorradas: 0, diasResumidos: 0 });
        expect(await repos.ubicaciones.resumenesDiarios(choferId)).toEqual([]);

        await repos.viajes.cambiarEstado(viajeId, {
          hacia: 'cancelado_por_chofer',
          actor: 'chofer',
          fecha: AHORA,
          motivo: 'Se pinchó una goma',
        });

        expect(await repos.ubicaciones.aplicarRetencion(CORTE)).toEqual({ ubicacionesBorradas: 2, diasResumidos: 1 });
      });

      it('aplicarla dos veces seguidas no cambia nada la segunda vez', async () => {
        const choferId = await choferListo();
        await repos.ubicaciones.registrar(choferId, OBELISCO, el10(9));
        await repos.ubicaciones.registrar(choferId, alNorte(0.001), el10(10));
        await repos.ubicaciones.aplicarRetencion(CORTE);
        const antes = await repos.ubicaciones.resumenesDiarios(choferId);

        expect(await repos.ubicaciones.aplicarRetencion(CORTE)).toEqual({ ubicacionesBorradas: 0, diasResumidos: 0 });
        expect(await repos.ubicaciones.resumenesDiarios(choferId)).toEqual(antes);
      });

      it('si el día ya tenía resumen, le suma los puntos nuevos', async () => {
        const choferId = await choferListo();
        await repos.ubicaciones.registrar(choferId, OBELISCO, el10(9));
        await repos.ubicaciones.registrar(choferId, alNorte(0.001), el10(9, 30));
        await repos.ubicaciones.aplicarRetencion(CORTE);
        // Puntos del mismo día que habían quedado (por ejemplo, de un viaje
        // que seguía activo) se resumen en una pasada posterior.
        await repos.ubicaciones.registrar(choferId, OBELISCO, el10(8));
        await repos.ubicaciones.registrar(choferId, alNorte(0.001), el10(12));

        expect(await repos.ubicaciones.aplicarRetencion(CORTE)).toEqual({ ubicacionesBorradas: 2, diasResumidos: 1 });

        const [resumen] = await repos.ubicaciones.resumenesDiarios(choferId);
        expect(resumen).toMatchObject({ puntos: 4, primera: el10(8), ultima: el10(12) });
        expect(resumen!.metros).toBeGreaterThanOrEqual(220);
        expect(resumen!.metros).toBeLessThanOrEqual(224);
      });

      it('sin puntos viejos no hace nada', async () => {
        const choferId = await choferListo();
        await repos.ubicaciones.registrar(choferId, OBELISCO, AHORA);

        expect(await repos.ubicaciones.aplicarRetencion(CORTE)).toEqual({ ubicacionesBorradas: 0, diasResumidos: 0 });
      });

      it('resumenesDiarios de un id inválido o sin resúmenes devuelve una lista vacía', async () => {
        expect(await repos.ubicaciones.resumenesDiarios('no-es-un-id')).toEqual([]);
        expect(await repos.ubicaciones.resumenesDiarios(await choferListo())).toEqual([]);
      });
    });
  });
}

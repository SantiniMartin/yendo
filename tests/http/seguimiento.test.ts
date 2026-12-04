import http from 'node:http';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Viaje } from '../../src/dominio/viaje.js';
import { appDePrueba, type Sesion } from '../ayudantes/http.js';
import { abrirSse, levantar, type ConexionSse, type MensajeRecibido } from '../ayudantes/sse.js';
import { ORIGEN_DE_PRUEBA } from '../ayudantes/viajes.js';

// Seguimiento del viaje en tiempo real con Server-Sent Events (#21), contra
// un servidor de verdad. El despachador de eventos no corre solo en los tests:
// entregar() hace una pasada, como haría el servidor cada medio segundo.

describe('GET /viajes/:id/seguimiento', () => {
  let contexto: ReturnType<typeof appDePrueba>;
  let servidor: Awaited<ReturnType<typeof levantar>>;
  let pasajero: Sesion;
  let chofer: Sesion;
  let viaje: Viaje;
  const abiertas: ConexionSse[] = [];

  beforeEach(async () => {
    contexto = appDePrueba();
    servidor = await levantar(contexto.app);
    pasajero = await contexto.crearUsuario('pasajero');
    chofer = await contexto.crearChofer({ listo: true });
    viaje = await contexto.crearViaje(pasajero);
  });

  afterEach(async () => {
    for (const conexion of abiertas.splice(0)) conexion.cerrar();
    await servidor.cerrar();
  });

  async function seguir(sesion: Sesion, ultimoId?: string, viajeId = viaje.id) {
    const conexion = await abrirSse(`${servidor.url}/viajes/${viajeId}/seguimiento`, sesion.token, ultimoId);
    abiertas.push(conexion);
    return conexion;
  }
  const paso = (nombre: string, sesion = chofer) =>
    request(contexto.app).post(`/viajes/${viaje.id}/${nombre}`).set('Authorization', `Bearer ${sesion.token}`);
  const entregar = () => contexto.deps.despachador.procesar();
  const conEstado = (estado: string) => (m: MensajeRecibido) =>
    m.evento === 'estado' && (m.datos as { estado: string }).estado === estado;

  it('abre un flujo de eventos y lo primero que manda es el viaje', async () => {
    const conexion = await seguir(pasajero);

    expect(conexion.estado).toBe(200);
    expect(conexion.encabezados.get('content-type')).toMatch(/^text\/event-stream/);
    expect(conexion.encabezados.get('cache-control')).toContain('no-cache');
    const primero = await conexion.esperar((m) => m.evento === 'viaje');
    expect(primero.datos).toMatchObject({ id: viaje.id, estado: 'solicitado' });
    expect(conexion.reintentoMs).toBe(3000);
  });

  it('cada cambio de estado llega en vivo, con id', async () => {
    const conexion = await seguir(pasajero);
    await conexion.esperar((m) => m.evento === 'viaje');

    await paso('aceptar');
    await entregar();

    const asignado = await conexion.esperar(conEstado('asignado'));
    expect(asignado.id).toEqual(expect.any(String));
    expect(asignado.datos).toMatchObject({ tipo: 'ViajeAsignado', viajeId: viaje.id, choferId: chofer.usuario.id });
  });

  it('la ubicación del chofer llega mientras el viaje está activo; la de otro chofer, nunca', async () => {
    const otro = await contexto.crearChofer({ listo: true });
    const conexion = await seguir(pasajero);
    await paso('aceptar');
    await entregar();
    await conexion.esperar(conEstado('asignado'));

    const ubicar = (sesion: Sesion, lat: number) =>
      request(contexto.app)
        .put(`/choferes/${sesion.usuario.id}/ubicacion`)
        .set('Authorization', `Bearer ${sesion.token}`)
        .send({ lat, lng: ORIGEN_DE_PRUEBA.lng });
    await ubicar(otro, -34.7);
    await ubicar(chofer, -34.61);

    const ubicacion = await conexion.esperar((m) => m.evento === 'ubicacion');
    expect(ubicacion.datos).toMatchObject({ lat: -34.61, lng: ORIGEN_DE_PRUEBA.lng });
    expect(ubicacion.id).toBeUndefined();
    expect(conexion.mensajes.filter((m) => m.evento === 'ubicacion')).toHaveLength(1);
  });

  it('al reconectarse con Last-Event-ID recibe lo que se perdió, sin repetir lo que ya tenía', async () => {
    const primera = await seguir(pasajero);
    await paso('aceptar');
    await entregar();
    const asignado = await primera.esperar(conEstado('asignado'));

    // Se corta la conexión (un túnel) y mientras tanto el viaje avanza.
    primera.cerrar();
    await paso('en-camino');
    await paso('iniciar');
    await entregar();

    const segunda = await seguir(pasajero, asignado.id);

    await segunda.esperar(conEstado('en_curso'));
    const estados = segunda.mensajes.filter((m) => m.evento === 'estado').map((m) => (m.datos as { estado: string }).estado);
    expect(estados).toEqual(['chofer_en_camino', 'en_curso']);
    expect(segunda.mensajes[0]!.evento).toBe('viaje');
  });

  it('reconectarse con un id desconocido manda todos los eventos del viaje', async () => {
    await paso('aceptar');
    await entregar();

    const conexion = await seguir(pasajero, '8d0c6c1e-2b9a-4f43-9a51-6f7f3c1d2e4b');

    await conexion.esperar(conEstado('asignado'));
  });

  it('cuando el viaje termina, manda el final y cierra la conexión', async () => {
    await paso('aceptar');
    await paso('en-camino');
    await paso('iniciar');
    const conexion = await seguir(pasajero);
    await conexion.esperar((m) => m.evento === 'viaje');

    await paso('finalizar');
    await entregar();

    const final = await conexion.esperar(conEstado('finalizado'));
    expect(final.datos).toMatchObject({ tarifaFinalCentavos: expect.any(Number) });
    await conexion.terminada;
    expect(contexto.deps.seguimiento.cantidad()).toBe(0);
  });

  it('un viaje que ya terminó manda el viaje y cierra', async () => {
    await paso('cancelar', pasajero).send({ motivo: 'Ya no lo necesito' });

    const conexion = await seguir(pasajero);
    await conexion.terminada;

    expect(conexion.mensajes.map((m) => m.evento)).toEqual(['viaje']);
  });

  it('otro pasajero no puede seguir el viaje: 404', async () => {
    const otro = await contexto.crearUsuario('pasajero');

    expect((await seguir(otro)).estado).toBe(404);
  });

  it('el chofer lo puede seguir cuando lo acepta; el operador, siempre', async () => {
    const operador = await contexto.crearUsuario('operador');
    expect((await seguir(chofer)).estado).toBe(404);
    expect((await seguir(operador)).estado).toBe(200);

    await paso('aceptar');

    expect((await seguir(chofer)).estado).toBe(200);
  });

  it('sin token: 401', async () => {
    const respuesta = await fetch(`${servidor.url}/viajes/${viaje.id}/seguimiento`);

    expect(respuesta.status).toBe(401);
  });

  it('limita las conexiones abiertas por usuario: 429', async () => {
    contexto.deps.seguimiento.opciones.maximoPorUsuario = 2;
    await seguir(pasajero);
    await seguir(pasajero);

    const tercera = await seguir(pasajero);

    expect(tercera.estado).toBe(429);
  });

  it('si el cliente se va mientras se busca el viaje, la conexión no queda contada', async () => {
    // La búsqueda del viaje tarda: el cliente corta en el medio. Pasa en la
    // web con cada recarga (y en desarrollo, React abre y cierra el
    // seguimiento al montar). Antes quedaba contada para siempre y, después de
    // unas cuantas, el usuario recibía 429.
    const viajes = contexto.deps.viajes;
    const buscarPorId = viajes.buscarPorId.bind(viajes);
    let avisarQueEmpezo!: () => void;
    const empezo = new Promise<void>((resolver) => (avisarQueEmpezo = resolver));
    let soltar!: () => void;
    const demora = new Promise<void>((resolver) => (soltar = resolver));
    viajes.buscarPorId = async (id: string) => {
      avisarQueEmpezo();
      await demora;
      return buscarPorId(id);
    };

    const pedido = http.get(`${servidor.url}/viajes/${viaje.id}/seguimiento`, {
      headers: { Authorization: `Bearer ${pasajero.token}` },
    });
    pedido.on('error', () => {});
    await empezo;
    pedido.destroy();
    await new Promise((resolver) => setTimeout(resolver, 20));
    viajes.buscarPorId = buscarPorId;
    soltar();
    await new Promise((resolver) => setTimeout(resolver, 50));

    expect(contexto.deps.seguimiento.cantidad()).toBe(0);
  });

  it('manda un latido para que la conexión no parezca muerta', async () => {
    contexto.deps.seguimiento.opciones.latidoMs = 20;
    const conexion = await seguir(pasajero);

    await new Promise((resolver) => setTimeout(resolver, 80));

    expect(conexion.comentarios).toContain('latido');
  });

  it('al apagar el servidor se cierran todas las conexiones', async () => {
    const conexion = await seguir(pasajero);
    await conexion.esperar((m) => m.evento === 'viaje');

    contexto.deps.seguimiento.cerrarTodas();

    await conexion.terminada;
    expect(contexto.deps.seguimiento.cantidad()).toBe(0);
  });

  it('si el cliente se va, deja de estar registrado', async () => {
    const conexion = await seguir(pasajero);
    await conexion.esperar((m) => m.evento === 'viaje');
    expect(contexto.deps.seguimiento.cantidad()).toBe(1);

    conexion.cerrar();
    await new Promise((resolver) => setTimeout(resolver, 50));

    expect(contexto.deps.seguimiento.cantidad()).toBe(0);
  });
});

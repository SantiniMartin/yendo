import { describe, expect, it } from 'vitest';
import { ChoferNoEncontrado } from '../../src/dominio/autenticacion.js';
import { buscarChoferesCercanos, registrarUbicacion } from '../../src/dominio/operaciones-ubicacion.js';
import { CANDIDATOS_A_ORDENAR } from '../../src/dominio/promedio.js';
import type { UbicacionRepositorio } from '../../src/dominio/puertos/ubicaciones.js';
import { ANTIGUEDAD_MAXIMA_UBICACION_MS, type CriterioCercanos } from '../../src/dominio/ubicacion.js';
import { dependenciasDePrueba } from '../ayudantes/dependencias.js';

// Los casos de uso de las ubicaciones (#19). Lo que pasa por HTTP está en
// tests/http/ubicaciones.test.ts; acá, lo que no se alcanza desde afuera.

const OBELISCO = { lat: -34.6037, lng: -58.3816 };

describe('registrarUbicacion', () => {
  it('lanza ChoferNoEncontrado para un chofer que no existe', async () => {
    const deps = dependenciasDePrueba();

    await expect(registrarUbicacion(deps, '8d0c6c1e-2b9a-4f43-9a51-6f7f3c1d2e4b', OBELISCO)).rejects.toBeInstanceOf(
      ChoferNoEncontrado,
    );
  });
});

describe('buscarChoferesCercanos', () => {
  it('le pide al repositorio las ubicaciones de los últimos dos minutos, y candidatos de sobra para ordenar', async () => {
    const deps = dependenciasDePrueba();
    let pedido: CriterioCercanos | undefined;
    const ubicaciones: UbicacionRepositorio = {
      registrar: async () => {},
      ultima: async () => null,
      metrosRecorridos: async () => null,
      aplicarRetencion: async () => ({ ubicacionesBorradas: 0, diasResumidos: 0 }),
      resumenesDiarios: async () => [],
      buscarCercanos: async (criterio) => {
        pedido = criterio;
        return [];
      },
    };

    await buscarChoferesCercanos({ ...deps, ubicaciones }, OBELISCO, { radioMetros: 1500, limite: 5 });

    expect(pedido).toEqual({
      punto: OBELISCO,
      radioMetros: 1500,
      // Trae más de los 5 pedidos: el orden por promedio (#26) se aplica
      // antes de cortar.
      limite: CANDIDATOS_A_ORDENAR,
      desde: new Date(deps.reloj.ahora().getTime() - ANTIGUEDAD_MAXIMA_UBICACION_MS),
    });
  });
});

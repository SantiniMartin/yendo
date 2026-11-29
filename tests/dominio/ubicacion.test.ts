import { describe, expect, it } from 'vitest';
import { ChoferNoEncontrado } from '../../src/dominio/autenticacion.js';
import { buscarChoferesCercanos, registrarUbicacion } from '../../src/dominio/operaciones-ubicacion.js';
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
  it('le pide al repositorio solo las ubicaciones de los últimos dos minutos', async () => {
    const deps = dependenciasDePrueba();
    let pedido: CriterioCercanos | undefined;
    const ubicaciones: UbicacionRepositorio = {
      registrar: async () => {},
      ultima: async () => null,
      metrosRecorridos: async () => null,
      buscarCercanos: async (criterio) => {
        pedido = criterio;
        return [];
      },
    };

    await buscarChoferesCercanos({ ...deps, ubicaciones }, OBELISCO, { radioMetros: 1500, limite: 5 });

    expect(pedido).toEqual({
      punto: OBELISCO,
      radioMetros: 1500,
      limite: 5,
      desde: new Date(deps.reloj.ahora().getTime() - ANTIGUEDAD_MAXIMA_UBICACION_MS),
    });
  });
});

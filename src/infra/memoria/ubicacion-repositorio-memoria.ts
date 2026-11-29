import type { Punto } from '../../dominio/puertos/distancias.js';
import type { UbicacionRepositorio } from '../../dominio/puertos/ubicaciones.js';
import type { ChoferCercano, CriterioCercanos, UbicacionRegistrada } from '../../dominio/ubicacion.js';
import { metrosEnLineaRecta } from '../externos/distancias-linea-recta.js';
import type { ChoferRepositorioMemoria } from './chofer-repositorio-memoria.js';
import type { ViajeRepositorioMemoria } from './viaje-repositorio-memoria.js';

// La búsqueda recorre a todos los choferes y calcula la distancia a cada uno:
// sin índice, igual que la versión ingenua que se mide en #23. Alcanza para
// los tests y el modo memoria; la de PostgreSQL usa el índice espacial (ADR-006).
//
// La distancia es sobre una esfera, y la de PostGIS sobre el elipsoide de la
// Tierra: difieren en menos de 0,5%, por eso el contrato no compara metros exactos.
export class UbicacionRepositorioMemoria implements UbicacionRepositorio {
  private readonly actuales = new Map<string, UbicacionRegistrada>();
  // Solo para agregar, como la tabla ubicaciones.
  readonly historial: UbicacionRegistrada[] = [];

  constructor(
    private readonly choferes: ChoferRepositorioMemoria,
    private readonly viajes: ViajeRepositorioMemoria,
  ) {}

  async registrar(choferId: string, punto: Punto, fecha: Date): Promise<void> {
    const ubicacion = { choferId, punto: { ...punto }, registradaEn: new Date(fecha) };
    this.historial.push(ubicacion);

    const actual = this.actuales.get(choferId);
    if (!actual || actual.registradaEn <= ubicacion.registradaEn) this.actuales.set(choferId, ubicacion);
  }

  async ultima(choferId: string): Promise<UbicacionRegistrada | null> {
    const ubicacion = this.actuales.get(choferId);
    return ubicacion ? copiar(ubicacion) : null;
  }

  async buscarCercanos(criterio: CriterioCercanos): Promise<ChoferCercano[]> {
    const cercanos: ChoferCercano[] = [];
    for (const ubicacion of this.actuales.values()) {
      if (ubicacion.registradaEn < criterio.desde) continue;
      if (!this.choferes.estadoParaAceptar(ubicacion.choferId)?.disponible) continue;
      if (this.viajes.tieneViajeActivo(ubicacion.choferId)) continue;

      const distanciaMetros = metrosEnLineaRecta(criterio.punto, ubicacion.punto);
      if (distanciaMetros <= criterio.radioMetros) cercanos.push({ ...copiar(ubicacion), distanciaMetros });
    }

    return cercanos
      // A igual distancia, por id comparando el texto tal cual: es el mismo
      // orden que el de los uuid en PostgreSQL (localeCompare podría no serlo).
      .sort((a, b) => a.distanciaMetros - b.distanciaMetros || (a.choferId < b.choferId ? -1 : 1))
      .slice(0, criterio.limite);
  }

  // Suma los tramos entre ubicaciones consecutivas, en el orden en que se
  // registraron. Es la misma cuenta que hace ST_Length en PostgreSQL.
  async metrosRecorridos(choferId: string, desde: Date, hasta: Date): Promise<number | null> {
    const puntos = this.historial
      .filter((u) => u.choferId === choferId && u.registradaEn >= desde && u.registradaEn <= hasta)
      .sort((a, b) => a.registradaEn.getTime() - b.registradaEn.getTime())
      .map((u) => u.punto);
    if (puntos.length < 2) return null;

    let metros = 0;
    for (let i = 1; i < puntos.length; i++) metros += metrosEnLineaRecta(puntos[i - 1]!, puntos[i]!);
    return metros;
  }
}

function copiar(ubicacion: UbicacionRegistrada): UbicacionRegistrada {
  return { choferId: ubicacion.choferId, punto: { ...ubicacion.punto }, registradaEn: new Date(ubicacion.registradaEn) };
}

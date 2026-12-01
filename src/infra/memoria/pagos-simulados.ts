import { randomUUID } from 'node:crypto';
import type { Cobro, Pagos, ResultadoCobro } from '../../dominio/puertos/pagos.js';

// Un proveedor de pagos de mentira, que se comporta como uno real en lo que
// importa para la saga (#27):
//
// - Aprueba todos los cobros, salvo que se le pida rechazar el próximo.
// - Puede "no contestar" (lanzar un error) para simular un timeout.
// - Es idempotente por clave: el mismo cobro con la misma clave devuelve el
//   mismo resultado y no cobra de nuevo.
//
// Registra cada pedido y cada cobro real, para que los tests verifiquen que
// no se cobró dos veces.
export class PagosSimulados implements Pagos {
  // Todos los pedidos que llegaron, incluidos los repetidos.
  readonly intentos: Cobro[] = [];
  // Los cobros que de verdad se hicieron (uno por clave).
  readonly cobrados: Cobro[] = [];
  private readonly porClave = new Map<string, ResultadoCobro>();
  private motivoRechazo: string | null = null;
  private fallasPendientes = 0;
  private perderRespuesta = false;

  rechazarProximo(motivo = 'Fondos insuficientes'): void {
    this.motivoRechazo = motivo;
  }

  // Los próximos `veces` pedidos fallan como si el proveedor no contestara.
  fallarProximos(veces = 1): void {
    this.fallasPendientes = veces;
  }

  // El caso más traicionero: el próximo cobro SE HACE, pero la respuesta se
  // pierde en el camino (se corta la conexión). Desde nuestro lado parece un
  // timeout; si reintentáramos con otra clave, cobraríamos dos veces.
  perderProximaRespuesta(): void {
    this.perderRespuesta = true;
  }

  async cobrar(cobro: Cobro): Promise<ResultadoCobro> {
    this.intentos.push({ ...cobro });

    if (this.fallasPendientes > 0) {
      this.fallasPendientes--;
      throw new Error('El proveedor de pagos no contestó (timeout)');
    }

    const anterior = this.porClave.get(cobro.clave);
    if (anterior) return { ...anterior };

    let resultado: ResultadoCobro;
    if (this.motivoRechazo !== null) {
      resultado = { aprobado: false, motivo: this.motivoRechazo };
      this.motivoRechazo = null;
    } else {
      resultado = { aprobado: true, operacionId: randomUUID() };
      this.cobrados.push({ ...cobro });
    }
    this.porClave.set(cobro.clave, resultado);
    if (this.perderRespuesta) {
      this.perderRespuesta = false;
      throw new Error('Se cortó la conexión con el proveedor de pagos');
    }
    return { ...resultado };
  }
}

import { AsyncLocalStorage } from 'node:async_hooks';

// El identificador de cada pedido, disponible desde cualquier parte del código
// sin pasarlo de función en función.
//
// ¿Por qué no alcanza con una variable global? Porque el servidor atiende
// muchos pedidos a la vez y todos comparten esa variable: si el pedido A hace
// una consulta a la base y, mientras espera, entra el pedido B, B pisa el
// valor y cuando A sigue encuentra el id de B. AsyncLocalStorage guarda un
// valor por "cadena de ejecución": todo lo que se ejecuta a partir de
// almacen.run() (callbacks, promesas, await, temporizadores) ve el valor de
// SU pedido, aunque haya otros pedidos corriendo en el medio.

interface ContextoDePedido {
  requestId: string;
}

const almacen = new AsyncLocalStorage<ContextoDePedido>();

// Ejecuta `siguiente` con ese requestId como contexto. Todo lo que se
// dispare desde ahí hereda el contexto.
export function conRequestId(requestId: string, siguiente: () => void): void {
  almacen.run({ requestId }, siguiente);
}

// El requestId del pedido que se está atendiendo, o undefined si se llama
// fuera de un pedido (por ejemplo, al arrancar o al apagar el servidor).
export function requestIdActual(): string | undefined {
  return almacen.getStore()?.requestId;
}

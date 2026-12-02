import { expect, test, type Browser, type Page } from '@playwright/test';
import { crearUsuario, iniciarSesion, type Usuario } from './datos.js';

// El ciclo completo de un viaje desde el navegador (#44): el pasajero y el
// chofer, cada uno en su navegador, sin tocar la API a mano. Lo que uno hace
// le llega al otro en vivo (SSE a través del punto de entrada), y el cobro lo
// hace la saga en el servidor.

const DESDE = 'Plaza 25 de Mayo';
const HASTA = 'UTN FRRe';

// Cada persona en su propio navegador: sesiones separadas, como en la realidad.
async function abrirComo(browser: Browser, usuario: Usuario): Promise<Page> {
  const contexto = await browser.newContext();
  const pagina = await contexto.newPage();
  await iniciarSesion(pagina, usuario);
  return pagina;
}

async function pedirViaje(pasajero: Page) {
  await pasajero.getByLabel('Desde').selectOption({ label: DESDE });
  await pasajero.getByLabel('Hasta').selectOption({ label: HASTA });
  // El botón se habilita cuando llega la estimación.
  await expect(pasajero.getByText(/km · unos \d+ min/)).toBeVisible();
  await pasajero.getByRole('button', { name: 'Pedir viaje' }).click();
  await expect(pasajero.getByText('Buscando chofer')).toBeVisible();
}

test('login, pedir viaje, aceptar, finalizar, cobrar y calificar', async ({ browser }) => {
  const datosPasajero = await crearUsuario('pasajero', 'Paula Pasajera');
  const datosChofer = await crearUsuario('chofer', 'Carlos Chofer');
  const pasajero = await abrirComo(browser, datosPasajero);
  const chofer = await abrirComo(browser, datosChofer);

  await test.step('el pasajero pide un viaje', async () => {
    await pedirViaje(pasajero);
  });

  await test.step('el chofer se pone a trabajar y lo acepta', async () => {
    await chofer.getByRole('button', { name: 'Empezar a trabajar' }).click();
    await expect(chofer.getByText('Estás disponible')).toBeVisible();
    const pedido = chofer.locator('.tarjeta', { hasText: `${DESDE} → ${HASTA}` });
    await pedido.getByRole('button', { name: 'Aceptar' }).click();
    await expect(chofer.getByText('Chofer asignado')).toBeVisible();
  });

  await test.step('el pasajero ve en vivo que tiene chofer', async () => {
    // Sin recargar: le llega por el seguimiento en tiempo real.
    await expect(pasajero.getByText('Chofer asignado')).toBeVisible();
    await expect(pasajero.getByText('En vivo')).toBeVisible();
  });

  await test.step('el chofer lo lleva hasta el final, y el pasajero lo sigue', async () => {
    for (const [boton, estado] of [
      ['Voy a buscarlo', 'El chofer va a buscarte'],
      ['Subió el pasajero', 'En viaje'],
      ['Finalizar viaje', 'Finalizado'],
    ] as const) {
      await chofer.getByRole('button', { name: boton }).click();
      await expect(chofer.getByText(estado, { exact: true })).toBeVisible();
      await expect(pasajero.getByText(estado, { exact: true })).toBeVisible();
    }
  });

  await test.step('se cobra la tarifa final', async () => {
    await expect(pasajero.getByText('Final', { exact: true })).toBeVisible();
    await expect(pasajero.getByText(/Pago aprobado/)).toBeVisible();
  });

  await test.step('los dos se califican', async () => {
    await pasajero.getByRole('button', { name: '5 estrellas' }).click();
    await expect(pasajero.getByText('¡Gracias! Calificaste con 5 estrellas.')).toBeVisible();
    await chofer.getByRole('button', { name: '4 estrellas' }).click();
    await expect(chofer.getByText('¡Gracias! Calificaste con 4 estrellas.')).toBeVisible();
  });

  await test.step('el viaje queda en el historial del pasajero', async () => {
    await pasajero.getByRole('button', { name: 'Volver' }).click();
    const enElHistorial = pasajero.getByRole('button', { name: new RegExp(`${DESDE} → ${HASTA}`) });
    await expect(enElHistorial).toContainText('Finalizado');
  });

  await test.step('al recargar, la sesión y el estado siguen', async () => {
    await pasajero.reload();
    await expect(pasajero.getByText(datosPasajero.nombre)).toBeVisible();
    await expect(pasajero.getByRole('button', { name: new RegExp(`${DESDE} → ${HASTA}`) })).toContainText('Finalizado');
  });
});

test('el pasajero cancela antes de que lo acepten', async ({ browser }) => {
  const pasajero = await abrirComo(browser, await crearUsuario('pasajero', 'Pedro Pasajero'));

  await pedirViaje(pasajero);
  await pasajero.getByRole('button', { name: 'Cancelar viaje' }).click();
  await pasajero.getByPlaceholder('¿Por qué?').fill('Me llevó un amigo');
  await pasajero.getByRole('button', { name: 'Confirmar' }).click();

  await expect(pasajero.getByText('Cancelado por el pasajero')).toBeVisible();
});

test('con una contraseña incorrecta no entra', async ({ page }) => {
  const usuario = await crearUsuario('pasajero', 'Ana');

  await page.goto('/');
  await page.getByLabel('Email').fill(usuario.email);
  await page.getByLabel('Contraseña').fill('no-es-la-contrasena');
  await page.getByRole('button', { name: 'Entrar' }).click();

  await expect(page.getByText('Email o contraseña incorrectos', { exact: false })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Iniciar sesión' })).toBeVisible();
});

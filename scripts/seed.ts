import pg from 'pg';
import { estimarViaje, PARAMETROS_TARIFA_POR_DEFECTO } from '../src/dominio/tarifa.js';
import { DistanciasLineaRecta } from '../src/infra/externos/distancias-linea-recta.js';
import { ContrasenasArgon2 } from '../src/infra/seguridad/contrasenas-argon2.js';
import { leerVariable } from './entorno.js';

// Todos los usuarios de prueba comparten esta contraseña. Solo sirven en desarrollo.
const CONTRASENA = 'yendo1234';

const USUARIOS = [
  { email: 'pasajero@yendo.test', nombre: 'Paula Pasajera', rol: 'pasajero' },
  { email: 'chofer@yendo.test', nombre: 'Carlos Chofer', rol: 'chofer' },
  { email: 'chofer.pendiente@yendo.test', nombre: 'Pedro Pendiente', rol: 'chofer' },
  { email: 'operador@yendo.test', nombre: 'Olga Operadora', rol: 'operador' },
  { email: 'admin@yendo.test', nombre: 'Andrés Admin', rol: 'admin' },
];

// Un chofer habilitado y disponible, listo para aceptar viajes, y otro
// esperando que el admin lo habilite (para probar POST /choferes/:id/habilitar).
const CHOFERES = [
  { email: 'chofer@yendo.test', habilitado: true, patente: 'AB123CD', marca: 'Toyota', modelo: 'Etios', color: 'Blanco' },
  { email: 'chofer.pendiente@yendo.test', habilitado: false, patente: 'AC456EF', marca: 'Fiat', modelo: 'Cronos', color: 'Gris' },
];

// Un viaje solicitado por la pasajera de prueba, en Resistencia: de la Plaza
// 25 de Mayo a la UTN FRRe (coordenadas aproximadas),
// para probar la aceptación sin tener que pedirlo antes. El id es fijo para
// que correr el seed dos veces no cree otro.
const VIAJE_DE_PRUEBA = {
  id: '6f1c2a54-8d3e-4b7a-9c10-2e5f7a8b9c01',
  pasajero: 'pasajero@yendo.test',
  origen: { lat: -27.4514, lng: -58.9867 },
  destino: { lat: -27.4512, lng: -58.9797 },
};

if (process.env.NODE_ENV === 'production') {
  throw new Error('El seed carga usuarios con una contraseña conocida: no se corre en producción.');
}

const cliente = new pg.Client({ connectionString: leerVariable('DATABASE_URL') });
await cliente.connect();
try {
  // El mismo adaptador que usa la app: el hash tiene los parámetros declarados.
  const passwordHash = await new ContrasenasArgon2().hashear(CONTRASENA);

  // ON CONFLICT: correr el seed dos veces no duplica nada ni falla.
  await cliente.query('BEGIN');
  for (const usuario of USUARIOS) {
    await cliente.query(
      `INSERT INTO usuarios (email, nombre, password_hash, rol)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT ((lower(email))) DO NOTHING`,
      [usuario.email, usuario.nombre, passwordHash, usuario.rol],
    );
  }
  for (const chofer of CHOFERES) {
    await cliente.query(
      `INSERT INTO choferes (usuario_id, habilitado, habilitado_en, disponible)
       SELECT id, $2, CASE WHEN $2 THEN now() END, $2 FROM usuarios WHERE lower(email) = $1
       ON CONFLICT (usuario_id) DO UPDATE SET disponible = choferes.habilitado AND EXCLUDED.disponible`,
      [chofer.email, chofer.habilitado],
    );
    await cliente.query(
      `INSERT INTO vehiculos (chofer_id, patente, marca, modelo, color)
       SELECT id, $2, $3, $4, $5 FROM usuarios WHERE lower(email) = $1
       ON CONFLICT (chofer_id) DO NOTHING`,
      [chofer.email, chofer.patente, chofer.marca, chofer.modelo, chofer.color],
    );
  }
  const { id, pasajero, origen, destino } = VIAJE_DE_PRUEBA;
  // La estimación sale de la misma cuenta que usa la app.
  const trayecto = await new DistanciasLineaRecta().entre(origen, destino);
  const estimacion = estimarViaje(trayecto, PARAMETROS_TARIFA_POR_DEFECTO);
  await cliente.query(
    `INSERT INTO viajes (id, pasajero_id, origen, destino,
                         distancia_estimada_metros, duracion_estimada_segundos, tarifa_estimada_centavos)
     SELECT $1, id, ST_SetSRID(ST_MakePoint($4, $3), 4326)::geography,
                    ST_SetSRID(ST_MakePoint($6, $5), 4326)::geography,
                    $7, $8, $9
     FROM usuarios WHERE lower(email) = $2
     ON CONFLICT (id) DO NOTHING`,
    [
      id,
      pasajero,
      origen.lat,
      origen.lng,
      destino.lat,
      destino.lng,
      estimacion.metros,
      estimacion.segundos,
      estimacion.tarifaCentavos,
    ],
  );
  await cliente.query('COMMIT');

  console.log(`Usuarios de prueba listos (contraseña: ${CONTRASENA}):`);
  for (const usuario of USUARIOS) console.log(`  ${usuario.rol.padEnd(8)} ${usuario.email}`);
  console.log(`Viaje solicitado de prueba: ${id}`);
} catch (error) {
  await cliente.query('ROLLBACK');
  throw error;
} finally {
  await cliente.end();
}

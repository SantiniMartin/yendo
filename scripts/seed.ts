import pg from 'pg';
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

// Un chofer habilitado, listo para trabajar, y otro esperando que el admin
// lo habilite (para probar POST /choferes/:id/habilitar).
const CHOFERES = [
  { email: 'chofer@yendo.test', habilitado: true, patente: 'AB123CD', marca: 'Toyota', modelo: 'Etios', color: 'Blanco' },
  { email: 'chofer.pendiente@yendo.test', habilitado: false, patente: 'AC456EF', marca: 'Fiat', modelo: 'Cronos', color: 'Gris' },
];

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
      `INSERT INTO choferes (usuario_id, habilitado, habilitado_en)
       SELECT id, $2, CASE WHEN $2 THEN now() END FROM usuarios WHERE lower(email) = $1
       ON CONFLICT (usuario_id) DO NOTHING`,
      [chofer.email, chofer.habilitado],
    );
    await cliente.query(
      `INSERT INTO vehiculos (chofer_id, patente, marca, modelo, color)
       SELECT id, $2, $3, $4, $5 FROM usuarios WHERE lower(email) = $1
       ON CONFLICT (chofer_id) DO NOTHING`,
      [chofer.email, chofer.patente, chofer.marca, chofer.modelo, chofer.color],
    );
  }
  await cliente.query('COMMIT');

  console.log(`Usuarios de prueba listos (contraseña: ${CONTRASENA}):`);
  for (const usuario of USUARIOS) console.log(`  ${usuario.rol.padEnd(8)} ${usuario.email}`);
} catch (error) {
  await cliente.query('ROLLBACK');
  throw error;
} finally {
  await cliente.end();
}

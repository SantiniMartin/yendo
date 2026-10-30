import { hash } from 'argon2';
import pg from 'pg';
import { leerVariable } from './entorno.js';

// Todos los usuarios de prueba comparten esta contraseña. Solo sirven en desarrollo.
const CONTRASENA = 'yendo1234';

const USUARIOS = [
  { email: 'pasajero@yendo.test', nombre: 'Paula Pasajera', rol: 'pasajero' },
  { email: 'chofer@yendo.test', nombre: 'Carlos Chofer', rol: 'chofer' },
  { email: 'operador@yendo.test', nombre: 'Olga Operadora', rol: 'operador' },
  { email: 'admin@yendo.test', nombre: 'Andrés Admin', rol: 'admin' },
];

if (process.env.NODE_ENV === 'production') {
  throw new Error('El seed carga usuarios con una contraseña conocida: no se corre en producción.');
}

const cliente = new pg.Client({ connectionString: leerVariable('DATABASE_URL') });
await cliente.connect();
try {
  const passwordHash = await hash(CONTRASENA);

  // ON CONFLICT: correr el seed dos veces no duplica usuarios ni falla.
  for (const usuario of USUARIOS) {
    await cliente.query(
      `INSERT INTO usuarios (email, nombre, password_hash, rol)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT ((lower(email))) DO NOTHING`,
      [usuario.email, usuario.nombre, passwordHash, usuario.rol],
    );
  }

  console.log(`Usuarios de prueba listos (contraseña: ${CONTRASENA}):`);
  for (const usuario of USUARIOS) console.log(`  ${usuario.rol.padEnd(8)} ${usuario.email}`);
} finally {
  await cliente.end();
}

import pg from 'pg';
import { ContrasenasArgon2 } from '../src/infra/seguridad/contrasenas-argon2.js';
import { leerVariable } from './entorno.js';

// Usuarios del entorno publicado para el ataque cruzado (#32). No son los del
// seed de desarrollo: la contraseña de esos (yendo1234) está en el README.
//
// El grupo atacante recibe dos de cada rol que puede tener alguien de afuera,
// para que pueda probar el acceso a recursos de otro usuario del mismo rol
// (un pasajero leyendo el viaje de otro, un chofer moviendo a otro chofer), y
// un operador. Todos comparten CONTRASENA_ATACANTE.
//
// El admin NO se entrega: es el objetivo de la escalada de privilegios. Tiene
// su propia contraseña (CONTRASENA_ADMIN), que no sale del grupo. El chofer
// pendiente existe para que habilitarlo sin ser admin sea un ataque concreto.

const ENTREGADOS = [
  { email: 'pasajero1@ataque.yendo.test', nombre: 'Pasajero Uno', rol: 'pasajero' },
  { email: 'pasajero2@ataque.yendo.test', nombre: 'Pasajero Dos', rol: 'pasajero' },
  { email: 'chofer1@ataque.yendo.test', nombre: 'Chofer Uno', rol: 'chofer' },
  { email: 'chofer2@ataque.yendo.test', nombre: 'Chofer Dos', rol: 'chofer' },
  { email: 'chofer.pendiente@ataque.yendo.test', nombre: 'Chofer Pendiente', rol: 'chofer' },
  { email: 'operador@ataque.yendo.test', nombre: 'Operador', rol: 'operador' },
] as const;

const ADMIN = { email: 'admin@ataque.yendo.test', nombre: 'Admin', rol: 'admin' } as const;

const CHOFERES = [
  { email: 'chofer1@ataque.yendo.test', habilitado: true, patente: 'AA100AT', marca: 'Toyota', modelo: 'Etios', color: 'Blanco' },
  { email: 'chofer2@ataque.yendo.test', habilitado: true, patente: 'AA200AT', marca: 'Fiat', modelo: 'Cronos', color: 'Gris' },
  { email: 'chofer.pendiente@ataque.yendo.test', habilitado: false, patente: 'AA300AT', marca: 'Renault', modelo: 'Logan', color: 'Negro' },
];

function contrasena(nombre: string, minimo: number): string {
  const valor = leerVariable(nombre);
  if (valor.length < minimo) throw new Error(`${nombre} tiene que tener al menos ${minimo} caracteres.`);
  return valor;
}

const contrasenaAtacante = contrasena('CONTRASENA_ATACANTE', 12);
const contrasenaAdmin = contrasena('CONTRASENA_ADMIN', 16);
if (contrasenaAtacante === contrasenaAdmin) {
  throw new Error('CONTRASENA_ADMIN tiene que ser distinta de CONTRASENA_ATACANTE.');
}

const cliente = new pg.Client({ connectionString: leerVariable('DATABASE_URL') });
await cliente.connect();
try {
  const contrasenas = new ContrasenasArgon2();
  const hashAtacante = await contrasenas.hashear(contrasenaAtacante);
  const hashAdmin = await contrasenas.hashear(contrasenaAdmin);

  await cliente.query('BEGIN');
  // Correrlo de nuevo no duplica nada, pero sí vuelve a poner las contraseñas
  // de .env.ataque (por si se cambiaron) y el rol original (por si alguien lo
  // logró cambiar en el ataque).
  const usuarios = [
    ...ENTREGADOS.map((u) => ({ ...u, hash: hashAtacante })),
    { ...ADMIN, hash: hashAdmin },
  ];
  for (const usuario of usuarios) {
    await cliente.query(
      `INSERT INTO usuarios (email, nombre, password_hash, rol)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT ((lower(email))) DO UPDATE
         SET password_hash = EXCLUDED.password_hash, rol = EXCLUDED.rol`,
      [usuario.email, usuario.nombre, usuario.hash, usuario.rol],
    );
  }
  for (const chofer of CHOFERES) {
    await cliente.query(
      `INSERT INTO choferes (usuario_id, habilitado, habilitado_en, disponible)
       SELECT id, $2, CASE WHEN $2 THEN now() END, false FROM usuarios WHERE lower(email) = $1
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

  // No se imprimen las contraseñas: quedan en .env.ataque.
  console.log('Usuarios del ataque listos (contraseñas en .env.ataque):');
  for (const usuario of ENTREGADOS) console.log(`  ${usuario.rol.padEnd(8)} ${usuario.email}`);
  console.log(`  ${ADMIN.rol.padEnd(8)} ${ADMIN.email}  (no se entrega)`);
} catch (error) {
  await cliente.query('ROLLBACK');
  throw error;
} finally {
  await cliente.end();
}

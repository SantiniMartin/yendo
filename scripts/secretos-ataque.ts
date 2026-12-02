import { randomBytes } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';

// Crea .env.ataque con secretos nuevos para el entorno publicado (#32). Si ya
// existe no lo toca: cambiar el JWT_SECRETO cierra todas las sesiones, y
// cambiar las contraseñas deja al grupo atacante afuera.
//
// .env.ataque está en .gitignore: los secretos no se suben al repo (2.3, 10.5).

const ARCHIVO = '.env.ataque';

if (existsSync(ARCHIVO)) {
  console.log(`${ARCHIVO} ya existe: no se cambió nada. Para generar otros, borralo primero.`);
  process.exit(0);
}

const aleatorio = (bytes: number) => randomBytes(bytes).toString('base64url');

const contenido = `# Secretos del entorno de ataque (#32). Generado por npm run ataque:secretos.
# NO se sube al repo. Ver docs/entorno-de-ataque.md.

# Puerto donde queda la API en la máquina que la publica.
PUERTO_ATAQUE=8080

# Solo dentro de la red de Docker: la base no tiene puerto publicado.
POSTGRES_PASSWORD=${aleatorio(24)}

# Firma de los tokens. Distinto del de desarrollo.
JWT_SECRETO=${aleatorio(48)}

# La de los usuarios que se entregan al grupo atacante.
CONTRASENA_ATACANTE=${aleatorio(12)}

# La del admin: NO se entrega.
CONTRASENA_ADMIN=${aleatorio(24)}
`;

writeFileSync(ARCHIVO, contenido, { flag: 'wx' });
console.log(`${ARCHIVO} creado. La contraseña para el grupo atacante es CONTRASENA_ATACANTE.`);

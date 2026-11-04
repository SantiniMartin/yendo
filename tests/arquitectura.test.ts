import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

// Verifica que la regla de eslint.config.js realmente frene los imports de
// infraestructura en el dominio, así no se rompe sin que nadie se entere.
async function erroresDeImport(codigo: string, archivo: string): Promise<string[]> {
  const eslint = new ESLint();
  const [resultado] = await eslint.lintText(codigo, { filePath: archivo });
  return resultado!.messages
    .filter((m) => m.ruleId === '@typescript-eslint/no-restricted-imports')
    .map((m) => m.message);
}

describe('arquitectura hexagonal', () => {
  it.each([
    "import express from 'express';",
    "import pg from 'pg';",
    "import type { Pool } from 'pg';",
    "import { UsuarioRepositorioPg } from '../infra/db/usuario-repositorio-pg.js';",
    "import { crearDependencias } from '../composicion.js';",
  ])('el dominio no puede hacer: %s', async (codigo) => {
    expect(await erroresDeImport(`${codigo}\n`, 'src/dominio/ejemplo.ts')).toHaveLength(1);
  });

  it('el dominio sí puede importar sus puertos', async () => {
    const codigo = "import type { Reloj } from './puertos/reloj.js';\n";

    expect(await erroresDeImport(codigo, 'src/dominio/ejemplo.ts')).toEqual([]);
  });

  it('la infraestructura sí puede importar pg', async () => {
    expect(await erroresDeImport("import pg from 'pg';\n", 'src/infra/db/ejemplo.ts')).toEqual([]);
  });
});

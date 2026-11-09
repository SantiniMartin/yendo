// Hashea y verifica contraseñas. La implementación real usa argon2id con
// los parámetros declarados en src/infra/seguridad/contrasenas-argon2.ts.
export interface Contrasenas {
  hashear(contrasena: string): Promise<string>;
  verificar(hash: string, contrasena: string): Promise<boolean>;
}

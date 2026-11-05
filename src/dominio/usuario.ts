// El usuario del sistema. Las entidades y las invariantes completas están
// en docs/modelo.md (#11); registro y login llegan con #12.

export const ROLES = ['pasajero', 'chofer', 'operador', 'admin'] as const;

export type Rol = (typeof ROLES)[number];

export interface Usuario {
  id: string;
  email: string;
  nombre: string;
  passwordHash: string;
  rol: Rol;
  creadoEn: Date;
}

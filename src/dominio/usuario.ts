// Mínimo para los puertos de #7. El modelo completo de entidades e
// invariantes llega con #11.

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

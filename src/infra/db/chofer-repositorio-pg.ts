import type { Pool } from 'pg';
import { ChoferNoHabilitado, type Chofer, type Vehiculo } from '../../dominio/chofer.js';
import { PatenteYaRegistrada, type ChoferRepositorio } from '../../dominio/puertos/choferes.js';
import type { NuevoUsuario } from '../../dominio/puertos/usuarios.js';
import { esUuid, esViolacionCheck, esViolacionUnica } from './errores-pg.js';
import { aUsuario, insertarUsuario, type FilaUsuario } from './usuario-repositorio-pg.js';

interface FilaChofer extends FilaUsuario {
  habilitado: boolean;
  habilitado_en: Date | null;
  disponible: boolean;
  patente: string;
  marca: string;
  modelo: string;
  color: string;
}

const CONSULTA_CHOFER = `
  SELECT u.id, u.email, u.nombre, u.password_hash, u.rol, u.creado_en,
         c.habilitado, c.habilitado_en, c.disponible,
         v.patente, v.marca, v.modelo, v.color
  FROM choferes c
  JOIN usuarios u ON u.id = c.usuario_id
  JOIN vehiculos v ON v.chofer_id = c.usuario_id`;

export class ChoferRepositorioPg implements ChoferRepositorio {
  constructor(private readonly pool: Pool) {}

  async registrar(datosUsuario: NuevoUsuario, vehiculo: Vehiculo): Promise<Chofer> {
    // Una transacción con un cliente propio: los tres inserts van por la
    // misma conexión, y si uno falla no queda un usuario sin chofer.
    const cliente = await this.pool.connect();
    try {
      await cliente.query('BEGIN');
      const usuario = await insertarUsuario(cliente, datosUsuario);
      await cliente.query('INSERT INTO choferes (usuario_id) VALUES ($1)', [usuario.id]);
      await cliente.query(
        `INSERT INTO vehiculos (chofer_id, patente, marca, modelo, color)
         VALUES ($1, $2, $3, $4, $5)`,
        [usuario.id, vehiculo.patente, vehiculo.marca, vehiculo.modelo, vehiculo.color],
      );
      await cliente.query('COMMIT');
      return { usuario, vehiculo: { ...vehiculo }, habilitado: false, habilitadoEn: null, disponible: false };
    } catch (error) {
      await cliente.query('ROLLBACK');
      if (esViolacionUnica(error, 'vehiculos_patente_unica')) throw new PatenteYaRegistrada(vehiculo.patente);
      throw error;
    } finally {
      cliente.release();
    }
  }

  async buscarPorUsuarioId(usuarioId: string): Promise<Chofer | null> {
    if (!esUuid(usuarioId)) return null;

    const { rows } = await this.pool.query<FilaChofer>(`${CONSULTA_CHOFER} WHERE c.usuario_id = $1`, [
      usuarioId,
    ]);
    return rows[0] ? aChofer(rows[0]) : null;
  }

  async listarPendientes(): Promise<Chofer[]> {
    const { rows } = await this.pool.query<FilaChofer>(
      `${CONSULTA_CHOFER} WHERE NOT c.habilitado ORDER BY u.creado_en, u.id`,
    );
    return rows.map(aChofer);
  }

  async habilitar(usuarioId: string, fecha: Date): Promise<Chofer | null> {
    if (!esUuid(usuarioId)) return null;

    // COALESCE: si ya estaba habilitado, conserva la fecha original.
    const { rowCount } = await this.pool.query(
      `UPDATE choferes
       SET habilitado = true, habilitado_en = COALESCE(habilitado_en, $2)
       WHERE usuario_id = $1`,
      [usuarioId, fecha],
    );
    return rowCount === 0 ? null : this.buscarPorUsuarioId(usuarioId);
  }

  async cambiarDisponibilidad(usuarioId: string, disponible: boolean): Promise<Chofer | null> {
    if (!esUuid(usuarioId)) return null;

    try {
      const { rowCount } = await this.pool.query('UPDATE choferes SET disponible = $2 WHERE usuario_id = $1', [
        usuarioId,
        disponible,
      ]);
      return rowCount === 0 ? null : this.buscarPorUsuarioId(usuarioId);
    } catch (error) {
      // Lo frena el CHECK de la tabla: así no hay una ventana entre leer
      // "habilitado" y escribir "disponible".
      if (esViolacionCheck(error, 'choferes_disponible_si_habilitado')) throw new ChoferNoHabilitado(usuarioId);
      throw error;
    }
  }
}

function aChofer(fila: FilaChofer): Chofer {
  return {
    usuario: aUsuario(fila),
    vehiculo: { patente: fila.patente, marca: fila.marca, modelo: fila.modelo, color: fila.color },
    habilitado: fila.habilitado,
    habilitadoEn: fila.habilitado_en,
    disponible: fila.disponible,
  };
}

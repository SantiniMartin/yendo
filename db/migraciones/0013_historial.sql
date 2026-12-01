-- Historial y panel del operador (#27).

-- El historial del chofer: sus viajes, del más nuevo al más viejo. El del
-- pasajero ya tiene su índice (viajes_por_pasajero, 0003).
CREATE INDEX viajes_por_chofer ON viajes (chofer_id, creado_en);

-- El panel del operador: los viajes que todavía no terminaron. Son pocos
-- comparados con todos los viajes, así que el índice parcial es chico.
CREATE INDEX viajes_en_curso ON viajes (creado_en)
  WHERE estado IN ('solicitado', 'asignado', 'chofer_en_camino', 'en_curso');

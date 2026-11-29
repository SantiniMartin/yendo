-- Los eventos de un viaje, en orden (#21). Cuando el seguimiento en tiempo
-- real se reconecta, pide los eventos del viaje que vinieron después del
-- último que recibió (encabezado Last-Event-ID). Sin este índice, cada
-- reconexión recorrería la outbox entera.
CREATE INDEX eventos_outbox_por_viaje ON eventos_outbox ((datos->>'viajeId'), secuencia);

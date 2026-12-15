-- Protocolo DPM 0.12.0: todo lo que pasa se cuenta. Cambios aditivos; se aplican una sola vez sobre una base ya creada.
--   a_demanda   vía de consulta a demanda (PROTOCOLO.md §6): el dato se refresca solo mientras alguien lo consulta.
--   motivo      por qué un dato no está en clase: refresco, fuente, sin-cota, sin-comprobacion o comprobacion.
--   cota_ms     el reloj de la fuente con que se evaluó (el periodo, o la latencia observada o declarada).
--   cadencia_ms cada cuánto vuelve el sistema por el dato, o cuánto tarda en entregarlo: lo que se dice en palabras.
ALTER TABLE datos ADD COLUMN a_demanda INTEGER NOT NULL DEFAULT 0;
ALTER TABLE datos_historial ADD COLUMN a_demanda INTEGER NOT NULL DEFAULT 0;
ALTER TABLE datos ADD COLUMN motivo TEXT;
ALTER TABLE datos ADD COLUMN cota_ms INTEGER;
ALTER TABLE datos ADD COLUMN cadencia_ms INTEGER;

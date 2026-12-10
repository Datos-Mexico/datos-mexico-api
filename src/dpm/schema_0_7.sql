-- Protocolo DPM 0.7.0 (PROTOCOLO.md §6 bis, PULSO.md §3): la toma de un dato, la dirección pública donde cualquiera se
-- conecta y lo recibe. Aditiva; aplicar una sola vez.
ALTER TABLE datos ADD COLUMN toma_url TEXT;
ALTER TABLE datos_historial ADD COLUMN toma_url TEXT;

-- Pone al día una base que ya tenía `focos_calor` sin municipio (la de producción se creó el 6 de diciembre de 2026).
-- Se aplica UNA vez y ANTES de desplegar el Worker que escribe el municipio: si no, sus lecturas fallan por la columna que falta.
-- Los focos ya guardados quedan con municipio NULL y el lector los completa solo, hasta mil por lectura.
ALTER TABLE focos_calor ADD COLUMN municipio TEXT;
ALTER TABLE focos_calor ADD COLUMN municipio_borde INTEGER;
CREATE INDEX IF NOT EXISTS focos_calor_municipio ON focos_calor (municipio, adquirido_en);
CREATE INDEX IF NOT EXISTS focos_calor_sin_municipio ON focos_calor (visto_en) WHERE municipio IS NULL;

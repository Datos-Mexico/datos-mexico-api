-- Barcos en el mar frente a Veracruz, vistos por el radar Sentinel-1. D1 datosmexico-api-plataforma. Una fila por pasada
-- del satélite ya procesada (scripts/barcos_radar.mjs) y recogida por el observatorio. La imagen de cada pasada vive en el
-- almacén (R2), en barcos/radar/<pasada>/radar.webp.
CREATE TABLE IF NOT EXISTS barcos_radar_pasadas (
  pasada TEXT PRIMARY KEY,           -- instante en que empieza la pasada, como en el nombre del producto: 20261207T121652
  cuando TEXT NOT NULL,              -- instante de la pasada (UTC)
  satelite TEXT NOT NULL,            -- sentinel-1c, sentinel-1d…
  orbita INTEGER NOT NULL,           -- órbita relativa: las pasadas de la misma órbita ven lo mismo y son comparables
  sentido TEXT NOT NULL,             -- ascendente | descendente
  barcos INTEGER NOT NULL,           -- barcos detectados en el mar
  cerca INTEGER NOT NULL,            -- de esos, a 50 km o menos de la boca del puerto
  visto_en TEXT NOT NULL,            -- lectura en que el observatorio recogió la pasada
  latencia_s INTEGER NOT NULL,       -- segundos entre la pasada y esa lectura
  imagen_bytes INTEGER NOT NULL,
  imagen_sha256 TEXT NOT NULL,
  resumen TEXT NOT NULL              -- el resumen tal como lo dejó el guion
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS barcos_radar_pasadas_cuando ON barcos_radar_pasadas (cuando);

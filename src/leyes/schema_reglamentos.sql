-- Los reglamentos de las leyes federales, junto a las leyes (src/leyes/fuente.ts). Se aplica una vez, antes de publicar el
-- código que los lee. Las leyes que ya están quedan como `ley`.
ALTER TABLE leyes ADD COLUMN tipo TEXT NOT NULL DEFAULT 'ley';
CREATE INDEX IF NOT EXISTS leyes_tipo ON leyes (tipo);
CREATE TABLE IF NOT EXISTS leyes_otras_listas (
  lista TEXT PRIMARY KEY,
  etag TEXT,
  modificada_en TEXT,
  leida_en TEXT NOT NULL,
  comprobada_en TEXT NOT NULL,
  n INTEGER NOT NULL
);

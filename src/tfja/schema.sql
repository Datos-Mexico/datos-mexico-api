-- Las tesis del Tribunal Federal de Justicia Administrativa (src/tfja/): de su Revista mensual, solo las tesis (texto judicial,
-- LFDA art. 14, fr. VIII). De la Revista no se guarda el PDF (lleva aviso de derechos): su huella y la liga oficial.
-- D1 datosmexico-api-plataforma.

-- Cada número de la Revista, de las páginas de cada época en tfja.gob.mx.
CREATE TABLE IF NOT EXISTS tfja_revistas (
  url TEXT PRIMARY KEY,                -- el PDF oficial
  epoca TEXT NOT NULL,                 -- IX, VIII…
  anio INTEGER NOT NULL,
  mes INTEGER NOT NULL,
  estado TEXT NOT NULL DEFAULT 'pendiente', -- pendiente, listo, error
  sha256 TEXT, bytes INTEGER, paginas INTEGER,
  tesis INTEGER,                       -- las que se leyeron
  indice INTEGER,                      -- las que la Revista dice en su índice (para cotejar)
  vista_en TEXT NOT NULL,
  leida_en TEXT,
  error TEXT,
  intentos INTEGER NOT NULL DEFAULT 0,
  reintentar_en TEXT
);

-- Cada tesis, una vez (si se repite en otro número, queda la de su primera publicación).
CREATE TABLE IF NOT EXISTS tfja_tesis (
  clave TEXT PRIMARY KEY,              -- «IX-J-2aS-84»
  tipo TEXT NOT NULL,                  -- jurisprudencia, precedente, criterio_aislado
  epoca TEXT NOT NULL,
  organo TEXT NOT NULL,
  materia TEXT,
  rubro TEXT NOT NULL,
  texto TEXT NOT NULL,
  datos TEXT NOT NULL,                 -- el juicio, la votación, la aprobación y sus precedentes, tal cual
  sentencia TEXT,                      -- el extracto de la sentencia que publica la Revista (schema_2.sql en producción)
  revista TEXT NOT NULL,               -- tfja_revistas.url
  anio INTEGER NOT NULL,
  mes INTEGER NOT NULL,
  orden INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS tfja_tesis_fecha ON tfja_tesis (anio, mes, orden);
CREATE INDEX IF NOT EXISTS tfja_tesis_revista ON tfja_tesis (revista);

CREATE VIRTUAL TABLE IF NOT EXISTS tfja_fts USING fts5(texto, clave UNINDEXED, tokenize = 'unicode61 remove_diacritics 2');

CREATE TABLE IF NOT EXISTS tfja_listas (epoca TEXT PRIMARY KEY, leida_en TEXT NOT NULL, revistas INTEGER NOT NULL, error TEXT);
CREATE TABLE IF NOT EXISTS tfja_turno (id INTEGER PRIMARY KEY CHECK (id = 1), hasta TEXT);

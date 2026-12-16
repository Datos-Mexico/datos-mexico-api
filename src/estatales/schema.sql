-- Las leyes de los estados (src/estatales/): de cada congreso estatal, su lista de leyes y códigos vigentes, el texto de cada
-- una tal como lo publica (Word o PDF, guardado en R2 con su huella) y dividido en artículos. D1 datosmexico-api-plataforma.

-- Cada ley de un estado.
CREATE TABLE IF NOT EXISTS est_leyes (
  estado TEXT NOT NULL,                -- clave del estado: nl, jal, mex, cdmx
  clave TEXT NOT NULL,                 -- de su nombre, sin acentos ni signos
  nombre TEXT NOT NULL,                -- tal como lo escribe el congreso
  tipo TEXT NOT NULL,                  -- constitucion, ley, codigo, reglamento
  ultima_reforma TEXT,                 -- la fecha que da la lista del congreso (AAAA-MM-DD)
  url_doc TEXT,                        -- el Word (.doc o .docx) del congreso
  url_pdf TEXT,                        -- el PDF del congreso
  url_detalle TEXT,
  vista_en TEXT NOT NULL,
  cambiada_en TEXT NOT NULL,           -- última lectura en que cambió su fila en la lista
  retirada_en TEXT,                    -- ya no está en la lista
  pendiente INTEGER NOT NULL DEFAULT 1,-- 1: hay que bajar y dividir su texto
  archivo_sha TEXT,                    -- huella SHA-256 del archivo que se dividió
  archivo_r2 TEXT,
  archivo_formato TEXT,                -- doc, docx o pdf
  articulos_n INTEGER,
  leido_en TEXT,
  error TEXT,
  intentos INTEGER NOT NULL DEFAULT 0,
  reintentar_en TEXT,
  PRIMARY KEY (estado, clave)
);
CREATE INDEX IF NOT EXISTS est_leyes_pendiente ON est_leyes (pendiente, reintentar_en);

-- Los artículos del texto vigente de cada ley.
CREATE TABLE IF NOT EXISTS est_articulos (
  estado TEXT NOT NULL,
  clave TEXT NOT NULL,
  articulo TEXT NOT NULL,
  orden INTEGER NOT NULL,
  etiqueta TEXT NOT NULL,
  ubicacion TEXT,
  texto TEXT NOT NULL,
  PRIMARY KEY (estado, clave, articulo)
);

CREATE VIRTUAL TABLE IF NOT EXISTS est_fts USING fts5(texto, estado UNINDEXED, clave UNINDEXED, articulo UNINDEXED, tokenize = 'unicode61 remove_diacritics 2');

-- Cuándo se leyó por última vez la lista de cada estado.
CREATE TABLE IF NOT EXISTS est_listas (estado TEXT PRIMARY KEY, leida_en TEXT NOT NULL, leyes INTEGER NOT NULL, error TEXT);

CREATE TABLE IF NOT EXISTS est_turno (id INTEGER PRIMARY KEY CHECK (id = 1), hasta TEXT);

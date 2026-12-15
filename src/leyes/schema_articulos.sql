-- Las leyes artículo por artículo (src/leyes/textos.ts). Se aplica una vez a la base que ya tenía las tablas de las leyes,
-- antes de publicar el código que la usa: las columnas nuevas de `leyes`, la tabla de artículos y su buscador.
ALTER TABLE leyes ADD COLUMN articulos_doc_sha TEXT;
ALTER TABLE leyes ADD COLUMN articulos_en TEXT;
ALTER TABLE leyes ADD COLUMN articulos_ultima_reforma TEXT;
ALTER TABLE leyes ADD COLUMN articulos_n INTEGER;
CREATE TABLE IF NOT EXISTS leyes_articulos (
  clave TEXT NOT NULL,
  articulo TEXT NOT NULL,
  orden INTEGER NOT NULL,
  numero TEXT NOT NULL,
  etiqueta TEXT NOT NULL,
  ubicacion TEXT,
  texto TEXT NOT NULL,
  truncado INTEGER NOT NULL DEFAULT 0,
  notas TEXT,
  eventos TEXT,
  doc_sha TEXT NOT NULL,
  PRIMARY KEY (clave, articulo)
);
CREATE VIRTUAL TABLE IF NOT EXISTS leyes_articulos_fts USING fts5(texto, clave UNINDEXED, articulo UNINDEXED, tokenize = 'unicode61 remove_diacritics 2');

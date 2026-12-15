-- La Resolución Miscelánea Fiscal (src/rmf/): cada publicación del DOF (la resolución de cada año, sus modificaciones, sus
-- anexos, aclaraciones), guardada tal cual, y su texto regla por regla. D1 datosmexico-api-plataforma. Nada se borra.

-- Cada nota del DOF de la Miscelánea.
CREATE TABLE IF NOT EXISTS rmf_documentos (
  nota INTEGER PRIMARY KEY,            -- codigo de la nota en dof_notas
  ejercicio INTEGER,                   -- el año de la Miscelánea («para 2026»)
  tipo TEXT NOT NULL,                  -- resolucion, modificacion, anexo, aclaracion, otro
  numero INTEGER,                      -- de una modificación: 1 la Primera, 2 la Segunda…
  fecha TEXT NOT NULL,                 -- día de publicación en el DOF
  titulo TEXT NOT NULL,
  estado TEXT NOT NULL,                -- pendiente, listo, sin_texto (solo el ejemplar firmado), error
  fuente TEXT,                         -- pdf (archivo aparte en dof.gob.mx) o html (texto de la nota)
  archivos TEXT,                       -- JSON: [{url, r2, sha256, bytes, paginas}]
  texto_r2 TEXT,                       -- el texto en párrafos, en R2
  parrafos INTEGER,
  reglas INTEGER,                      -- reglas (resolución) o fragmentos de reglas (modificación) que se leyeron
  leido_en TEXT,
  error TEXT,
  intentos INTEGER NOT NULL DEFAULT 0,
  reintentar_en TEXT
);
CREATE INDEX IF NOT EXISTS rmf_documentos_ejercicio ON rmf_documentos (ejercicio, fecha);

-- Las reglas de la resolución de cada año (y las que se adicionaron después con su texto completo).
CREATE TABLE IF NOT EXISTS rmf_reglas (
  ejercicio INTEGER NOT NULL,
  regla TEXT NOT NULL,                 -- 2.7.1.1
  orden INTEGER NOT NULL,
  numero TEXT NOT NULL,                -- como lo escribe la resolución: «2.7.1.1.»
  titulo TEXT,
  ubicacion TEXT,                      -- JSON: título, capítulo, sección
  texto TEXT NOT NULL,                 -- con su fundamento al final, tal cual
  origen TEXT NOT NULL,                -- resolucion o adicionada
  nota INTEGER NOT NULL,               -- la publicación de donde sale
  PRIMARY KEY (ejercicio, regla)
);

-- Lo que cada modificación hizo a cada regla, con el texto que publicó de ella (con sus «…» donde no cambia).
CREATE TABLE IF NOT EXISTS rmf_cambios (
  ejercicio INTEGER NOT NULL,
  regla TEXT NOT NULL,
  nota INTEGER NOT NULL,
  fecha TEXT NOT NULL,
  accion TEXT NOT NULL,                -- reformada, adicionada, derogada
  titulo TEXT,
  texto TEXT,
  completo INTEGER NOT NULL DEFAULT 0, -- 1 si el texto publicado es la regla completa (sin «…»)
  PRIMARY KEY (ejercicio, regla, nota, accion)
);
CREATE INDEX IF NOT EXISTS rmf_cambios_regla ON rmf_cambios (ejercicio, regla, fecha);

-- El buscador: el texto de cada regla y de cada fragmento publicado.
CREATE VIRTUAL TABLE IF NOT EXISTS rmf_fts USING fts5(texto, ejercicio UNINDEXED, regla UNINDEXED, nota UNINDEXED, tokenize = 'unicode61 remove_diacritics 2');

-- Las notas del DOF de la Miscelánea, sin recorrer todo el índice. La condición es la misma de la consulta (src/rmf/custodio.ts).
CREATE INDEX IF NOT EXISTS dof_notas_rmf ON dof_notas (fecha) WHERE titulo_plano LIKE '%miscelanea fiscal%';

-- Un turno a la vez.
CREATE TABLE IF NOT EXISTS rmf_turno (id INTEGER PRIMARY KEY CHECK (id = 1), hasta TEXT);

-- Los criterios del SAT de la Miscelánea (src/rmf/criterios.ts): el Anexo 7 (normativos) y el Anexo 3 (no vinculativos), de
-- cada año, armados de la compilación de enero y de cada modificación posterior. D1 datosmexico-api-plataforma.

-- Cada criterio con su texto vigente. Un número derogado se vuelve a usar («7/CFF/N» vigente y otro «7/CFF/N» derogado).
CREATE TABLE IF NOT EXISTS rmf_criterios (
  ejercicio INTEGER NOT NULL,
  clave TEXT NOT NULL,                 -- «59/ISR/IVA/N», como lo escribe el anexo
  estado TEXT NOT NULL,                -- vigente o derogado
  anexo INTEGER NOT NULL,              -- 7 normativos, 3 no vinculativos
  orden INTEGER NOT NULL,
  numero INTEGER NOT NULL,
  leyes TEXT NOT NULL,                 -- JSON: ["ISR", "IVA"]
  tipo TEXT NOT NULL,                  -- N, PI o NV
  titulo TEXT NOT NULL,
  texto TEXT NOT NULL,
  origen TEXT,                         -- su primer antecedente y, si se derogó, cuándo y por qué
  nota INTEGER NOT NULL,               -- la publicación de donde sale este texto
  fecha TEXT NOT NULL,
  PRIMARY KEY (ejercicio, clave, estado)
);

-- Lo que cada modificación al anexo hizo a cada criterio, con el texto que publicó.
CREATE TABLE IF NOT EXISTS rmf_criterios_cambios (
  ejercicio INTEGER NOT NULL,
  clave TEXT NOT NULL,
  nota INTEGER NOT NULL,
  fecha TEXT NOT NULL,
  accion TEXT NOT NULL,                -- adicionado, modificado o derogado
  titulo TEXT,
  texto TEXT,
  PRIMARY KEY (ejercicio, clave, nota)
);

-- El buscador en el texto de los criterios.
CREATE VIRTUAL TABLE IF NOT EXISTS rmf_criterios_fts USING fts5(texto, ejercicio UNINDEXED, clave UNINDEXED, estado UNINDEXED, tokenize = 'unicode61 remove_diacritics 2');

-- Qué publicaciones se usaron para armar cada año (si cambian, el año se vuelve a armar).
CREATE TABLE IF NOT EXISTS rmf_criterios_armado (ejercicio INTEGER PRIMARY KEY, notas TEXT NOT NULL, criterios INTEGER NOT NULL, armado_en TEXT NOT NULL);

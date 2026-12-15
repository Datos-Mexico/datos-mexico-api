-- Las sentencias de la Suprema Corte de Justicia de la Nación publicadas en el Diario Oficial (src/sentencias/): acciones de
-- inconstitucionalidad, controversias constitucionales y las demás que la Corte manda publicar, con su texto y sus puntos
-- resolutivos. D1 datosmexico-api-plataforma. Nada se borra.
CREATE TABLE IF NOT EXISTS scjn_sentencias (
  nota INTEGER PRIMARY KEY,            -- codigo de la nota en dof_notas
  fecha TEXT NOT NULL,                 -- día de publicación en el DOF
  titulo TEXT NOT NULL,
  instancia TEXT,                      -- Pleno, Primera Sala, Segunda Sala
  tipo TEXT,                           -- accion de inconstitucionalidad, controversia constitucional, amparo en revision…
  expediente TEXT,                     -- 67/2025
  anio_expediente INTEGER,
  promovente TEXT,
  demandados TEXT,
  ponente TEXT,
  resolutivos TEXT,                    -- JSON: los puntos resolutivos, tal cual
  votacion TEXT,                       -- el párrafo «Así lo resolvió…», tal cual
  invalida INTEGER,                    -- 1 si algún resolutivo declara la invalidez de una norma
  estado TEXT NOT NULL,                -- pendiente, listo, sin_texto, error
  texto_r2 TEXT,
  caracteres INTEGER,
  leido_en TEXT,
  error TEXT,
  intentos INTEGER NOT NULL DEFAULT 0,
  reintentar_en TEXT
);
CREATE INDEX IF NOT EXISTS scjn_sentencias_fecha ON scjn_sentencias (fecha);
CREATE INDEX IF NOT EXISTS scjn_sentencias_tipo ON scjn_sentencias (tipo, fecha);

-- Las leyes y reglamentos federales de la biblioteca que nombran sus puntos resolutivos.
CREATE TABLE IF NOT EXISTS scjn_sentencias_leyes (
  nota INTEGER NOT NULL,
  clave TEXT NOT NULL,
  PRIMARY KEY (nota, clave)
);
CREATE INDEX IF NOT EXISTS scjn_sentencias_leyes_clave ON scjn_sentencias_leyes (clave);

-- El buscador: el texto completo de cada sentencia, en trozos.
CREATE VIRTUAL TABLE IF NOT EXISTS scjn_fts USING fts5(texto, nota UNINDEXED, tokenize = 'unicode61 remove_diacritics 2');

-- Las sentencias en el índice del DOF, sin recorrerlo. La condición es la misma de la consulta (src/sentencias/custodio.ts).
CREATE INDEX IF NOT EXISTS dof_notas_scjn ON dof_notas (fecha) WHERE organo = 'SUPREMA CORTE DE JUSTICIA DE LA NACION' AND (titulo_plano LIKE 'sentencia%' OR titulo_plano LIKE 'version publica%' OR titulo_plano LIKE 'declaratoria%');

CREATE TABLE IF NOT EXISTS scjn_turno (id INTEGER PRIMARY KEY CHECK (id = 1), hasta TEXT);

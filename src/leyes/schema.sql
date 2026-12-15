-- Las leyes federales vigentes, de la Cámara de Diputados (src/leyes/fuente.ts). D1 datosmexico-api-plataforma.
-- La lista de leyes y la historia de cada una salen de LeyesBiblio (diputados.gob.mx/LeyesBiblio); los PDF se guardan en R2
-- (datosmexico-datos, leyes/federales/<clave>/…) tal como los publica la Cámara.
-- Nada se borra: una ley que sale de la lista queda con su fecha de salida, y cada texto vigente que tuvo queda guardado.

-- Cada ley de la lista de la Cámara.
CREATE TABLE IF NOT EXISTS leyes (
  clave TEXT PRIMARY KEY,              -- nombre de su página de reformas sin .htm (lft, cpeum, lif_2027)
  numero INTEGER,                      -- número en la lista de la Cámara (cambia: no es llave)
  nombre TEXT NOT NULL,
  publicada TEXT,                      -- publicación original en el DOF (AAAA-MM-DD)
  publicada_texto TEXT,                -- tal como la escribe la Cámara («DOF 01 al 08/01/1912»)
  ultima_reforma TEXT,                 -- última reforma en el DOF; NULL si «Sin reforma» u otra cosa
  ultima_reforma_texto TEXT,           -- tal como la escribe la Cámara («Notificación 17/06/2025 Sentencia SCJN»)
  nota TEXT,                           -- lo que la Cámara anota junto al nombre («Abrogado en un plazo…», «Antes "Ley Minera"»)
  archivo TEXT NOT NULL,               -- PDF del texto vigente dentro de LeyesBiblio/pdf/
  vista_en TEXT NOT NULL,              -- primera lectura que la vio
  cambiada_en TEXT NOT NULL,           -- última lectura en que cambió su fila en la lista
  retirada_en TEXT,                    -- lectura en que ya no estaba en la lista; NULL mientras esté
  texto_revisado_en TEXT,              -- última vez que se comprobó que su PDF sigue siendo el guardado
  texto_etag TEXT,                     -- ETag del PDF la última vez que se comprobó
  reformas_revisadas_en TEXT,          -- última vez que se comprobó su página de reformas
  reformas_etag TEXT,                  -- ETag de su página de reformas la última vez que se leyó
  articulos_doc_sha TEXT,              -- huella del .doc del que salieron sus artículos (src/leyes/textos.ts)
  articulos_en TEXT,                   -- cuándo se dividió en artículos por última vez
  articulos_ultima_reforma TEXT,       -- la última reforma que dice el propio .doc («Última reforma publicada DOF …»)
  articulos_n INTEGER,                 -- cuántos artículos tiene su cuerpo
  tipo TEXT NOT NULL DEFAULT 'ley'     -- ley o reglamento (src/leyes/diputados.ts, interpretarReglamentos)
);
CREATE INDEX IF NOT EXISTS leyes_tipo ON leyes (tipo);

-- Las otras listas de la Cámara que se leen además de la de leyes (por ahora, la de reglamentos: regla.htm), para pedirlas
-- solo si cambiaron.
CREATE TABLE IF NOT EXISTS leyes_otras_listas (
  lista TEXT PRIMARY KEY,
  etag TEXT,
  modificada_en TEXT,
  leida_en TEXT NOT NULL,
  comprobada_en TEXT NOT NULL,
  n INTEGER NOT NULL
);

-- Cada texto vigente que el observatorio tiene en custodia. Una ley suma uno cada vez que la Cámara publica un texto nuevo.
CREATE TABLE IF NOT EXISTS leyes_textos (
  clave TEXT NOT NULL,
  sha256 TEXT NOT NULL,                -- huella del archivo tal como llegó
  archivo TEXT NOT NULL,               -- nombre con que lo publica la Cámara (LFT.pdf)
  clave_r2 TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  paginas INTEGER,
  ultima_reforma TEXT,                 -- la última reforma que la lista declaraba al guardarlo
  modificado_en TEXT,                  -- Last-Modified del archivo en el servidor de la Cámara: cuándo lo publicó
  etag TEXT,
  capturado_en TEXT NOT NULL,
  latencia_s INTEGER,                  -- capturado_en − modificado_en; NULL si el observatorio no estaba mirando
  primero INTEGER NOT NULL,            -- 1 si es el primero que el observatorio guarda de esa ley (no es un cambio que vio llegar)
  origen TEXT NOT NULL,
  PRIMARY KEY (clave, sha256)
);
CREATE INDEX IF NOT EXISTS leyes_textos_captura ON leyes_textos (capturado_en);

-- Cada entrada de la historia de una ley, como la escribe la Cámara: la publicación original, cada decreto de reforma, cada fe
-- de erratas suelta, cada sentencia de la Suprema Corte, cada actualización de cantidades.
CREATE TABLE IF NOT EXISTS leyes_reformas (
  clave TEXT NOT NULL,
  archivo TEXT NOT NULL,               -- su documento principal, dentro de LeyesBiblio/ref/ (lft/LFT_ref54_14may26.pdf)
  numero TEXT,                         -- el número que le da la Cámara («54», «Orig»)
  tipo TEXT NOT NULL,                  -- original, reforma, fe_de_erratas, aclaracion, cantidades, tarifa, acuerdo, aviso, sentencia, declaratoria, lista, abrogacion, antecedente, otro
  titulo TEXT,
  fecha TEXT,                          -- fecha del DOF de su documento principal
  documentos TEXT NOT NULL,            -- JSON: [{archivo, fecha, clase, imagen}]
  proceso_legislativo TEXT,            -- JSON: direcciones de los documentos del proceso legislativo que la Cámara liga
  vista_en TEXT NOT NULL,
  actualizada_en TEXT NOT NULL,
  PRIMARY KEY (clave, archivo)
);
CREATE INDEX IF NOT EXISTS leyes_reformas_fecha ON leyes_reformas (fecha);

-- Cada documento de la historia que el observatorio tiene en custodia (los decretos tal como los publica la Cámara).
CREATE TABLE IF NOT EXISTS leyes_documentos (
  ruta TEXT PRIMARY KEY,               -- dentro de LeyesBiblio/ref/
  clave TEXT NOT NULL,
  clave_r2 TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  paginas INTEGER,
  modificado_en TEXT,
  capturado_en TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS leyes_documentos_clave ON leyes_documentos (clave);

-- Lo que falta bajar. La lectura anota textos y páginas de reformas; la lectura de una página de reformas anota sus documentos.
-- Los baja el custodio (src/leyes/custodio.ts), de uno en uno y a su ritmo.
CREATE TABLE IF NOT EXISTS leyes_pendientes (
  tipo TEXT NOT NULL,                  -- texto, reformas, articulos o documento
  ruta TEXT NOT NULL,                  -- texto: la clave; reformas: la clave; documento: la ruta dentro de ref/
  clave TEXT NOT NULL,
  prioridad INTEGER NOT NULL,          -- 0 primero
  anunciado_en TEXT NOT NULL,
  mirando INTEGER NOT NULL DEFAULT 0,  -- 1 si lo anunció una lectura que venía mirando: su latencia se puede medir
  intentos INTEGER NOT NULL DEFAULT 0,
  ultimo_error TEXT,
  reintentar_en TEXT,
  ocupado_hasta TEXT,
  PRIMARY KEY (tipo, ruta)
);
CREATE INDEX IF NOT EXISTS leyes_pendientes_turno ON leyes_pendientes (prioridad, anunciado_en);

-- Lo que no se pudo bajar tras varios intentos.
CREATE TABLE IF NOT EXISTS leyes_faltantes (
  tipo TEXT NOT NULL,
  ruta TEXT NOT NULL,
  clave TEXT NOT NULL,
  intentos INTEGER NOT NULL,
  ultimo_error TEXT,
  actualizado_en TEXT NOT NULL,
  PRIMARY KEY (tipo, ruta)
);

-- La lista de la Cámara tal como se leyó la última vez: para pedirla solo si cambió.
CREATE TABLE IF NOT EXISTS leyes_lista (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  etag TEXT,
  modificada_en TEXT,                  -- Last-Modified de la lista
  leida_en TEXT NOT NULL,              -- última lectura completa (200)
  comprobada_en TEXT NOT NULL,         -- última vez que se preguntó si cambió
  leyes INTEGER NOT NULL
);

-- Cada artículo del texto vigente de cada ley (src/leyes/articulos.ts), del .doc que la Cámara publica junto al PDF. Solo el
-- texto vigente: al llegar uno nuevo, los artículos de la ley se reemplazan; el texto completo de cada versión queda en R2.
CREATE TABLE IF NOT EXISTS leyes_articulos (
  clave TEXT NOT NULL,                 -- la ley
  articulo TEXT NOT NULL,              -- clave del artículo: 1, 3-bis, 2-a, 353-ñ
  orden INTEGER NOT NULL,
  numero TEXT NOT NULL,                -- como lo escribe la ley: «3o. Bis»
  etiqueta TEXT NOT NULL,              -- «Artículo 3o. Bis»
  ubicacion TEXT,                      -- JSON: libro, título, capítulo, sección
  texto TEXT NOT NULL,                 -- su texto, sin las notas de reforma (hasta 800 mil caracteres; el completo, en R2)
  truncado INTEGER NOT NULL DEFAULT 0,
  notas TEXT,                          -- JSON: las notas de reforma de la Cámara, tal cual
  eventos TEXT,                        -- JSON: [{que, accion, fecha}] leídos de las notas
  doc_sha TEXT NOT NULL,
  PRIMARY KEY (clave, articulo)
);

-- El buscador: el texto de cada artículo, sin acentos ni mayúsculas para comparar (FTS5 de SQLite).
CREATE VIRTUAL TABLE IF NOT EXISTS leyes_articulos_fts USING fts5(texto, clave UNINDEXED, articulo UNINDEXED, tokenize = 'unicode61 remove_diacritics 2');

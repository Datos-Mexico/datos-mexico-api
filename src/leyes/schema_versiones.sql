-- Las versiones de cada artículo (src/leyes/textos.ts y src/leyes/versiones.ts). Cuando la Cámara publica un .doc nuevo de una
-- ley y se vuelve a dividir, cada artículo que cambió queda aquí con su texto de antes y el de después. Así se compara artículo
-- por artículo desde la primera versión que guardó el observatorio (15 de diciembre de 2026). Nada se borra.

-- Cada vez que una ley cambió de versión: de qué .doc a qué .doc, con qué última reforma cada uno y cuánto cambió.
CREATE TABLE IF NOT EXISTS leyes_cambios (
  clave TEXT NOT NULL,
  doc_nuevo TEXT NOT NULL,             -- huella del .doc nuevo
  doc_anterior TEXT NOT NULL,
  ultima_reforma_anterior TEXT,        -- la que declaraba el encabezado del .doc anterior
  ultima_reforma_nueva TEXT,
  detectado_en TEXT NOT NULL,
  modificados INTEGER NOT NULL,
  nuevos INTEGER NOT NULL,
  eliminados INTEGER NOT NULL,
  PRIMARY KEY (clave, doc_nuevo)
);
CREATE INDEX IF NOT EXISTS leyes_cambios_detectado ON leyes_cambios (detectado_en);

-- Cada artículo que cambió en ese paso: su texto antes y después (hasta 400 mil caracteres cada uno).
CREATE TABLE IF NOT EXISTS leyes_articulos_versiones (
  clave TEXT NOT NULL,
  doc_nuevo TEXT NOT NULL,
  articulo TEXT NOT NULL,
  etiqueta TEXT NOT NULL,
  cambio TEXT NOT NULL,                -- modificado, nuevo o eliminado
  texto_anterior TEXT,                 -- NULL si es nuevo
  texto_nuevo TEXT,                    -- NULL si se eliminó
  truncado INTEGER NOT NULL DEFAULT 0, -- 1 si alguno de los dos textos se cortó
  detectado_en TEXT NOT NULL,
  PRIMARY KEY (clave, doc_nuevo, articulo)
);
CREATE INDEX IF NOT EXISTS leyes_articulos_versiones_articulo ON leyes_articulos_versiones (clave, articulo, detectado_en);

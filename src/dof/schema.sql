-- El Diario Oficial de la Federación (src/dof/fuente.ts). D1 datosmexico-api-plataforma.
-- Las notas de cada día salen del servicio SIDOF de la Secretaría de Gobernación; los ejemplares completos, del sitio del DOF.
-- Los PDF se guardan en R2 (datosmexico-datos, dof/ejemplares/AAAA/MM/DDMMAAAA-ED.pdf) tal como los publica el DOF.
-- Nada se borra: es la biblioteca del observatorio.

-- Cada nota del DOF, con el código que le da el propio DOF.
CREATE TABLE IF NOT EXISTS dof_notas (
  codigo INTEGER PRIMARY KEY,        -- codNota del DOF: el mismo de dof.gob.mx/nota_detalle.php?codigo=
  fecha TEXT NOT NULL,               -- día de publicación (AAAA-MM-DD)
  edicion TEXT NOT NULL,             -- MAT (matutina), VES (vespertina) o EXT (extraordinaria)
  seccion TEXT,                      -- sección del ejemplar, como la da la fuente: UNICA, PRIMERA, SEGUNDA…
  poder TEXT,                        -- primer nivel del índice: PODER EJECUTIVO, PODER JUDICIAL, ORGANISMOS AUTONOMOS, AVISOS…
  organo TEXT,                       -- segundo nivel: la dependencia o el organismo que publica; vacío en avisos
  titulo TEXT NOT NULL,
  tipo TEXT,                         -- tipo de nota cuando la fuente lo da (por ejemplo AVISO)
  estado INTEGER,                    -- estado de la nota en la fuente, sin interpretar
  pagina INTEGER,                    -- página del ejemplar completo donde empieza la nota
  orden REAL,                        -- orden en el índice del día
  visto_en TEXT NOT NULL             -- lectura en que el observatorio la vio por primera vez (UTC, ISO 8601)
);
CREATE INDEX IF NOT EXISTS dof_notas_fecha ON dof_notas (fecha, edicion, orden);
CREATE INDEX IF NOT EXISTS dof_notas_visto ON dof_notas (visto_en);

-- Cada ejemplar completo que el observatorio tiene en custodia.
CREATE TABLE IF NOT EXISTS dof_ejemplares (
  fecha TEXT NOT NULL,
  edicion TEXT NOT NULL,
  archivo TEXT NOT NULL,             -- nombre con que lo publica el DOF: 14122026-MAT.pdf
  clave_r2 TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  sha256 TEXT NOT NULL,              -- huella del archivo tal como llegó
  paginas INTEGER,                   -- según su árbol de páginas; NULL si no se pudo leer
  firmado_en TEXT,                   -- instante de la firma electrónica (UTC); NULL si no se pudo leer
  firma_lugar TEXT,                  -- lugar que declara la firma (en el DOF: DGADOF/SEGOB)
  firma_motivo TEXT,                 -- motivo que declara la firma, tal cual
  firma_cubre_todo INTEGER,          -- 1 si el rango firmado cubre todo el archivo salvo la firma misma
  firma_algoritmo TEXT,              -- algoritmo de la firma: RSA con SHA-1, RSA con SHA-256…
  firma_verificada INTEGER,          -- 1 si la firma es válida para este archivo con la llave del certificado que trae; NULL si no se pudo verificar
  capturado_en TEXT NOT NULL,        -- cuándo quedó en custodia
  latencia_s INTEGER,                -- capturado_en − firmado_en; NULL si el observatorio no estaba mirando
  origen TEXT NOT NULL,              -- dirección de la que se bajó
  PRIMARY KEY (fecha, edicion)
);

-- Cada día que el observatorio leyó: desde cuándo lo mira y cuántas notas traía la última lectura.
CREATE TABLE IF NOT EXISTS dof_dias (
  fecha TEXT PRIMARY KEY,
  primera_lectura TEXT NOT NULL,
  ultima_lectura TEXT NOT NULL,
  notas INTEGER NOT NULL
);

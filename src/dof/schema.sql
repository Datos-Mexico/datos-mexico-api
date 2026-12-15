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
  titulo_plano TEXT,                 -- el título sin acentos, sin mayúsculas y sin signos, para buscar (src/lib/plano.ts)
  tipo TEXT,                         -- tipo de nota cuando la fuente lo da (por ejemplo AVISO)
  estado INTEGER,                    -- estado de la nota en la fuente, sin interpretar
  pagina INTEGER,                    -- página del ejemplar completo donde empieza la nota
  orden REAL,                        -- orden en el índice del día
  visto_en TEXT NOT NULL             -- lectura en que el observatorio la vio por primera vez (UTC, ISO 8601)
);
CREATE INDEX IF NOT EXISTS dof_notas_fecha ON dof_notas (fecha, edicion, orden);
CREATE INDEX IF NOT EXISTS dof_notas_visto ON dof_notas (visto_en);
-- Las notas que todavía no tienen su título en plano (las guardadas antes de esa columna): las completa el disparador.
CREATE INDEX IF NOT EXISTS dof_notas_sin_plano ON dof_notas (codigo) WHERE titulo_plano IS NULL;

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

-- El relleno del histórico (src/dof/relleno.ts): una sola fila con dónde va, hasta dónde llega y si está corriendo. Se arranca
-- insertándola, por ejemplo con siguiente = ayer y hasta = '2016-01-01', y se detiene con activo = 0.
CREATE TABLE IF NOT EXISTS dof_relleno (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  siguiente TEXT NOT NULL,             -- el próximo día por rellenar (AAAA-MM-DD); se avanza hacia atrás
  hasta TEXT NOT NULL,                 -- el día más antiguo que se quiere
  activo INTEGER NOT NULL DEFAULT 1,   -- 0 lo detiene
  cada_min INTEGER NOT NULL DEFAULT 1, -- un turno cada tantos minutos
  dias INTEGER NOT NULL DEFAULT 0,     -- días recorridos
  ejemplares INTEGER NOT NULL DEFAULT 0,
  bytes INTEGER NOT NULL DEFAULT 0,
  fallas_seguidas INTEGER NOT NULL DEFAULT 0,
  ultimo_error TEXT,
  reanudar_en TEXT,                    -- tras una falla, no antes de este instante (UTC)
  ocupado_hasta TEXT,                  -- un turno en curso aparta la fila hasta este instante
  iniciado_en TEXT,
  actualizado_en TEXT,
  terminado_en TEXT
);

-- Los ejemplares que el DOF anuncia y no se pudieron bajar en tres turnos del relleno.
CREATE TABLE IF NOT EXISTS dof_faltantes (
  fecha TEXT NOT NULL,
  edicion TEXT NOT NULL,
  intentos INTEGER NOT NULL,
  ultimo_error TEXT,
  actualizado_en TEXT NOT NULL,
  PRIMARY KEY (fecha, edicion)
);

-- Los ejemplares que el índice anuncia y todavía no están en custodia. La lectura los anota y el custodio (src/dof/custodio.ts)
-- los baja aparte: el DOF entrega a unos 0.5 MB/s y un ejemplar grande no cabe en el minuto de una lectura.
CREATE TABLE IF NOT EXISTS dof_pendientes (
  fecha TEXT NOT NULL,
  edicion TEXT NOT NULL,
  anunciado_en TEXT NOT NULL,        -- la lectura que lo vio anunciado
  mirando INTEGER NOT NULL,          -- 1 si esa lectura venía de otra reciente: el ejemplar se vio llegar y su latencia vale
  intentos INTEGER NOT NULL DEFAULT 0,
  ultimo_error TEXT,
  reintentar_en TEXT,
  ocupado_hasta TEXT,                -- un custodio en curso lo aparta hasta este instante
  PRIMARY KEY (fecha, edicion)
);

-- Focos de calor sobre México, de NASA FIRMS (src/focos/fuente.ts). D1 datosmexico-api-plataforma.
-- Un foco es una anomalía térmica que un satélite detectó en un píxel: puede ser un incendio, una quema agrícola, un quemador
-- industrial o un volcán. La fuente no les da identificador: la clave es el satélite, el instante del paso y el centro del píxel.
-- Solo se guardan los que caen en alguna de las 32 entidades, cada uno con su entidad y su municipio (src/focos/territorio.ts).
-- No se borran: es la serie del observatorio.
-- Una base que ya tenía la tabla sin municipio se pone al día con src/focos/migracion-municipios.sql.
CREATE TABLE IF NOT EXISTS focos_calor (
  satelite TEXT NOT NULL,            -- como lo da la fuente: N20 y N21 (VIIRS en NOAA-20 y NOAA-21), A (MODIS en Aqua)
  adquirido_en TEXT NOT NULL,        -- instante del paso del satélite (UTC, ISO 8601, al minuto)
  lat REAL NOT NULL,                 -- centro del píxel, no necesariamente el lugar exacto del fuego
  lon REAL NOT NULL,
  entidad TEXT NOT NULL,             -- clave INEGI de la entidad (Marco Geoestadístico 2025)
  borde INTEGER NOT NULL,            -- 1 si se asignó por cercanía: a 100 m o menos del contorno simplificado, sin caer dentro
  confianza TEXT,                    -- VIIRS: low, nominal o high. MODIS: de 0 a 100
  frp_mw REAL,                       -- potencia radiativa del fuego en el píxel, en megawatts
  brillo_k REAL,                     -- temperatura de brillo en kelvin (canal I-4 en VIIRS, 21/22 en MODIS)
  barrido_km REAL,                   -- tamaño real del píxel a lo largo del barrido
  trayecto_km REAL,                  -- tamaño real del píxel a lo largo de la trayectoria
  dia_noche TEXT,                    -- D o N
  version TEXT,                      -- colección y origen del dato, por ejemplo 2.0NRT
  visto_en TEXT NOT NULL,            -- lectura en que el observatorio lo vio por primera vez (UTC, ISO 8601)
  latencia_s INTEGER,                -- visto_en − adquirido_en, en segundos; NULL en la carga inicial de cada archivo
  municipio TEXT,                    -- clave geoestadística del municipio (entidad + municipio, cinco dígitos); NULL mientras no se completa
  municipio_borde INTEGER,           -- 1 si el municipio se asignó por cercanía
  PRIMARY KEY (satelite, adquirido_en, lat, lon)
);
CREATE INDEX IF NOT EXISTS focos_calor_adquirido ON focos_calor (adquirido_en);
CREATE INDEX IF NOT EXISTS focos_calor_visto ON focos_calor (visto_en);
CREATE INDEX IF NOT EXISTS focos_calor_municipio ON focos_calor (municipio, adquirido_en);
-- Para encontrar al instante los focos que todavía no tienen municipio (el lector los completa de a mil).
CREATE INDEX IF NOT EXISTS focos_calor_sin_municipio ON focos_calor (visto_en) WHERE municipio IS NULL;

-- La versión de cada archivo de la fuente que el observatorio tiene leída. Mientras la versión no cambie, el archivo no se
-- vuelve a bajar: se pregunta por sus cabeceras.
CREATE TABLE IF NOT EXISTS focos_archivos (
  archivo TEXT PRIMARY KEY,          -- viirs-noaa20, viirs-noaa21 o modis
  version TEXT NOT NULL,             -- etiqueta (ETag) que la fuente le da a esa versión del archivo
  modificado TEXT,                   -- fecha de modificación que declara la fuente (UTC, ISO 8601)
  leido_en TEXT NOT NULL,            -- cuándo lo bajó el observatorio
  filas INTEGER NOT NULL,            -- focos que trae el archivo (toda la región)
  en_mexico INTEGER NOT NULL,        -- los que caen en alguna de las 32 entidades
  fuera INTEGER NOT NULL,            -- los que caen fuera: otros países y el mar
  ilegibles INTEGER NOT NULL,        -- filas que no se entendieron
  adquirido_min TEXT,                -- paso más antiguo y más reciente que trae el archivo
  adquirido_max TEXT
);

-- Aeronaves en vuelo alrededor de la Ciudad de México, custodiadas desde adsb.lol (red de receptores ADS-B de voluntarios,
-- ODbL 1.0). D1 datosmexico-api-plataforma. Fuente del molde (src/fuentes/molde.ts): el registro de intentos vive en
-- fuentes_lecturas; aquí están las posiciones y el resumen de cada lectura correcta.
-- No se guardan la matrícula ni las aeronaves que la fuente marca como militares o con petición de privacidad (PIA, LADD).
CREATE TABLE IF NOT EXISTS aeronaves_posiciones (
  hex TEXT NOT NULL,                 -- dirección ICAO de 24 bits; identifica a la aeronave entre lecturas y no se publica
  posicion_en TEXT NOT NULL,         -- instante de la posición según la fuente (UTC, al segundo): generado − seen_pos
  leido_en TEXT NOT NULL,            -- lectura del observatorio en la que llegó
  lat REAL NOT NULL,
  lon REAL NOT NULL,
  alt_ft INTEGER,                    -- altitud barométrica en pies; NULL si no la transmite o está en tierra
  en_tierra INTEGER NOT NULL,        -- 1 si la fuente la reporta en tierra
  vel_kt REAL,                       -- velocidad respecto al suelo, en nudos
  rumbo REAL,                        -- rumbo verdadero sobre el suelo, en grados
  vuelo TEXT,                        -- indicativo de llamada que transmite la aeronave
  tipo TEXT,                         -- designador de tipo OACI (A320, B738), de la base de la fuente
  categoria TEXT,                    -- categoría del emisor (A0 a D7)
  origen TEXT,                       -- cómo obtuvo la fuente la posición: adsb_icao, mlat, tisb_icao…
  PRIMARY KEY (hex, posicion_en)
);
CREATE INDEX IF NOT EXISTS aeronaves_posiciones_leido ON aeronaves_posiciones (leido_en);
CREATE TABLE IF NOT EXISTS aeronaves_lecturas (
  leido_en TEXT PRIMARY KEY,         -- instante de la lectura del observatorio
  generado_en TEXT NOT NULL,         -- instante en que la fuente dice haber generado la respuesta
  aeronaves INTEGER NOT NULL,        -- aeronaves con posición vigente dentro del círculo
  nuevas INTEGER NOT NULL,           -- posiciones que no estaban ya en custodia
  omitidas INTEGER NOT NULL,         -- militares o con petición de privacidad: no se guardan
  ilegibles INTEGER NOT NULL         -- sin posición, con posición de más de 60 s o con datos fuera de rango
);

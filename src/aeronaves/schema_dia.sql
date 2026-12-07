-- Aeronaves sobre México, día por día: lo que el observatorio recoge del archivo diario de adsb.lol ya procesado
-- (scripts/aeronaves_dia.mjs). D1 datosmexico-api-plataforma. Fuente del molde (src/fuentes/molde.ts): el registro de
-- intentos vive en fuentes_lecturas. Aquí hay una fila por día en custodia; la imagen de los corredores y el instante de más
-- tráfico están en el almacén de archivos (R2), bajo aeronaves/dia/AAAA-MM-DD/. Los días no se borran.
CREATE TABLE IF NOT EXISTS aeronaves_dias (
  fecha TEXT PRIMARY KEY,            -- día UTC (AAAA-MM-DD): de las 00:00 a las 24:00 UTC
  visto_en TEXT NOT NULL,            -- lectura del observatorio en que recogió el día
  latencia_s INTEGER NOT NULL,       -- segundos entre el fin del día y esa lectura
  archivo TEXT,                      -- «release» de adsb.lol del que salió (por ejemplo v2026.12.05-planes-readsb-prod-0)
  en_la_caja INTEGER NOT NULL,       -- aeronaves con alguna posición en la caja que se procesa
  sobre_mexico INTEGER NOT NULL,     -- aeronaves distintas sobre las 32 entidades
  omitidas INTEGER NOT NULL,         -- militares o con petición de privacidad: no entran en nada
  a_la_vez_mediana INTEGER,          -- mediana de aeronaves sobre México en un mismo minuto
  a_la_vez_maximo INTEGER NOT NULL,
  minuto_del_maximo TEXT,
  corredores_bytes INTEGER NOT NULL,
  corredores_sha256 TEXT NOT NULL,
  instante_bytes INTEGER NOT NULL,
  resumen TEXT NOT NULL              -- el resumen del día tal como se publicó (JSON)
) WITHOUT ROWID;

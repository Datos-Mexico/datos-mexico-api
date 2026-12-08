-- Vuelos en el Aeropuerto Internacional de la Ciudad de México: lo que dice su tablero público, custodiado por el observatorio.
-- D1 datosmexico-api-plataforma. Fuente del molde (src/fuentes/molde.ts): el registro de intentos vive en fuentes_lecturas;
-- aquí están cada vuelo que el tablero ha mostrado, cada cambio con la lectura en que se vio y el resumen de cada lectura.
-- Todas las horas van en UTC; el tablero las publica en hora del centro de México y sin día.

-- Un vuelo del tablero: una fila por hora programada, sentido y número de vuelo. Se reescribe solo cuando algo cambia.
-- «Lectura», en las columnas de abajo, es la hora en que terminó (`vuelos_aicm_lecturas.leido_en`).
CREATE TABLE IF NOT EXISTS vuelos_aicm (
  programado TEXT NOT NULL,          -- hora programada, la que da el tablero; el tablero no publica la hora real
  sentido TEXT NOT NULL,             -- 'salida' o 'llegada'
  vuelo TEXT NOT NULL,               -- como lo escribe el tablero: «AM172»
  aerolinea TEXT,                    -- el código de tres letras con que el tablero nombra el logotipo: «AMX»
  ciudad TEXT NOT NULL,              -- destino de una salida u origen de una llegada, como lo escribe el tablero
  terminal TEXT,
  sala TEXT,
  estatus TEXT,                      -- la palabra del tablero: «A TIEMPO», «CERRADO», «ATERRIZO», «DEMORADO»…
  visto_en TEXT NOT NULL,            -- lectura en que el observatorio lo vio en el tablero por primera vez
  cambio_en TEXT NOT NULL,           -- última lectura en que cambió su estatus, su sala, su terminal o su ciudad
  estatus_desde TEXT NOT NULL,       -- lectura en que se le vio por primera vez el estatus que tiene
  en_tablero INTEGER NOT NULL,       -- 0 si ya salió del tablero
  ausente_desde TEXT,                -- primera lectura en que faltó, mientras no se confirme: mientras se leen las páginas un vuelo puede cambiar de página sin ser visto
  fuera_desde TEXT,                  -- lectura en que dejó de venir, confirmada en la siguiente
  PRIMARY KEY (programado, sentido, vuelo)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS vuelos_aicm_en_tablero ON vuelos_aicm (sentido, programado) WHERE en_tablero = 1;
CREATE INDEX IF NOT EXISTS vuelos_aicm_vuelo ON vuelos_aicm (vuelo, programado);

-- Cada cambio que el observatorio vio en un vuelo. El tablero no dice a qué hora cambió: ocurrió entre `anterior_en` (cuando
-- empezó la lectura anterior) y `visto_en` (cuando terminó la que lo vio). La entrada de un vuelo al tablero es su primer estatus: un cambio de `estatus` sin `antes`.
CREATE TABLE IF NOT EXISTS vuelos_aicm_cambios (
  programado TEXT NOT NULL,
  sentido TEXT NOT NULL,
  vuelo TEXT NOT NULL,
  campo TEXT NOT NULL,               -- 'estatus', 'sala', 'terminal' o 'ciudad'
  antes TEXT,                        -- NULL en la entrada al tablero
  despues TEXT,
  visto_en TEXT NOT NULL,            -- cuándo terminó la lectura en que se vio el cambio
  anterior_en TEXT,                  -- cuándo empezó la lectura correcta anterior; NULL en la primera lectura del observatorio
  PRIMARY KEY (programado, sentido, vuelo, visto_en, campo)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS vuelos_aicm_cambios_vuelo ON vuelos_aicm_cambios (vuelo, programado);

-- Cada lectura correcta del tablero: cuántos vuelos traía y qué cambió respecto a la anterior.
CREATE TABLE IF NOT EXISTS vuelos_aicm_lecturas (
  leido_en TEXT PRIMARY KEY,         -- cuándo terminó de traer las páginas: la hora que llevan los vuelos y los cambios que vio
  empezo_en TEXT NOT NULL,           -- cuándo empezó: una lectura tarda unos 20 segundos
  salidas INTEGER NOT NULL,
  llegadas INTEGER NOT NULL,
  paginas INTEGER NOT NULL,          -- páginas del tablero que se pidieron
  entraron INTEGER NOT NULL,         -- vuelos que no estaban en la lectura anterior; 0 en la primera lectura
  cambios INTEGER NOT NULL,          -- cambios de estatus, sala, terminal o ciudad
  salieron INTEGER NOT NULL,         -- vuelos que se dieron por salidos del tablero en esta lectura
  por_estatus TEXT NOT NULL          -- JSON: cuántos vuelos había con cada estatus, por sentido
) WITHOUT ROWID;

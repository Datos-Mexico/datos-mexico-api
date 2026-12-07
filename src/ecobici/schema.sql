-- ECOBICI: bicicletas y anclajes disponibles en cada cicloestación de la Ciudad de México, custodiados desde la fuente pública
-- en tiempo real del sistema (GBFS). D1 datosmexico-api-plataforma. Fuente del molde (src/fuentes/molde.ts): el registro de
-- intentos vive en fuentes_lecturas; aquí están las estaciones, su estado, cada cambio de estado y el resumen de cada lectura.
-- La fuente no da historia: la serie existe solo si alguien la guarda. Por eso nada de esto se borra.
CREATE TABLE IF NOT EXISTS ecobici_estaciones (
  estacion TEXT PRIMARY KEY,         -- identificador de la estación en la fuente (`station_id`)
  clave TEXT,                        -- número de la cicloestación (`short_name`): el «710» de «CE-710»
  nombre TEXT,                       -- nombre que le da la fuente; NULL si la fuente todavía no publica su ficha
  lat REAL,
  lon REAL,
  capacidad INTEGER,                 -- anclajes de la estación
  alcaldia TEXT,                     -- clave geoestadística (cinco dígitos) de la alcaldía, del Marco Geoestadístico 2025 del INEGI
  alcaldia_borde INTEGER,            -- 1 si se asignó por cercanía a un borde
  vista_en TEXT NOT NULL,            -- primera lectura en que el observatorio la vio
  actualizada_en TEXT                -- última lectura de su ficha en la fuente
);
-- El estado vigente de cada estación: una fila por estación, que se reescribe solo cuando el estado cambia.
CREATE TABLE IF NOT EXISTS ecobici_estado (
  estacion TEXT PRIMARY KEY,
  bicis INTEGER NOT NULL,            -- bicicletas disponibles para rentar
  descompuestas INTEGER NOT NULL,    -- bicicletas ancladas que la fuente no ofrece (`num_bikes_disabled`): descompuestas, todas
                                     -- las de una estación que no renta, o todas cuando el sistema cierra. La API las llama `no_disponibles`
  anclajes INTEGER NOT NULL,         -- anclajes libres para devolver
  anclajes_descompuestos INTEGER NOT NULL,
  renta INTEGER NOT NULL,            -- 1 si la estación está rentando
  recibe INTEGER NOT NULL,           -- 1 si está recibiendo devoluciones
  instalada INTEGER NOT NULL,
  en_fuente INTEGER NOT NULL,        -- 0 si la estación dejó de venir en la fuente; conserva sus últimos números
  reportado_en TEXT,                 -- último reporte de la estación según la fuente, cuando se vio el cambio
  cambio_en TEXT NOT NULL            -- lectura del observatorio en que se vio este estado por primera vez
) WITHOUT ROWID;
-- La serie: una fila cada vez que el estado de una estación cambia. No es una fila por lectura.
CREATE TABLE IF NOT EXISTS ecobici_cambios (
  estacion TEXT NOT NULL,
  visto_en TEXT NOT NULL,            -- lectura del observatorio en que se vio el cambio
  reportado_en TEXT,                 -- último reporte de la estación según la fuente
  bicis INTEGER NOT NULL,
  descompuestas INTEGER NOT NULL,
  anclajes INTEGER NOT NULL,
  anclajes_descompuestos INTEGER NOT NULL,
  renta INTEGER NOT NULL,
  recibe INTEGER NOT NULL,
  instalada INTEGER NOT NULL,
  en_fuente INTEGER NOT NULL,
  inicial INTEGER NOT NULL,          -- 1 si es el estado con que el observatorio conoció la estación: no es un cambio observado
  PRIMARY KEY (estacion, visto_en)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS ecobici_lecturas (
  leido_en TEXT PRIMARY KEY,         -- instante de la lectura del observatorio
  actualizado_en TEXT NOT NULL,      -- instante en que la fuente dice haber actualizado lo que entregó (`last_updated`)
  edad_s INTEGER NOT NULL,           -- segundos entre esa actualización y la lectura
  ttl_s INTEGER,                     -- cada cuántos segundos dice la fuente que vuelve a publicar (`ttl`)
  estaciones INTEGER NOT NULL,       -- estaciones que traía la respuesta
  en_servicio INTEGER NOT NULL,      -- las que estaban rentando
  bicis INTEGER NOT NULL,
  descompuestas INTEGER NOT NULL,
  anclajes INTEGER NOT NULL,
  anclajes_descompuestos INTEGER NOT NULL,
  cambios INTEGER NOT NULL,          -- estaciones cuyo estado cambió respecto de la lectura anterior
  ilegibles INTEGER NOT NULL         -- estaciones de la respuesta que no se entendieron
) WITHOUT ROWID;

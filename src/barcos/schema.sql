-- Barcos en el puerto de Veracruz: lo que publica el sistema del puerto (MEDI-PORT, de la ASIPONA Veracruz), custodiado por el
-- observatorio. D1 datosmexico-api-plataforma. Fuente del molde (src/fuentes/molde.ts): el registro de intentos vive en
-- fuentes_lecturas; aquí están la lista de atracados, cada escala con sus horas, cada movimiento con la hora en que se vio,
-- los buques programados y el resumen de cada lectura. Todas las horas van en UTC; el puerto las publica en hora del centro.

-- La lista «Buques atracados» del puerto, tal como viene. Una fila por buque y muelle; la que deja de venir queda anotada.
CREATE TABLE IF NOT EXISTS barcos_atracados (
  viaje TEXT NOT NULL,               -- número de viaje en el sistema del puerto
  muelle TEXT NOT NULL,              -- como lo escribe el puerto: «4 NP», «13 BAHIA NORTE»
  registro TEXT,                     -- registro de aduana
  buque TEXT NOT NULL,
  pais TEXT,                         -- bandera
  agencia TEXT,
  atraque TEXT,                      -- hora de atraque según el puerto
  trb REAL,                          -- tonelaje de registro bruto
  maniobrista TEXT,
  inicio_fondeo TEXT,                -- si esperó fondeado antes de atracar
  fin_fondeo TEXT,
  carga TEXT,                        -- descripción de la carga, como la escribe el puerto
  visto_en TEXT NOT NULL,            -- lectura en que el observatorio lo vio en la lista por primera vez
  en_lista INTEGER NOT NULL,         -- 0 si dejó de venir en la lista
  fuera_desde TEXT,                  -- lectura en que dejó de venir
  inicial INTEGER NOT NULL,          -- 1 si ya estaba en la primera lectura: no se sabe desde cuándo estaba en la lista
  PRIMARY KEY (viaje, muelle)
) WITHOUT ROWID;

-- Cada escala del histórico del puerto que ya atracó: una fila por viaje, muelle y hora de atraque (un mismo viaje puede
-- cambiar de muelle). Se reescribe cuando el puerto le agrega o le corrige una hora.
CREATE TABLE IF NOT EXISTS barcos_escalas (
  viaje TEXT NOT NULL,
  muelle TEXT NOT NULL,
  atraque TEXT NOT NULL,
  registro TEXT,
  buque TEXT NOT NULL,
  pais TEXT,
  eslora_m REAL,
  calado_m REAL,
  carga TEXT,
  toneladas TEXT,                    -- descarga/carga, como la escribe el puerto: «5049/0»
  origen TEXT,
  maniobrista TEXT,
  naviera TEXT,
  trb REAL,
  eta TEXT,                          -- llegada estimada
  arribo TEXT,                       -- llegada al puerto
  inicio_fondeo TEXT,
  fin_fondeo TEXT,
  desatraque TEXT,
  cruce_salida TEXT,                 -- cruce de la escollera al salir
  firma TEXT NOT NULL,               -- las horas y el muelle, juntas: si cambian, la escala cambió
  visto_en TEXT NOT NULL,            -- lectura en que el observatorio vio la escala por primera vez
  actualizado_en TEXT NOT NULL,      -- última lectura en que cambió
  PRIMARY KEY (viaje, muelle, atraque)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS barcos_escalas_atraque ON barcos_escalas (atraque);

-- Cada movimiento que el puerto registra, con la hora en que el observatorio lo vio: de la diferencia sale el retraso con que
-- el puerto captura sus movimientos. No se borra ni se reescribe: si el puerto corrige una hora, queda un movimiento más.
CREATE TABLE IF NOT EXISTS barcos_movimientos (
  viaje TEXT NOT NULL,
  tipo TEXT NOT NULL,                -- arribo | inicio_fondeo | fin_fondeo | atraque | desatraque | cruce_salida
  cuando TEXT NOT NULL,              -- hora del movimiento según el puerto
  muelle TEXT,
  buque TEXT NOT NULL,
  visto_en TEXT NOT NULL,            -- lectura del histórico en que apareció
  retraso_s INTEGER,                 -- segundos entre el movimiento y esa lectura; NULL si es inicial; negativo si el puerto anotó una hora que aún no llegaba
  inicial INTEGER NOT NULL,          -- 1 si ya estaba en la primera lectura del histórico: no sirve para medir retraso
  PRIMARY KEY (viaje, tipo, cuando)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS barcos_movimientos_cuando ON barcos_movimientos (cuando);
CREATE INDEX IF NOT EXISTS barcos_movimientos_visto ON barcos_movimientos (visto_en);

-- Los buques programados: la última lectura, completa. Se reemplaza cada vez.
CREATE TABLE IF NOT EXISTS barcos_programados (
  viaje TEXT PRIMARY KEY,
  registro TEXT,
  eta TEXT,
  buque TEXT NOT NULL,
  muelle TEXT,
  pais TEXT,
  eslora_m REAL,
  calado_m REAL,
  manga_m REAL,
  carga TEXT,
  toneladas TEXT,
  origen TEXT,
  destino TEXT,
  permisionaria TEXT,
  agencia TEXT,
  trb REAL,
  inicio_fondeo TEXT,                -- el puerto da solo el día
  fin_fondeo TEXT,
  muelle_planeado TEXT,
  leido_en TEXT NOT NULL
);

-- Las medidas de cada buque, de lo que el puerto ha dicho de él: para dibujar a escala al que lleva meses atracado y ya no
-- viene entre los programados.
CREATE TABLE IF NOT EXISTS barcos_buques (
  buque TEXT PRIMARY KEY,
  eslora_m REAL,
  manga_m REAL,
  calado_m REAL,
  trb REAL,
  pais TEXT,
  actualizado_en TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS barcos_lecturas (
  leido_en TEXT PRIMARY KEY,         -- instante de la lectura del observatorio
  reporte_en TEXT,                   -- hora que trae el reporte de atracados («Última actualización»)
  atracados INTEGER NOT NULL,        -- buques en la lista
  entraron INTEGER NOT NULL,         -- los que no estaban en la lectura anterior
  salieron INTEGER NOT NULL,         -- los que dejaron de venir
  historico INTEGER NOT NULL,        -- 1 si en esta lectura se leyó el histórico
  escalas INTEGER,                   -- escalas con hora de atraque que traía el histórico
  movimientos INTEGER,               -- movimientos nuevos que aparecieron en el histórico
  programados INTEGER                -- buques programados, si en esta lectura se leyeron
) WITHOUT ROWID;

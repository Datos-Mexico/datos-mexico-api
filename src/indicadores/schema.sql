-- Los indicadores que publica el Diario Oficial de la Federación (src/indicadores/dof.ts): tipo de cambio, UDI, TIIE, CPP,
-- CCP. Del servicio SIDOF de la Secretaría de Gobernación, el mismo del índice del DOF. D1 datosmexico-api-plataforma.
-- Nada se borra.

-- Cada valor publicado: un indicador en una fecha.
CREATE TABLE IF NOT EXISTS dof_indicadores (
  fecha TEXT NOT NULL,                 -- la fecha del valor (AAAA-MM-DD), como la da el DOF
  tipo INTEGER NOT NULL,               -- codTipoIndicador del DOF: 158 dólar, 159 UDIS, 165 TIIE 28 días…
  valor_texto TEXT NOT NULL,           -- tal como lo publica el DOF («6.5147%», «19.8735»)
  valor REAL,                          -- el número, sin el signo de por ciento; NULL si no se entiende
  codigo INTEGER,                      -- codIndicador del DOF
  visto_en TEXT NOT NULL,              -- lectura en que el observatorio lo vio por primera vez
  PRIMARY KEY (tipo, fecha)
);
CREATE INDEX IF NOT EXISTS dof_indicadores_fecha ON dof_indicadores (fecha);

-- Cada día que la lectura le preguntó al DOF por sus indicadores, con cuántos trajo.
CREATE TABLE IF NOT EXISTS dof_indicadores_dias (
  fecha TEXT PRIMARY KEY,
  leido_en TEXT NOT NULL,
  n INTEGER NOT NULL
);

-- La historia: cada par (indicador, año) que ya se leyó de dof.gob.mx, con cuántos valores trajo.
CREATE TABLE IF NOT EXISTS dof_indicadores_historia (
  tipo INTEGER NOT NULL,
  anio INTEGER NOT NULL,
  leido_en TEXT NOT NULL,
  n INTEGER NOT NULL,
  PRIMARY KEY (tipo, anio)
);

-- Los valores que el DOF publica dentro del texto de una nota (src/indicadores/notas.ts): el INPC del mes y de la quincena
-- (INEGI; Banco de México hasta 2011), la UMA del año (INEGI) y los salarios mínimos generales (CONASAMI). Cada valor con la
-- nota de la que sale y la frase en que lo dice, tal cual. Si una nota se corrige, quedan las dos.
CREATE TABLE IF NOT EXISTS dof_valores (
  serie TEXT NOT NULL,                 -- inpc, inpc-quincenal, uma-diario, uma-mensual, uma-anual, salario-minimo-general, salario-minimo-zlfn, salario-minimo-a…
  periodo TEXT NOT NULL,               -- INPC: 2026-11 o 2026-11-Q2; UMA: el año; salario mínimo: el día desde el que rige
  valor REAL NOT NULL,
  valor_texto TEXT NOT NULL,           -- tal como lo escribe la nota
  base TEXT,                           -- INPC: la base que declara la nota («segunda quincena de julio de 2018=100»)
  vigente_desde TEXT,                  -- UMA y salario mínimo: desde cuándo rige (AAAA-MM-DD)
  nota INTEGER NOT NULL,               -- codigo de la nota en dof_notas
  fecha_dof TEXT NOT NULL,             -- el día en que la publicó el DOF
  fragmento TEXT NOT NULL,             -- la frase de la nota que dice el valor, tal cual
  visto_en TEXT NOT NULL,
  PRIMARY KEY (serie, periodo, nota)
);
CREATE INDEX IF NOT EXISTS dof_valores_serie ON dof_valores (serie, periodo);

-- Cada nota que se leyó para buscar valores: cuántos dio y, si falló, por qué y cuándo volver a intentar.
CREATE TABLE IF NOT EXISTS dof_valores_notas (
  nota INTEGER PRIMARY KEY,
  fecha TEXT NOT NULL,
  clase TEXT NOT NULL,                 -- inpc, uma o salario-minimo
  leida_en TEXT,
  n INTEGER,                           -- valores que dio; 0 si la nota no trae ninguno en una forma que se reconozca
  bytes INTEGER,
  error TEXT,
  intentos INTEGER NOT NULL DEFAULT 0,
  reintentar_en TEXT
);

-- Las notas que pueden traer esos valores, para encontrarlas sin recorrer todo el índice del DOF. La condición es la misma
-- que usa la consulta (NOTAS_CON_VALORES en src/indicadores/notas.ts): así SQLite usa este índice.
CREATE INDEX IF NOT EXISTS dof_notas_con_valores ON dof_notas (fecha) WHERE titulo_plano LIKE 'indice nacional de precios al consumidor%' OR titulo_plano LIKE 'unidad de medida y actualizacion%' OR (organo LIKE '%SALARIOS MINIMOS%' AND titulo_plano LIKE '%salarios minimos generales%');

-- Un solo turno de lectura de notas a la vez: la nota de los salarios mínimos pesa más de un megabyte y el servicio la entrega
-- en un par de minutos.
CREATE TABLE IF NOT EXISTS indicadores_turno (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  hasta TEXT
);

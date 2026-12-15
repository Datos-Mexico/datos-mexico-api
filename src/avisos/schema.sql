-- Avisos de reforma (src/avisos/avisos.ts): cada nota del Diario Oficial que reforma, expide, abroga o corrige una ley o un
-- reglamento federal de la biblioteca. D1 datosmexico-api-plataforma. Nada se borra.

CREATE TABLE IF NOT EXISTS leyes_avisos (
  nota INTEGER NOT NULL,               -- codigo de la nota en dof_notas
  clave TEXT NOT NULL,                 -- la ley o el reglamento (leyes.clave); '' si la nota expide una ley que la biblioteca aún no tiene
  nombre TEXT NOT NULL,                -- el nombre de la ley como lo tenía la biblioteca (o como lo dice la nota, si es nueva)
  tipo TEXT NOT NULL,                  -- reforma, expide, abroga, fe_de_erratas, aclaracion, sentencia
  fecha TEXT NOT NULL,                 -- día de publicación en el DOF
  edicion TEXT,
  pagina INTEGER,
  titulo TEXT NOT NULL,                -- el título de la nota, tal cual
  visto_en TEXT NOT NULL,              -- cuándo vio la nota el observatorio
  PRIMARY KEY (nota, clave)
);
CREATE INDEX IF NOT EXISTS leyes_avisos_fecha ON leyes_avisos (fecha, nota);
CREATE INDEX IF NOT EXISTS leyes_avisos_clave ON leyes_avisos (clave, fecha);

-- Hasta dónde se revisaron las notas del DOF: la última (visto_en, codigo).
CREATE TABLE IF NOT EXISTS leyes_avisos_cursor (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  visto_en TEXT NOT NULL,
  codigo INTEGER NOT NULL,
  revisado_en TEXT NOT NULL
);

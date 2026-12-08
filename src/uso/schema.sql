-- Quién usa el observatorio. Dos cuentas distintas, que nunca se suman:
--
--   1. Las lecturas que un asistente de inteligencia artificial hace a nombre de una persona (`uso_asistentes`).
--      De cada una se guarda cuándo ocurrió, en qué sitio, qué asistente fue y qué ruta leyó. Nada de la persona: el
--      observatorio no la ve, ve al asistente.
--
--   2. Las personas distintas que recibieron un dato en clase (`uso_personas`). Lo único que se guarda de cada una es una
--      huella que solo sirve ese día: SHA-256 de su dirección y su navegador con una sal al azar (`uso_sales`). Al cerrar el
--      día se cuenta, y las huellas y la sal se borran: queda el número (`uso_dias`). Nunca se guarda una dirección.
--
-- Base: datosmexico-api-plataforma.

CREATE TABLE IF NOT EXISTS uso_asistentes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ocurrio TEXT NOT NULL,        -- instante de la lectura (UTC, con milisegundos)
  sitio TEXT NOT NULL,          -- 'datosmexico.org' o 'api.datosmexico.org'
  agente TEXT NOT NULL,         -- cómo se llama el asistente a sí mismo, de una lista fija; 'otro' si no está en ella
  ruta TEXT NOT NULL,           -- la ruta leída, sin la consulta
  contado_en TEXT               -- instante en que la cuenta la incluyó; NULL mientras no
);
CREATE INDEX IF NOT EXISTS uso_asistentes_ocurrio ON uso_asistentes (ocurrio);
CREATE INDEX IF NOT EXISTS uso_asistentes_por_contar ON uso_asistentes (ocurrio) WHERE contado_en IS NULL;

CREATE TABLE IF NOT EXISTS uso_personas (
  fecha TEXT NOT NULL,          -- día civil de America/Mexico_City
  huella TEXT NOT NULL,         -- SHA-256(sal del día, dirección, navegador); se borra al cerrar el día
  PRIMARY KEY (fecha, huella)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS uso_sales (
  fecha TEXT PRIMARY KEY,
  sal TEXT NOT NULL             -- 32 bytes al azar; se borra al cerrar el día
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS uso_dias (
  fecha TEXT PRIMARY KEY,
  personas INTEGER NOT NULL,
  completo INTEGER NOT NULL,    -- 1 si el observatorio ya contaba cuando empezó el día; un día a medias no se reporta
  reportado_en TEXT,            -- instante en que el pulso aceptó el conteo
  respuesta TEXT                -- qué contestó el pulso, o por qué no se reportó
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS uso_estado (
  clave TEXT PRIMARY KEY,
  valor TEXT NOT NULL
) WITHOUT ROWID;

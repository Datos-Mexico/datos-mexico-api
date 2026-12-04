-- Registro de intentos de lectura de las fuentes en vivo que usan el molde (src/fuentes/molde.ts). D1 datosmexico-api-plataforma.
-- Una fila por intento, haya salido bien o mal. De aquí salen la cara pública que el pulso DPM consulta para comprobar lo
-- reportado (solo cuentan los intentos con ok = 1, los mismos que se reportan como refrescos) y el reloj de la verificación.
-- Se conserva 30 días.
CREATE TABLE IF NOT EXISTS fuentes_lecturas (
  dato TEXT NOT NULL,                -- identificador del dato en el pulso (datos-mexico/<dato>)
  leido_en TEXT NOT NULL,            -- instante en que terminó el intento (UTC, ISO 8601)
  ok INTEGER NOT NULL,               -- 1 si la lectura fue correcta y cuenta como refresco; 0 si falló
  items INTEGER NOT NULL,            -- elementos que traía la respuesta
  nuevos INTEGER NOT NULL,           -- los que no estaban ya en custodia
  detalle TEXT,
  PRIMARY KEY (dato, leido_en)
);

-- Las cuentas del catálogo, guardadas (src/catalogo/conteos.ts). D1 datosmexico-api-plataforma. Una fila por conjunto de datos.
-- Contar las filas de cada tabla de cada base es recorrerlas enteras: se hace a lo más una vez al día (cada diez minutos lo que
-- cambia cada minuto) y aquí queda el resultado, con su fecha.
CREATE TABLE IF NOT EXISTS catalogo_conteos (
  dataset TEXT PRIMARY KEY,          -- clave del conjunto: «denue»
  contado_en TEXT NOT NULL,          -- cuándo se contó
  datos TEXT NOT NULL,               -- JSON: { tablas: [{ nombre, filas, columnas }], corte }
  refrescando_en TEXT                -- cuándo se apartó para volver a contarlo; NULL si nadie lo está contando
) WITHOUT ROWID;

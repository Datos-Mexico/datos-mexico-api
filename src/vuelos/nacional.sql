-- El tablero nacional de vuelos (src/vuelos/nacional.ts): lo último que se leyó del tablero público de cada aeropuerto.
-- D1 datosmexico-api-plataforma. Una fila por aeropuerto; se reescribe en cada lectura. No guarda historia: la del AICM vive
-- en vuelos_aicm; la de los demás empezará cuando se decida custodiarla.
CREATE TABLE IF NOT EXISTS vuelos_mx_tableros (
  aeropuerto TEXT PRIMARY KEY,       -- código OACI: «MMUN»
  grupo TEXT NOT NULL,               -- 'asur', 'oma' o 'gap'
  pedido_en TEXT,                    -- cuándo se apartó para leerlo: dos pedidos a la vez no leen el mismo aeropuerto
  proxima_en TEXT,                   -- cuándo le toca otra vez: pronto si tiene un vuelo por salir o por llegar; si no, en unos minutos
  leido_en TEXT,                     -- cuándo terminó la última lectura correcta
  ok INTEGER NOT NULL DEFAULT 0,     -- 1 si el último intento salió bien
  detalle TEXT,                      -- cuántos vuelos trajo, o por qué falló
  renglones TEXT                     -- JSON: lo que dice el tablero de cada vuelo (salidas y llegadas), con sus horas en UTC
) WITHOUT ROWID;

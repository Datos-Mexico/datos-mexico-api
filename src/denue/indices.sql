-- Los índices de la tabla del directorio (`unidades_economicas`, 6,138,075 filas; base datosmexico-api-denue).
--
-- Los tres primeros vienen de la carga del directorio; se copian aquí tal como están en la base (leídos de `sqlite_master`
-- el 8 de diciembre de 2026) para que queden escritos en el repositorio.
--
-- El cuarto se creó el 8 de diciembre de 2026 para la búsqueda por cercanía (`/api/v1/denue/unidades/cerca`): con un código
-- de actividad exacto, la base lee solo los establecimientos de esa actividad que caen en la franja de latitud del cuadro,
-- y no todos los del país con ese código. Antes y después, la misma búsqueda (farmacias sin minisúper en un cuadro del
-- Centro de la Ciudad de México): 67,920 filas leídas en 184 ms; 2,502 filas en 0.4 ms. Cubre también al primero
-- (`idx_ue_act`), que se conserva.
--
-- Cómo se creó, para quien tenga que repetirlo al cargar otra edición: en una tabla de este tamaño la sentencia tarda más
-- que los 30 segundos que la API de Cloudflare espera. La respuesta fue un error («D1 DB storage operation exceeded
-- timeout», código 7429) y el índice quedó creado igual: la sentencia terminó en la base. Después del error hay que mirar
-- `sqlite_master` antes de concluir nada, y no repetir la sentencia a ciegas. Cuesta una fila escrita por cada fila
-- indexada (6.1 millones) y unos 200 MB de almacenamiento. Antes de crearlo se anotó el punto de restauración de la base
-- (`wrangler d1 time-travel info`).

CREATE INDEX IF NOT EXISTS idx_ue_ent_mun ON unidades_economicas (cve_ent, cve_mun);
CREATE INDEX IF NOT EXISTS idx_ue_act ON unidades_economicas (codigo_act);
CREATE INDEX IF NOT EXISTS idx_ue_cp ON unidades_economicas (cod_postal);
CREATE INDEX IF NOT EXISTS idx_ue_act_pos ON unidades_economicas (codigo_act, latitud, longitud);

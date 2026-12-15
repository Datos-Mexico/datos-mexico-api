-- Búsqueda sin acentos en las notas del DOF (src/lib/plano.ts). Se aplica una vez a la base que ya tenía dof_notas, antes de
-- publicar el código que la usa. Las notas que ya estaban quedan sin titulo_plano y el disparador de cada minuto las completa
-- (completarTitulosPlanos en src/dof/fuente.ts); mientras, la búsqueda compara con el título original.
ALTER TABLE dof_notas ADD COLUMN titulo_plano TEXT;
CREATE INDEX IF NOT EXISTS dof_notas_sin_plano ON dof_notas (codigo) WHERE titulo_plano IS NULL;

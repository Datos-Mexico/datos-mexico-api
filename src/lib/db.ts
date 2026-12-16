// Acceso uniforme a D1 con parámetros posicionales.
export async function filas<T = Record<string, unknown>>(db: D1Database, sql: string, params: unknown[] = []): Promise<T[]> {
  const r = await db.prepare(sql).bind(...params).all<T>();
  return r.results ?? [];
}

export async function fila<T = Record<string, unknown>>(db: D1Database, sql: string, params: unknown[] = []): Promise<T | null> {
  const r = await db.prepare(sql).bind(...params).first<T>();
  return (r as T | null) ?? null;
}

/** ¿Devuelve alguna fila? Para decidir antes de una consulta cara. El caso de siempre: borrar de un buscador FTS5 por una
 *  columna UNINDEXED recorre el buscador entero, así que solo se hace si de verdad había algo guardado. El 16 de diciembre
 *  de 2026 ese recorrido, hecho con cada ley estatal nueva, saturó la base («D1 DB is overloaded») y durante esos segundos
 *  toda lectura de la API dio 500. La pregunta debe ir por una llave o un índice: si no, cuesta lo mismo que lo que evita. */
export async function hay(db: D1Database, sql: string, params: unknown[] = []): Promise<boolean> {
  return (await db.prepare(sql).bind(...params).first()) !== null;
}

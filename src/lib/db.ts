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

/** Una lista de valores en UNA sola variable: `WHERE col IN ${EN_LISTA}` y, en los parámetros, `listaJson(valores)`.
 *  D1 admite a lo más 100 variables por consulta (el SQLite de casa, miles). Con una variable por valor, una lista de más de
 *  cien fallaba con «too many SQL variables»: el 16 de diciembre de 2026 la búsqueda de sentencias respondía 500 con cualquier
 *  palabra común, la de criterios del SAT devolvía una lista vacía, la lista del DOF fallaba con 200 notas de días distintos y
 *  las búsquedas de leyes estatales y de reglas de la miscelánea, al pedir más de 50 resultados.
 *  Para toda lista cuyo tamaño dependa de los datos o de quien pregunta. */
export const EN_LISTA = "(SELECT value FROM json_each(?))";
/** Lo mismo para pares: `WHERE (a, b) IN ${EN_PARES}` y, en los parámetros, `listaJson(pares)`, cada par como `[a, b]`. */
export const EN_PARES = "(SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]') FROM json_each(?))";
export const listaJson = (valores: readonly (string | number | readonly (string | number)[])[]): string => JSON.stringify(valores);


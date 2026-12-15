// Texto plano para buscar: sin acentos, sin mayúsculas y con cualquier signo como espacio. «Resolución», «RESOLUCIÓN» y
// «resolucion» quedan igual. SQLite (D1) solo iguala mayúsculas y minúsculas en letras sin acento, así que lo que se busca se
// guarda ya en plano, junto al original, y la consulta se pasa por aquí antes de compararse.
export const plano = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** Las palabras de una búsqueda, en plano y sin repetir (a lo más ocho): cada una debe aparecer, en cualquier orden. */
export const palabras = (q: string) => [...new Set(plano(q).split(" ").filter(Boolean))].slice(0, 8);

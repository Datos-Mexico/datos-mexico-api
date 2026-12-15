// Qué cambió entre dos textos, palabra por palabra: primero por párrafos (los que quedan igual se reconocen enteros) y luego,
// dentro de cada párrafo cambiado, por palabras. Da una lista de trozos: «=» igual, «-» quitado, «+» agregado. Es lo que se
// muestra al comparar dos versiones de un artículo (src/leyes/versiones.ts).

export type Trozo = ["=" | "-" | "+", string];

const MAX_CELDAS = 4_000_000; // tamaño de la tabla de la subsecuencia común más larga: más que esto, se da como reemplazo

/** La subsecuencia común más larga de dos listas: los pares de índices que coinciden, en orden. `null` si es muy grande. */
function lcs<T>(a: T[], b: T[], igual: (x: T, y: T) => boolean): [number, number][] | null {
  const n = a.length, m = b.length;
  if ((n + 1) * (m + 1) > MAX_CELDAS) return null;
  const t = new Uint32Array((n + 1) * (m + 1)), w = m + 1;
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) t[i * w + j] = igual(a[i], b[j]) ? t[(i + 1) * w + j + 1] + 1 : Math.max(t[(i + 1) * w + j], t[i * w + j + 1]);
  const out: [number, number][] = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (igual(a[i], b[j])) { out.push([i, j]); i++; j++; }
    else if (t[(i + 1) * w + j] >= t[i * w + j + 1]) i++;
    else j++;
  }
  return out;
}

function juntar(trozos: Trozo[]): Trozo[] {
  const out: Trozo[] = [];
  for (const t of trozos) {
    if (!t[1]) continue;
    const u = out[out.length - 1];
    if (u && u[0] === t[0]) u[1] += t[1]; else out.push([t[0], t[1]]);
  }
  return out;
}

const fichas = (s: string) => s.match(/\s+|[\p{L}\p{N}]+|[^\s\p{L}\p{N}]/gu) ?? [];

/** Palabra por palabra dentro de un párrafo. */
function porPalabras(a: string, b: string): Trozo[] {
  const x = fichas(a), y = fichas(b);
  const pares = lcs(x, y, (p, q) => p === q || (/^\s+$/.test(p) && /^\s+$/.test(q)));
  if (!pares) return [["-", a], ["+", b]];
  const out: Trozo[] = [];
  let i = 0, j = 0;
  for (const [pi, pj] of [...pares, [x.length, y.length] as [number, number]]) {
    if (pi > i) out.push(["-", x.slice(i, pi).join("")]);
    if (pj > j) out.push(["+", y.slice(j, pj).join("")]);
    if (pi < x.length) out.push(["=", y[pj]]);
    i = pi + 1; j = pj + 1;
  }
  return juntar(out);
}

const normal = (s: string) => s.replace(/\s+/g, " ").trim();

/** Qué cambió de `a` a `b`. */
export function comparar(a: string, b: string): Trozo[] {
  const pa = a.split("\n"), pb = b.split("\n");
  const pares = lcs(pa, pb, (p, q) => normal(p) === normal(q));
  if (!pares) return juntar(porPalabras(a, b));
  const out: Trozo[] = [];
  let i = 0, j = 0;
  const hueco = (hastaI: number, hastaJ: number) => {
    const quitados = pa.slice(i, hastaI), puestos = pb.slice(j, hastaJ);
    const k = Math.min(quitados.length, puestos.length);
    // Los párrafos cambiados se comparan de dos en dos, en orden; lo que sobra, quitado o agregado entero.
    for (let x = 0; x < k; x++) out.push(...porPalabras(quitados[x], puestos[x]), ["=", "\n"]);
    for (const q of quitados.slice(k)) out.push(["-", q + "\n"]);
    for (const p of puestos.slice(k)) out.push(["+", p + "\n"]);
  };
  for (const [pi, pj] of pares) {
    hueco(pi, pj);
    out.push(["=", pb[pj] + "\n"]);
    i = pi + 1; j = pj + 1;
  }
  hueco(pa.length, pb.length);
  const r = juntar(out);
  // Sin el salto de línea que se agregó al final.
  const u = r[r.length - 1];
  if (u && u[1].endsWith("\n")) { u[1] = u[1].slice(0, -1); if (!u[1]) r.pop(); }
  return r;
}

/** Cuántas palabras se quitaron y cuántas se agregaron. */
export function cuenta(trozos: Trozo[]) {
  const n = (s: string) => (s.match(/[\p{L}\p{N}]+/gu) ?? []).length;
  return { quitadas: trozos.filter((t) => t[0] === "-").reduce((s, t) => s + n(t[1]), 0), agregadas: trozos.filter((t) => t[0] === "+").reduce((s, t) => s + n(t[1]), 0) };
}

// Cada ley, artículo por artículo: el custodio (src/leyes/custodio.ts) baja el .doc que la Cámara publica junto al PDF del
// texto vigente, lo guarda tal cual, lo lee (src/leyes/word.ts), lo divide en artículos (src/leyes/articulos.ts) y deja:
//   - en R2, el .doc (leyes/diputados/doc/<clave>/<sello>-<archivo>.doc) y el texto dividido completo, con el encabezado y los
//     transitorios (leyes/diputados/articulos/<clave>/<huella del .doc>.json);
//   - en D1, los artículos del texto vigente (`leyes_articulos`) y su buscador (`leyes_articulos_fts`).
//
// El .doc y el PDF los publica la Cámara por separado: el .doc dice en su encabezado cuál es su última reforma, y se anota
// junto a la del PDF para que se vea si alguna vez no coinciden.
import type { Env } from "../index";
import type { Contexto } from "../fuentes/molde";
import { fila, hay } from "../lib/db";
import { LEYES_BASE, fechaDof } from "./diputados";
import { textoDeWord } from "./word";
import { dividirEnArticulos, type TextoLey } from "./articulos";
import { CABECERAS } from "./fuente";

const MAXIMO_DOC = 120 * 1024 * 1024;  // el .doc más grande visto pesa unos 20 MB
const MAXIMO_TEXTO = 800_000;           // D1 guarda valores de hasta 2 MB: un artículo más largo (una tarifa) se corta aquí
const LOTE_JSON = 900_000;              // caracteres por sentencia de inserción

/** El .doc del texto vigente: junto al PDF de un reglamento (`regley/Reg_LAdua.doc`) o en `doc/` para una ley. */
export const urlDoc = (archivoPdf: string) => (archivoPdf.includes("/") ? `${LEYES_BASE}${archivoPdf.replace(/\.pdf$/i, ".doc")}` : `${LEYES_BASE}doc/${archivoPdf.replace(/\.pdf$/i, ".doc")}`);
const sello = (ms: number) => new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
const hex = (b: ArrayBuffer) => Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, "0")).join("");

/** La fecha más reciente que declara el encabezado del .doc: su «Última reforma publicada DOF 14-05-2026» y, debajo, lo que
 *  llegó después sin ser reforma («Fe de erratas DOF …», «Cantidades actualizadas por Acuerdo DOF …», «Declaratoria de
 *  inconstitucionalidad… DOF …»). Es lo que se compara con la última reforma que dice la lista de la Cámara. */
const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
export const ultimaReformaDelEncabezado = (encabezado: string) => {
  let max: string | null = null;
  for (const linea of encabezado.split("\n").slice(0, 15)) {
    if (!/^(?:[ÚU]ltimas?\s+reformas?|Fe\s+de\s+erratas|Aclaraci[óo]n|Declaratoria|Cantidades|Cuotas|Montos|Actualizaci[óo]n|Fracciones\s+arancelarias|Tarifa|Sentencia)/i.test(linea)) continue;
    // «DOF 14-05-2026», «publicada 14-05-2026» o «publicada en el Diario Oficial de la Federación el 24 de noviembre de 2023».
    const fechas = [...linea.matchAll(/(\d{1,2}[-/]\d{1,2}[-/]\d{4})/g)].map((m) => fechaDof(m[1]));
    for (const m of linea.matchAll(/\b(\d{1,2})(?:o|º)?\s+de\s+([a-záéíóú]+)\s+de(?:l)?\s+(\d{4})/gi)) {
      const mes = MESES.indexOf(m[2].toLowerCase().normalize("NFD").replace(/\p{M}/gu, "")) + 1;
      if (mes) fechas.push(fechaDof(`${m[1]}/${mes}/${m[3]}`));
    }
    for (const f of fechas) if (f && (!max || f > max)) max = f;
  }
  return max;
};

/** Baja el .doc de una ley, lo divide en artículos y los guarda. Si el .doc es el mismo que ya se dividió, no hace nada más. */
export async function guardarArticulos(env: Env, ctx: Contexto, clave: string): Promise<string> {
  const db = env.DB_PLATAFORMA;
  const ley = await fila<{ archivo: string; ultima_reforma: string | null; articulos_doc_sha: string | null; articulos_ultima_reforma: string | null }>(db, "SELECT archivo, ultima_reforma, articulos_doc_sha, articulos_ultima_reforma FROM leyes WHERE clave = ?", [clave]);
  if (!ley) return `${clave}: ya no está en la lista`;
  const url = urlDoc(ley.archivo);
  const r = await ctx.fetch(url, { signal: ctx.signal, headers: CABECERAS, cache: "no-store" });
  if (!r.ok) { await r.body?.cancel(); throw new Error(`la Cámara respondió ${r.status} al bajar ${url.slice(url.lastIndexOf("/") + 1)}`); }
  const largo = Number(r.headers.get("content-length"));
  if (Number.isFinite(largo) && largo > MAXIMO_DOC) { await r.body?.cancel(); throw new Error(`el .doc de ${clave} pesa ${largo} bytes: más de lo que se lee`); }
  const crudo = await r.arrayBuffer();
  const sha = hex(await crypto.subtle.digest("SHA-256", crudo));
  const ahora = Date.now(), ahoraT = new Date(ahora).toISOString();
  if (sha === ley.articulos_doc_sha) {
    await db.prepare("UPDATE leyes SET articulos_en = ? WHERE clave = ?").bind(ahoraT, clave).run();
    return `${clave}: el .doc es el mismo que ya estaba dividido`;
  }
  const bytes = new Uint8Array(crudo);
  const texto = dividirEnArticulos(textoDeWord(bytes));
  if (!texto.articulos.length) throw new Error(`el .doc de ${clave} no trae ningún artículo que se reconozca`);
  const lm = Date.parse(r.headers.get("last-modified") ?? "");
  const archivoDoc = url.slice(url.lastIndexOf("/") + 1);
  const ultima = ultimaReformaDelEncabezado(texto.encabezado);
  await env.DATOS.put(`leyes/diputados/doc/${clave}/${sello(Number.isFinite(lm) ? lm : ahora)}-${archivoDoc}`, bytes, { httpMetadata: { contentType: "application/msword" }, customMetadata: { origen: url, sha256: sha } });
  await env.DATOS.put(claveR2Articulos(clave, sha), JSON.stringify({ clave, doc_sha256: sha, origen: url, modificado_en: Number.isFinite(lm) ? new Date(lm).toISOString() : null, ultima_reforma: ultima, ...texto }), { httpMetadata: { contentType: "application/json" } });
  const cambio = await reemplazarArticulos(db, clave, sha, texto, { anterior: ley.articulos_ultima_reforma, nueva: ultima, ahora: ahoraT });
  await db.prepare("UPDATE leyes SET articulos_doc_sha = ?, articulos_en = ?, articulos_ultima_reforma = ?, articulos_n = ? WHERE clave = ?").bind(sha, ahoraT, ultima, texto.articulos.length, clave).run();
  const aviso = ultima && ley.ultima_reforma && ultima !== ley.ultima_reforma ? `; OJO: el .doc dice última reforma ${ultima} y la lista ${ley.ultima_reforma}` : "";
  const cambios = cambio ? `; frente a la versión anterior: ${cambio.modificados} artículos modificados, ${cambio.nuevos} nuevos, ${cambio.eliminados} eliminados` : "";
  return `${clave}: ${texto.articulos.length} artículos, ${texto.transitorios.length} bloques de transitorios, ${texto.articulos.reduce((s, a) => s + a.eventos.length, 0)} notas de reforma leídas${cambios}${aviso}`;
}

export const claveR2Articulos = (clave: string, sha: string) => `leyes/diputados/articulos/${clave}/${sha.slice(0, 16)}.json`;

const MAXIMO_VERSION = 400_000;        // cada texto de una versión de artículo (van dos por fila)
const igualQue = (a: string, b: string) => a.replace(/\s+/g, " ").trim() === b.replace(/\s+/g, " ").trim();

export type Cambio = { modificados: number; nuevos: number; eliminados: number };

/** Los artículos del texto vigente de una ley, en lugar de los que había: en la tabla y en el buscador. Un artículo más largo
 *  que lo que cabe en una fila (la Tarifa de la LIGIE) va cortado en la tabla y, en el buscador, completo en varios trozos.
 *  Si había una versión anterior, cada artículo que cambió queda con su texto de antes y el de después
 *  (src/leyes/schema_versiones.sql); devuelve cuántos cambiaron. */
export async function reemplazarArticulos(db: D1Database, clave: string, sha: string, texto: TextoLey, o?: { anterior: string | null; nueva: string | null; ahora: string }): Promise<Cambio | null> {
  const s: D1PreparedStatement[] = [];
  let cambio: Cambio | null = null;
  if (o) {
    const antes = (await db.prepare("SELECT articulo, etiqueta, texto, truncado, doc_sha FROM leyes_articulos WHERE clave = ?").bind(clave).all<{ articulo: string; etiqueta: string; texto: string; truncado: number; doc_sha: string }>()).results;
    const docAnterior = antes[0]?.doc_sha;
    if (docAnterior && docAnterior !== sha) {
      const previo = new Map(antes.map((a) => [a.articulo, a]));
      const nuevos = new Set(texto.articulos.map((a) => a.clave));
      const filas: [string, string, string, string | null, string | null, number][] = [];
      for (const a of texto.articulos) {
        const p = previo.get(a.clave);
        const nuevo = p?.truncado ? a.texto.slice(0, MAXIMO_TEXTO) : a.texto;
        if (!p) filas.push([a.clave, a.etiqueta, "nuevo", null, a.texto.slice(0, MAXIMO_VERSION), a.texto.length > MAXIMO_VERSION ? 1 : 0]);
        else if (!igualQue(p.texto, nuevo)) filas.push([a.clave, a.etiqueta, "modificado", p.texto.slice(0, MAXIMO_VERSION), a.texto.slice(0, MAXIMO_VERSION), p.truncado || p.texto.length > MAXIMO_VERSION || a.texto.length > MAXIMO_VERSION ? 1 : 0]);
      }
      for (const p of antes) if (!nuevos.has(p.articulo)) filas.push([p.articulo, p.etiqueta, "eliminado", p.texto.slice(0, MAXIMO_VERSION), null, p.truncado || p.texto.length > MAXIMO_VERSION ? 1 : 0]);
      cambio = { modificados: filas.filter((f) => f[2] === "modificado").length, nuevos: filas.filter((f) => f[2] === "nuevo").length, eliminados: filas.filter((f) => f[2] === "eliminado").length };
      s.push(db.prepare("INSERT OR IGNORE INTO leyes_cambios (clave, doc_nuevo, doc_anterior, ultima_reforma_anterior, ultima_reforma_nueva, detectado_en, modificados, nuevos, eliminados) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .bind(clave, sha, docAnterior, o.anterior, o.nueva, o.ahora, cambio.modificados, cambio.nuevos, cambio.eliminados));
      for (const f of filas) s.push(db.prepare("INSERT OR IGNORE INTO leyes_articulos_versiones (clave, doc_nuevo, articulo, etiqueta, cambio, texto_anterior, texto_nuevo, truncado, detectado_en) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").bind(clave, sha, ...f, o.ahora));
    }
  }
  // Borrar del buscador recorre el buscador entero (ver `hay` en lib/db.ts): solo si la ley ya tenía artículos guardados, que
  // se escriben en el mismo lote que su parte del buscador.
  const yaGuardada = await hay(db, "SELECT 1 FROM leyes_articulos WHERE clave = ? LIMIT 1", [clave]);
  s.push(db.prepare("DELETE FROM leyes_articulos WHERE clave = ?").bind(clave));
  if (yaGuardada) s.push(db.prepare("DELETE FROM leyes_articulos_fts WHERE clave = ?").bind(clave));
  // Por lotes de JSON de menos de un millón de caracteres: un valor de D1 no pasa de 2 MB.
  const enLotesJson = <T,>(filas: T[], tamDe: (f: T) => number, sentencia: (json: string) => D1PreparedStatement) => {
    let lote: T[] = [], tam = 0;
    const cerrar = () => { if (lote.length) s.push(sentencia(JSON.stringify(lote))); lote = []; tam = 0; };
    for (const f of filas) { if (tam + tamDe(f) > LOTE_JSON) cerrar(); lote.push(f); tam += tamDe(f) + 200; }
    cerrar();
  };
  const filas = texto.articulos.map((a) => [a.clave, a.orden, a.numero, a.etiqueta, JSON.stringify(a.ubicacion), a.texto.slice(0, MAXIMO_TEXTO), a.texto.length > MAXIMO_TEXTO ? 1 : 0, JSON.stringify(a.notas), JSON.stringify(a.eventos)] as const);
  enLotesJson(filas, (f) => f[5].length + f[7].length, (json) => db.prepare("INSERT INTO leyes_articulos (clave, articulo, orden, numero, etiqueta, ubicacion, texto, truncado, notas, eventos, doc_sha) SELECT ?, json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]'), json_extract(value, '$[3]'), json_extract(value, '$[4]'), json_extract(value, '$[5]'), json_extract(value, '$[6]'), json_extract(value, '$[7]'), json_extract(value, '$[8]'), ? FROM json_each(?)").bind(clave, sha, json));
  const trozos = texto.articulos.flatMap((a) => { const out: [string, string][] = []; for (let k = 0; k < Math.max(1, a.texto.length); k += MAXIMO_TEXTO) out.push([a.clave, a.texto.slice(k, k + MAXIMO_TEXTO)]); return out; });
  enLotesJson(trozos, (t) => t[1].length, (json) => db.prepare("INSERT INTO leyes_articulos_fts (texto, clave, articulo) SELECT json_extract(value, '$[1]'), ?, json_extract(value, '$[0]') FROM json_each(?)").bind(clave, json));
  // Todo en una sola transacción: si algo falla, la ley se queda con los artículos que tenía (y sin registrar el cambio).
  await db.batch(s);
  return cambio;
}

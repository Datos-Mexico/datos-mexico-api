// El custodio de la Miscelánea: cada minuto, una publicación pendiente. Las publicaciones salen del índice del DOF que guarda
// el observatorio (dof_notas: la lectura de cada día y el relleno hacia 2003). De cada una se pide su nota al SIDOF; si trae
// archivos PDF en dof.gob.mx (la resolución de cada año y la mayoría de los anexos), se bajan, se guardan tal cual en R2 con
// su huella SHA-256 y se leen; si trae su texto (las modificaciones), se lee ese texto. Si no trae ni uno ni otro, queda solo
// el ejemplar firmado del DOF (src/dof/).
//
// Con el texto: de la resolución, sus reglas (rmf_reglas); de una modificación, lo que hizo a cada regla y el texto que publicó
// (rmf_cambios). Los anexos se guardan y se leen, sin dividir (por ahora).
import type { Env } from "../index";
import { fila, filas } from "../lib/db";
import { plano } from "../lib/plano";
import { pedirNota, textoDeNota } from "../indicadores/notas";
import { clasificar } from "./documentos";
import { dividirEnReglas, esCompleto, leerModificacion, textoDePdf, type Regla } from "./textos";

const TURNO_MS = 240_000, PRESTAMO_MS = 300_000, INTENTOS = 6;
const MAXIMO_PDF = 80 * 1024 * 1024;     // los anexos más grandes pesan decenas de MB
const LEER_PDF_HASTA = 25 * 1024 * 1024; // más grande que esto se guarda, pero no se lee en el turno
const LOTE_JSON = 900_000;
const CABECERAS = { "user-agent": "observatorio datosmexico.org (Resolucion Miscelanea Fiscal, del DOF)" };
export const CONDICION = "titulo_plano LIKE '%miscelanea fiscal%'";
const hex = (b: ArrayBuffer) => Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, "0")).join("");

/** Las direcciones de los PDF que trae el texto de una nota: «https://dof.gob.mx/2025/SHCP/SHCP_281225_01.pdf». */
export const pdfsDe = (html: string) => [...new Set([...html.matchAll(/https?:\/\/(?:www\.)?dof\.gob\.mx\/[^"'\s<>]+?\.pdf/gi)].map((m) => m[0].replace(/^http:/, "https:")))];

/** Anota las publicaciones de la Miscelánea que hay en el índice del DOF y aún no están en rmf_documentos. */
export async function descubrir(db: D1Database): Promise<number> {
  const nuevas = await filas<{ codigo: number; fecha: string; titulo: string; titulo_plano: string }>(db,
    `SELECT n.codigo, n.fecha, n.titulo, n.titulo_plano FROM dof_notas n LEFT JOIN rmf_documentos r ON r.nota = n.codigo WHERE n.${CONDICION} AND r.nota IS NULL LIMIT 500`);
  if (!nuevas.length) return 0;
  await db.batch(nuevas.map((n) => { const c = clasificar(n.titulo_plano ?? plano(n.titulo)); return db.prepare("INSERT OR IGNORE INTO rmf_documentos (nota, ejercicio, tipo, numero, fecha, titulo, estado) VALUES (?, ?, ?, ?, ?, ?, 'pendiente')").bind(n.codigo, c.ejercicio, c.tipo, c.numero, n.fecha, n.titulo); }));
  return nuevas.length;
}

type Doc = { nota: number; ejercicio: number | null; tipo: string; numero: number | null; fecha: string; titulo: string; intentos: number };

/** Inserta filas en lotes de JSON de menos de un millón de caracteres (un valor de D1 no pasa de 2 MB). */
function enLotes<T>(s: D1PreparedStatement[], filasJ: T[], tam: (f: T) => number, sentencia: (json: string) => D1PreparedStatement) {
  let lote: T[] = [], t = 0;
  const cerrar = () => { if (lote.length) s.push(sentencia(JSON.stringify(lote))); lote = []; t = 0; };
  for (const f of filasJ) { if (t + tam(f) > LOTE_JSON) cerrar(); lote.push(f); t += tam(f) + 200; }
  cerrar();
}

/** Lee una publicación: guarda sus archivos y su texto y, según su tipo, sus reglas o sus cambios. */
export async function leerDocumento(env: Env, d: Doc, f: typeof fetch, signal: AbortSignal): Promise<string> {
  const db = env.DB_PLATAFORMA, ahora = new Date(Date.now()).toISOString();
  const nota = await pedirNota(f, d.nota, signal);
  const pdfs = pdfsDe(nota.html);
  const archivos: { url: string; r2: string; sha256: string; bytes: number; paginas: number | null }[] = [];
  let parrafos: string[] = [], fuente: "pdf" | "html" | null = null, sinLeer = 0;
  for (const url of pdfs) {
    const r = await f(url, { signal, headers: CABECERAS, cache: "no-store" });
    if (!r.ok) { await r.body?.cancel(); throw new Error(`dof.gob.mx respondió ${r.status} al pedir ${url.slice(url.lastIndexOf("/") + 1)}`); }
    const largo = Number(r.headers.get("content-length"));
    if (Number.isFinite(largo) && largo > MAXIMO_PDF) { await r.body?.cancel(); throw new Error(`${url.slice(url.lastIndexOf("/") + 1)} pesa ${largo} bytes`); }
    const crudo = await r.arrayBuffer();
    const sha = hex(await crypto.subtle.digest("SHA-256", crudo));
    const nombre = url.slice(url.lastIndexOf("/") + 1);
    const clave = `rmf/dof/${d.ejercicio ?? "sin-ejercicio"}/${d.nota}/${sha.slice(0, 16)}-${nombre}`;
    await env.DATOS.put(clave, crudo, { httpMetadata: { contentType: "application/pdf" }, customMetadata: { origen: url, sha256: sha } });
    let paginas: number | null = null;
    const bytes = crudo.byteLength;
    // La resolución se lee siempre, hasta sus transitorios (aunque el PDF traiga los anexos); un anexo muy grande se guarda sin leer.
    if (d.tipo === "resolucion" || bytes <= LEER_PDF_HASTA) { const t = await textoDePdf(new Uint8Array(crudo), { hastaTransitorios: d.tipo === "resolucion" }); paginas = t.paginas; parrafos.push(...t.parrafos); fuente = "pdf"; }
    else sinLeer++;
    archivos.push({ url, r2: clave, sha256: sha, bytes, paginas });
  }
  if (!pdfs.length) { const p = textoDeNota(nota.html); if (p.length > 2) { parrafos = p; fuente = "html"; } }
  const s: D1PreparedStatement[] = [];
  let reglas = 0;
  if (fuente) {
    const textoR2 = `rmf/texto/${d.nota}.json`;
    await env.DATOS.put(textoR2, JSON.stringify({ nota: d.nota, titulo: d.titulo, fecha: d.fecha, fuente, archivos, parrafos }), { httpMetadata: { contentType: "application/json" } });
    if (d.tipo === "resolucion" && d.ejercicio) {
      const { reglas: rs } = dividirEnReglas(parrafos);
      reglas = rs.length;
      if (!rs.length) throw new Error("la resolución no trae ninguna regla que se reconozca");
      s.push(db.prepare("DELETE FROM rmf_reglas WHERE ejercicio = ? AND origen = 'resolucion'").bind(d.ejercicio));
      s.push(db.prepare("DELETE FROM rmf_fts WHERE ejercicio = ? AND nota = ?").bind(d.ejercicio, d.nota));
      const filasR = rs.map((r, i) => [r.regla, i + 1, r.numero, r.titulo, JSON.stringify(r.ubicacion), r.texto] as const);
      enLotes(s, filasR, (x) => x[5].length + (x[3]?.length ?? 0), (json) => db.prepare("INSERT OR REPLACE INTO rmf_reglas (ejercicio, regla, orden, numero, titulo, ubicacion, texto, origen, nota) SELECT ?, json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]'), json_extract(value, '$[3]'), json_extract(value, '$[4]'), json_extract(value, '$[5]'), 'resolucion', ? FROM json_each(?)").bind(d.ejercicio, d.nota, json));
      enLotes(s, rs.map((r) => [r.regla, `${r.titulo ?? ""}\n${r.texto}`] as const), (x) => x[1].length, (json) => db.prepare("INSERT INTO rmf_fts (texto, ejercicio, regla, nota) SELECT json_extract(value, '$[1]'), ?, json_extract(value, '$[0]'), ? FROM json_each(?)").bind(d.ejercicio, d.nota, json));
    } else if (d.tipo === "modificacion" && d.ejercicio) {
      const m = leerModificacion(parrafos);
      const porRegla = new Map<string, Regla>(m.fragmentos.map((x) => [x.regla, x]));
      // Una regla puede estar en dos listas («se reforma la regla 2.2.5., primer párrafo… y se adiciona su segundo párrafo»):
      // queda una fila por cada cosa que se le hizo, con el mismo texto publicado.
      const acciones: [string, "reformada" | "adicionada" | "derogada", Regla | undefined][] = [
        ...m.reformadas.map((r) => [r, "reformada", porRegla.get(r)] as [string, "reformada", Regla | undefined]),
        ...m.adicionadas.map((r) => [r, "adicionada", porRegla.get(r)] as [string, "adicionada", Regla | undefined]),
        ...m.derogadas.map((r) => [r, "derogada", porRegla.get(r)] as [string, "derogada", Regla | undefined]),
      ];
      reglas = acciones.length;
      s.push(db.prepare("DELETE FROM rmf_cambios WHERE ejercicio = ? AND nota = ?").bind(d.ejercicio, d.nota));
      s.push(db.prepare("DELETE FROM rmf_fts WHERE ejercicio = ? AND nota = ?").bind(d.ejercicio, d.nota));
      for (const [regla, accion, x] of acciones) {
        const completo = x ? (esCompleto(x.texto) ? 1 : 0) : 0;
        s.push(db.prepare("INSERT OR REPLACE INTO rmf_cambios (ejercicio, regla, nota, fecha, accion, titulo, texto, completo) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").bind(d.ejercicio, regla, d.nota, d.fecha, accion, x?.titulo ?? null, x?.texto.slice(0, 800_000) ?? null, completo));
        if (x && accion !== "derogada" && !(accion === "adicionada" && m.reformadas.includes(regla))) s.push(db.prepare("INSERT INTO rmf_fts (texto, ejercicio, regla, nota) VALUES (?, ?, ?, ?)").bind(`${x.titulo ?? ""}\n${x.texto}`.slice(0, 800_000), d.ejercicio, regla, d.nota));
        // Una regla adicionada con su texto completo entra a la lista de reglas del año (si la resolución no la tenía).
        if (accion === "adicionada" && x && completo) s.push(db.prepare("INSERT OR IGNORE INTO rmf_reglas (ejercicio, regla, orden, numero, titulo, ubicacion, texto, origen, nota) VALUES (?, ?, 100000, ?, ?, ?, ?, 'adicionada', ?)").bind(d.ejercicio, regla, x.numero, x.titulo, JSON.stringify(x.ubicacion), x.texto.slice(0, 800_000), d.nota));
      }
    }
    s.push(db.prepare("UPDATE rmf_documentos SET estado = 'listo', fuente = ?, archivos = ?, texto_r2 = ?, parrafos = ?, reglas = ?, leido_en = ?, error = ?, reintentar_en = NULL WHERE nota = ?")
      .bind(fuente, JSON.stringify(archivos), textoR2, parrafos.length, reglas, ahora, sinLeer ? `${sinLeer} PDF demasiado grandes para leer en un turno; guardados` : null, d.nota));
  } else {
    s.push(db.prepare("UPDATE rmf_documentos SET estado = ?, archivos = ?, leido_en = ?, error = NULL, reintentar_en = NULL WHERE nota = ?").bind(archivos.length ? "listo" : "sin_texto", JSON.stringify(archivos), ahora, d.nota));
  }
  await db.batch(s);
  return `${d.nota} (${d.tipo}${d.numero ? ` ${d.numero}` : ""} ${d.ejercicio ?? ""}): ${fuente ?? "sin texto"}${archivos.length ? `, ${archivos.length} PDF` : ""}${reglas ? `, ${reglas} reglas` : ""}`;
}

/** Un turno: anota las publicaciones nuevas y lee la pendiente más reciente. Nunca lanza. */
export async function custodiarRmf(env: Env, ahora: Date, o: { fetchImpl?: typeof fetch } = {}): Promise<string> {
  const db = env.DB_PLATAFORMA, T = ahora.toISOString();
  try {
    await db.prepare("INSERT OR IGNORE INTO rmf_turno (id, hasta) VALUES (1, NULL)").run();
    const p = await db.prepare("UPDATE rmf_turno SET hasta = ? WHERE id = 1 AND (hasta IS NULL OR hasta < ?)").bind(new Date(ahora.getTime() + PRESTAMO_MS).toISOString(), T).run();
    if (!p.meta?.changes) return "ocupado";
  } catch { return "nada"; } // sin las tablas
  try {
    const nuevas = await descubrir(db);
    const d = await fila<Doc>(db, "SELECT nota, ejercicio, tipo, numero, fecha, titulo, intentos FROM rmf_documentos WHERE estado = 'pendiente' OR (estado = 'error' AND intentos < ? AND reintentar_en <= ?) ORDER BY fecha DESC, nota DESC LIMIT 1", [INTENTOS, T]);
    if (!d) return nuevas ? `${nuevas} publicaciones nuevas anotadas` : "nada";
    // Se anota el intento antes de leer: si el turno se corta a la mitad, esta publicación espera su reintento y las demás siguen.
    await db.prepare("UPDATE rmf_documentos SET estado = 'error', error = 'el turno se cortó leyendo esta publicación', intentos = intentos + 1, reintentar_en = ? WHERE nota = ?").bind(new Date(Date.now() + Math.min(60, 2 ** (d.intentos + 1)) * 60_000).toISOString(), d.nota).run();
    try {
      return await leerDocumento(env, d, o.fetchImpl ?? ((a, b) => fetch(a, b)), AbortSignal.timeout(TURNO_MS));
    } catch (x) {
      const msg = String(x instanceof Error ? x.message : x).slice(0, 300);
      await db.prepare("UPDATE rmf_documentos SET error = ? WHERE nota = ?").bind(msg, d.nota).run();
      return `${d.nota}: ${msg}`;
    }
  } finally {
    await db.prepare("UPDATE rmf_turno SET hasta = NULL WHERE id = 1").run().catch(() => {});
  }
}

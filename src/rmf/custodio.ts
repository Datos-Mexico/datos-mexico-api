// El custodio de la Miscelánea: cada minuto, una publicación pendiente. Las publicaciones salen del índice del DOF que guarda
// el observatorio (dof_notas: la lectura de cada día y el relleno hacia 2003). De cada una se pide su nota al SIDOF; si trae
// archivos PDF en dof.gob.mx (la resolución de cada año y la mayoría de los anexos), se bajan, se guardan tal cual en R2 con
// su huella SHA-256 y se leen; si trae su texto (las modificaciones), se lee ese texto. Si no trae ni uno ni otro, queda solo
// el ejemplar firmado del DOF (src/dof/).
//
// Con el texto: de la resolución, sus reglas (rmf_reglas); de una modificación, lo que hizo a cada regla y el texto que publicó
// (rmf_cambios). Los anexos se guardan y se leen, sin dividir (por ahora).
import type { Env } from "../index";
import { fila, filas, hay } from "../lib/db";
import { plano } from "../lib/plano";
import { pedirDocDeNota, pedirNota, textoDeNota, urlDocDeNota } from "../indicadores/notas";
import { FIN_DE_CELDA, textoDeWord } from "../leyes/word";
import { textoDeDocx } from "../leyes/docx";
import { clasificar } from "./documentos";
import { dividirEnReglas, esCompleto, leerModificacion, textoDePdf, type Regla } from "./textos";
import { armarCriterios, traeCriterios } from "./criterios";

const TURNO_MS = 240_000, PRESTAMO_MS = 300_000, INTENTOS = 6;
const MAXIMO_PDF = 80 * 1024 * 1024;     // los anexos más grandes pesan decenas de MB
const LEER_PDF_HASTA = 25 * 1024 * 1024; // más grande que esto se guarda, pero no se lee en el turno
const LOTE_JSON = 900_000;
const CABECERAS = { "user-agent": "observatorio datosmexico.org (Resolucion Miscelanea Fiscal, del DOF)" };
export const CONDICION = "titulo_plano LIKE '%miscelanea fiscal%'";
const hex = (b: ArrayBuffer) => Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, "0")).join("");

/** Las direcciones de los PDF que trae el texto de una nota: «https://dof.gob.mx/2025/SHCP/SHCP_281225_01.pdf». */
// Hasta 2021 la nota liga su PDF con una dirección relativa («/2021/SHCP/SHCP_ANEXOSRM_110120.pdf»): es de dof.gob.mx.
export const pdfsDe = (html: string) => [...new Set([
  ...[...html.matchAll(/https?:\/\/(?:www\.)?dof\.gob\.mx\/[^"'\s<>]+?\.pdf/gi)].map((m) => m[0].replace(/^http:/, "https:")),
  ...[...html.matchAll(/href\s*=\s*["'](\/\d{4}\/[^"'\s<>]+?\.pdf)["']/gi)].map((m) => `https://dof.gob.mx${m[1]}`),
])];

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
  const archivos: { url: string; r2: string; sha256: string; bytes: number; paginas: number | null; formato?: "pdf" | "doc" | "docx" }[] = [];
  let parrafos: string[] = [], fuente: "pdf" | "html" | "doc" | null = null, sinLeer = 0;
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
  // Una nota sin PDF y sin texto porque es muy grande (los anexos 3 y 7 de 2025, 14 MB): su Word, del SIDOF.
  if (!pdfs.length && !fuente && (nota.excesivo || nota.conDoc)) {
    const crudo = await pedirDocDeNota(f, d.nota, signal);
    const b = new Uint8Array(crudo);
    const esDoc = b[0] === 0xd0 && b[1] === 0xcf && b[2] === 0x11 && b[3] === 0xe0, esDocx = b[0] === 0x50 && b[1] === 0x4b;
    if (esDoc || esDocx) {
      const sha = hex(await crypto.subtle.digest("SHA-256", crudo));
      const formato = esDoc ? "doc" as const : "docx" as const;
      const clave = `rmf/dof/${d.ejercicio ?? "sin-ejercicio"}/${d.nota}/${sha.slice(0, 16)}-${d.nota}.${formato}`;
      await env.DATOS.put(clave, crudo, { httpMetadata: { contentType: esDoc ? "application/msword" : "application/vnd.openxmlformats-officedocument.wordprocessingml.document" }, customMetadata: { origen: urlDocDeNota(d.nota), sha256: sha } });
      const texto = esDoc ? textoDeWord(b) : await textoDeDocx(b);
      parrafos = texto.split("\n").map((p) => p.split(FIN_DE_CELDA).join("").replace(/\u0007/g, "").trim()).filter(Boolean);
      archivos.push({ url: urlDocDeNota(d.nota), r2: clave, sha256: sha, bytes: crudo.byteLength, paginas: null, formato });
      if (parrafos.length > 2) fuente = "doc";
    }
  }
  const s: D1PreparedStatement[] = [];
  let reglas = 0;
  // Borrar del buscador recorre el buscador entero (ver `hay` en lib/db.ts): solo si esta publicación ya se había leído. Su
  // texto en el almacén (`texto_r2`) se anota en el mismo lote que su parte del buscador.
  const yaLeida = await hay(db, "SELECT 1 FROM rmf_documentos WHERE nota = ? AND texto_r2 IS NOT NULL", [d.nota]);
  if (fuente) {
    const textoR2 = `rmf/texto/${d.nota}.json`;
    await env.DATOS.put(textoR2, JSON.stringify({ nota: d.nota, titulo: d.titulo, fecha: d.fecha, fuente, archivos, parrafos }), { httpMetadata: { contentType: "application/json" } });
    if (d.tipo === "resolucion" && d.ejercicio) {
      const { reglas: rs } = dividirEnReglas(parrafos);
      reglas = rs.length;
      if (!rs.length) throw new Error("la resolución no trae ninguna regla que se reconozca");
      s.push(db.prepare("DELETE FROM rmf_reglas WHERE ejercicio = ? AND origen = 'resolucion'").bind(d.ejercicio));
      if (yaLeida) s.push(db.prepare("DELETE FROM rmf_fts WHERE ejercicio = ? AND nota = ?").bind(d.ejercicio, d.nota));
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
      if (yaLeida) s.push(db.prepare("DELETE FROM rmf_fts WHERE ejercicio = ? AND nota = ?").bind(d.ejercicio, d.nota));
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
  return `${d.nota} (${d.tipo}${d.numero ? ` ${d.numero}` : ""} ${d.ejercicio ?? ""}): ${fuente ?? "sin texto"}${archivos.length ? `, ${archivos.length} ${fuente === "doc" ? "Word" : "PDF"}` : ""}${reglas ? `, ${reglas} reglas` : ""}`;
}

/** Arma los criterios del SAT (anexos 3 y 7) de un año cuyas publicaciones cambiaron desde la última vez; uno por turno.
 *  `null` si no hay nada que armar. */
export async function armarCriteriosPendientes(env: Env): Promise<string | null> {
  const db = env.DB_PLATAFORMA;
  const docs = (await filas<{ nota: number; ejercicio: number; fecha: string; titulo: string; texto_r2: string; leido_en: string | null }>(db, "SELECT nota, ejercicio, fecha, titulo, texto_r2, leido_en FROM rmf_documentos WHERE estado = 'listo' AND texto_r2 IS NOT NULL AND ejercicio IS NOT NULL ORDER BY ejercicio DESC, fecha, nota")).filter((d) => traeCriterios(d.titulo));
  if (!docs.length) return null;
  const armados = new Map((await filas<{ ejercicio: number; notas: string }>(db, "SELECT ejercicio, notas FROM rmf_criterios_armado")).map((x) => [x.ejercicio, x.notas]));
  // Un año se arma con sus publicaciones y las del año siguiente: en enero de 2023 se publicó la «Modificación al Anexo 7 de
  // la RMF para 2022» (cada anexo dice de qué año es; armarCriterios toma solo los del año que arma).
  for (const ejercicio of [...new Set(docs.map((d) => d.ejercicio))]) {
    const suyos = docs.filter((d) => d.ejercicio === ejercicio || d.ejercicio === ejercicio + 1), firma = suyos.map((d) => `${d.nota}@${d.leido_en ?? ""}`).join(",");
    if (armados.get(ejercicio) === firma) continue;
    const publicaciones = [];
    for (const d of suyos) {
      const o = await env.DATOS.get(d.texto_r2);
      if (!o) continue;
      const j = JSON.parse(await o.text()) as { parrafos?: string[] };
      publicaciones.push({ nota: d.nota, fecha: d.fecha, ejercicio, parrafos: j.parrafos ?? [] });
    }
    const { criterios, cambios } = armarCriterios(publicaciones);
    // El buscador de criterios solo se recorre para borrar si el año ya tenía criterios armados (ver `hay` en lib/db.ts).
    const yaArmado = await hay(db, "SELECT 1 FROM rmf_criterios WHERE ejercicio = ? LIMIT 1", [ejercicio]);
    const s: D1PreparedStatement[] = ["rmf_criterios", "rmf_criterios_cambios", ...(yaArmado ? ["rmf_criterios_fts"] : [])].map((t) => db.prepare(`DELETE FROM ${t} WHERE ejercicio = ?`).bind(ejercicio));
    const filasC = criterios.map((c) => [c.clave, c.estado, c.anexo, c.orden, c.numero, JSON.stringify(c.leyes), c.tipo, c.titulo, c.texto.slice(0, 200_000), c.origen, c.nota, c.fecha] as const);
    enLotes(s, filasC, (x) => x[8].length + x[7].length + (x[9]?.length ?? 0), (json) => db.prepare("INSERT OR REPLACE INTO rmf_criterios (ejercicio, clave, estado, anexo, orden, numero, leyes, tipo, titulo, texto, origen, nota, fecha) SELECT ?, json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]'), json_extract(value, '$[3]'), json_extract(value, '$[4]'), json_extract(value, '$[5]'), json_extract(value, '$[6]'), json_extract(value, '$[7]'), json_extract(value, '$[8]'), json_extract(value, '$[9]'), json_extract(value, '$[10]'), json_extract(value, '$[11]') FROM json_each(?)").bind(ejercicio, json));
    enLotes(s, criterios.map((c) => [c.clave, c.estado, `${c.clave}\n${c.titulo}\n${c.texto}`.slice(0, 200_000)] as const), (x) => x[2].length, (json) => db.prepare("INSERT INTO rmf_criterios_fts (texto, ejercicio, clave, estado) SELECT json_extract(value, '$[2]'), ?, json_extract(value, '$[0]'), json_extract(value, '$[1]') FROM json_each(?)").bind(ejercicio, json));
    for (const c of cambios) s.push(db.prepare("INSERT OR REPLACE INTO rmf_criterios_cambios (ejercicio, clave, nota, fecha, accion, titulo, texto) VALUES (?, ?, ?, ?, ?, ?, ?)").bind(ejercicio, c.clave, c.nota, c.fecha, c.accion, c.titulo, c.texto.slice(0, 200_000)));
    s.push(db.prepare("INSERT INTO rmf_criterios_armado (ejercicio, notas, criterios, armado_en) VALUES (?, ?, ?, ?) ON CONFLICT (ejercicio) DO UPDATE SET notas = excluded.notas, criterios = excluded.criterios, armado_en = excluded.armado_en").bind(ejercicio, firma, criterios.length, new Date(Date.now()).toISOString()));
    for (let k = 0; k < s.length; k += 50) await db.batch(s.slice(k, k + 50));
    return `criterios ${ejercicio}: ${criterios.length} (${cambios.length} cambios) de ${publicaciones.length} publicaciones`;
  }
  return null;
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
    // Los criterios del SAT de un año cuyas publicaciones cambiaron: se arman antes de leer otra (es rápido y no baja nada).
    // Si falla (por ejemplo, sin sus tablas), se anota y se sigue con las publicaciones: nunca detiene al custodio.
    const armado = await armarCriteriosPendientes(env).catch((x) => { console.error("rmf criterios", x); return null; });
    if (armado) return armado;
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

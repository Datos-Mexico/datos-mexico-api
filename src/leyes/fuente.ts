// Las leyes federales vigentes, tal como las compila la Cámara de Diputados. Segunda fuente de la biblioteca de documentos
// oficiales del observatorio, después del Diario Oficial de la Federación (src/dof/fuente.ts).
//
// Qué se guarda. Tres cosas, las tres de la Cámara (diputados.gob.mx/LeyesBiblio):
//   1. La lista de leyes vigentes: cada ley con su publicación original y su última reforma en el DOF.
//   2. El texto vigente de cada ley, en el PDF que publica la Cámara, sin cambios y con su huella SHA-256. Cada vez que la
//      Cámara publica un texto nuevo, se guarda el nuevo y el anterior se queda: así se arma, desde hoy, la historia de los
//      textos de cada ley.
//   3. La historia de cada ley, de su página de reformas: la publicación original, cada decreto de reforma, cada fe de erratas,
//      cada sentencia de la Suprema Corte y cada actualización de cantidades, con la fecha del DOF y el PDF de cada documento.
//
// El ritmo. La lista se pide cada 5 minutos, pero solo se baja si cambió: la Cámara responde «sin cambios» (304) cuando el
// archivo es el mismo. En cada lectura, además, se pregunta por dos textos y dos páginas de reformas, por turno, si siguen
// siendo los guardados: una vuelta completa a las 321 leyes toma unas 13 horas. Lo que cambió no se baja en la lectura: se
// anota como pendiente y lo baja el custodio (src/leyes/custodio.ts), de uno en uno.
//
// Escalón 2 de la jerarquía de fuentes, con una advertencia que es de la propia Cámara: su compilación es «de carácter
// informativo»; la publicación oficial de las leyes es el DOF. Por eso cada reforma se liga a su ejemplar del DOF, que el
// observatorio guarda con su firma.
//
// La latencia se mide, no se supone. El evento es la publicación de un texto nuevo por la Cámara: el instante en que su
// servidor dice que cambió el archivo (Last-Modified). El observatorio mide cuánto tardó en tenerlo en custodia, solo si
// estaba mirando: con una lectura correcta en los diez minutos anteriores. La primera vez, o tras una caída, el texto entra
// sin latencia.
import { createHash } from "node:crypto";
import type { Env } from "../index";
import type { Contexto, Fuente, Lectura } from "../fuentes/molde";
import { ultimaVerificacion } from "../fuentes/molde";
import { fila, filas } from "../lib/db";
import { AnalizadorPdf, hex, latin1 } from "../dof/pdf";
import { LEYES_BASE, interpretarLista, interpretarReglamentos, paginasDeReformas, type LeyEnLista, type ReglamentoEnLista } from "./diputados";

export const ATRIBUCION = "Cámara de Diputados del H. Congreso de la Unión, Secretaría de Servicios Parlamentarios (diputados.gob.mx/LeyesBiblio)";
export const AVISO = "Textos y reformas tal como los publica la Cámara de Diputados en su compilación de leyes federales, que la propia Cámara declara de carácter informativo: la publicación con validez oficial es el Diario Oficial de la Federación, y cada reforma se liga a su ejemplar del DOF. Cada archivo se guarda sin cambios, con su huella SHA-256 para comprobar que es el mismo.";
// La cabecera va en ASCII: workerd avisa que los acentos en una cabecera no son compatibles con el estándar.
export const CABECERAS = { "user-agent": "observatorio datosmexico.org (leyes federales: lista cada 5 min solo si cambio; textos y reformas de uno en uno)" };
const SIN_COPIA = { cache: "no-store" } as const;
const MIRANDO_MS = 10 * 60_000;       // con una lectura correcta en estos minutos, el observatorio estaba mirando
const MAXIMO_BYTES = 200 * 1024 * 1024; // un texto de más de 200 MB no se entiende: el más grande visto (la LIGIE) pesa 19 MB
const REVISIONES = 2;                 // textos y páginas de reformas que se revisan por turno en cada lectura
const LOTE = 50;                      // sentencias por lote de D1

export const urlLista = () => `${LEYES_BASE}index.htm`;
/** El PDF del texto vigente: el de una ley va en `pdf/`; el de un reglamento ya trae su carpeta (`regley/Reg_LAdua.pdf`). */
export const urlTexto = (archivo: string) => (archivo.includes("/") ? `${LEYES_BASE}${archivo}` : `${LEYES_BASE}pdf/${archivo}`);
export const urlListaReglamentos = () => `${LEYES_BASE}regla.htm`;
export const urlReformas = (pagina: string) => `${LEYES_BASE}ref/${pagina}`;
/** Un documento de la historia: los de las leyes están en `ref/`; los de los reglamentos, en `regley/` (y su ruta lo dice). */
export const urlDocumento = (ruta: string) => (ruta.startsWith("regley/") ? `${LEYES_BASE}${ruta}` : `${LEYES_BASE}ref/${ruta}`);
/** 2026-05-18T23:36:36Z → 20260518T233636Z */
const sello = (ms: number) => new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
export const claveR2Texto = (clave: string, archivo: string, ms: number, capturaMs?: number) => `leyes/diputados/pdf/${clave}/${sello(ms)}${capturaMs === undefined ? "" : `-captura-${sello(capturaMs)}`}-${archivo.slice(archivo.lastIndexOf("/") + 1)}`;
export const claveR2Documento = (ruta: string) => (ruta.startsWith("regley/") ? `leyes/diputados/${ruta}` : `leyes/diputados/ref/${ruta}`);
const nombreDe = (url: string) => url.slice(url.lastIndexOf("/") + 1);
export const enMinutos = (s: number) => (s >= 86_400 ? `${Math.floor(s / 86_400)} d ${Math.round((s % 86_400) / 3600)} h` : s >= 3600 ? `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min` : s >= 60 ? `${Math.round(s / 60)} min` : `${s} s`);

export async function enLotes(db: D1Database, sentencias: D1PreparedStatement[]): Promise<void> {
  for (let i = 0; i < sentencias.length; i += LOTE) await db.batch(sentencias.slice(i, i + LOTE));
}

export type Guardado = { clave_r2: string; bytes: number; sha256: string; paginas: number | null; modificado_en: string | null; etag: string | null; origen: string };

/** Baja un archivo de la Cámara y lo guarda en R2 sin cambios, por partes, calculando su huella mientras pasa. `destino`
 *  recibe el instante en que la Cámara dice que cambió el archivo (o `null`) y decide dónde guardarlo. Lanza si no llega
 *  completo o si un PDF no es un PDF; en ese caso no queda nada guardado. */
export async function guardarArchivo(env: Env, ctx: Contexto, url: string, destino: (modificadoMs: number | null) => Promise<string>, tipo: "pdf" | "zip" | "doc"): Promise<Guardado> {
  const r = await ctx.fetch(url, { signal: ctx.signal, headers: CABECERAS, ...SIN_COPIA });
  if (!r.ok || !r.body) { await r.body?.cancel(); throw new Error(`la Cámara respondió ${r.status} al bajar ${nombreDe(url)}`); }
  const total = Number(r.headers.get("content-length"));
  if (!r.headers.get("content-length") || !Number.isInteger(total) || total < 100 || total > MAXIMO_BYTES) { await r.body.cancel(); throw new Error(`la Cámara no entregó un archivo completo para ${nombreDe(url)} (longitud ${r.headers.get("content-length") ?? "sin declarar"})`); }
  const lm = Date.parse(r.headers.get("last-modified") ?? "");
  const modificadoMs = Number.isFinite(lm) ? lm : null;
  const clave = await destino(modificadoMs);
  const pdf = tipo === "pdf" ? new AnalizadorPdf() : null, huella = tipo === "pdf" ? null : createHash("sha256");
  let n = 0;
  // R2 recibe un flujo de longitud conocida (FixedLengthStream, de Workers). Fuera de Workers (las pruebas) basta un flujo
  // de paso: el almacén de prueba lo lee entero.
  const Fija = (globalThis as unknown as { FixedLengthStream?: new (n: number) => TransformStream<Uint8Array, Uint8Array> }).FixedLengthStream;
  const tubo = Fija ? new Fija(total) : new TransformStream<Uint8Array, Uint8Array>();
  const escritor = tubo.writable.getWriter(), lector = r.body.getReader();
  const guardado = env.DATOS.put(clave, tubo.readable, { httpMetadata: { contentType: tipo === "pdf" ? "application/pdf" : tipo === "doc" ? "application/msword" : "application/zip" }, customMetadata: { origen: url } });
  try {
    for (;;) {
      const { done, value } = await lector.read();
      if (done) break;
      pdf?.agregar(value); huella?.update(value); n += value.length;
      await escritor.write(value);
    }
    if (n !== total) throw new Error(`llegaron ${n} de ${total} bytes`);
    await escritor.close();
    await guardado;
  } catch (e) {
    await escritor.abort(e).catch(() => {}); await guardado.catch(() => {}); await lector.cancel().catch(() => {});
    await env.DATOS.delete(clave).catch(() => {});
    throw new Error(`${nombreDe(url)}: ${String(e instanceof Error ? e.message : e).slice(0, 140)}`);
  }
  const a = pdf ? await pdf.terminar() : { bytes: n, sha256: hex(huella!.digest()), paginas: null };
  return { clave_r2: clave, bytes: a.bytes, sha256: a.sha256, paginas: a.paginas, modificado_en: modificadoMs === null ? null : new Date(modificadoMs).toISOString(), etag: r.headers.get("etag"), origen: url };
}

/** Anota algo por bajar. Si ya estaba anotado se queda como estaba; si estaba entre los faltantes, se vuelve a intentar. */
export function anunciar(db: D1Database, tipo: "texto" | "reformas" | "articulos" | "documento", ruta: string, clave: string, visto: string, mirando: boolean): D1PreparedStatement[] {
  const prioridad = tipo === "texto" ? 0 : tipo === "documento" ? 2 : 1;
  return [
    db.prepare("DELETE FROM leyes_faltantes WHERE tipo = ? AND ruta = ?").bind(tipo, ruta),
    db.prepare("INSERT INTO leyes_pendientes (tipo, ruta, clave, prioridad, anunciado_en, mirando) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (tipo, ruta) DO UPDATE SET mirando = MAX(mirando, excluded.mirando)").bind(tipo, ruta, clave, prioridad, visto, mirando ? 1 : 0),
  ];
}

type FilaLey = { clave: string; numero: number | null; nombre: string; publicada: string | null; publicada_texto: string | null; ultima_reforma: string | null; ultima_reforma_texto: string | null; nota: string | null; archivo: string; retirada_en: string | null };

/** Guarda la lista: las leyes nuevas, las que cambiaron y las que salieron. Lo que cambió en el texto (otro archivo, otra
 *  última reforma) se anota para bajar su texto y su página de reformas. */
export async function guardarLista(db: D1Database, leyes: LeyEnLista[], visto: string, mirando: boolean): Promise<{ nuevas: string[]; cambiadas: string[]; retiradas: string[] }> {
  const previas = new Map((await filas<FilaLey>(db, "SELECT clave, numero, nombre, publicada, publicada_texto, ultima_reforma, ultima_reforma_texto, nota, archivo, retirada_en FROM leyes WHERE tipo = 'ley'")).map((p) => [p.clave, p]));
  const s: D1PreparedStatement[] = [], nuevas: string[] = [], cambiadas: string[] = [], retiradas: string[] = [];
  const enLista = new Set<string>();
  for (const l of leyes) {
    enLista.add(l.clave);
    const p = previas.get(l.clave);
    const campos = [l.numero, l.nombre, l.publicada, l.publicada_texto, l.ultima_reforma, l.ultima_reforma_texto, l.nota, l.archivo];
    if (!p) {
      s.push(db.prepare("INSERT INTO leyes (numero, nombre, publicada, publicada_texto, ultima_reforma, ultima_reforma_texto, nota, archivo, clave, vista_en, cambiada_en) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").bind(...campos, l.clave, visto, visto));
      s.push(...anunciar(db, "texto", l.clave, l.clave, visto, mirando), ...anunciar(db, "reformas", l.clave, l.clave, visto, false));
      nuevas.push(l.clave);
      continue;
    }
    const delTexto = p.archivo !== l.archivo || p.ultima_reforma_texto !== l.ultima_reforma_texto || p.retirada_en !== null;
    const otro = p.numero !== l.numero || p.nombre !== l.nombre || p.publicada !== l.publicada || p.publicada_texto !== l.publicada_texto || p.ultima_reforma !== l.ultima_reforma || p.nota !== l.nota;
    if (delTexto || otro) s.push(db.prepare("UPDATE leyes SET numero = ?, nombre = ?, publicada = ?, publicada_texto = ?, ultima_reforma = ?, ultima_reforma_texto = ?, nota = ?, archivo = ?, cambiada_en = ?, retirada_en = NULL WHERE clave = ?").bind(...campos, visto, l.clave));
    if (delTexto) {
      s.push(...anunciar(db, "texto", l.clave, l.clave, visto, mirando), ...anunciar(db, "reformas", l.clave, l.clave, visto, false));
      cambiadas.push(l.clave);
    }
  }
  for (const p of previas.values()) if (!enLista.has(p.clave) && p.retirada_en === null) {
    s.push(db.prepare("UPDATE leyes SET retirada_en = ? WHERE clave = ?").bind(visto, p.clave));
    retiradas.push(p.clave);
  }
  await enLotes(db, s);
  return { nuevas, cambiadas, retiradas };
}

type FilaHistoria = { archivo: string; numero: string | null; tipo: string; titulo: string | null; fecha: string | null; documentos: string; proceso_legislativo: string | null };

/** Guarda la lista de reglamentos: como la de leyes (los nuevos, los que cambiaron, los que salieron; el texto nuevo se anota
 *  para bajar), y además su historia, que viene en la misma lista: cada entrada y sus documentos por bajar. */
export async function guardarReglamentos(db: D1Database, regs: ReglamentoEnLista[], visto: string, mirando: boolean): Promise<{ nuevas: string[]; cambiadas: string[]; retiradas: string[]; documentos: number }> {
  const leyes = new Set((await filas<{ clave: string }>(db, "SELECT clave FROM leyes WHERE tipo = 'ley'")).map((x) => x.clave));
  const previas = new Map((await filas<FilaLey>(db, "SELECT clave, numero, nombre, publicada, publicada_texto, ultima_reforma, ultima_reforma_texto, nota, archivo, retirada_en FROM leyes WHERE tipo = 'reglamento'")).map((p) => [p.clave, p]));
  const historia = new Map((await filas<FilaHistoria & { clave: string }>(db, "SELECT r.clave, r.archivo, r.numero, r.tipo, r.titulo, r.fecha, r.documentos, r.proceso_legislativo FROM leyes_reformas r JOIN leyes l ON l.clave = r.clave WHERE l.tipo = 'reglamento'")).map((h) => [`${h.clave}|${h.archivo}`, h]));
  const conocidos = new Set((await filas<{ ruta: string }>(db, "SELECT ruta FROM leyes_documentos WHERE ruta LIKE 'regley/%' UNION SELECT ruta FROM leyes_pendientes WHERE tipo = 'documento' AND ruta LIKE 'regley/%' UNION SELECT ruta FROM leyes_faltantes WHERE tipo = 'documento' AND ruta LIKE 'regley/%'")).map((x) => x.ruta));
  const s: D1PreparedStatement[] = [], nuevas: string[] = [], cambiadas: string[] = [], retiradas: string[] = [];
  const enLista = new Set<string>();
  let documentos = 0;
  for (const r of regs) {
    const clave = leyes.has(r.clave) ? `rl_${r.clave}` : r.clave; // nunca la clave de una ley
    enLista.add(clave);
    const p = previas.get(clave);
    const campos = [r.numero, r.nombre, r.publicada, r.publicada_texto, r.ultima_reforma, r.ultima_reforma_texto, r.nota, r.archivo];
    if (!p) {
      s.push(db.prepare("INSERT INTO leyes (numero, nombre, publicada, publicada_texto, ultima_reforma, ultima_reforma_texto, nota, archivo, clave, vista_en, cambiada_en, tipo) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'reglamento')").bind(...campos, clave, visto, visto));
      s.push(...anunciar(db, "texto", clave, clave, visto, mirando));
      nuevas.push(clave);
    } else {
      const delTexto = p.archivo !== r.archivo || p.ultima_reforma_texto !== r.ultima_reforma_texto || p.retirada_en !== null;
      const otro = p.numero !== r.numero || p.nombre !== r.nombre || p.publicada !== r.publicada || p.publicada_texto !== r.publicada_texto || p.ultima_reforma !== r.ultima_reforma || p.nota !== r.nota;
      if (delTexto || otro) s.push(db.prepare("UPDATE leyes SET numero = ?, nombre = ?, publicada = ?, publicada_texto = ?, ultima_reforma = ?, ultima_reforma_texto = ?, nota = ?, archivo = ?, cambiada_en = ?, retirada_en = NULL WHERE clave = ?").bind(...campos, visto, clave));
      if (delTexto) { s.push(...anunciar(db, "texto", clave, clave, visto, mirando)); cambiadas.push(clave); }
    }
    for (const e of r.entradas) {
      const docs = JSON.stringify(e.documentos), h = historia.get(`${clave}|${e.archivo}`);
      if (!h) s.push(db.prepare("INSERT INTO leyes_reformas (clave, archivo, numero, tipo, titulo, fecha, documentos, proceso_legislativo, vista_en, actualizada_en) VALUES (?, ?, ?, ?, NULL, ?, ?, NULL, ?, ?)").bind(clave, e.archivo, e.numero, e.tipo, e.fecha, docs, visto, visto));
      else if (h.numero !== e.numero || h.tipo !== e.tipo || h.fecha !== e.fecha || h.documentos !== docs) s.push(db.prepare("UPDATE leyes_reformas SET numero = ?, tipo = ?, fecha = ?, documentos = ?, actualizada_en = ? WHERE clave = ? AND archivo = ?").bind(e.numero, e.tipo, e.fecha, docs, visto, clave, e.archivo));
      for (const d of e.documentos) if (!conocidos.has(d.archivo)) { conocidos.add(d.archivo); s.push(...anunciar(db, "documento", d.archivo, clave, visto, false).slice(1)); documentos++; }
    }
  }
  for (const p of previas.values()) if (!enLista.has(p.clave) && p.retirada_en === null) {
    s.push(db.prepare("UPDATE leyes SET retirada_en = ? WHERE clave = ?").bind(visto, p.clave));
    retiradas.push(p.clave);
  }
  await enLotes(db, s);
  return { nuevas, cambiadas, retiradas, documentos };
}

/** La lista de reglamentos, si cambió. Una falla aquí no tumba la lectura de las leyes: se dice en el detalle. */
async function leerListaReglamentos(db: D1Database, ctx: Contexto, visto: string, mirando: boolean): Promise<{ n: number | null; resumen: string }> {
  try {
    const estado = await fila<{ etag: string | null; modificada_en: string | null; n: number }>(db, "SELECT etag, modificada_en, n FROM leyes_otras_listas WHERE lista = 'reglamentos'");
    const cabeceras: Record<string, string> = { ...CABECERAS };
    if (estado?.etag) cabeceras["if-none-match"] = estado.etag;
    else if (estado?.modificada_en) cabeceras["if-modified-since"] = new Date(estado.modificada_en).toUTCString();
    const r = await ctx.fetch(urlListaReglamentos(), { signal: ctx.signal, headers: cabeceras, ...SIN_COPIA });
    if (r.status === 304 && estado) {
      await r.body?.cancel();
      await db.prepare("UPDATE leyes_otras_listas SET comprobada_en = ? WHERE lista = 'reglamentos'").bind(visto).run();
      return { n: estado.n, resumen: `la de reglamentos no cambió (${estado.n})` };
    }
    if (!r.ok) { await r.body?.cancel(); return { n: estado?.n ?? null, resumen: `la Cámara respondió ${r.status} al pedir la lista de reglamentos` }; }
    const regs = interpretarReglamentos(latin1(new Uint8Array(await r.arrayBuffer())), new Date(Date.parse(visto)).getUTCFullYear());
    const c = await guardarReglamentos(db, regs, visto, mirando && estado !== null);
    const lm = Date.parse(r.headers.get("last-modified") ?? "");
    await db.prepare("INSERT INTO leyes_otras_listas (lista, etag, modificada_en, leida_en, comprobada_en, n) VALUES ('reglamentos', ?, ?, ?, ?, ?) ON CONFLICT (lista) DO UPDATE SET etag = excluded.etag, modificada_en = excluded.modificada_en, leida_en = excluded.leida_en, comprobada_en = excluded.comprobada_en, n = excluded.n")
      .bind(r.headers.get("etag"), Number.isFinite(lm) ? new Date(lm).toISOString() : null, visto, visto, regs.length).run();
    return { n: regs.length, resumen: [`la de reglamentos cambió: ${regs.length}`, c.nuevas.length ? `${c.nuevas.length} nuevos` : "", c.cambiadas.length ? `${c.cambiadas.length} con texto nuevo (${c.cambiadas.slice(0, 5).join(", ")})` : "", c.retiradas.length ? `${c.retiradas.length} salieron` : "", c.documentos ? `${c.documentos} documentos por bajar` : ""].filter(Boolean).join(", ") };
  } catch (x) {
    return { n: null, resumen: `la lista de reglamentos no se pudo leer (${String(x instanceof Error ? x.message : x).slice(0, 120)})` };
  }
}

/** Pregunta por unos cuantos textos y páginas de reformas, los que llevan más tiempo sin revisar, si siguen siendo los
 *  guardados. Solo la cabecera (HEAD): el archivo se baja si cambió. Una pregunta que falla no tumba la lectura. */
async function revisar(env: Env, ctx: Contexto, visto: string, mirando: boolean): Promise<string[]> {
  const db = env.DB_PLATAFORMA, hechos: string[] = [], s: D1PreparedStatement[] = [];
  const cabecera = async (url: string) => {
    try { const r = await ctx.fetch(url, { method: "HEAD", signal: ctx.signal, headers: CABECERAS, ...SIN_COPIA }); return r.ok ? r.headers.get("etag") ?? "" : null; }
    catch { return null; }
  };
  const textos = await filas<{ clave: string; archivo: string; texto_etag: string }>(db, "SELECT clave, archivo, texto_etag FROM leyes l WHERE retirada_en IS NULL AND texto_etag IS NOT NULL AND NOT EXISTS (SELECT 1 FROM leyes_pendientes p WHERE p.tipo = 'texto' AND p.ruta = l.clave) ORDER BY texto_revisado_en, clave LIMIT ?", [REVISIONES]);
  for (const t of textos) {
    const etag = await cabecera(urlTexto(t.archivo));
    if (etag === null) { hechos.push(`${t.clave}: no se pudo revisar su texto`); continue; }
    s.push(db.prepare("UPDATE leyes SET texto_revisado_en = ? WHERE clave = ?").bind(visto, t.clave));
    if (etag !== t.texto_etag) { s.push(...anunciar(db, "texto", t.clave, t.clave, visto, mirando)); hechos.push(`${t.clave}: su texto cambió`); }
  }
  const paginas = await filas<{ clave: string; reformas_etag: string }>(db, "SELECT clave, reformas_etag FROM leyes l WHERE tipo = 'ley' AND retirada_en IS NULL AND reformas_etag IS NOT NULL AND NOT EXISTS (SELECT 1 FROM leyes_pendientes p WHERE p.tipo = 'reformas' AND p.ruta = l.clave) ORDER BY reformas_revisadas_en, clave LIMIT ?", [REVISIONES]);
  for (const p of paginas) {
    const etags: (string | null)[] = [];
    for (const pagina of paginasDeReformas(p.clave)) etags.push(await cabecera(urlReformas(pagina)));
    if (etags.includes(null)) { hechos.push(`${p.clave}: no se pudo revisar su página de reformas`); continue; }
    s.push(db.prepare("UPDATE leyes SET reformas_revisadas_en = ? WHERE clave = ?").bind(visto, p.clave));
    if (etags.join("|") !== p.reformas_etag) { s.push(...anunciar(db, "reformas", p.clave, p.clave, visto, false)); hechos.push(`${p.clave}: su página de reformas cambió`); }
  }
  // La segunda vuelta: lo que quedó faltante por una falla de la red o del servidor (la red de Cloudflare a veces no llega al
  // de la Cámara: «respondió 522»), no por algo que la Cámara no tenga, se vuelve a intentar tres horas después. Cinco por
  // lectura. Un 404 no vuelve: eso sí falta en la Cámara.
  try {
    const hace3h = new Date(Date.parse(visto) - 3 * 3_600_000).toISOString();
    const otraVez = await filas<{ tipo: "texto" | "reformas" | "articulos" | "documento"; ruta: string; clave: string }>(db, "SELECT tipo, ruta, clave FROM leyes_faltantes WHERE actualizado_en < ? AND (ultimo_error LIKE '%respondió 5%' OR ultimo_error LIKE '%plazo%' OR ultimo_error LIKE '%abort%' OR ultimo_error LIKE '%network%' OR ultimo_error LIKE '%timed out%') ORDER BY actualizado_en LIMIT 5", [hace3h]);
    for (const f of otraVez) s.push(...anunciar(db, f.tipo, f.ruta, f.clave, visto, false));
    if (otraVez.length) hechos.push(`${otraVez.length} faltantes por falla de red, otra vez por bajar`);
  } catch { /* sin la tabla */ }
  // Las leyes cuyo texto vigente más reciente todavía no está dividido en artículos (src/leyes/textos.ts): se anotan, de veinte
  // en veinte. Así entran las que ya estaban en custodia y cada texto nuevo que llegue.
  try {
    const sinArticulos = await filas<{ clave: string }>(db, "SELECT clave FROM leyes l WHERE retirada_en IS NULL AND EXISTS (SELECT 1 FROM leyes_textos t WHERE t.clave = l.clave) AND (articulos_en IS NULL OR articulos_en < (SELECT MAX(capturado_en) FROM leyes_textos t WHERE t.clave = l.clave)) AND NOT EXISTS (SELECT 1 FROM leyes_pendientes p WHERE p.tipo = 'articulos' AND p.ruta = l.clave) AND NOT EXISTS (SELECT 1 FROM leyes_faltantes f WHERE f.tipo = 'articulos' AND f.ruta = l.clave) ORDER BY clave LIMIT 20");
    for (const x of sinArticulos) s.push(...anunciar(db, "articulos", x.clave, x.clave, visto, false).slice(1));
    if (sinArticulos.length) hechos.push(`${sinArticulos.length} leyes por dividir en artículos`);
  } catch { /* sin las columnas de los artículos todavía */ }
  await enLotes(db, s);
  return hechos;
}

/** Una lectura: la lista de leyes si cambió, y la revisión por turno de unos cuantos textos y páginas de reformas. Lo que
 *  cambió se anota como pendiente; lo baja el custodio. La lectura reporta como eventos los textos nuevos que entraron en
 *  custodia desde la lectura anterior, con su latencia desde que la Cámara los publicó. */
export async function leerLeyes(env: Env, instante: Date, ctx: Contexto): Promise<Lectura> {
  const db = env.DB_PLATAFORMA, visto = instante.toISOString(), ahora = instante.getTime();
  const ultima = await ultimaVerificacion(env, LA_FICHA.dato);
  // Mirando: la lectura anterior fue hace poco. Un texto que se anuncia así se vio llegar, y su latencia se puede medir.
  const mirando = ultima !== null && ahora - Date.parse(ultima) <= MIRANDO_MS;
  const estado = await fila<{ etag: string | null; modificada_en: string | null; leyes: number }>(db, "SELECT etag, modificada_en, leyes FROM leyes_lista WHERE id = 1");
  const cabeceras: Record<string, string> = { ...CABECERAS };
  if (estado?.etag) cabeceras["if-none-match"] = estado.etag;
  else if (estado?.modificada_en) cabeceras["if-modified-since"] = new Date(estado.modificada_en).toUTCString();
  const r = await ctx.fetch(urlLista(), { signal: ctx.signal, headers: cabeceras, ...SIN_COPIA });
  let enLista: number, resumen: string;
  if (r.status === 304 && estado) {
    await r.body?.cancel();
    enLista = estado.leyes;
    await db.prepare("UPDATE leyes_lista SET comprobada_en = ? WHERE id = 1").bind(visto).run();
    resumen = `la lista no cambió (${enLista} leyes)`;
  } else if (r.ok) {
    const leyes = interpretarLista(latin1(new Uint8Array(await r.arrayBuffer())));
    // La primera lectura no venía mirando: lo que anuncia entra sin latencia.
    const c = await guardarLista(db, leyes, visto, mirando && estado !== null);
    const lm = Date.parse(r.headers.get("last-modified") ?? "");
    await db.prepare("INSERT INTO leyes_lista (id, etag, modificada_en, leida_en, comprobada_en, leyes) VALUES (1, ?, ?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET etag = excluded.etag, modificada_en = excluded.modificada_en, leida_en = excluded.leida_en, comprobada_en = excluded.comprobada_en, leyes = excluded.leyes")
      .bind(r.headers.get("etag"), Number.isFinite(lm) ? new Date(lm).toISOString() : null, visto, visto, leyes.length).run();
    enLista = leyes.length;
    const lista = (xs: string[]) => (xs.length > 8 ? `${xs.slice(0, 8).join(", ")} y ${xs.length - 8} más` : xs.join(", "));
    resumen = [`la lista cambió: ${enLista} leyes`, c.nuevas.length ? `${c.nuevas.length} nuevas (${lista(c.nuevas)})` : "", c.cambiadas.length ? `${c.cambiadas.length} con texto nuevo (${lista(c.cambiadas)})` : "", c.retiradas.length ? `${c.retiradas.length} salieron (${lista(c.retiradas)})` : ""].filter(Boolean).join(", ");
  } else {
    await r.body?.cancel();
    throw new Error(`la Cámara respondió ${r.status} al pedir la lista de leyes`);
  }
  const reglamentos = await leerListaReglamentos(db, ctx, visto, mirando);
  const revisiones = await revisar(env, ctx, visto, mirando);
  // Lo que el custodio guardó desde la lectura anterior: los textos que entraron en custodia.
  const entraron = ultima ? await filas<{ clave: string; bytes: number; latencia_s: number | null; primero: number }>(db, "SELECT clave, bytes, latencia_s, primero FROM leyes_textos WHERE capturado_en > ? AND capturado_en <= ? ORDER BY capturado_en", [ultima, visto]) : [];
  const medidos = entraron.filter((e) => e.latencia_s !== null);
  const peor = medidos.length ? Math.max(...medidos.map((e) => e.latencia_s!)) : null;
  const detalle = [
    resumen,
    reglamentos.resumen,
    ...revisiones,
    ...(entraron.length ? [`entraron ${entraron.length} textos${entraron.length <= 5 ? ` (${entraron.map((e) => `${e.clave} ${(e.bytes / 1e6).toFixed(1)} MB${e.latencia_s !== null ? `, latencia ${enMinutos(e.latencia_s)}` : ""}`).join("; ")})` : ""}`] : []),
  ].join("; ");
  return {
    items: enLista + (reglamentos.n ?? 0), nuevos: entraron.length,
    ...(medidos.length && peor !== null ? { evento: { n: medidos.length, latencia_max_ms: peor * 1000 } } : {}),
    detalle,
  };
}

const LA_FICHA = {
  dato: "leyes-federales",
  nombre: "Leyes federales vigentes: texto vigente de cada una e historia de sus reformas",
  fuente: "Cámara de Diputados del H. Congreso de la Unión, Secretaría de Servicios Parlamentarios: Leyes Federales de México (LeyesBiblio)",
  fuente_url: "https://www.diputados.gob.mx/LeyesBiblio/index.htm",
  escalon: 2 as const,
  escalon_motivo: "La Cámara de Diputados, una de las dos cámaras del Congreso que expide las leyes federales, publica el texto vigente de cada ley con sus reformas incorporadas y la lista de los decretos que la reformaron. La propia Cámara advierte que su compilación es de carácter informativo y que la publicación oficial es el Diario Oficial de la Federación: el observatorio guarda también el DOF con su firma (dof-diario) y liga cada reforma a su ejemplar. No hay escalón más alto para el texto vigente compilado: nadie más lo publica y el observatorio no lo produce.",
  licencia: "Textos oficiales. La Ley Federal del Derecho de Autor (art. 14, fr. VIII) deja fuera de la protección del derecho de autor los textos legislativos, reglamentarios, administrativos y judiciales, y pide que quien los publique se apegue al texto oficial. El sitio de la Cámara no publica condiciones de uso ni pide a los robots que no lo lean (no tiene robots.txt).",
  licencia_url: "https://www.diputados.gob.mx/LeyesBiblio/pdf/LFDA.pdf",
  atribucion: ATRIBUCION,
  fuente_tipo: "evento" as const,
  reloj_fuente_ms: null,
  // La Cámara no declara cuándo publica un texto nuevo; su servidor sí dice cuándo cambió cada archivo. Se declaran 15
  // minutos entre ese instante y la custodia (la lista se pide cada 5 y el custodio baja cada minuto) mientras no haya
  // medición; con eventos en la ventana, el pulso usa la latencia medida y corrige al alza.
  latencia_fuente_ms: 15 * 60_000,
  // Cada 5 minutos: 288 preguntas al día por la lista, casi todas respondidas con «sin cambios» y sin cuerpo; y 4 cabeceras
  // por lectura para la revisión por turno.
  cadencia_ms: 300_000,
  cupo_diario: null,
  declara_minuto: 19,
  ruta_comprobacion: "/api/v1/fuentes/leyes-federales/comprobacion",
  ruta_toma: "/api/v1/leyes",
  plazo_ms: 30_000,
};

export const LEYES_FEDERALES: Fuente = { ficha: LA_FICHA, lector: leerLeyes };

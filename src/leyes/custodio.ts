// El custodio de las leyes: baja lo que la lectura (src/leyes/fuente.ts) anotó como pendiente, fuera del minuto de la lectura.
// Tres clases de pendientes, en este orden:
//   0. texto: el PDF del texto vigente de una ley, que se guarda como una versión más si su huella es nueva;
//   1. reformas: la página de reformas de una ley, que se lee y deja anotados los documentos que falten;
//   1. articulos: el .doc del texto vigente, que se divide en artículos (src/leyes/textos.ts);
//   2. documento: cada PDF de la historia (un decreto, una fe de erratas, una sentencia), que se guarda tal cual.
//
// El ritmo. Corre cada minuto desde el disparador y hace a lo más diez cosas por turno, una a la vez y ninguna nueva pasados
// 40 segundos: el servidor de la Cámara recibe, cuando mucho, diez pedidos por minuto del custodio. (Hasta el 15 de diciembre
// de 2026 eran cuatro; la Cámara entrega rápido: 4 MB en un segundo.) Si algo falla se reintenta con pausa (2, 4, 8… hasta 60 minutos); tras seis intentos pasa a
// `leyes_faltantes` y se sigue con lo demás.
import type { Env } from "../index";
import { fila, filas } from "../lib/db";
import { latin1 } from "../dof/pdf";
import { interpretarReformas, paginasDeReformas } from "./diputados";
import { CABECERAS, anunciar, claveR2Documento, claveR2Texto, enLotes, guardarArchivo, urlDocumento, urlReformas, urlTexto, enMinutos } from "./fuente";
import type { Contexto } from "../fuentes/molde";
import { guardarArticulos } from "./textos";

const PLAZO_MS = 5 * 60_000;     // un pendiente tomado queda apartado este tiempo
const TURNO_MS = 40_000;         // no se empieza otro pendiente pasado este tiempo del turno
const POR_TURNO = 10;
const INTENTOS = 6;
const mensaje = (x: unknown) => String(x instanceof Error ? x.message : x).slice(0, 200);

type Pendiente = { tipo: "texto" | "reformas" | "articulos" | "documento"; ruta: string; clave: string; intentos: number; mirando: number };

/** Guarda el texto vigente de una ley. Si su huella ya estaba guardada, no suma versión: solo anota que se revisó. */
export async function guardarTexto(env: Env, ctx: Contexto, clave: string, mirando: boolean): Promise<string> {
  const db = env.DB_PLATAFORMA;
  const ley = await fila<{ archivo: string; ultima_reforma: string | null }>(db, "SELECT archivo, ultima_reforma FROM leyes WHERE clave = ?", [clave]);
  if (!ley) return `${clave}: ya no está en la lista`;
  const g = await guardarArchivo(env, ctx, urlTexto(ley.archivo), async (ms) => {
    // Cada versión en su lugar, con el instante en que la Cámara la publicó. Si ya hay algo ahí (el mismo instante con otro
    // contenido no debería pasar), se le agrega el instante de la captura: nunca se escribe sobre una versión guardada.
    const k = claveR2Texto(clave, ley.archivo, ms ?? Date.now());
    return (await env.DATOS.head(k)) ? claveR2Texto(clave, ley.archivo, ms ?? Date.now(), Date.now()) : k;
  }, "pdf");
  const ahora = Date.now(), ahoraT = new Date(ahora).toISOString();
  const igual = await fila<{ clave_r2: string }>(db, "SELECT clave_r2 FROM leyes_textos WHERE clave = ? AND sha256 = ?", [clave, g.sha256]);
  if (igual) {
    if (igual.clave_r2 !== g.clave_r2) await env.DATOS.delete(g.clave_r2);
    await db.prepare("UPDATE leyes SET texto_etag = ?, texto_revisado_en = ? WHERE clave = ?").bind(g.etag, ahoraT, clave).run();
    return `${clave}: el texto es el mismo que ya estaba guardado`;
  }
  const previos = (await fila<{ n: number }>(db, "SELECT COUNT(*) AS n FROM leyes_textos WHERE clave = ?", [clave]))?.n ?? 0;
  const modMs = g.modificado_en ? Date.parse(g.modificado_en) : NaN;
  const latencia = mirando && Number.isFinite(modMs) ? Math.max(0, Math.round((ahora - modMs) / 1000)) : null;
  await db.batch([
    db.prepare("INSERT INTO leyes_textos (clave, sha256, archivo, clave_r2, bytes, paginas, ultima_reforma, modificado_en, etag, capturado_en, latencia_s, primero, origen) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .bind(clave, g.sha256, ley.archivo, g.clave_r2, g.bytes, g.paginas, ley.ultima_reforma, g.modificado_en, g.etag, ahoraT, latencia, previos ? 0 : 1, g.origen),
    db.prepare("UPDATE leyes SET texto_etag = ?, texto_revisado_en = ? WHERE clave = ?").bind(g.etag, ahoraT, clave),
  ]);
  return `${clave}: texto guardado (${(g.bytes / 1e6).toFixed(1)} MB, ${g.paginas ?? "?"} páginas${previos ? `, versión ${previos + 1}` : ""}${latencia !== null ? `, latencia ${enMinutos(latencia)}` : ""})`;
}

type FilaReforma = { archivo: string; numero: string | null; tipo: string; titulo: string | null; fecha: string | null; documentos: string; proceso_legislativo: string | null };

/** Lee la página de reformas de una ley, guarda su historia y anota los documentos que falten. Lo que ya no aparece en la
 *  página no se borra: la historia del observatorio no se reescribe. */
export async function leerReformas(env: Env, ctx: Contexto, clave: string): Promise<string> {
  const db = env.DB_PLATAFORMA, htmls: string[] = [], etags: string[] = [];
  for (const pagina of paginasDeReformas(clave)) {
    const r = await ctx.fetch(urlReformas(pagina), { signal: ctx.signal, headers: CABECERAS, cache: "no-store" });
    if (!r.ok) { await r.body?.cancel(); throw new Error(`la Cámara respondió ${r.status} al pedir ${pagina}`); }
    etags.push(r.headers.get("etag") ?? "");
    htmls.push(latin1(new Uint8Array(await r.arrayBuffer())));
  }
  const ahoraT = new Date(Date.now()).toISOString();
  const entradas = interpretarReformas(htmls, clave, new Date(Date.now()).getUTCFullYear());
  const previas = new Map((await filas<FilaReforma>(db, "SELECT archivo, numero, tipo, titulo, fecha, documentos, proceso_legislativo FROM leyes_reformas WHERE clave = ?", [clave])).map((p) => [p.archivo, p]));
  const s: D1PreparedStatement[] = [];
  let nuevas = 0, cambiadas = 0;
  for (const e of entradas) {
    const documentos = JSON.stringify(e.documentos), proceso = e.proceso_legislativo.length ? JSON.stringify(e.proceso_legislativo) : null;
    const p = previas.get(e.archivo);
    if (!p) {
      nuevas++;
      s.push(db.prepare("INSERT INTO leyes_reformas (clave, archivo, numero, tipo, titulo, fecha, documentos, proceso_legislativo, vista_en, actualizada_en) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").bind(clave, e.archivo, e.numero, e.tipo, e.titulo, e.fecha, documentos, proceso, ahoraT, ahoraT));
    } else if (p.numero !== e.numero || p.tipo !== e.tipo || p.titulo !== e.titulo || p.fecha !== e.fecha || p.documentos !== documentos || p.proceso_legislativo !== proceso) {
      cambiadas++;
      s.push(db.prepare("UPDATE leyes_reformas SET numero = ?, tipo = ?, titulo = ?, fecha = ?, documentos = ?, proceso_legislativo = ?, actualizada_en = ? WHERE clave = ? AND archivo = ?").bind(e.numero, e.tipo, e.titulo, e.fecha, documentos, proceso, ahoraT, clave, e.archivo));
    }
  }
  // Los documentos que no están en custodia, ni anotados, ni dados por faltantes.
  const conocidos = new Set((await filas<{ ruta: string }>(db, "SELECT ruta FROM leyes_documentos WHERE clave = ? UNION SELECT ruta FROM leyes_pendientes WHERE tipo = 'documento' AND clave = ? UNION SELECT ruta FROM leyes_faltantes WHERE tipo = 'documento' AND clave = ?", [clave, clave, clave])).map((x) => x.ruta));
  const porBajar = [...new Set(entradas.flatMap((e) => e.documentos.map((d) => d.archivo)))].filter((r) => !conocidos.has(r));
  // Sin el primer paso de `anunciar` (sacar de los faltantes): estos documentos ya se filtraron contra los faltantes.
  for (const ruta of porBajar) s.push(...anunciar(db, "documento", ruta, clave, ahoraT, false).slice(1));
  s.push(db.prepare("UPDATE leyes SET reformas_etag = ?, reformas_revisadas_en = ? WHERE clave = ?").bind(etags.join("|"), ahoraT, clave));
  await enLotes(db, s);
  return `${clave}: ${entradas.length} entradas en su historia${nuevas ? `, ${nuevas} nuevas` : ""}${cambiadas ? `, ${cambiadas} cambiadas` : ""}${porBajar.length ? `; ${porBajar.length} documentos por bajar` : ""}`;
}

/** Guarda un documento de la historia de una ley, tal cual. */
export async function guardarDocumento(env: Env, ctx: Contexto, clave: string, ruta: string): Promise<string> {
  const db = env.DB_PLATAFORMA;
  if (await fila(db, "SELECT 1 AS x FROM leyes_documentos WHERE ruta = ?", [ruta])) return `${ruta}: ya estaba guardado`;
  const g = await guardarArchivo(env, ctx, urlDocumento(ruta), async () => claveR2Documento(ruta), /\.zip$/i.test(ruta) ? "zip" : /\.docx?$/i.test(ruta) ? "doc" : "pdf");
  await db.prepare("INSERT OR REPLACE INTO leyes_documentos (ruta, clave, clave_r2, bytes, sha256, paginas, modificado_en, capturado_en) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(ruta, clave, g.clave_r2, g.bytes, g.sha256, g.paginas, g.modificado_en, new Date(Date.now()).toISOString()).run();
  return `${ruta}: guardado (${(g.bytes / 1e6).toFixed(2)} MB)`;
}

/** Un turno del custodio. Nunca lanza: devuelve qué hizo, para el registro. */
export async function custodiarLeyes(env: Env, ahora: Date, o: { fetchImpl?: typeof fetch } = {}): Promise<string> {
  const db = env.DB_PLATAFORMA, inicio = Date.now(), hechos: string[] = [];
  const control = new AbortController();
  const reloj = setTimeout(() => control.abort(new Error("el custodio pasó de su plazo")), PLAZO_MS - 30_000);
  const ctx = { fetch: o.fetchImpl ?? ((a: RequestInfo | URL, b?: RequestInit) => fetch(a, b)), signal: control.signal };
  try {
    for (let n = 0; n < POR_TURNO && Date.now() - inicio < TURNO_MS; n++) {
      const t = new Date(Date.now()).toISOString();
      let p: Pendiente | null;
      try { p = await fila<Pendiente>(db, "SELECT tipo, ruta, clave, intentos, mirando FROM leyes_pendientes WHERE (reintentar_en IS NULL OR reintentar_en <= ?) AND (ocupado_hasta IS NULL OR ocupado_hasta < ?) ORDER BY prioridad, anunciado_en, ruta DESC LIMIT 1", [t, t]); }
      catch { return "nada"; } // sin la tabla
      if (!p) break;
      const tomado = await db.prepare("UPDATE leyes_pendientes SET ocupado_hasta = ? WHERE tipo = ? AND ruta = ? AND (ocupado_hasta IS NULL OR ocupado_hasta < ?)").bind(new Date(Date.now() + PLAZO_MS).toISOString(), p.tipo, p.ruta, t).run();
      if (!tomado.meta.changes) continue;
      try {
        const hecho = p.tipo === "texto" ? await guardarTexto(env, ctx, p.clave, p.mirando === 1)
          : p.tipo === "reformas" ? await leerReformas(env, ctx, p.clave)
          : p.tipo === "articulos" ? await guardarArticulos(env, ctx, p.clave)
          : await guardarDocumento(env, ctx, p.clave, p.ruta);
        await db.prepare("DELETE FROM leyes_pendientes WHERE tipo = ? AND ruta = ?").bind(p.tipo, p.ruta).run();
        hechos.push(hecho);
      } catch (x) {
        const intentos = p.intentos + 1, error = mensaje(x), ahoraT = new Date(Date.now()).toISOString();
        if (intentos >= INTENTOS) {
          await db.batch([
            db.prepare("INSERT INTO leyes_faltantes (tipo, ruta, clave, intentos, ultimo_error, actualizado_en) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (tipo, ruta) DO UPDATE SET intentos = excluded.intentos, ultimo_error = excluded.ultimo_error, actualizado_en = excluded.actualizado_en").bind(p.tipo, p.ruta, p.clave, intentos, error, ahoraT),
            db.prepare("DELETE FROM leyes_pendientes WHERE tipo = ? AND ruta = ?").bind(p.tipo, p.ruta),
          ]);
          hechos.push(`${p.tipo} ${p.ruta}: faltante tras ${intentos} intentos (${error})`);
        } else {
          const reintentar = new Date(Date.now() + Math.min(60, 2 ** intentos) * 60_000).toISOString();
          await db.prepare("UPDATE leyes_pendientes SET intentos = ?, ultimo_error = ?, reintentar_en = ?, ocupado_hasta = NULL WHERE tipo = ? AND ruta = ?").bind(intentos, error, reintentar, p.tipo, p.ruta).run();
          hechos.push(`${p.tipo} ${p.ruta}: falla ${intentos}, se reintenta ${reintentar.slice(11, 16)} UTC (${error})`);
        }
        if (control.signal.aborted) break;
      }
    }
  } finally { clearTimeout(reloj); }
  return hechos.join(" | ") || "nada";
}

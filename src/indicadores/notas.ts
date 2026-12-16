// Los valores que el Diario Oficial publica dentro del texto de una nota: el Índice Nacional de Precios al Consumidor de cada
// mes y de cada quincena (lo publica el INEGI; hasta 2011, el Banco de México), el valor de la Unidad de Medida y
// Actualización de cada año (INEGI) y los salarios mínimos generales (Comisión Nacional de los Salarios Mínimos).
//
// De dónde. Las notas ya están en el índice del DOF que guarda el observatorio (src/dof/fuente.ts: dof_notas). Su texto lo da
// el mismo servicio SIDOF de la Secretaría de Gobernación (`sidof.segob.gob.mx/dof/sidof/notas/nota/<código>`, en JSON); su
// robots.txt solo cierra /CopiasCert. Las páginas de dof.gob.mx (nota_detalle.php) no se leen: su robots.txt lo pide.
//
// Cómo. De cada nota se toma la frase en que dice el valor y se guarda tal cual, junto con el número: «Con base en la segunda
// quincena de julio de 2018=100 el Índice Nacional de Precios al Consumidor del mes de noviembre de 2026 es 148.176». Si una
// nota no trae el valor en una forma que se reconozca, queda anotada con cero valores para revisarla, no se adivina.
//
// El ritmo. Cada minuto, hasta tres notas pendientes, de la más reciente a la más antigua: la del día llega en el minuto en que
// el DOF la publica, y las de años anteriores conforme el relleno del índice del DOF llega a ellos.
import type { Env } from "../index";
import { fila, filas } from "../lib/db";
import { textoVisible } from "../leyes/diputados";

export const NOTA_BASE = "https://sidof.segob.gob.mx/dof/sidof/notas/nota/";
const CABECERAS = { "user-agent": "observatorio datosmexico.org (DOF: INPC, UMA y salarios minimos de sus notas)" };
const POR_TURNO = 3;
const TURNO_MS = 240_000;        // la nota de salarios mínimos tarda un par de minutos en llegar
const PRESTAMO_MS = 300_000;
const INTENTOS = 6;

/** La condición de las notas que pueden traer valores; la misma del índice parcial dof_notas_con_valores. */
export const NOTAS_CON_VALORES = "(titulo_plano LIKE 'indice nacional de precios al consumidor%' OR titulo_plano LIKE 'unidad de medida y actualizacion%' OR (organo LIKE '%SALARIOS MINIMOS%' AND titulo_plano LIKE '%salarios minimos generales%'))";
export type Clase = "inpc" | "uma" | "salario-minimo";
export const claseDeNota = (titulo_plano: string): Clase => (titulo_plano.startsWith("indice nacional") ? "inpc" : titulo_plano.startsWith("unidad de medida") ? "uma" : "salario-minimo");

export type ValorDeNota = { serie: string; periodo: string; valor: number; valor_texto: string; base: string | null; vigente_desde: string | null; fragmento: string };

const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const mes = (s: string) => { const i = MESES.indexOf(s.toLowerCase().replace("setiembre", "septiembre")); return i < 0 ? null : String(i + 1).padStart(2, "0"); };
const numero = (s: string) => Number(s.replace(/,/g, ""));
const PARRAFO = "";

/** El texto de la nota, un párrafo por línea. */
export function textoDeNota(html: string): string[] {
  const marcado = html.replace(/<(style|script)\b[\s\S]*?<\/\1>/gi, " ").replace(/<\/(?:p|div|tr|td|li|h\d)>|<br\s*\/?>/gi, PARRAFO);
  return textoVisible(marcado).split(PARRAFO).map((p) => p.trim()).filter(Boolean);
}

/** El INPC del mes y el de la quincena, de una nota del INEGI o del Banco de México. */
export function leerInpc(parrafos: string[]): ValorDeNota[] {
  const out: ValorDeNota[] = [];
  const BASE = String.raw`con base en (?:la )?((?:primera|segunda) quincena de [a-z]+ de \d{4})\s*=\s*100\s*,?\s*`;
  const MENSUAL = new RegExp(BASE + String.raw`el [IÍ]ndice Nacional de Precios al Consumidor (?:del mes )?de ([a-z]+) de (\d{4})\s*,?\s*es (?:de )?(\d{1,3}(?:,\d{3})*\.\d+)`, "i");
  const QUINCENAL = new RegExp(String.raw`[IÍ]ndice Nacional de Precios al Consumidor (?:quincenal )?` + BASE + String.raw`correspondiente a la (primera|segunda) quincena de ([a-z]+) de (\d{4})\s*,?\s*es (?:de )?(\d{1,3}(?:,\d{3})*\.\d+)`, "i");
  for (const p of parrafos) {
    const m = MENSUAL.exec(p);
    if (m && mes(m[2])) out.push({ serie: "inpc", periodo: `${m[3]}-${mes(m[2])}`, valor: numero(m[4]), valor_texto: m[4], base: `${m[1].replace(/\s+/g, " ")}=100`, vigente_desde: null, fragmento: p });
    const q = QUINCENAL.exec(p);
    if (q && mes(q[3])) out.push({ serie: "inpc-quincenal", periodo: `${q[4]}-${mes(q[3])}-Q${q[2].toLowerCase() === "primera" ? 1 : 2}`, valor: numero(q[5]), valor_texto: q[5], base: `${q[1].replace(/\s+/g, " ")}=100`, vigente_desde: null, fragmento: p });
  }
  return out;
}

/** El valor diario, mensual y anual de la UMA, y desde cuándo rigen. */
export function leerUma(parrafos: string[]): ValorDeNota[] {
  const UMA = /valor diario de la Unidad de Medida y Actualizaci[oó]n es de \$\s*(\d{1,3}(?:,\d{3})*\.\d{2})[^$]*?mensual es de \$\s*(\d{1,3}(?:,\d{3})*\.\d{2})[^$]*?anual (?:es de )?(?:de )?\$\s*(\d{1,3}(?:,\d{3})*\.\d{2})[^$]*?a partir del (\d{1,2})\s*(?:o\.|º|°)?\s+de ([a-z]+) de (\d{4})/i;
  for (const p of parrafos) {
    const m = UMA.exec(p);
    if (!m || !mes(m[5])) continue;
    const desde = `${m[6]}-${mes(m[5])}-${m[4].padStart(2, "0")}`;
    return (["diario", "mensual", "anual"] as const).map((k, i) => ({ serie: `uma-${k}`, periodo: m[6], valor: numero(m[i + 1]), valor_texto: m[i + 1], base: null, vigente_desde: desde, fragmento: p }));
  }
  return [];
}

/** Los salarios mínimos generales de cada zona, de los resolutivos de la resolución de la CONASAMI. */
export function leerSalariosMinimos(parrafos: string[], titulo: string): ValorDeNota[] {
  const v = /a partir del (\d{1,2})\s*(?:o\.|º|°)?\s+de ([a-z]+) de (\d{4})/i.exec(titulo);
  const vigente = v && mes(v[2]) ? `${v[3]}-${mes(v[2])}-${v[1].padStart(2, "0")}` : null;
  if (!vigente) return [];
  const desde = parrafos.findIndex((p) => /^(?:SE\s+)?RESUELVE\b/i.test(p) || /\bes de resolverse\b/i.test(p));
  const out: ValorDeNota[] = [], vistas = new Set<string>();
  for (const p of parrafos.slice(desde < 0 ? 0 : desde + 1)) {
    if (/profesional/i.test(p) && !/general/i.test(p)) continue;
    const zona = /Frontera Norte|ZLFN/i.test(p) ? "zlfn" : /Zona del Salario M[ií]nimo General|ZSMG|resto del pa[ií]s/i.test(p) ? "general"
      : /[aá]rea geogr[aá]fica\s+["“]?([ABC])\b/i.exec(p)?.[1]?.toLowerCase() ?? (/salarios? m[ií]nimos? generales?/i.test(p) ? "general" : null);
    if (!zona || vistas.has(zona)) continue;
    const m = /\b(?:ser[áa]n?|quedar[áa]n?|ascender[áa]n?|es|son)\s+(?:de\s+)?(?:la cantidad de\s+)?\$?\s*(\d{1,3}(?:,\d{3})*\.\d{2})\b(?=[^.]*?(?:diari|jornada|por d[ií]a))/i.exec(p);
    if (!m) continue;
    vistas.add(zona);
    out.push({ serie: `salario-minimo-${zona}`, periodo: vigente, valor: numero(m[1]), valor_texto: m[1], base: null, vigente_desde: vigente, fragmento: p });
  }
  return out;
}

export function leerValores(clase: Clase, parrafos: string[], titulo: string): ValorDeNota[] {
  return clase === "inpc" ? leerInpc(parrafos) : clase === "uma" ? leerUma(parrafos) : leerSalariosMinimos(parrafos, titulo);
}

/** El HTML de una nota, del servicio SIDOF. */
export async function pedirNota(f: typeof fetch, codigo: number, signal: AbortSignal): Promise<{ titulo: string; html: string; bytes: number; excesivo: boolean; conDoc: boolean }> {
  const r = await f(`${NOTA_BASE}${codigo}`, { signal, headers: CABECERAS, cache: "no-store" });
  if (!r.ok) { await r.body?.cancel(); throw new Error(`SIDOF respondió ${r.status} al pedir la nota ${codigo}`); }
  const t = await r.text();
  let j: { messageCode?: number; Nota?: { titulo?: string; cadenaContenido?: string; existeDoc?: string }; tamanioExcesivo?: boolean };
  try { j = JSON.parse(t); } catch { j = JSON.parse(t.replace(/[\u0000-\u001f]+/g, " ")); }
  if (j?.messageCode !== 200 || !j.Nota) throw new Error(`SIDOF no trajo la nota ${codigo}`);
  // Hay notas que el DOF publica solo como imagen (las del INPC del día 20, con sus tablas): no traen texto. Se anotan sin
  // valores, no se reintentan.
  // Una nota muy grande no trae su texto («tamanioExcesivo»): su Word está en /dof/sidof/documentos/doc/<código> (pedirDocDeNota).
  return { titulo: j.Nota.titulo ?? "", html: typeof j.Nota.cadenaContenido === "string" ? j.Nota.cadenaContenido : "", bytes: t.length, excesivo: j.tamanioExcesivo === true, conDoc: j.Nota.existeDoc === "S" };
}

/** El Word de una nota del SIDOF (el que ofrece su página para descargar; robots.txt no lo cierra). */
export const urlDocDeNota = (codigo: number) => `https://sidof.segob.gob.mx/dof/sidof/documentos/doc/${codigo}`;
export async function pedirDocDeNota(f: typeof fetch, codigo: number, signal: AbortSignal): Promise<ArrayBuffer> {
  const r = await f(urlDocDeNota(codigo), { signal, headers: CABECERAS, cache: "no-store" });
  if (!r.ok) { await r.body?.cancel(); throw new Error(`SIDOF respondió ${r.status} al pedir el Word de la nota ${codigo}`); }
  return r.arrayBuffer();
}

/** Un turno: hasta tres notas pendientes, de la más reciente a la más antigua. Nunca lanza. */
export async function leerNotasDeValores(env: Env, ahora: Date, o: { fetchImpl?: typeof fetch; porTurno?: number } = {}): Promise<string> {
  const db = env.DB_PLATAFORMA, t0 = ahora.getTime(), T = ahora.toISOString();
  try {
    await db.prepare("INSERT OR IGNORE INTO indicadores_turno (id, hasta) VALUES (1, NULL)").run();
    const p = await db.prepare("UPDATE indicadores_turno SET hasta = ? WHERE id = 1 AND (hasta IS NULL OR hasta < ?)").bind(new Date(t0 + PRESTAMO_MS).toISOString(), T).run();
    if (!p.meta?.changes) return "ocupado";
  } catch { return "nada"; } // sin las tablas
  const f = o.fetchImpl ?? ((a: RequestInfo | URL, b?: RequestInit) => fetch(a, b));
  const hechas: string[] = [];
  try {
    const pendientes = await filas<{ codigo: number; fecha: string; titulo: string; titulo_plano: string }>(db,
      `SELECT n.codigo, n.fecha, n.titulo, n.titulo_plano FROM dof_notas n LEFT JOIN dof_valores_notas v ON v.nota = n.codigo
       WHERE ${NOTAS_CON_VALORES} AND (v.nota IS NULL OR (v.error IS NOT NULL AND v.intentos < ? AND v.reintentar_en <= ?))
       ORDER BY n.fecha DESC LIMIT ?`, [INTENTOS, T, o.porTurno ?? POR_TURNO]);
    const signal = AbortSignal.timeout(TURNO_MS);
    for (const n of pendientes) {
      const clase = claseDeNota(n.titulo_plano);
      try {
        const nota = await pedirNota(f, n.codigo, signal);
        const valores = leerValores(clase, textoDeNota(nota.html), nota.titulo || n.titulo);
        const visto = new Date(Date.now()).toISOString();
        await db.batch([
          ...valores.map((v) => db.prepare("INSERT OR IGNORE INTO dof_valores (serie, periodo, valor, valor_texto, base, vigente_desde, nota, fecha_dof, fragmento, visto_en) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").bind(v.serie, v.periodo, v.valor, v.valor_texto, v.base, v.vigente_desde, n.codigo, n.fecha, v.fragmento.slice(0, 2000), visto)),
          db.prepare("INSERT INTO dof_valores_notas (nota, fecha, clase, leida_en, n, bytes, error, intentos, reintentar_en) VALUES (?, ?, ?, ?, ?, ?, NULL, COALESCE((SELECT intentos FROM dof_valores_notas WHERE nota = ?), 0) + 1, NULL) ON CONFLICT (nota) DO UPDATE SET leida_en = excluded.leida_en, n = excluded.n, bytes = excluded.bytes, error = NULL, intentos = excluded.intentos, reintentar_en = NULL").bind(n.codigo, n.fecha, clase, visto, valores.length, nota.bytes, n.codigo),
        ]);
        hechas.push(`${n.codigo} (${clase}, ${n.fecha}): ${valores.map((v) => `${v.serie} ${v.periodo} ${v.valor_texto}`).join(", ") || "sin valores reconocidos"}`);
      } catch (x) {
        const msg = String(x instanceof Error ? x.message : x).slice(0, 300);
        const prev = await fila<{ intentos: number }>(db, "SELECT intentos FROM dof_valores_notas WHERE nota = ?", [n.codigo]);
        const intentos = (prev?.intentos ?? 0) + 1;
        await db.prepare("INSERT INTO dof_valores_notas (nota, fecha, clase, n, error, intentos, reintentar_en) VALUES (?, ?, ?, NULL, ?, ?, ?) ON CONFLICT (nota) DO UPDATE SET error = excluded.error, intentos = excluded.intentos, reintentar_en = excluded.reintentar_en")
          .bind(n.codigo, n.fecha, clase, msg, intentos, new Date(Date.now() + Math.min(60, 2 ** intentos) * 60_000).toISOString()).run();
        hechas.push(`${n.codigo} (${clase}): ${msg}`);
        if (signal.aborted) break;
      }
    }
  } finally {
    await db.prepare("UPDATE indicadores_turno SET hasta = NULL WHERE id = 1").run().catch(() => {});
  }
  return hechas.length ? hechas.join("; ") : "nada";
}

/** La serie de valores publicados, el más reciente de cada periodo (si una nota posterior lo corrigió, el de esa nota). */
export async function serieDeValores(db: D1Database, series: string[], desde?: string, hasta?: string) {
  const marcas = series.map(() => "?").join(", ");
  return filas<{ serie: string; periodo: string; valor: number; valor_texto: string; base: string | null; vigente_desde: string | null; nota: number; fecha_dof: string; fragmento: string }>(db,
    `SELECT v.serie, v.periodo, v.valor, v.valor_texto, v.base, v.vigente_desde, v.nota, v.fecha_dof, v.fragmento FROM dof_valores v
     WHERE v.serie IN (${marcas}) AND (? IS NULL OR v.periodo >= ?) AND (? IS NULL OR v.periodo <= ?)
       AND v.fecha_dof = (SELECT MAX(w.fecha_dof) FROM dof_valores w WHERE w.serie = v.serie AND w.periodo = v.periodo)
     ORDER BY v.serie, v.periodo, v.nota`, [...series, desde ?? null, desde ?? null, hasta ?? null, hasta ?? null]);
}

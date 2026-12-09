// Las cuentas del catálogo, guardadas.
//
// Contar las filas de cada tabla de cada base es recorrerlas enteras, y varias tienen millones. El catálogo lo repetía en
// cada consulta que caía en un proceso nuevo, un conjunto tras otro: tardaba de 9 a 16 segundos y cada consulta leía
// millones de filas. Aquí se guardan: una fila por conjunto en `catalogo_conteos` (D1 datosmexico-api-plataforma), con sus
// tablas, su corte y cuándo se contó.
//
// - Si lo guardado sigue vigente, se responde con eso: una sola consulta.
// - Si ya venció, se responde con eso mismo y se vuelve a contar después de responder. La respuesta dice de cuándo es.
// - Si no hay nada guardado (la primera vez), se cuenta en ese momento, un conjunto tras otro, y cada uno queda guardado
//   en cuanto termina.
//
// Nunca se cuenta todo de golpe. En producción, contar los quince conjuntos a la vez (311 tablas, 62 millones de filas)
// sobrecargó las bases y la consulta falló dos veces antes de salir. Por eso, de lo vencido se vuelve a contar un solo
// conjunto por consulta: el que más lo necesita.
//
// Vigencia: diez minutos para lo que cambia cada minuto (los conjuntos que viven en la base de la plataforma) y un día para
// lo demás, que solo cambia cuando se carga una edición nueva.
import type { Env } from "../index";
import { fila, filas } from "../lib/db";
import type { DatasetDef } from "./datasets";

export type TablaInfo = { nombre: string; filas: number; columnas: number };
export type Conteo = { tablas: TablaInfo[]; corte: string | null; contado_en: string };
type Guardado = { dataset: string; contado_en: string; datos: string; refrescando_en: string | null };

const MIN = 60_000, HORA = 60 * MIN;
export const vigenciaMs = (d: Pick<DatasetDef, "binding">) => (d.binding === "DB_PLATAFORMA" ? 10 * MIN : 24 * HORA);
/** Un recuento apartado que no terminó se suelta a los cinco minutos. */
const SOLTAR_MS = 5 * MIN;
const iso = (ms: number) => new Date(ms).toISOString();

/** Cuenta de verdad: las tablas del conjunto con sus filas y columnas, y su corte. Es lo caro. */
export async function contar(env: Env, d: DatasetDef, ahoraMs: number): Promise<Conteo> {
  const db = env[d.binding] as D1Database;
  const nombres = (await filas<{ name: string }>(db, "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE '\\_cf%' ESCAPE '\\' AND name NOT LIKE 'sqlite_%' ORDER BY name")).map((r) => r.name).filter((n) => !d.tablas_excluidas || !d.tablas_excluidas.test(n));
  const tablas: TablaInfo[] = [];
  for (const n of nombres) {
    const cnt = (await fila<{ n: number }>(db, `SELECT count(*) AS n FROM "${n}"`))!.n;
    const cols = await filas<{ name: string }>(db, `PRAGMA table_info("${n}")`);
    tablas.push({ nombre: n, filas: cnt, columnas: cols.length });
  }
  const corte = d.sql_corte ? (await fila<{ corte: string | null }>(db, d.sql_corte))?.corte ?? null : null;
  return { tablas, corte, contado_en: iso(ahoraMs) };
}

async function guardar(env: Env, d: DatasetDef, c: Conteo): Promise<void> {
  await env.DB_PLATAFORMA.prepare("INSERT INTO catalogo_conteos (dataset, contado_en, datos, refrescando_en) VALUES (?, ?, ?, NULL) ON CONFLICT (dataset) DO UPDATE SET contado_en = excluded.contado_en, datos = excluded.datos, refrescando_en = NULL")
    .bind(d.clave, c.contado_en, JSON.stringify({ tablas: c.tablas, corte: c.corte })).run();
}

/**
 * Las cuentas de cada conjunto, de lo guardado. `despues` recibe lo que hay que hacer una vez respondido (volver a contar lo
 * vencido): en el Worker es `ctx.waitUntil`.
 */
export async function conteos(env: Env, datasets: DatasetDef[], ahoraMs: number, despues: (p: Promise<unknown>) => void): Promise<Map<string, Conteo>> {
  const guardados = new Map((await filas<Guardado>(env.DB_PLATAFORMA, "SELECT dataset, contado_en, datos, refrescando_en FROM catalogo_conteos")).map((r) => [r.dataset, r]));
  const out = new Map<string, Conteo>(), vencidos: { d: DatasetDef; g: Guardado; atraso: number }[] = [];
  for (const d of datasets) {
    const g = guardados.get(d.clave);
    if (!g) { const c = await contar(env, d, ahoraMs); await guardar(env, d, c); out.set(d.clave, c); continue; }
    out.set(d.clave, { ...(JSON.parse(g.datos) as Pick<Conteo, "tablas" | "corte">), contado_en: g.contado_en });
    const atraso = (ahoraMs - Date.parse(g.contado_en)) / vigenciaMs(d);
    if (atraso > 1 && !(g.refrescando_en && ahoraMs - Date.parse(g.refrescando_en) < SOLTAR_MS)) vencidos.push({ d, g, atraso });
  }
  // De lo vencido, uno por consulta: el que lleva más tiempo vencido para lo que dura su vigencia. Lo cuenta quien logra
  // apartarlo, así que varias consultas a la vez no lo cuentan dos veces.
  const v = vencidos.sort((a, b) => b.atraso - a.atraso)[0];
  if (v) {
    const r = await env.DB_PLATAFORMA.prepare("UPDATE catalogo_conteos SET refrescando_en = ? WHERE dataset = ? AND refrescando_en IS ?").bind(iso(ahoraMs), v.d.clave, v.g.refrescando_en).run();
    if ((r.meta?.changes ?? 0) === 1) despues(contar(env, v.d, Date.now()).then((n) => guardar(env, v.d, n)).catch(() => null));
  }
  return out;
}

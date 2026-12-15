// Los indicadores que publica el Diario Oficial de la Federación: el tipo de cambio para solventar obligaciones en dólares,
// el valor de la UDI, la TIIE a sus plazos, la TIIE de fondeo, el CPP y el CCP. Los produce el Banco de México y los publica
// el DOF; el que vale para la ley es el publicado (el Código Fiscal de la Federación y la Ley Monetaria remiten al tipo de
// cambio «que publique el Banco de México en el Diario Oficial de la Federación»).
//
// De dónde. El servicio SIDOF de la Secretaría de Gobernación, el mismo del índice de cada día (src/dof/fuente.ts):
// `sidof.segob.gob.mx/dof/sidof/indicadores/DD-MM-AAAA`, en JSON. Llega hasta 2003 (el 2 de enero de 2003: dólar 10.4393,
// UDI 3.226689, TIIE 91 días 9 %). Los nombres son los del propio DOF (dof.gob.mx/indicadores.php).
//
// El ritmo. La lectura pide el día de hoy cada 15 minutos (y el de ayer durante la primera hora del día). La historia sale de la
// consulta de cada indicador en dof.gob.mx (indicadores_detalle.php), un año completo por consulta: cuatro por minuto, del año
// en curso hacia atrás hasta 2003, unas 600 consultas en total.
//
// Escalón 2: es la publicación oficial del valor.
import type { Env } from "../index";
import type { Contexto, Fuente, Lectura } from "../fuentes/molde";
import { fila } from "../lib/db";
import { SIDOF_BASE, fechaMx } from "../dof/fuente";

export const INDICADORES_BASE = SIDOF_BASE.replace(/notas\/$/, "indicadores/");
const CABECERAS = { "user-agent": "observatorio datosmexico.org (DOF: indicadores del dia; cada 15 min)" };
const SIN_COPIA = { cache: "no-store" } as const;
const MX_MS = 6 * 3_600_000;
export const DESDE = "2003-01-01";
const POR_TURNO_HISTORIA = 4;

export type Unidad = "pesos por dólar" | "pesos por UDI" | "por ciento";
export type Tipo = { codigo: number; clave: string; nombre_dof: string; nombre: string; unidad: Unidad; descripcion: string };
const t = (codigo: number, clave: string, nombre_dof: string, nombre: string, unidad: Unidad, descripcion: string): Tipo => ({ codigo, clave, nombre_dof, nombre, unidad, descripcion });
/** Los indicadores que publica el DOF, con su código, su nombre en el DOF y uno para leerlo. */
export const TIPOS: Tipo[] = [
  t(158, "dolar", "DOLAR", "Tipo de cambio", "pesos por dólar", "El tipo de cambio para solventar obligaciones denominadas en dólares de los Estados Unidos pagaderas en la República Mexicana (el «FIX»), que el Banco de México publica en el DOF."),
  t(159, "udis", "UDIS", "Valor de la UDI", "pesos por UDI", "El valor en pesos de la Unidad de Inversión, que el Banco de México publica en el DOF para cada día."),
  t(165, "tiie-28", "TIIE 28 DIAS", "TIIE a 28 días", "por ciento", "Tasa de Interés Interbancaria de Equilibrio a 28 días, anual."),
  t(166, "tiie-91", "TIIE 91 DIAS", "TIIE a 91 días", "por ciento", "Tasa de Interés Interbancaria de Equilibrio a 91 días, anual."),
  t(174, "tiie-182", "TIIE 182 DIAS", "TIIE a 182 días", "por ciento", "Tasa de Interés Interbancaria de Equilibrio a 182 días, anual."),
  t(175, "tiie-fondeo", "TIIE DE FONDEO", "TIIE de fondeo", "por ciento", "Tasa de Interés Interbancaria de Equilibrio de fondeo a un día hábil bancario."),
  t(162, "cpp", "CPP", "Costo porcentual promedio (CPP)", "por ciento", "Costo porcentual promedio de captación, en moneda nacional."),
  t(160, "ccp", "CCP", "Costo de captación a plazo (CCP)", "por ciento", "Costo de captación a plazo de pasivos denominados en moneda nacional."),
  t(161, "ccp-udis", "CCP-UDIS", "CCP en UDIS", "por ciento", "Costo de captación a plazo de pasivos denominados en UDIS."),
  t(163, "ccp-dolares", "CCP-DOLARES", "CCP en dólares", "por ciento", "Costo de captación a plazo de pasivos denominados en dólares."),
  t(167, "tiic-depositos-60", "TIIC DEPOSITOS 60 DIAS", "TIIC depósitos a 60 días", "por ciento", "Tasa de interés interbancaria de captación de depósitos a 60 días."),
  t(168, "tiic-depositos-90", "TIIC DEPOSITOS 90 DIAS", "TIIC depósitos a 90 días", "por ciento", "Tasa de interés interbancaria de captación de depósitos a 90 días."),
  t(169, "tiic-depositos-180", "TIIC DEPOSITOS 180 DIAS", "TIIC depósitos a 180 días", "por ciento", "Tasa de interés interbancaria de captación de depósitos a 180 días."),
  t(170, "tiic-pagares-28", "TIIC PAGARES 28 DIAS", "TIIC pagarés a 28 días", "por ciento", "Tasa de interés interbancaria de captación de pagarés a 28 días."),
  t(171, "tiic-pagares-91", "TIIC PAGARES 91 DIAS", "TIIC pagarés a 91 días", "por ciento", "Tasa de interés interbancaria de captación de pagarés a 91 días."),
  t(172, "tiic-pagares-182", "TIIC PAGARES 182 DIAS", "TIIC pagarés a 182 días", "por ciento", "Tasa de interés interbancaria de captación de pagarés a 182 días."),
  ...([[176, 90], [177, 29], [178, 27], [179, 26], [180, 181], [181, 92], [182, 89], [183, 183], [184, 180]] as const).map(([c, d]) => t(c, `tiie-${d}`, `TIIE ${d} DIAS`, `TIIE a ${d} días`, "por ciento", `Tasa de Interés Interbancaria de Equilibrio a ${d} días (un plazo distinto del usual, por días inhábiles).`)),
];
export const tipoPorCodigo = (c: number) => TIPOS.find((x) => x.codigo === c);
export const tipoPorClave = (c: string) => TIPOS.find((x) => x.clave === c);

const partes = (fecha: string) => { const [a, m, d] = fecha.split("-"); return { a, m, d }; };
export const urlIndicadores = (fecha: string) => { const { a, m, d } = partes(fecha); return `${INDICADORES_BASE}${d}-${m}-${a}`; };
/** La consulta de un indicador en el sitio del DOF, entre dos fechas. */
export const urlDofIndicador = (codigo: number, desde: string, hasta: string) => { const x = partes(desde), y = partes(hasta); return `https://dof.gob.mx/indicadores_detalle.php?cod_tipo_indicador=${codigo}&dfecha=${x.d}%2F${x.m}%2F${x.a}&hfecha=${y.d}%2F${y.m}%2F${y.a}`; };

export type Valor = { tipo: number; fecha: string; valor_texto: string; valor: number | null; codigo: number | null };

/** «6.5147%» → 6.5147; «19.8735» → 19.8735. */
export const numeroDe = (v: string) => { const n = Number(v.replace(/[%\s,]/g, "")); return Number.isFinite(n) ? n : null; };

/** Lee la respuesta del SIDOF para un día. Lanza si no es la esperada. Los indicadores que el DOF no nombra se dejan fuera. */
export function interpretarIndicadores(json: unknown, fecha: string): Valor[] {
  const d = json as Record<string, unknown> | null;
  if (!d || typeof d !== "object" || d.messageCode !== 200) throw new Error(`SIDOF: la respuesta de indicadores para ${fecha} no trae messageCode 200`);
  const lista = d.ListaIndicadores;
  if (lista === undefined || lista === null) return [];
  if (!Array.isArray(lista)) throw new Error(`SIDOF: la respuesta de indicadores para ${fecha} no trae ListaIndicadores`);
  const out: Valor[] = [];
  for (const x of lista as Record<string, unknown>[]) {
    const tipo = Number(x?.codTipoIndicador), valor = typeof x?.valor === "string" ? x.valor.trim() : typeof x?.valor === "number" ? String(x.valor) : "";
    const f = typeof x?.fecha === "string" && /^\d{2}-\d{2}-\d{4}$/.test(x.fecha) ? `${x.fecha.slice(6, 10)}-${x.fecha.slice(3, 5)}-${x.fecha.slice(0, 2)}` : fecha;
    if (!tipoPorCodigo(tipo) || !valor) continue;
    out.push({ tipo, fecha: f, valor_texto: valor, valor: numeroDe(valor), codigo: Number.isFinite(Number(x?.codIndicador)) ? Number(x.codIndicador) : null });
  }
  return out;
}

export async function pedirIndicadores(ctx: Contexto, fecha: string): Promise<Valor[]> {
  const r = await ctx.fetch(urlIndicadores(fecha), { signal: ctx.signal, headers: CABECERAS, ...SIN_COPIA });
  if (!r.ok) throw new Error(`SIDOF respondió ${r.status} al pedir los indicadores del ${fecha}`);
  return interpretarIndicadores(await r.json(), fecha);
}

/** Guarda los valores que no se tenían y anota que se leyó el día. Devuelve cuántos valores nuevos entraron. */
export async function guardarIndicadores(db: D1Database, fecha: string, valores: Valor[], visto: string): Promise<number> {
  const s: D1PreparedStatement[] = valores.map((v) => db.prepare("INSERT OR IGNORE INTO dof_indicadores (fecha, tipo, valor_texto, valor, codigo, visto_en) VALUES (?, ?, ?, ?, ?, ?)").bind(v.fecha, v.tipo, v.valor_texto, v.valor, v.codigo, visto));
  s.push(db.prepare("INSERT INTO dof_indicadores_dias (fecha, leido_en, n) VALUES (?, ?, ?) ON CONFLICT (fecha) DO UPDATE SET leido_en = excluded.leido_en, n = excluded.n").bind(fecha, visto, valores.length));
  const r = await db.batch(s);
  return r.slice(0, valores.length).reduce((n, x) => n + (x.meta?.changes ?? 0), 0);
}

/** Una lectura: los indicadores de hoy (y de ayer durante la primera hora del día). */
export async function leerIndicadores(env: Env, instante: Date, ctx: Contexto): Promise<Lectura> {
  const db = env.DB_PLATAFORMA, visto = instante.toISOString(), ahora = instante.getTime();
  const hoy = fechaMx(ahora), horaMx = new Date(ahora - MX_MS).getUTCHours();
  const fechas = horaMx < 1 ? [fechaMx(ahora - 86_400_000), hoy] : [hoy];
  let items = 0, nuevos = 0;
  const detalle: string[] = [];
  for (const f of fechas) {
    const v = await pedirIndicadores(ctx, f);
    const n = await guardarIndicadores(db, f, v, visto);
    items += v.length; nuevos += n;
    detalle.push(`${f}: ${v.map((x) => `${tipoPorCodigo(x.tipo)!.clave} ${x.valor_texto}`).join(", ") || "sin indicadores"}${n ? ` (${n} nuevos)` : ""}`);
  }
  return { items, nuevos, detalle: detalle.join("; ") };
}

/** La tabla de valores de la consulta de un indicador en dof.gob.mx (indicadores_detalle.php): una fila por fecha. */
export function interpretarHistoria(html: string, tipo: number): Valor[] {
  const out: Valor[] = [];
  for (const m of html.matchAll(/<td[^>]*>\s*(\d{2})-(\d{2})-(\d{4})\s*<\/td>\s*<td[^>]*>\s*([^<]*?)\s*<\/td>/g)) {
    const valor = m[4].replace(/&nbsp;/g, "").trim();
    if (valor) out.push({ tipo, fecha: `${m[3]}-${m[2]}-${m[1]}`, valor_texto: valor, valor: numeroDe(valor), codigo: null });
  }
  return out;
}

/** Un turno del relleno: la historia de cuatro pares (indicador, año), del año en curso hacia atrás hasta 2003, cada uno en una
 *  sola consulta a dof.gob.mx (su robots.txt no cierra indicadores_detalle.php). Nunca lanza. */
export async function rellenarIndicadores(env: Env, ahora: Date, o: { fetchImpl?: typeof fetch; porTurno?: number } = {}): Promise<string> {
  const db = env.DB_PLATAFORMA, hoy = fechaMx(ahora.getTime()), esteAnio = Number(hoy.slice(0, 4));
  let hechos: Set<string>;
  try { hechos = new Set((await db.prepare("SELECT tipo || '-' || anio AS k FROM dof_indicadores_historia").all<{ k: string }>()).results.map((r) => r.k)); }
  catch { return "nada"; } // sin la tabla
  const pares: [Tipo, number][] = [];
  for (let a = esteAnio; a >= Number(DESDE.slice(0, 4)) && pares.length < (o.porTurno ?? POR_TURNO_HISTORIA); a--)
    for (const t of TIPOS) if (!hechos.has(`${t.codigo}-${a}`) && pares.length < (o.porTurno ?? POR_TURNO_HISTORIA)) pares.push([t, a]);
  if (!pares.length) return "nada";
  const f = o.fetchImpl ?? ((a: RequestInfo | URL, b?: RequestInit) => fetch(a, b));
  const signal = AbortSignal.timeout(40_000), hecho: string[] = [];
  for (const [t, a] of pares) {
    const url = urlDofIndicador(t.codigo, `${a}-01-01`, a === esteAnio ? hoy : `${a}-12-31`);
    try {
      const r = await f(url, { signal, headers: CABECERAS, ...SIN_COPIA });
      if (!r.ok) { await r.body?.cancel(); throw new Error(`dof.gob.mx respondió ${r.status}`); }
      const valores = interpretarHistoria(await r.text(), t.codigo);
      const visto = new Date(Date.now()).toISOString();
      const res = await db.batch([
        ...valores.map((v) => db.prepare("INSERT OR IGNORE INTO dof_indicadores (fecha, tipo, valor_texto, valor, codigo, visto_en) VALUES (?, ?, ?, ?, NULL, ?)").bind(v.fecha, v.tipo, v.valor_texto, v.valor, visto)),
        db.prepare("INSERT OR REPLACE INTO dof_indicadores_historia (tipo, anio, leido_en, n) VALUES (?, ?, ?, ?)").bind(t.codigo, a, visto, valores.length),
      ]);
      hecho.push(`${t.clave} ${a}: ${valores.length} valores, ${res.slice(0, valores.length).reduce((n, x) => n + (x.meta?.changes ?? 0), 0)} nuevos`);
    } catch (x) {
      hecho.push(`${t.clave} ${a}: se detuvo: ${String(x instanceof Error ? x.message : x).slice(0, 120)}`);
      break;
    }
  }
  return hecho.join("; ");
}

const LA_FICHA = {
  dato: "dof-indicadores",
  nombre: "Indicadores que publica el Diario Oficial de la Federación: tipo de cambio, UDI, TIIE, CPP y CCP",
  fuente: "Diario Oficial de la Federación, Secretaría de Gobernación: servicio SIDOF (indicadores del día); los valores los produce el Banco de México",
  fuente_url: "https://dof.gob.mx/indicadores.php",
  escalon: 2 as const,
  escalon_motivo: "El Banco de México produce estos valores y los publica en el Diario Oficial de la Federación, que es la publicación con la que valen para la ley (el Código Fiscal de la Federación remite al tipo de cambio que el Banco de México publique en el DOF). El observatorio no los produce ni los puede derivar.",
  licencia: "Publicación oficial. La Ley Federal del Derecho de Autor (art. 14, fr. VIII) deja fuera del derecho de autor los textos administrativos y pide apegarse al texto oficial: el valor se guarda tal como lo publica el DOF, junto con el número que se lee de él.",
  licencia_url: "https://www.diputados.gob.mx/LeyesBiblio/pdf/LFDA.pdf",
  atribucion: "Diario Oficial de la Federación, Secretaría de Gobernación (dof.gob.mx); Banco de México",
  fuente_tipo: "calendario" as const,
  // El DOF publica los indicadores una vez al día (la UDI de cada día, también en fin de semana).
  reloj_fuente_ms: 86_400_000,
  latencia_fuente_ms: null,
  // Cada 15 minutos: 96 pedidos al día de unos 500 bytes.
  cadencia_ms: 900_000,
  cupo_diario: null,
  declara_minuto: 23,
  ruta_comprobacion: "/api/v1/fuentes/dof-indicadores/comprobacion",
  ruta_toma: "/api/v1/indicadores",
};

export const DOF_INDICADORES: Fuente = { ficha: LA_FICHA, lector: leerIndicadores };

/** El último valor publicado de cada indicador en o antes de una fecha (para un cálculo: el que valía ese día). */
export async function ultimoValor(db: D1Database, tipo: number, fecha: string) {
  return fila<{ fecha: string; valor_texto: string; valor: number | null }>(db, "SELECT fecha, valor_texto, valor FROM dof_indicadores WHERE tipo = ? AND fecha <= ? ORDER BY fecha DESC LIMIT 1", [tipo, fecha]);
}

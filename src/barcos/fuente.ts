// Barcos en el puerto de Veracruz: qué buques están atracados, en qué muelle, y las horas de cada escala. Quinta fuente del
// molde (src/fuentes/molde.ts) y la primera que se lee de una página, no de un archivo de datos.
//
// De dónde sale. La Administración del Sistema Portuario Nacional Veracruz (ASIPONA Veracruz) publica, sin llave ni registro,
// tres reportes de su sistema MEDI-PORT («Módulo de Información Portuaria»), enlazados desde puertodeveracruz.com.mx:
//   - Buques atracados: la lista del momento. Se genera en cada consulta y trae su hora («Última actualización»).
//   - Histórico de buques: cada escala de los últimos doce meses con sus horas al minuto: llegada, inicio y fin de fondeo,
//     atraque, desatraque y cruce de la escollera al salir. Unas 2,100 escalas, 2.4 MB.
//   - Buques programados: los que vienen, con su hora estimada, sus medidas (eslora, manga, calado), carga, origen y destino.
// No hay posiciones: el puerto dice en qué muelle está cada buque, no dónde va. Posiciones en vivo, gratis y sin llave, no
// hay para México (revisado el 7 de diciembre de 2026: aisstream.io ya no entrega llaves; lo demás cobra o pide una antena
// propia en la costa).
//
// Escalón 2 de la jerarquía de fuentes: lo publica la administración del puerto, que es quien programa y registra cada
// atraque.
//
// Cómo se lee. Cada 5 minutos se baja la lista de atracados (25 KB) y se compara con la anterior. En la primera lectura de
// cada hora, y en cuanto la lista cambia, se baja el histórico: cada movimiento que aparece queda anotado con la hora en que
// el observatorio lo vio. También una vez por hora se bajan los programados, completos.
//
// Lo que se mide. El puerto no declara en cuánto tiempo captura cada movimiento. La diferencia entre la hora del movimiento
// y la lectura en que apareció es ese retraso, y es lo que este dato reporta al pulso como latencia de la fuente. Es una cota
// por arriba: incluye lo que tarda el observatorio en volver, hasta 5 minutos si el movimiento cambia la lista (un atraque,
// una salida) y hasta una hora si no la cambia (un fondeo, el cruce de la escollera). Mientras no haya una latencia
// declarada, el dato queda fuera de clase: no es un dato por minuto y no se presume.
//
// Lo que se sabe de la lista. No siempre va al día: el 7 de diciembre de 2026 el TORRENS salió de la lista a las 18:30 UTC,
// y el histórico dice que desatracó el 4 de diciembre a las 16:07 UTC. Por eso cada buque de la lista lleva, si la hay, la
// salida que el histórico ya le registra.
//
// Las horas. El puerto las publica en hora del centro de México, que desde octubre de 2022 es UTC−6 todo el año. Comprobado:
// el reporte decía «12:07:05» a las 18:07:05 UTC. Aquí todo se guarda en UTC.
import type { Env } from "../index";
import type { Contexto, Fuente, Lectura } from "../fuentes/molde";
import { fila, filas } from "../lib/db";

export const BASE = "https://www.mediport.com.mx/mediportV2/Reportes/";
export const URL_ATRACADOS = `${BASE}BuquesAtracados.aspx`;
export const URL_HISTORICO = `${BASE}HistoricoBuques.aspx`;
export const URL_PROGRAMADOS = `${BASE}BuquesProgramados.aspx`;
export const PUERTO_URL = "https://www.puertodeveracruz.com.mx/";
export const ATRIBUCION = "Datos de la Administración del Sistema Portuario Nacional Veracruz (ASIPONA Veracruz), de su Módulo de Información Portuaria MEDI-PORT (https://www.puertodeveracruz.com.mx/)";
const CABECERAS = { accept: "text/html", "user-agent": "observatorio datosmexico.org (barcos, puerto de Veracruz; una lectura cada 5 min)" };
// Se pide siempre a la fuente: el `fetch` de un Worker pasa por la caché de la zona (ver src/focos/fuente.ts).
const SIN_COPIA = { cache: "no-store" } as const;
const DESFASE_MS = 6 * 3_600_000;        // hora del centro: UTC−6
const CADA_HORA_MS = 58 * 60_000;        // los programados, y el histórico si se saltó su hora, se vuelven a leer cuando pasaron 58 minutos o más
const RECIEN_MS = 10 * 60_000;           // en la primera lectura de la hora no se repite un histórico leído hace menos de 10 minutos
const VENTANA_MS = 60 * 86_400_000;      // después de la primera lectura, solo se comparan las escalas de los últimos 60 días
const FILAS_POR_SENTENCIA = 400;
export const MOVIMIENTOS = ["arribo", "inicio_fondeo", "fin_fondeo", "atraque", "desatraque", "cruce_salida"] as const;
export type Movimiento = (typeof MOVIMIENTOS)[number];

export type Atracado = { viaje: string; muelle: string; registro: string | null; buque: string; pais: string | null; agencia: string | null; atraque: string | null; trb: number | null; maniobrista: string | null; inicio_fondeo: string | null; fin_fondeo: string | null; carga: string | null };
export type Escala = { viaje: string; muelle: string; atraque: string; registro: string | null; buque: string; pais: string | null; eslora_m: number | null; calado_m: number | null; carga: string | null; toneladas: string | null; origen: string | null; maniobrista: string | null; naviera: string | null; trb: number | null; eta: string | null; arribo: string | null; inicio_fondeo: string | null; fin_fondeo: string | null; desatraque: string | null; cruce_salida: string | null };
export type Programado = { viaje: string; registro: string | null; eta: string | null; buque: string; muelle: string | null; pais: string | null; eslora_m: number | null; calado_m: number | null; manga_m: number | null; carga: string | null; toneladas: string | null; origen: string | null; destino: string | null; permisionaria: string | null; agencia: string | null; trb: number | null; inicio_fondeo: string | null; fin_fondeo: string | null; muelle_planeado: string | null };

const ENTIDADES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", aacute: "á", eacute: "é", iacute: "í", oacute: "ó", uacute: "ú", ntilde: "ñ", uuml: "ü", Aacute: "Á", Eacute: "É", Iacute: "Í", Oacute: "Ó", Uacute: "Ú", Ntilde: "Ñ", Uuml: "Ü" };
const desescapar = (s: string) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (todo, e: string) => (e[0] === "#" ? String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENTIDADES[e] ?? todo));
const limpio = (s: string) => desescapar(s.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();

/** La tabla de un reporte del puerto: sus encabezados y sus renglones, cada celda ya como texto. Lanza si no hay tabla. */
export function tabla(html: string): { columnas: string[]; renglones: string[][] } {
  const columnas = [...html.matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/gi)].map((m) => limpio(m[1]));
  if (columnas.length === 0) throw new Error("el reporte del puerto no trae tabla");
  const renglones: string[][] = [];
  for (const tr of html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const celdas = [...tr[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map((m) => limpio(m[1]));
    if (celdas.length === columnas.length) renglones.push(celdas);
  }
  return { columnas, renglones };
}

/** Una hora del puerto («07/12/2026 8:58», «07/12/2026 12:07:05» o solo el día), que va en hora del centro, como instante UTC.
 *  `null` si no es una hora: el puerto escribe «N/D N/D» o deja la celda vacía cuando el movimiento no ha ocurrido. */
export function horaDelPuerto(s: string | null | undefined): string | null {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})(?: (\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec((s ?? "").trim());
  if (!m) return null;
  const [d, mes, a, h, min, seg] = [m[1], m[2], m[3], m[4] ?? "0", m[5] ?? "0", m[6] ?? "0"].map(Number);
  if (mes < 1 || mes > 12 || h > 23 || min > 59 || seg > 59) return null;
  const local = Date.UTC(a, mes - 1, d, h, min, seg);
  if (new Date(local).getUTCDate() !== d) return null; // 31 de febrero
  return new Date(local + DESFASE_MS).toISOString();
}

const texto = (s: string | undefined): string | null => { const t = (s ?? "").trim(); return !t || /^(N\/?D|N\/P)( N\/?D)?$/i.test(t) ? null : t; };
const numero = (s: string | undefined): number | null => { const t = (s ?? "").trim().replace(/,/g, ""); return /^\d+(\.\d+)?$/.test(t) ? Number(t) : null; };
const sinDiagonal = (s: string | null) => (s ? s.replace(/\/+$/, "").trim() || null : null);

/** Lee una tabla por el nombre de sus columnas: si el puerto las cambia de orden no pasa nada; si quita una, la lectura falla. */
function lector(html: string, necesarias: string[]) {
  const { columnas, renglones } = tabla(html);
  const lugar = new Map(columnas.map((c, i) => [c, i]));
  const faltan = necesarias.filter((c) => !lugar.has(c));
  if (faltan.length) throw new Error(`el reporte del puerto cambió de forma: falta ${faltan.map((c) => `«${c}»`).join(", ")}`);
  return renglones.map((r) => (columna: string) => r[lugar.get(columna)!]);
}

/** La lista de buques atracados y la hora que trae el reporte. */
export function interpretarAtracados(html: string): { reporte_en: string | null; buques: Atracado[] } {
  const buques = new Map<string, Atracado>();
  for (const c of lector(html, ["Viaje", "Registro Aduana", "Buque", "Muelle", "País", "Agencia", "Fecha", "TRB", "Maniobrista", "Inicio Fondeo", "Fin Fondeo", "Descripción Carga"])) {
    const viaje = texto(c("Viaje")), buque = texto(c("Buque")), muelle = texto(c("Muelle"));
    if (!viaje || !buque || !muelle) continue;
    buques.set(`${viaje}|${muelle}`, {
      viaje, muelle, registro: texto(c("Registro Aduana")), buque, pais: texto(c("País")), agencia: texto(c("Agencia")), atraque: horaDelPuerto(c("Fecha")), trb: numero(c("TRB")),
      maniobrista: sinDiagonal(texto(c("Maniobrista"))), inicio_fondeo: horaDelPuerto(c("Inicio Fondeo")), fin_fondeo: horaDelPuerto(c("Fin Fondeo")), carga: texto(c("Descripción Carga")),
    });
  }
  const sello = /Última actualización:\s*(\d{2}\/\d{2}\/\d{4} \d{1,2}:\d{2}(?::\d{2})?)/.exec(limpio(html));
  return { reporte_en: sello ? horaDelPuerto(sello[1]) : null, buques: [...buques.values()] };
}

/** Las escalas del histórico que ya atracaron. Las que todavía no tienen hora de atraque («N/D N/D») no son una escala aún. */
export function interpretarHistorico(html: string): Escala[] {
  const escalas = new Map<string, Escala>();
  for (const c of lector(html, ["Viaje", "Registro Aduana", "Nombre del Buque", "Nombre del Muelle", "País", "Eslora", "Calado", "Descripción Carga", "Toneladas", "Origen", "Maniobrista", "Nombre Naviera", "ETA", "TRB", "Arribo", "Inicio Fondeo", "Fin Fondeo", "Atraque", "Desatraque", "Cruce escollera salida"])) {
    const viaje = texto(c("Viaje")), buque = texto(c("Nombre del Buque")), muelle = texto(c("Nombre del Muelle")), atraque = horaDelPuerto(c("Atraque"));
    if (!viaje || !buque || !muelle || !atraque) continue;
    escalas.set(`${viaje}|${muelle}|${atraque}`, {
      viaje, muelle, atraque, registro: texto(c("Registro Aduana")), buque, pais: texto(c("País")), eslora_m: numero(c("Eslora")), calado_m: numero(c("Calado")), carga: texto(c("Descripción Carga")),
      toneladas: texto(c("Toneladas")), origen: texto(c("Origen")), maniobrista: sinDiagonal(texto(c("Maniobrista"))), naviera: texto(c("Nombre Naviera")), trb: numero(c("TRB")),
      eta: horaDelPuerto(c("ETA")), arribo: horaDelPuerto(c("Arribo")), inicio_fondeo: horaDelPuerto(c("Inicio Fondeo")), fin_fondeo: horaDelPuerto(c("Fin Fondeo")), desatraque: horaDelPuerto(c("Desatraque")), cruce_salida: horaDelPuerto(c("Cruce escollera salida")),
    });
  }
  return [...escalas.values()];
}

/** Los buques programados. El inicio y el fin de fondeo vienen solo con el día. */
export function interpretarProgramados(html: string): Programado[] {
  const programados = new Map<string, Programado>();
  for (const c of lector(html, ["Viaje", "Registro Aduana", "Fecha ETA", "Hora ETA", "Nombre del Buque", "Muelle", "País", "Eslora (m)", "Calado (m)", "Descripción Carga", "Toneladas", "Origen", "Destino", "Permisionaria", "Agencia Naviera", "TRB", "Inicio Fondeo", "Fin Fondeo", "Manga (m)", "Muelle Planeado"])) {
    const viaje = texto(c("Viaje")), buque = texto(c("Nombre del Buque"));
    if (!viaje || !buque) continue;
    programados.set(viaje, {
      viaje, registro: texto(c("Registro Aduana")), eta: horaDelPuerto(`${c("Fecha ETA")} ${c("Hora ETA")}`.trim()) ?? horaDelPuerto(c("Fecha ETA")), buque, muelle: texto(c("Muelle")), pais: texto(c("País")),
      eslora_m: numero(c("Eslora (m)")), calado_m: numero(c("Calado (m)")), manga_m: numero(c("Manga (m)")), carga: texto(c("Descripción Carga")), toneladas: texto(c("Toneladas")), origen: texto(c("Origen")), destino: texto(c("Destino")),
      permisionaria: sinDiagonal(texto(c("Permisionaria"))), agencia: texto(c("Agencia Naviera")), trb: numero(c("TRB")), inicio_fondeo: horaDelPuerto(c("Inicio Fondeo")), fin_fondeo: horaDelPuerto(c("Fin Fondeo")), muelle_planeado: texto(c("Muelle Planeado")),
    });
  }
  return [...programados.values()];
}

export type Categoria = "contenedores" | "granel_agricola" | "granel_mineral" | "fluidos" | "autos" | "general" | "servicio";
/** La carga de un buque, en siete grupos. Es una clasificación del observatorio, no del puerto: sale de la descripción de la
 *  carga y, cuando el puerto la deja vacía, de quién opera la maniobra y de en qué muelle está. */
export function categoria(carga: string | null, muelle: string | null, maniobrista: string | null): Categoria {
  const c = (carga ?? "").toUpperCase(), m = (muelle ?? "").toUpperCase(), o = (maniobrista ?? "").toUpperCase();
  if (/REMOLC|ABANDER|REPARAC|PRESTADOR|SERVICIO/.test(c) || /DIQUE|REP\. NAV|ALIST|TNG/.test(m)) return "servicio";
  if (c.includes("CONTENEDOR") || o.includes("ICAVE") || /^1[1-4] BAHIA/.test(m)) return "contenedores";
  if (/AUTOM|VEH[IÍ]C/.test(c)) return "autos";
  if (c.includes("AGRIC") || /PETRA|CARGILL/.test(o) || /^(16 BAHIA|8 )/.test(m)) return "granel_agricola";
  if (c.includes("MINERAL") || o.includes("OPEVER") || m.startsWith("17 BAHIA")) return "granel_mineral";
  if (/PEMEX|DIESEL|MAGNA|GASOL|FLUID|BLS|COMBUST|PETRO/.test(c) || /PEMEX|^10 BAHIA|^CEM$/.test(m) || /PEMX|VOPAK/.test(o)) return "fluidos";
  return "general";
}

const firmaEscala = (e: Escala) => [e.eta, e.arribo, e.inicio_fondeo, e.fin_fondeo, e.desatraque, e.cruce_salida, e.carga, e.toneladas].map((v) => v ?? "").join("|");
const firmaAtracado = (a: { buque: string; atraque: string | null; inicio_fondeo: string | null; fin_fondeo: string | null; carga: string | null }) => [a.buque, a.atraque, a.inicio_fondeo, a.fin_fondeo, a.carga].map((v) => v ?? "").join("|");
const lotes = <T>(xs: T[]) => Array.from({ length: Math.ceil(xs.length / FILAS_POR_SENTENCIA) }, (_, i) => JSON.stringify(xs.slice(i * FILAS_POR_SENTENCIA, (i + 1) * FILAS_POR_SENTENCIA)));
const columnasJson = (n: number) => Array.from({ length: n }, (_, i) => `json_extract(value, '$[${i}]')`).join(", ");
// Fuera de producción los reportes pueden pedirse a otra dirección (`BARCOS_URL`): el servidor del puerto solo acepta cifrados
// que el workerd local no ofrece, así que la lectura completa se prueba en local contra una copia de sus páginas.
//
// Un corte pasajero se reintenta una vez, en la misma lectura. El servidor del puerto solo acepta cifrados antiguos y de vez
// en cuando el saludo con la red de Cloudflare falla: esta avisa con un código del 520 al 527, y al repetir, entra (visto en
// producción el 7 de diciembre de 2026: un 525 en la tercera lectura; doce pedidos seguidos después, los doce bien). Cualquier
// otra respuesta de error no se reintenta. El reintento queda dicho en el detalle de la lectura.
const PASAJERO = (estado: number) => estado >= 520 && estado <= 527;
async function pagina(env: Env, ctx: Contexto, url: string, que: string, notas: string[] = []): Promise<string> {
  const pedir = () => ctx.fetch(env.BARCOS_URL ? url.replace(BASE, env.BARCOS_URL) : url, { signal: ctx.signal, headers: CABECERAS, ...SIN_COPIA });
  const intento = async (): Promise<Response | string> => { try { return await pedir(); } catch (e) { if (ctx.signal.aborted) throw e; return "sin conexión"; } };
  let r = await intento();
  if (typeof r === "string" || PASAJERO(r.status)) {
    const primero = typeof r === "string" ? r : String(r.status);
    if (typeof r !== "string") await r.body?.cancel();
    r = await pedir();
    notas.push(`${que}: al segundo intento (el primero, ${primero})`);
  }
  if (!r.ok) throw new Error(`el puerto de Veracruz respondió ${r.status} al pedir ${que}`);
  return r.text();
}

/** Lee el histórico y guarda las escalas nuevas o cambiadas y los movimientos que no se conocían, cada uno con la hora en que
 *  se vio. La primera vez se guarda todo como inicial: de lo que ya estaba no se puede saber cuánto tardó en aparecer. */
async function leerHistorico(env: Env, instante: Date, ctx: Contexto, notas: string[]): Promise<{ escalas: number; movimientos: number; medidos: number; retrasoMaxMs: number }> {
  const escalas = interpretarHistorico(await pagina(env, ctx, URL_HISTORICO, "el histórico", notas));
  const db = env.DB_PLATAFORMA, leido = instante.toISOString(), ahora = instante.getTime();
  if (escalas.length === 0) throw new Error("el histórico del puerto vino sin escalas");
  const primera = ((await fila<{ n: number }>(db, "SELECT COUNT(*) AS n FROM barcos_escalas"))?.n ?? 0) === 0;
  const corte = primera ? "" : new Date(ahora - VENTANA_MS).toISOString();
  const conocidas = new Map((await filas<{ viaje: string; muelle: string; atraque: string; firma: string }>(db, "SELECT viaje, muelle, atraque, firma FROM barcos_escalas WHERE atraque >= ?", [corte])).map((e) => [`${e.viaje}|${e.muelle}|${e.atraque}`, e.firma]));
  const vistos = new Set((await filas<{ viaje: string; tipo: string; cuando: string }>(db, "SELECT viaje, tipo, cuando FROM barcos_movimientos WHERE cuando >= ?", [corte])).map((m) => `${m.viaje}|${m.tipo}|${m.cuando}`));

  const cambiadas: unknown[][] = [], nuevos: unknown[][] = [], buques = new Map<string, unknown[]>();
  let medidos = 0, retrasoMaxMs = 0;
  for (const e of escalas) {
    if (e.atraque < corte) continue;
    const firma = firmaEscala(e);
    if (conocidas.get(`${e.viaje}|${e.muelle}|${e.atraque}`) === firma) continue;
    cambiadas.push([e.viaje, e.muelle, e.atraque, e.registro, e.buque, e.pais, e.eslora_m, e.calado_m, e.carga, e.toneladas, e.origen, e.maniobrista, e.naviera, e.trb, e.eta, e.arribo, e.inicio_fondeo, e.fin_fondeo, e.desatraque, e.cruce_salida, firma]);
    buques.set(e.buque, [e.buque, e.eslora_m, null, e.calado_m, e.trb, e.pais]);
    for (const tipo of MOVIMIENTOS) {
      const cuando = e[tipo];
      if (!cuando || cuando < corte || vistos.has(`${e.viaje}|${tipo}|${cuando}`)) continue;
      vistos.add(`${e.viaje}|${tipo}|${cuando}`);
      const retrasoMs = ahora - Date.parse(cuando);
      nuevos.push([e.viaje, tipo, cuando, e.muelle, e.buque, primera ? null : Math.round(retrasoMs / 1000), primera ? 1 : 0]);
      // Una hora que el puerto anota adelantada (todavía no ocurre) se guarda, con su retraso negativo, pero no es un retraso medido.
      if (!primera && retrasoMs >= 0) { medidos++; retrasoMaxMs = Math.max(retrasoMaxMs, retrasoMs); }
    }
  }
  const sentencias: D1PreparedStatement[] = [];
  for (const lote of lotes(cambiadas)) sentencias.push(db.prepare(`INSERT INTO barcos_escalas (viaje, muelle, atraque, registro, buque, pais, eslora_m, calado_m, carga, toneladas, origen, maniobrista, naviera, trb, eta, arribo, inicio_fondeo, fin_fondeo, desatraque, cruce_salida, firma, visto_en, actualizado_en) SELECT ${columnasJson(21)}, ?, ? FROM json_each(?) WHERE true ON CONFLICT (viaje, muelle, atraque) DO UPDATE SET registro = excluded.registro, buque = excluded.buque, pais = excluded.pais, eslora_m = excluded.eslora_m, calado_m = excluded.calado_m, carga = excluded.carga, toneladas = excluded.toneladas, origen = excluded.origen, maniobrista = excluded.maniobrista, naviera = excluded.naviera, trb = excluded.trb, eta = excluded.eta, arribo = excluded.arribo, inicio_fondeo = excluded.inicio_fondeo, fin_fondeo = excluded.fin_fondeo, desatraque = excluded.desatraque, cruce_salida = excluded.cruce_salida, firma = excluded.firma, actualizado_en = excluded.actualizado_en`).bind(leido, leido, lote));
  for (const lote of lotes(nuevos)) sentencias.push(db.prepare(`INSERT OR IGNORE INTO barcos_movimientos (viaje, tipo, cuando, muelle, buque, retraso_s, inicial, visto_en) SELECT ${columnasJson(7)}, ? FROM json_each(?)`).bind(leido, lote));
  for (const lote of lotes([...buques.values()])) sentencias.push(guardarBuques(db, leido, lote));
  if (sentencias.length) await db.batch(sentencias);
  return { escalas: escalas.length, movimientos: primera ? 0 : nuevos.length, medidos, retrasoMaxMs };
}

// Las medidas de un buque: lo que venga nuevo sustituye a lo que había; lo que no venga, se queda.
const guardarBuques = (db: D1Database, leido: string, lote: string) =>
  db.prepare(`INSERT INTO barcos_buques (buque, eslora_m, manga_m, calado_m, trb, pais, actualizado_en) SELECT ${columnasJson(6)}, ? FROM json_each(?) WHERE true ON CONFLICT (buque) DO UPDATE SET eslora_m = COALESCE(excluded.eslora_m, eslora_m), manga_m = COALESCE(excluded.manga_m, manga_m), calado_m = COALESCE(excluded.calado_m, calado_m), trb = COALESCE(excluded.trb, trb), pais = COALESCE(excluded.pais, pais), actualizado_en = excluded.actualizado_en`).bind(leido, lote);

/** Lee los buques programados y reemplaza los que había. */
async function leerProgramados(env: Env, instante: Date, ctx: Contexto, notas: string[]): Promise<number> {
  const programados = interpretarProgramados(await pagina(env, ctx, URL_PROGRAMADOS, "los programados", notas));
  if (programados.length === 0) throw new Error("los programados del puerto vinieron vacíos");
  const db = env.DB_PLATAFORMA, leido = instante.toISOString();
  const sentencias: D1PreparedStatement[] = [db.prepare("DELETE FROM barcos_programados")];
  for (const lote of lotes(programados.map((p) => [p.viaje, p.registro, p.eta, p.buque, p.muelle, p.pais, p.eslora_m, p.calado_m, p.manga_m, p.carga, p.toneladas, p.origen, p.destino, p.permisionaria, p.agencia, p.trb, p.inicio_fondeo, p.fin_fondeo, p.muelle_planeado])))
    sentencias.push(db.prepare(`INSERT OR REPLACE INTO barcos_programados (viaje, registro, eta, buque, muelle, pais, eslora_m, calado_m, manga_m, carga, toneladas, origen, destino, permisionaria, agencia, trb, inicio_fondeo, fin_fondeo, muelle_planeado, leido_en) SELECT ${columnasJson(19)}, ? FROM json_each(?)`).bind(leido, lote));
  const buques = new Map(programados.map((p) => [p.buque, [p.buque, p.eslora_m, p.manga_m, p.calado_m, p.trb, p.pais]]));
  for (const lote of lotes([...buques.values()])) sentencias.push(guardarBuques(db, leido, lote));
  await db.batch(sentencias);
  return programados.length;
}

/** Una lectura: la lista de atracados siempre; el histórico y los programados, cuando toca. Si el histórico o los programados
 *  fallan, la lectura de la lista ya quedó guardada y sigue siendo un refresco: se vuelve a intentar en la siguiente. */
export async function leerBarcos(env: Env, instante: Date, ctx: Contexto): Promise<Lectura> {
  const db = env.DB_PLATAFORMA, leido = instante.toISOString(), ahora = instante.getTime();
  const notas: string[] = [];
  const { reporte_en, buques } = interpretarAtracados(await pagina(env, ctx, URL_ATRACADOS, "los atracados", notas));
  const previos = await filas<{ viaje: string; muelle: string; buque: string; atraque: string | null; inicio_fondeo: string | null; fin_fondeo: string | null; carga: string | null; en_lista: number }>(db, "SELECT viaje, muelle, buque, atraque, inicio_fondeo, fin_fondeo, carga, en_lista FROM barcos_atracados");
  const enLista = new Map(previos.filter((p) => p.en_lista === 1).map((p) => [`${p.viaje}|${p.muelle}`, p]));
  // Una lista vacía cuando había varios buques es una falla del reporte, no un puerto que se vació de golpe.
  if (buques.length === 0 && enLista.size >= 5) throw new Error(`el puerto entregó la lista de atracados vacía y había ${enLista.size}`);
  const primera = previos.length === 0;

  const sentencias: D1PreparedStatement[] = [], vistos = new Set<string>();
  let entraron = 0, salieron = 0;
  for (const b of buques) {
    const llave = `${b.viaje}|${b.muelle}`; vistos.add(llave);
    const p = enLista.get(llave);
    if (p && firmaAtracado(p) === firmaAtracado(b)) continue;
    if (p) sentencias.push(db.prepare("UPDATE barcos_atracados SET registro = ?, buque = ?, pais = ?, agencia = ?, atraque = ?, trb = ?, maniobrista = ?, inicio_fondeo = ?, fin_fondeo = ?, carga = ? WHERE viaje = ? AND muelle = ?").bind(b.registro, b.buque, b.pais, b.agencia, b.atraque, b.trb, b.maniobrista, b.inicio_fondeo, b.fin_fondeo, b.carga, b.viaje, b.muelle));
    else {
      entraron++;
      sentencias.push(db.prepare("INSERT OR REPLACE INTO barcos_atracados (viaje, muelle, registro, buque, pais, agencia, atraque, trb, maniobrista, inicio_fondeo, fin_fondeo, carga, visto_en, en_lista, fuera_desde, inicial) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, NULL, ?)").bind(b.viaje, b.muelle, b.registro, b.buque, b.pais, b.agencia, b.atraque, b.trb, b.maniobrista, b.inicio_fondeo, b.fin_fondeo, b.carga, leido, primera ? 1 : 0));
    }
  }
  for (const [llave, p] of enLista) if (!vistos.has(llave)) { salieron++; sentencias.push(db.prepare("UPDATE barcos_atracados SET en_lista = 0, fuera_desde = ? WHERE viaje = ? AND muelle = ?").bind(leido, p.viaje, p.muelle)); }
  if (primera) entraron = 0; // los que ya estaban al llegar no «entraron»: se conocieron
  if (sentencias.length) await db.batch(sentencias);

  const ultima = await fila<{ h: string | null; p: string | null }>(db, "SELECT MAX(CASE WHEN historico = 1 THEN leido_en END) AS h, MAX(CASE WHEN programados IS NOT NULL THEN leido_en END) AS p FROM barcos_lecturas");
  const hace = (cuando: string | null | undefined) => (cuando ? ahora - Date.parse(cuando) : Infinity);
  let historico: Awaited<ReturnType<typeof leerHistorico>> | null = null, programados: number | null = null;
  // El histórico: si la lista cambió, en la primera lectura de cada hora, o si lleva una hora sin leerse.
  const enPunto = instante.getUTCMinutes() < 5 && hace(ultima?.h) >= RECIEN_MS;
  if (entraron + salieron > 0 || enPunto || hace(ultima?.h) >= CADA_HORA_MS) {
    try { historico = await leerHistorico(env, instante, ctx, notas); notas.push(`histórico: ${historico.escalas} escalas, ${historico.movimientos} movimientos nuevos${historico.medidos ? `, el más tardío con ${Math.round(historico.retrasoMaxMs / 60_000)} min de retraso` : ""}`); }
    catch (e) { notas.push(`no se pudo leer el histórico: ${String(e instanceof Error ? e.message : e).slice(0, 90)}`); }
  }
  if (hace(ultima?.p) >= CADA_HORA_MS) {
    try { programados = await leerProgramados(env, instante, ctx, notas); notas.push(`${programados} programados`); }
    catch (e) { notas.push(`no se pudieron leer los programados: ${String(e instanceof Error ? e.message : e).slice(0, 90)}`); }
  }
  await db.prepare("INSERT OR REPLACE INTO barcos_lecturas (leido_en, reporte_en, atracados, entraron, salieron, historico, escalas, movimientos, programados) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(leido, reporte_en, buques.length, entraron, salieron, historico ? 1 : 0, historico?.escalas ?? null, historico?.movimientos ?? null, programados).run();

  return {
    items: buques.length, nuevos: entraron + salieron + (historico?.movimientos ?? 0),
    ...(historico && historico.medidos > 0 ? { evento: { n: historico.medidos, latencia_max_ms: historico.retrasoMaxMs } } : {}),
    detalle: `${buques.length} buques en la lista de atracados${primera ? " (primera lectura)" : `, ${entraron} entraron y ${salieron} salieron`}${notas.length ? `; ${notas.join("; ")}` : ""}`,
  };
}

export const BARCOS_VERACRUZ: Fuente = {
  ficha: {
    dato: "barcos-veracruz",
    nombre: "Buques atracados y las horas de cada escala en el puerto de Veracruz",
    fuente: "Administración del Sistema Portuario Nacional Veracruz (ASIPONA Veracruz): los reportes públicos de su Módulo de Información Portuaria (MEDI-PORT)",
    fuente_url: PUERTO_URL,
    escalon: 2,
    escalon_motivo: "Lo publica la administración del puerto, que es quien programa cada atraque y registra cada movimiento. El escalón 1 sería ver los barcos por cuenta propia: recibir su señal de radio desde la costa o contarlos en las imágenes de radar de un satélite.",
    licencia: "Ni el sitio de la ASIPONA Veracruz ni sus reportes declaran condiciones para reutilizarlos; el sitio remite a sus obligaciones de transparencia (leído el 7 de diciembre de 2026, UTC). Es información que una entidad paraestatal federal publica sin restricción de acceso. Se usa con crédito a la fuente.",
    licencia_url: "https://www.puertodeveracruz.com.mx/transparencia/",
    atribucion: ATRIBUCION,
    fuente_tipo: "evento",
    reloj_fuente_ms: null,
    // El puerto no declara en cuánto tiempo captura cada movimiento. Sin esa declaración el dato queda fuera de clase; el
    // observatorio mide el retraso de cada movimiento y lo reporta.
    latencia_fuente_ms: null,
    cadencia_ms: 300_000,
    cupo_diario: null,
    declara_minuto: 47,
    ruta_comprobacion: "/api/v1/fuentes/barcos-veracruz/comprobacion",
    ruta_toma: "/api/v1/barcos/veracruz/ahora",
    // El histórico pesa 2.4 MB y el puerto tarda unos 8 segundos en entregarlo (medido el 7 de diciembre de 2026).
    plazo_ms: 40_000,
  },
  lector: leerBarcos,
};

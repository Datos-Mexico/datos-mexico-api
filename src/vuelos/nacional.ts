// El tablero nacional de vuelos: lo que dice el tablero público de salidas y llegadas de cada aeropuerto de México, junto.
//
// Cada aeropuerto publica su tablero en su propio sitio, y cada grupo a su manera: ASUR y OMA en una dirección que devuelve
// datos, GAP en una página con tabla, el AICM en la suya (`./fuente.ts`, que el observatorio ya custodia). Aquí vive lo que
// los vuelve una sola cosa: el lector de cada grupo, cómo se reconoce una ciudad o una aerolínea aunque cada tablero la escriba
// distinto, y cómo se empareja la salida de un vuelo en un aeropuerto con su llegada en otro.
//
// De ese emparejamiento sale el **tramo**: de dónde sale el vuelo, a dónde va, a qué hora dejó la sala y a qué hora lo espera
// el aeropuerto de destino. Con eso un mapa puede dibujar el avión sobre el camino más corto entre los dos aeropuertos. Eso es
// una **posición estimada**, no medida: ningún tablero dice dónde va un avión. Se dice así en cada respuesta.
//
// Condiciones. Los términos de los sitios de ASUR, GAP y OMA reservan sus derechos y piden autorización escrita para
// republicar (citas en docs/FUENTES-EN-VIVO.md). Decisión del CEO del 8 de diciembre de 2026: es información que cada
// aeropuerto ofrece al público sin restricción de acceso, y el observatorio la publica con crédito a cada fuente como parte
// de su iniciativa de datos abiertos. Las lecturas van con el nombre del observatorio y espaciadas.
//
// Cuándo se lee. Solo cuando alguien mira: cada pedido de una página abierta refresca los aeropuertos cuyo tablero ya tiene
// más de unos minutos. Sin nadie mirando no se le pide nada a ningún aeropuerto.
import type { Env } from "../index";
import { TABLAS_AEREAS, aeropuerto as fichaAeropuerto, distanciaKm } from "../aeronaves/vista";
import type { Perfil } from "./camino";
import CAMINOS_CRUDOS from "./caminos";

/** El camino usual de cada ruta, aprendido de vuelos de verdad (`./camino.ts`, `scripts/rutas_reales.mjs`). */
export const CAMINOS = CAMINOS_CRUDOS as { fuente: string; dias: string[]; tramos: number; vuelos: number; rutas: Record<string, Perfil> };

export const AGENTE = "observatorio datosmexico.org (tablero nacional de vuelos; solo mientras alguien mira)";
const MIN = 60_000, HORA = 3_600_000;

// ── Los aeropuertos y sus grupos ──────────────────────────────────────────────────────────────────────────────────────────

export type Grupo = "asur" | "oma" | "gap" | "aicm";
export type Puerto = { icao: string; iata: string; nombre: string; grupo: Grupo; zona: string; clave: string };
const P = (grupo: Grupo, icao: string, iata: string, nombre: string, zona: string, clave = iata): Puerto => ({ icao, iata, nombre, grupo, zona, clave });
const CENTRO = "America/Mexico_City";
/** Los aeropuertos cuyo tablero se lee. `clave` es como lo nombra el sitio de su grupo; `zona`, la hora en que escribe. */
export const PUERTOS: Puerto[] = [
  P("aicm", "MMMX", "MEX", "Ciudad de México", CENTRO),
  P("asur", "MMUN", "CUN", "Cancún", "America/Cancun", "Cancun"), P("asur", "MMCZ", "CZM", "Cozumel", "America/Cancun", "Cozumel"), P("asur", "MMMD", "MID", "Mérida", "America/Merida", "Merida"),
  P("asur", "MMOX", "OAX", "Oaxaca", CENTRO, "Oaxaca"), P("asur", "MMVR", "VER", "Veracruz", CENTRO, "Veracruz"), P("asur", "MMVA", "VSA", "Villahermosa", CENTRO, "Villahermosa"),
  P("asur", "MMBT", "HUX", "Huatulco", CENTRO, "Huatulco"), P("asur", "MMTP", "TAP", "Tapachula", CENTRO, "Tapachula"), P("asur", "MMMT", "MTT", "Minatitlán", CENTRO, "Minatitlan"),
  P("oma", "MMMY", "MTY", "Monterrey", "America/Monterrey"), P("oma", "MMAA", "ACA", "Acapulco", CENTRO), P("oma", "MMMZ", "MZT", "Mazatlán", "America/Mazatlan"), P("oma", "MMZH", "ZIH", "Zihuatanejo", CENTRO),
  P("oma", "MMCU", "CUU", "Chihuahua", "America/Chihuahua"), P("oma", "MMCS", "CJS", "Ciudad Juárez", "America/Ciudad_Juarez"), P("oma", "MMCL", "CUL", "Culiacán", "America/Mazatlan"), P("oma", "MMDO", "DGO", "Durango", "America/Monterrey"),
  P("oma", "MMRX", "REX", "Reynosa", "America/Matamoros"), P("oma", "MMSP", "SLP", "San Luis Potosí", CENTRO), P("oma", "MMTM", "TAM", "Tampico", "America/Monterrey"), P("oma", "MMTC", "TRC", "Torreón", "America/Monterrey"), P("oma", "MMZC", "ZCL", "Zacatecas", CENTRO),
  P("gap", "MMGL", "GDL", "Guadalajara", CENTRO), P("gap", "MMTJ", "TIJ", "Tijuana", "America/Tijuana"), P("gap", "MMPR", "PVR", "Puerto Vallarta", CENTRO), P("gap", "MMSD", "SJD", "Los Cabos", "America/Mazatlan"),
  P("gap", "MMLO", "BJX", "León (Bajío)", CENTRO), P("gap", "MMHO", "HMO", "Hermosillo", "America/Hermosillo"), P("gap", "MMML", "MXL", "Mexicali", "America/Tijuana"), P("gap", "MMMM", "MLM", "Morelia", CENTRO),
  P("gap", "MMLP", "LAP", "La Paz", "America/Mazatlan"), P("gap", "MMAS", "AGU", "Aguascalientes", CENTRO), P("gap", "MMLM", "LMM", "Los Mochis", "America/Mazatlan"), P("gap", "MMZO", "ZLO", "Manzanillo", CENTRO),
];
export const puertoDe = (icao: string): Puerto | undefined => PUERTOS.find((p) => p.icao === icao);
/** Cada cuánto se vuelve a leer un aeropuerto mientras alguien mira: `activo_ms` si tiene un vuelo por salir o por llegar en
 *  la media hora de alrededor; `cada_ms` si no. `pedidos` es lo más que cuesta leerlo una vez. */
export const GRUPOS: Record<Grupo, { nombre: string; sitio: string; cada_ms: number; activo_ms: number; pedidos: number }> = {
  aicm: { nombre: "Aeropuerto Internacional de la Ciudad de México", sitio: "https://www.aicm.com.mx/pasajeros/vuelos", cada_ms: 5 * MIN, activo_ms: 5 * MIN, pedidos: 0 },
  asur: { nombre: "Grupo Aeroportuario del Sureste (ASUR)", sitio: "https://www.asur.com.mx/busca-tu-vuelo-0", cada_ms: 3 * MIN, activo_ms: MIN / 2, pedidos: 4 },
  oma: { nombre: "Grupo Aeroportuario del Centro Norte (OMA)", sitio: "https://www.oma.aero/", cada_ms: 3 * MIN, activo_ms: MIN, pedidos: 2 },
  gap: { nombre: "Grupo Aeroportuario del Pacífico (GAP)", sitio: "https://www.aeropuertosgap.com.mx/", cada_ms: 10 * MIN, activo_ms: 10 * MIN, pedidos: 12 },
};
/** Cuántos pedidos costó leer ese aeropuerto la última vez (lo dice su `detalle`: «26 vuelos en 10 pedidos»); si no se sabe,
 *  lo que suele costar su grupo. A GAP se le suman dos: su tablero viene en páginas, y a otra hora puede traer una más por
 *  sentido. Con esto el tope de cada lectura se reparte por lo que cada aeropuerto cuesta de verdad, no por lo más que podría. */
export function costoDe(grupo: Grupo, detalle: string | null | undefined): number {
  const m = / en (\d+) pedidos$/.exec(detalle ?? "");
  return m ? Number(m[1]) + (grupo === "gap" ? 2 : 0) : GRUPOS[grupo].pedidos;
}
/** ¿Está pasando algo en ese aeropuerto? Un vuelo que todavía no sale o no llega, con su hora a menos de 25 minutos. */
export const activo = (renglones: Renglon[], ahoraMs: number) => renglones.some((r) => r.estado !== "cancelado" && r.estado !== (r.sentido === "salida" ? "en-vuelo" : "aterrizo") && Math.abs((r.esperada ?? r.programada) - ahoraMs) <= 25 * MIN);

// ── Los avisos: un vuelo que su aeropuerto acaba de dar por despegado o por aterrizado ─────────────────────────────────────

export type Aviso = {
  tipo: "despego" | "aterrizo"; vuelo: string; vuelo_comercial: string | null; aerolinea: string | null;
  aeropuerto: string; otro: string | null; otro_nombre: string;
  /** La hora que el tablero le pone al despegue o al aterrizaje, si la da (ASUR); si no, `null`. */
  hora: string | null;
  /** La lectura que lo vio, y la anterior, en la que todavía no: el cambio ocurrió entre las dos. */
  visto_en: string; anterior_en: string;
};
const claveRenglon = (r: Renglon) => `${r.sentido}|${r.linea ?? norma(r.linea_nombre ?? "")}|${r.numero}|${r.programada}`;
/** Lo que cambió entre dos lecturas del mismo aeropuerto. Un vuelo que aparece ya despegado no es un aviso: nadie lo vio cambiar. */
export function avisosDe(antes: Renglon[], despues: Renglon[], anteriorMs: number, vistoMs: number): Aviso[] {
  const previo = new Map(antes.map((r) => [claveRenglon(r), r])), out: Aviso[] = [];
  for (const r of despues) {
    const a = previo.get(claveRenglon(r)), fin = r.sentido === "salida" ? "en-vuelo" : "aterrizo";
    if (!a || a.estado === fin || r.estado !== fin) continue;
    const linea = r.linea ? TABLAS_AEREAS.aerolineas[r.linea] : undefined, conHora = puertoDe(r.aeropuerto)?.grupo === "asur";
    out.push({ tipo: r.sentido === "salida" ? "despego" : "aterrizo", vuelo: r.linea ? `${r.linea}${r.numero}` : `${r.linea_nombre ?? ""} ${r.numero}`.trim(), vuelo_comercial: linea?.[1] ? `${linea[1]}${r.numero}` : null, aerolinea: linea?.[0] ?? r.linea_nombre, aeropuerto: r.aeropuerto, otro: r.otro, otro_nombre: r.otro_nombre, hora: conHora ? new Date(r.esperada ?? r.programada).toISOString() : null, visto_en: new Date(vistoMs).toISOString(), anterior_en: new Date(anteriorMs).toISOString() });
  }
  return out;
}

// ── Las horas: cada tablero escribe en la hora de su aeropuerto, sin decir cuál es ──────────────────────────────────────────

/** Cuántos milisegundos lleva de ventaja la hora local de `zona` sobre UTC en ese instante (negativo en México). */
export function desfase(zona: string, utcMs: number): number {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: zona, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(new Date(utcMs)).map((x) => [x.type, x.value]));
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(utcMs / 1000) * 1000;
}
/** Una fecha y hora local de `zona`, en milisegundos UTC. */
export function aUtc(a: number, m: number, d: number, h: number, mi: number, zona: string): number {
  const supuesto = Date.UTC(a, m - 1, d, h, mi);
  return supuesto - desfase(zona, supuesto - desfase(zona, supuesto));
}
/** Una hora sin día («16:29»): se le pone el día que la deja más cerca de `ahoraMs`. */
export function horaCercana(hhmm: string, zona: string, ahoraMs: number): number | null {
  const m = /^(\d{1,2}):(\d{2})/.exec(hhmm.trim());
  if (!m) return null;
  const local = new Date(ahoraMs + desfase(zona, ahoraMs));
  let mejor: number | null = null;
  for (const dia of [-1, 0, 1]) {
    const t = aUtc(local.getUTCFullYear(), local.getUTCMonth() + 1, local.getUTCDate() + dia, +m[1], +m[2], zona);
    if (mejor === null || Math.abs(t - ahoraMs) < Math.abs(mejor - ahoraMs)) mejor = t;
  }
  return mejor;
}

// ── Reconocer una ciudad y una aerolínea, las escriba como las escriba cada tablero ─────────────────────────────────────────

export const norma = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/[^A-Z0-9]+/g, " ").trim();

/** Como cada tablero escribe los lugares que más nombra. Lo que no está aquí se busca por su ciudad en la tabla de aeropuertos. */
const LUGARES: Record<string, string> = {
  "CIUDAD DE MEXICO AICM": "MMMX", "MEXICO AICM": "MMMX", "CDMX": "MMMX", "MEXICO CITY": "MMMX", "CIUDAD DE MEXICO": "MMMX", "MEXICO": "MMMX", "MEXICO DF": "MMMX",
  "CIUDAD DE MEXICO AIFA": "MMSM", "MEXICO AIFA": "MMSM", "AIFA": "MMSM", "SANTA LUCIA": "MMSM", "FELIPE ANGELES": "MMSM", "MEXICO CITY AIFA": "MMSM", "MEXICO NLU": "MMSM",
  "EL BAJIO": "MMLO", "EL BAJIO LEON": "MMLO", "BAJIO": "MMLO", "LEON": "MMLO", "LEON GUANAJUATO": "MMLO", "LEON BAJIO": "MMLO", "GUANAJUATO": "MMLO", "DEL BAJIO": "MMLO",
  "S LUIS POTOSI": "MMSP", "SAN LUIS POTOSI": "MMSP", "LOS CABOS": "MMSD", "SAN JOSE DEL CABO": "MMSD", "PUERTO VALLARTA": "MMPR", "VALLARTA": "MMPR", "IXTAPA": "MMZH", "IXTAPA ZIHUATANEJO": "MMZH", "ZIHUATANEJO": "MMZH",
  "CANCUN": "MMUN", "GUADALAJARA": "MMGL", "MONTERREY": "MMMY", "TIJUANA": "MMTJ", "MERIDA": "MMMD", "TOLUCA": "MMTO", "QUERETARO": "MMQT", "PUEBLA": "MMPB", "OAXACA": "MMOX", "VERACRUZ": "MMVR", "VILLAHERMOSA": "MMVA",
  "TUXTLA GUTIERREZ": "MMTG", "TUXTLA": "MMTG", "TAMPICO": "MMTM", "CHIHUAHUA": "MMCU", "HERMOSILLO": "MMHO", "CULIACAN": "MMCL", "MAZATLAN": "MMMZ", "ACAPULCO": "MMAA", "AGUASCALIENTES": "MMAS", "MORELIA": "MMMM",
  "DURANGO": "MMDO", "TORREON": "MMTC", "ZACATECAS": "MMZC", "CIUDAD JUAREZ": "MMCS", "JUAREZ": "MMCS", "CD JUAREZ": "MMCS", "REYNOSA": "MMRX", "LA PAZ": "MMLP", "MEXICALI": "MMML", "LOS MOCHIS": "MMLM", "MANZANILLO": "MMZO",
  "HUATULCO": "MMBT", "COZUMEL": "MMCZ", "TAPACHULA": "MMTP", "MINATITLAN": "MMMT", "CHETUMAL": "MMCM", "TULUM": "MMTL", "CIUDAD DEL CARMEN": "MMCE", "CAMPECHE": "MMCP", "PUERTO ESCONDIDO": "MMPS", "SALTILLO": "MMIO",
  "NUEVO LAREDO": "MMNL", "MATAMOROS": "MMMA", "CIUDAD OBREGON": "MMCN", "CD OBREGON": "MMCN", "TEPIC": "MMEP", "COLIMA": "MMIA", "URUAPAN": "MMPN", "PALENQUE": "MMPQ", "CIUDAD VICTORIA": "MMCV", "LORETO": "MMLT", "GUAYMAS": "MMGM",
  "DALLAS FT": "KDFW", "DALLAS FORT WORTH": "KDFW", "DALLAS": "KDFW", "MIDWAY CHICAGO": "KMDW", "CHICAGO MIDWAY": "KMDW", "KELOWNA BC": "CYLW", "KELOWNA": "CYLW", "CHICAGO": "KORD", "NEW YORK": "KJFK", "NUEVA YORK": "KJFK", "NEWARK": "KEWR", "HOUSTON": "KIAH", "LOS ANGELES": "KLAX",
  "WASHINGTON": "KIAD", "ORLANDO": "KMCO", "MIAMI": "KMIA", "ATLANTA": "KATL", "DENVER": "KDEN", "PHOENIX": "KPHX", "LAS VEGAS": "KLAS", "SAN FRANCISCO": "KSFO", "SEATTLE": "KSEA", "DETROIT": "KDTW", "MINNEAPOLIS": "KMSP",
  "CHARLOTTE": "KCLT", "BOSTON": "KBOS", "PHILADELPHIA": "KPHL", "BALTIMORE": "KBWI", "AUSTIN": "KAUS", "SAN ANTONIO": "KSAT", "SALT LAKE CITY": "KSLC", "FORT LAUDERDALE": "KFLL", "TAMPA": "KTPA", "KANSAS CITY": "KMCI",
  "ST LOUIS MISSOURI": "KSTL", "SAN DIEGO": "KSAN", "SACRAMENTO": "KSMF", "OAKLAND": "KOAK", "PORTLAND": "KPDX", "ONTARIO": "KONT", "FRESNO": "KFAT",
  "TORONTO": "CYYZ", "MONTREAL": "CYUL", "VANCOUVER": "CYVR", "CALGARY": "CYYC", "EDMONTON": "CYEG", "WINNIPEG": "CYWG", "OTTAWA": "CYOW", "QUEBEC": "CYQB", "HALIFAX": "CYHZ",
  "MADRID": "LEMD", "AMSTERDAM": "EHAM", "FRANKFURT": "EDDF", "PARIS CDG": "LFPG", "PARIS": "LFPG", "LONDON GATWICK": "EGKK", "ESTAMBUL": "LTFM", "ISTANBUL": "LTFM", "DUBLIN": "EIDW",
  "BOGOTA": "SKBO", "MEDELLIN": "SKRG", "LIMA": "SPJC", "GUATEMALA": "MGGT", "PANAMA": "MPTO", "PANAMA CITY": "MPTO", "HAVANA": "MUHA", "LA HABANA": "MUHA", "PUNTA CANA": "MDPC", "SANTO DOMINGO": "MDSD",
};
/** Nombres que más de un lugar comparte y que un tablero no deja distinguir: no se adivina. */
const AMBIGUOS = new Set(["SAN JOSE", "VICTORIA", "SANTIAGO", "SAN PEDRO", "LONDON", "LONDRES"]);

const peso = new Map<string, number>(); // cuántas rutas de la tabla tocan cada aeropuerto: entre dos con el mismo nombre, el más usado
for (const r of Object.values(TABLAS_AEREAS.rutas)) for (const i of r.split("-")) peso.set(i, (peso.get(i) ?? 0) + 1);
const porCiudad = new Map<string, string>();
for (const [icao, a] of Object.entries(TABLAS_AEREAS.aeropuertos)) {
  for (const n of [a[2], a[0]]) { if (!n) continue; const k = norma(n), ya = porCiudad.get(k); if (!ya || (peso.get(icao) ?? 0) > (peso.get(ya) ?? 0)) porCiudad.set(k, icao); }
}
/** El aeropuerto que un tablero nombra, o `null` si no se puede saber cuál es. */
export function lugar(nombre: string): string | null {
  // «Houston, TX», «Kelowna BC, Canadá»: primero el nombre entero y después lo que va antes de la coma.
  for (const k of [norma(nombre), norma(nombre.split(",")[0])]) {
    if (!k || AMBIGUOS.has(k)) return null;
    const icao = LUGARES[k] ?? porCiudad.get(k) ?? null;
    if (icao && TABLAS_AEREAS.aeropuertos[icao]) return icao;
  }
  return null;
}

/** Como cada tablero nombra a las aerolíneas que más vuelan a México, cuando da el nombre y no el código. */
const LINEAS: Record<string, string> = {
  "AEROMEXICO": "AMX", "AEROMEXICO CONNECT": "SLI", "VIVA": "VIV", "VIVA AEROBUS": "VIV", "VIVAAEROBUS": "VIV", "VOLARIS": "VOI", "MAGNICHARTERS": "GMT", "MAGNI": "GMT", "MEXICANA": "MXA", "MEXICANA DE AVIACION": "MXA", "TAR": "LCT", "TAR MEXICO": "LCT", "TAR AEROLINEAS": "LCT", "AERUS": "RFD",
  "AMERICAN AIRLINES": "AAL", "AMERICAN": "AAL", "UNITED AIRLINES": "UAL", "UNITED": "UAL", "DELTA": "DAL", "DELTA AIR LINES": "DAL", "SOUTHWEST AIRLINES": "SWA", "SOUTHWEST": "SWA", "JET BLUE": "JBU", "JETBLUE": "JBU", "FRONTIER": "FFT",
  "ALASKA": "ASA", "ALASKA AIRLINES": "ASA", "SPIRIT": "NKS", "SUN COUNTRY": "SCX", "MESA AIRLINES INC": "ASH", "AIR CANADA": "ACA", "WEST JET": "WJA", "WESTJET": "WJA", "AIR TRANSAT": "TSC", "PORTER AIRLINES": "POE", "FLAIR": "FLE", "SUNWING": "SWG",
  "COPA": "CMP", "COPA AIRLINES": "CMP", "AVIANCA": "AVA", "LATAM PERU": "LPE", "ARAJET": "DWI", "BRITISH AIRWAYS": "BAW", "KLM CIA REAL HOLANDESA DE AVIACION": "KLM", "KLM": "KLM", "AIR EUROPA": "AEA", "CONDOR": "CFG", "TURKISH AIRLINES": "THY",
  "TUI AIRWAYS THOMSON": "TOM", "TUI NEDERLAND": "TFL", "AER LINGUS": "EIN", "IBERIA": "IBE", "AIR FRANCE": "AFR", "LUFTHANSA": "DLH", "AEROENLACES NACIONALES": "VIV", "AEROVIAS DE MEXICO": "AMX", "CONCESIONARIA VUELA COMPANIA DE AVIACION": "VOI",
};
const porIata = new Map<string, string>(), usoLinea = new Map<string, number>();
for (const c of Object.keys(TABLAS_AEREAS.rutas)) usoLinea.set(c.slice(0, 3), (usoLinea.get(c.slice(0, 3)) ?? 0) + 1);
for (const [icao, a] of Object.entries(TABLAS_AEREAS.aerolineas)) { const i = a[1]; if (!i) continue; const ya = porIata.get(i); if (!ya || (usoLinea.get(icao) ?? 0) > (usoLinea.get(ya) ?? 0)) porIata.set(i, icao); }
const porNombreLinea = new Map(Object.entries(TABLAS_AEREAS.aerolineas).map(([icao, a]) => [norma(a[0]), icao]));
export const lineaPorNombre = (nombre: string): string | null => { const k = norma(nombre); return LINEAS[k] ?? porNombreLinea.get(k) ?? null; };
export const lineaPorIata = (iata: string): string | null => porIata.get(iata.toUpperCase()) ?? null;
/** El número de un vuelo, como lo dice todo el mundo: sin ceros a la izquierda. */
export const numeroDe = (n: string) => n.toUpperCase().replace(/\s+/g, "").replace(/^0+(?=\d)/, "");

// ── Lo que dice un tablero de un vuelo ────────────────────────────────────────────────────────────────────────────────────

export type Sentido = "salida" | "llegada";
export type Estado = "programado" | "abordando" | "en-vuelo" | "aterrizo" | "demorado" | "cancelado" | "otro";
export type Renglon = {
  /** El aeropuerto cuyo tablero lo dice. */
  aeropuerto: string; sentido: Sentido;
  /** Aerolínea (código OACI) y número: lo que identifica al vuelo en cualquier tablero. `null` si no se reconoció la aerolínea. */
  linea: string | null; linea_nombre: string | null; numero: string;
  /** El otro extremo: destino de una salida u origen de una llegada. `otro` es su aeropuerto, si se reconoció. */
  otro: string | null; otro_nombre: string;
  /** Milisegundos UTC. `esperada` es la que el tablero corrige (demoras, hora en que despegó o aterrizó); si no la da, `null`. */
  programada: number; esperada: number | null;
  estado: Estado; estatus: string;
  terminal: string | null; sala: string | null; banda: string | null;
};
const txt = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

/** ASUR: una respuesta de `/api/flights`. Las horas vienen completas y en la hora del aeropuerto. */
export function renglonesAsur(cuerpo: unknown, p: Puerto, sentido: Sentido): { renglones: Renglon[]; total: number } {
  const c = cuerpo as { aaData?: unknown; iTotalRecords?: unknown } | null;
  if (!c || !Array.isArray(c.aaData)) throw new Error("ASUR: respuesta sin lista de vuelos");
  const hora = (s: unknown): number | null => { const m = typeof s === "string" ? /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(s) : null; return m ? aUtc(+m[1], +m[2], +m[3], +m[4], +m[5], p.zona) : null; };
  const ESTADOS: Record<string, Estado> = { "A TIEMPO": "programado", "ADELANTADO": "programado", "IR A PUERTA": "abordando", "ABORDANDO": "abordando", "ULTIMA LLAMADA": "abordando", "DEMORADO": "demorado", "DESPEGADO": "en-vuelo", "EN TIERRA": "aterrizo", "CANCELADO": "cancelado" };
  const renglones: Renglon[] = [];
  for (const v of c.aaData as Record<string, unknown>[]) {
    const programada = hora(v.SCHEDULE), nombre = txt(v.AEROLINEA), numero = txt(v.NUMEROVUELO), ciudad = txt(v.ORI_DEST), estatus = txt(v.ESTATUS) ?? "";
    if (programada === null || !numero || !ciudad) continue;
    const esperada = hora(v.EXPECTED);
    renglones.push({ aeropuerto: p.icao, sentido, linea: nombre ? lineaPorNombre(nombre) : null, linea_nombre: nombre, numero: numeroDe(numero), otro: lugar(ciudad), otro_nombre: ciudad, programada, esperada: esperada !== null && esperada !== programada ? esperada : null, estado: ESTADOS[norma(estatus)] ?? "otro", estatus, terminal: txt(v.TERMINAL), sala: null, banda: null });
  }
  return { renglones, total: Number(c.iTotalRecords) || renglones.length };
}

/** OMA: una respuesta de `Destinos?action=getLlegadasSalidas`. Trae la hora sin día; un demorado, la nueva dentro del estatus. */
export function renglonesOma(cuerpo: unknown, p: Puerto, sentido: Sentido, ahoraMs: number): Renglon[] {
  const r = (cuerpo as { response?: Record<string, unknown> | unknown[] } | null)?.response;
  // Sin vuelos, el sitio responde una lista vacía en lugar del objeto de siempre («sin resultados»): es un tablero vacío, no una falla.
  if (Array.isArray(r)) return [];
  const lista = r?.[sentido === "salida" ? "departures" : "arrivals"];
  if (!Array.isArray(lista)) throw new Error("OMA: respuesta sin lista de vuelos");
  const renglones: Renglon[] = [];
  for (const v of lista as Record<string, unknown>[]) {
    const m = /^([A-Z0-9]{2,3})\s*(\d{1,4}[A-Z]?)$/.exec((txt(v.flight) ?? "").toUpperCase()), ciudad = txt(v.origin), estatus = txt(v.statusText) ?? "";
    const programada = horaCercana(txt(v.time) ?? "", p.zona, ahoraMs);
    if (!m || programada === null || !ciudad) continue;
    const k = norma(estatus), nueva = /(\d{1,2}:\d{2})/.exec(estatus);
    const estado: Estado = k.startsWith("DEMORADO") ? "demorado" : k.startsWith("ATERRIZ") ? "aterrizo" : k.startsWith("DESPEG") ? "en-vuelo" : k.startsWith("CANCEL") ? "cancelado" : k.startsWith("ABORD") ? "abordando" : k === "A TIEMPO" ? "programado" : "otro";
    const linea = m[1].length === 3 ? m[1] : lineaPorIata(m[1]);
    renglones.push({ aeropuerto: p.icao, sentido, linea, linea_nombre: txt(v.airline), numero: numeroDe(m[2]), otro: lugar(ciudad), otro_nombre: ciudad, programada, esperada: nueva ? horaCercana(nueva[1], p.zona, programada) : null, estado, estatus, terminal: txt(v.terminal), sala: null, banda: null });
  }
  return renglones;
}

/** GAP: una página de su buscador de vuelos. Veinte vuelos por página; cada uno, con su fecha y una sola hora. */
export function renglonesGap(html: string, p: Puerto, sentido: Sentido): { renglones: Renglon[]; paginas: number } {
  const paginas = Number(/(?:Page|P[aá]gina)\s+\d+\s+(?:of|de)\s+(\d+)/i.exec(html)?.[1] ?? 1);
  const limpio = (s: string | undefined) => (s ?? "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
  const renglones: Renglon[] = [];
  for (const b of html.split(/class="togagent rowstyle/).slice(1)) {
    const celda = (n: number) => limpio(new RegExp(`class="td${n} lineview">([\\s\\S]*?)</div>\\s*(?:<div class="td|</div>)`).exec(b)?.[1]);
    const detalle = (rotulo: string) => txt(limpio(new RegExp(`<span>${rotulo}:</span>([^<]*)`, "i").exec(b)?.[1]));
    const v = /^([A-Z0-9]{2})\s*(\d{1,4}[A-Z]?)$/.exec(limpio(/class="bullet-td1"[^>]*>([^<]*)</.exec(b)?.[1]).toUpperCase());
    const f = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(celda(2)), h = /^(\d{1,2}):(\d{2})/.exec(celda(3)), ciudad = celda(4);
    if (!v || !f || !h || !ciudad) continue;
    const obs = (detalle("Observation") ?? detalle("Observaci[oó]n") ?? "").toUpperCase();
    // Las claves que usa su tablero: SCH programado, BRD abordando, CLS cerrado (dejó la sala), RET retrasado, y OPE, que pone a
    // vuelos de toda hora y aquí no se interpreta: de esos manda la hora.
    const estado: Estado = obs === "SCH" ? "programado" : obs === "BRD" ? "abordando" : obs === "CLS" || /^(DEP|AIR)/.test(obs) ? "en-vuelo" : obs === "RET" || /^(DLY|DEL|DEM)/.test(obs) ? "demorado" : /^(LAN|ARR|ATE)/.test(obs) ? "aterrizo" : /^(CAN|CNL|CNX)/.test(obs) ? "cancelado" : "otro";
    const nombreLinea = txt(celda(5));
    renglones.push({ aeropuerto: p.icao, sentido, linea: lineaPorIata(v[1]) ?? (nombreLinea ? lineaPorNombre(nombreLinea) : null), linea_nombre: nombreLinea, numero: numeroDe(v[2]), otro: lugar(ciudad), otro_nombre: ciudad, programada: aUtc(+f[3], +f[2], +f[1], +h[1], +h[2], p.zona), esperada: null, estado, estatus: obs, terminal: txt(celda(6)), sala: detalle("room") ?? detalle("door") ?? detalle("sala") ?? detalle("puerta"), banda: detalle("cinta") });
  }
  return { renglones, paginas };
}

/** AICM: lo que el observatorio ya custodia de su tablero (`vuelos_aicm`). «Cerrado» es que el vuelo dejó la sala. */
export type FilaAicm = { programado: string; sentido: Sentido; vuelo: string; aerolinea: string | null; ciudad: string; terminal: string | null; sala: string | null; estatus: string | null; estatus_desde: string; en_tablero: number };
export function renglonesAicm(filas: FilaAicm[]): Renglon[] {
  const renglones: Renglon[] = [];
  for (const f of filas) {
    const m = /^([A-Z0-9]{2})\s*(\d{1,4}[A-Z]?)$/.exec(f.vuelo.toUpperCase());
    if (!m) continue;
    const e = (f.estatus ?? "").toUpperCase(), desde = Date.parse(f.estatus_desde);
    const estado: Estado = e === "CERRADO" ? "en-vuelo" : e === "ATERRIZO" ? "aterrizo" : e === "DEMORADO" ? "demorado" : e.startsWith("CANCEL") ? "cancelado" : e === "A TIEMPO" ? "programado" : "otro";
    renglones.push({ aeropuerto: "MMMX", sentido: f.sentido, linea: f.aerolinea && /^[A-Z]{3}$/.test(f.aerolinea) ? f.aerolinea : lineaPorIata(m[1]), linea_nombre: null, numero: numeroDe(m[2]), otro: lugar(f.ciudad), otro_nombre: f.ciudad, programada: Date.parse(f.programado), esperada: estado === "en-vuelo" || estado === "aterrizo" ? desde : null, estado, estatus: f.estatus ?? "", terminal: f.terminal, sala: f.sala, banda: null });
  }
  return renglones;
}

// ── Leer un aeropuerto ────────────────────────────────────────────────────────────────────────────────────────────────────

const ASUR_Q = (clave: string, sentido: Sentido, desde: number) => `https://www.asur.com.mx/api/flights?sEcho=1&iColumns=8&sColumns=&iDisplayStart=${desde}&iDisplayLength=200&mDataProp_0=AEROLINEA&mDataProp_1=NUMEROVUELO&mDataProp_2=SCHEDULE&mDataProp_3=EXPECTED&mDataProp_4=ORI_DEST&mDataProp_5=TERMINAL&mDataProp_6=ESTATUS&mDataProp_7=NUMEROVUELO&iSortCol_0=2&sSortDir_0=asc&iSortingCols=1&Airport=${clave}&Flight=${sentido === "salida" ? "salidas" : "llegadas"}`;
const OMA_Q = (iata: string, sentido: Sentido) => `https://aeropuertomonterrey.oma.aero/Code/snippets/rest/Destinos?flight-type=${sentido === "salida" ? "departures" : "arrivals"}&action=getLlegadasSalidas&airport=${iata}&store=&page=1`;
const GAP_Q = "https://www.aeropuertosgap.com.mx/?option=com_infovuelo&Itemid=746";
const GAP_PAG = (iata: string, sentido: Sentido, n: number) => `https://www.aeropuertosgap.com.mx/?option=com_infovuelo&iata=${iata}&MM_s_l=${sentido === "salida" ? "S" : "L"}&compania_asoc=&proc_dest=&fecha_programada=-1&orderBy=codvuelo&task=2&initLimit=${n}&Itemid=1014`;
const GAP_PAGINAS = 6; // por sentido: lo que se lee de un aeropuerto en una pasada

/** Lee el tablero de un aeropuerto, salidas y llegadas, un pedido tras otro. Lanza si alguno falla: un tablero a medias no cuenta. */
export async function leerPuerto(p: Puerto, ahoraMs: number, pedir: typeof fetch = (u, i) => fetch(u, i)): Promise<{ renglones: Renglon[]; pedidos: number }> {
  const cab = { "user-agent": AGENTE, accept: "application/json, text/html;q=0.9" };
  const traer = async (url: string, init: RequestInit = {}) => {
    const r = await pedir(url, { ...init, headers: { ...cab, ...(init.headers as Record<string, string> | undefined) }, signal: AbortSignal.timeout(12_000) });
    if (!r.ok) throw new Error(`${p.iata}: el tablero respondió ${r.status}`);
    return r;
  };
  const renglones: Renglon[] = []; let pedidos = 0;
  // Lo que cabe en el mapa: de seis horas atrás a seis adelante. Lo demás es el itinerario de mañana.
  const cerca = (r: Renglon) => Math.abs((r.esperada ?? r.programada) - ahoraMs) <= 6 * HORA || Math.abs(r.programada - ahoraMs) <= 6 * HORA;
  for (const sentido of ["salida", "llegada"] as const) {
    if (p.grupo === "asur") {
      for (let desde = 0, total = 1; desde < total && desde < 600; desde += 200) { const x = renglonesAsur(await (await traer(ASUR_Q(p.clave, sentido, desde))).json(), p, sentido); pedidos++; total = x.total; renglones.push(...x.renglones.filter(cerca)); }
    } else if (p.grupo === "oma") {
      renglones.push(...renglonesOma(await (await traer(OMA_Q(p.clave, sentido))).json(), p, sentido, ahoraMs).filter(cerca)); pedidos++;
    } else if (p.grupo === "gap") {
      const cuerpo = new URLSearchParams({ iata: p.clave, MM_s_l: sentido === "salida" ? "S" : "L", proc_dest: "", compania_asoc: "", fecha_programada: "-1", MM_noNumero: "noNumero", orderBy: "codvuelo" });
      const uno = renglonesGap(await (await traer(GAP_Q, { method: "POST", body: cuerpo, headers: { "content-type": "application/x-www-form-urlencoded" } })).text(), p, sentido); pedidos++;
      renglones.push(...uno.renglones.filter(cerca));
      for (let n = 1; n < Math.min(uno.paginas, GAP_PAGINAS); n++) { renglones.push(...renglonesGap(await (await traer(GAP_PAG(p.clave, sentido, n))).text(), p, sentido).renglones.filter(cerca)); pedidos++; }
    }
  }
  return { renglones, pedidos };
}

// ── El tramo: la salida de un aeropuerto y la llegada en el otro, juntas ──────────────────────────────────────────────────

// Las cuentas del tramo salen de medir: el 8 de diciembre de 2026 se comparó lo que decían los tableros con dónde iban de verdad
// 45 de esos vuelos (la posición que transmitía cada aeronave). Lo que se vio:
//   - En crucero van a 802 km/h sobre el suelo (mediana; de 773 a 841 la mitad de ellos).
//   - La hora corregida de ASUR en un vuelo «despegado» es la del despegue (mediana 0 minutos). En el AICM, el avión despega
//     unos 9 minutos después de que el tablero lo da por «cerrado». Donde solo hay hora programada, unos 12 después de ella.
//   - La hora **programada** de llegada va muy por delante del aterrizaje: 32 minutos en el AICM, 12 a 14 en Monterrey y
//     Tijuana, 7 en Cancún. La corregida de ASUR sí es la del aterrizaje (5 minutos después).
// Por eso manda la salida y la física del vuelo, no la hora programada de llegada.
const RODAJE_MS = 12 * MIN;       // de la hora programada de salida al despegue, cuando el tablero no da otra
const RODAJE_CERRADO_MS = 9 * MIN; // en el AICM: de que el tablero lo da por cerrado a que despega
const GRACIA_MS = 25 * MIN;       // un vuelo que ya debía haber salido y su tablero aún no lo dice: pasado esto, se da por salido
const ESPERA_MS = 15 * MIN;       // uno que ya debía haber llegado y el tablero de destino aún no lo dice: se le espera esto
/** Cuántos minutos antes de la hora programada de llegada aterriza de verdad un vuelo, según el aeropuerto. */
const HOLGURA_MS: Record<Grupo, number> = { aicm: 25 * MIN, oma: 12 * MIN, gap: 14 * MIN, asur: 7 * MIN };
/** Cuánto dura en el aire un vuelo de esa distancia: 20 minutos de subir, bajar y acomodarse para aterrizar, y el resto a 800 km/h. */
export const duracionMs = (km: number) => 20 * MIN + (km / 800) * HORA;

export type Dicho = {
  /** La hora que vale: la corregida si el tablero la da; si no, la programada. */
  hora: string; de: string; tipo: "programada" | "esperada" | "calculada";
  programada: string; esperada: string | null; estado: Estado;
  estatus: string | null; terminal: string | null; sala: string | null; banda: string | null;
};
export type Tramo = {
  id: string; vuelo: string; vuelo_comercial: string | null; aerolinea: { codigo: string; nombre: string; iata: string | null } | null; numero: string;
  origen: string; destino: string; km: number;
  /** Cuándo despegó y cuándo aterriza, según la cuenta: de ahí sale la posición estimada. */
  despega_en: string; aterriza_en: string;
  /** Lo que dice cada tablero, tal cual; `null` si ese aeropuerto no se lee o no trae el vuelo. */
  salida: Dicho | null; llegada: Dicho | null;
  /** `alta`: el aeropuerto de origen dice que despegó. `media`: se dedujo de las horas. */
  certeza: "alta" | "media";
};
const dicho = (r: Renglon): Dicho => ({ hora: new Date(r.esperada ?? r.programada).toISOString(), de: puertoDe(r.aeropuerto)?.nombre ?? r.aeropuerto, tipo: r.esperada !== null ? "esperada" : "programada", programada: new Date(r.programada).toISOString(), esperada: r.esperada !== null ? new Date(r.esperada).toISOString() : null, estado: r.estado, estatus: r.estatus || null, terminal: r.terminal, sala: r.sala, banda: r.banda });

/** De todos los renglones, los vuelos que según sus tableros van en el aire en `ahoraMs`, cada uno con su tramo. */
export function tramos(renglones: Renglon[], ahoraMs: number, caminos: Record<string, Perfil> = CAMINOS.rutas): { enVuelo: Tramo[]; sinUbicar: number; porSalir: number; demorados: number } {
  const clave = (r: Renglon) => `${r.linea ?? `?${norma(r.linea_nombre ?? "")}`}${r.numero}`;
  const salidas = new Map<string, Renglon[]>(), llegadas = new Map<string, Renglon[]>();
  let sinUbicar = 0, porSalir = 0, demorados = 0;
  for (const r of renglones) {
    if (r.estado === "cancelado") continue;
    if (!r.otro) { sinUbicar++; continue; }
    const m = r.sentido === "salida" ? salidas : llegadas, k = clave(r);
    m.set(k, [...(m.get(k) ?? []), r]);
  }
  const usadas = new Set<Renglon>(), enVuelo: Tramo[] = [], vistos = new Set<string>();
  const armar = (s: Renglon | null, l: Renglon | null) => {
    const base = (s ?? l)!, origen = s ? s.aeropuerto : l!.otro!, destino = l ? l.aeropuerto : s!.otro!;
    const a = fichaAeropuerto(origen), b = fichaAeropuerto(destino);
    if (!a || !b || origen === destino) return;
    // Cuánto dura en el aire: lo que se midió en vuelos de verdad de esta ruta, si se oyeron al menos dos de pista a pista; si
    // no, lo que pide la distancia a la velocidad usual de la ruta; y si tampoco se sabe, a 800 km/h.
    const km = distanciaKm(a, b), usual = caminos[`${origen}-${destino}`];
    const dura = usual && usual.dura_min !== null && usual.n_dura >= 2 ? usual.dura_min * MIN
      : usual && usual.vel_kmh !== null && usual.n_vel >= 2 ? 20 * MIN + (km / usual.vel_kmh) * HORA  // lo mismo que pide la distancia, a la velocidad de crucero que llevan los vuelos de esa ruta
      : duracionMs(km);
    const deja = s ? s.esperada ?? s.programada : null, despego = s?.estado === "en-vuelo";
    // Cuándo despegó. Si su aeropuerto lo dijo, esa hora (más el rodaje, en el AICM); si no, la programada más el rodaje.
    const despegaPorSalida = s === null ? null : despego && s.esperada !== null ? s.esperada + (s.aeropuerto === "MMMX" ? RODAJE_CERRADO_MS : 0) : deja! + RODAJE_MS;
    // Cuándo aterriza, según su destino: la hora corregida es la del aterrizaje; la programada va adelantada, y se le quita la holgura.
    const aterrizaPorLlegada = l === null ? null : l.esperada !== null ? l.esperada - 5 * MIN : l.programada - HOLGURA_MS[puertoDe(l.aeropuerto)?.grupo ?? "oma"];
    let despega: number, aterriza: number;
    if (despegaPorSalida !== null) {
      // Manda la salida: aterriza cuando lo pide la distancia. Si el destino dio una hora corregida que cuadra, se le cree a esa.
      despega = despegaPorSalida; aterriza = despega + dura;
      if (l && l.esperada !== null && Math.abs(aterrizaPorLlegada! - aterriza) < 25 * MIN) aterriza = aterrizaPorLlegada!;
    } else { aterriza = aterrizaPorLlegada!; despega = aterriza - dura; }
    if (l?.estado === "aterrizo") return;                                  // el destino dice que ya llegó
    // Demorado y sin hora nueva: no se sabe cuándo sale ni cuándo llega, y no se inventa.
    if ((s?.estado === "demorado" && s.esperada === null) || (!s && l?.estado === "demorado" && l.esperada === null)) { demorados++; return; }
    // Sigue en su aeropuerto. ASUR y el AICM dicen cuándo sale cada vuelo: mientras no lo digan, no salió. OMA y GAP no siempre
    // lo dicen: pasados 25 minutos de su hora, se da por salido.
    const avisa = s ? ["asur", "aicm"].includes(puertoDe(s.aeropuerto)?.grupo ?? "") : false;
    if (s && !despego && (avisa || ahoraMs < (deja ?? 0) + GRACIA_MS)) { if (Math.abs(ahoraMs - (deja ?? 0)) < 30 * MIN) porSalir++; return; }
    if (ahoraMs < despega) { if (despega - ahoraMs < 30 * MIN) porSalir++; return; }
    if (ahoraMs > aterriza + ESPERA_MS) return;
    // Un vuelo que ya despegó no puede aterrizar antes de ahora si el destino no lo ha dicho: va llegando.
    if (aterriza < ahoraMs) aterriza = Math.min(ahoraMs + 2 * MIN, aterriza + ESPERA_MS);
    const linea = base.linea ? TABLAS_AEREAS.aerolineas[base.linea] : undefined, id = `${clave(base)}|${origen}|${destino}`;
    if (vistos.has(id)) return;
    vistos.add(id);
    enVuelo.push({
      id, vuelo: base.linea ? `${base.linea}${base.numero}` : `${base.linea_nombre ?? ""} ${base.numero}`.trim(), vuelo_comercial: linea?.[1] ? `${linea[1]}${base.numero}` : null,
      aerolinea: base.linea ? { codigo: base.linea, nombre: linea?.[0] ?? base.linea_nombre ?? base.linea, iata: linea?.[1] ?? null } : null, numero: base.numero,
      origen, destino, km: Math.round(km), despega_en: new Date(despega).toISOString(), aterriza_en: new Date(aterriza).toISOString(),
      salida: s ? dicho(s) : null, llegada: l ? dicho(l) : null, certeza: despego ? "alta" : "media",
    });
  };
  // Primero, cada salida con su llegada en el aeropuerto al que va; después, lo que quedó solo.
  for (const [k, lista] of salidas) for (const s of lista) {
    const t0 = s.esperada ?? s.programada;
    const l = (llegadas.get(k) ?? []).filter((x) => !usadas.has(x) && x.aeropuerto === s.otro && x.otro === s.aeropuerto && (x.esperada ?? x.programada) - t0 > 15 * MIN && (x.esperada ?? x.programada) - t0 < 9 * HORA).sort((x, y) => (x.esperada ?? x.programada) - (y.esperada ?? y.programada))[0] ?? null;
    if (l) usadas.add(l);
    usadas.add(s);
    armar(s, l);
  }
  for (const lista of llegadas.values()) for (const l of lista) if (!usadas.has(l)) armar(null, l);
  enVuelo.sort((x, y) => x.id.localeCompare(y.id));
  return { enVuelo, sinUbicar, porSalir, demorados };
}

// ── La custodia: lo último que se leyó de cada aeropuerto, y a cuáles les toca ─────────────────────────────────────────────

export type Tablero = { aeropuerto: string; grupo: Grupo; pedido_en: string | null; proxima_en: string | null; leido_en: string | null; ok: number; detalle: string | null; renglones: string | null };
const iso = (ms: number) => new Date(ms).toISOString();

/** Aparta los aeropuertos a los que ya les toca, sin pasar de `tope` pedidos, y los lee. Dos pedidos a la vez no apartan el
 *  mismo aeropuerto: el que llega segundo ya lo encuentra apartado. Devuelve además los avisos: lo que cambió en cada uno. */
export async function refrescar(env: Env, ahoraMs: number, tope = 40, pedir?: typeof fetch): Promise<{ leidos: string[]; fallas: string[]; avisos: Aviso[]; pedidos: number }> {
  const db = env.DB_PLATAFORMA;
  const actuales = new Map((await db.prepare("SELECT aeropuerto, pedido_en, proxima_en, detalle FROM vuelos_mx_tableros").all<{ aeropuerto: string; pedido_en: string | null; proxima_en: string | null; detalle: string | null }>()).results.map((t) => [t.aeropuerto, t]));
  // Les toca a los que nunca se han leído y a los que ya pasaron su hora; y uno apartado hace más de un minuto sin terminar se suelta.
  const tocan = PUERTOS.filter((p) => p.grupo !== "aicm").map((p) => ({ p, t: actuales.get(p.icao) ?? null }))
    .filter(({ t }) => !t || !t.proxima_en || (Date.parse(t.proxima_en) <= ahoraMs && (!t.pedido_en || ahoraMs - Date.parse(t.pedido_en) >= 20_000)))
    // Primero los que se leen más seguido (un aeropuerto con vuelos saliendo no espera a uno que se lee cada diez minutos);
    // entre iguales, el que lleva más tiempo esperando.
    .sort((a, b) => GRUPOS[a.p.grupo].activo_ms - GRUPOS[b.p.grupo].activo_ms || (a.t?.proxima_en ?? "").localeCompare(b.t?.proxima_en ?? ""));
  // El tope se reparte por lo que costó cada aeropuerto la última vez: así, después de un rato sin nadie mirando, los 34 se
  // ponen al día en dos o tres lecturas y no en ocho minutos.
  const elegidos: (Puerto & { costo: number })[] = []; let cupo = tope;
  for (const { p, t } of tocan) {
    const costo = costoDe(p.grupo, t?.detalle);
    if (costo > cupo) continue;
    const r = t === null
      ? await db.prepare("INSERT OR IGNORE INTO vuelos_mx_tableros (aeropuerto, grupo, pedido_en, ok) VALUES (?, ?, ?, 0)").bind(p.icao, p.grupo, iso(ahoraMs)).run()
      : await db.prepare("UPDATE vuelos_mx_tableros SET pedido_en = ? WHERE aeropuerto = ? AND pedido_en IS ?").bind(iso(ahoraMs), p.icao, t.pedido_en).run();
    if ((r.meta?.changes ?? 0) === 1) { elegidos.push({ ...p, costo }); cupo -= costo; }
  }
  const leidos: string[] = [], fallas: string[] = [], avisos: Aviso[] = []; let total = 0, gastados = 0, apartados = 0;
  // Un aeropuerto de cada grupo a la vez: nunca dos pedidos juntos al mismo sitio.
  await Promise.all((["asur", "oma", "gap"] as const).map(async (g) => {
    for (const p of elegidos.filter((x) => x.grupo === g)) {
      // Si los anteriores costaron más de lo que se esperaba, este se suelta y le toca en la lectura siguiente: el tope manda.
      if (gastados + apartados + p.costo > tope) { await db.prepare("UPDATE vuelos_mx_tableros SET pedido_en = NULL WHERE aeropuerto = ?").bind(p.icao).run(); continue; }
      apartados += p.costo;
      const antes = await db.prepare("SELECT leido_en, renglones FROM vuelos_mx_tableros WHERE aeropuerto = ?").bind(p.icao).first<{ leido_en: string | null; renglones: string | null }>();
      try {
        const { renglones, pedidos } = await leerPuerto(p, Date.now(), pedir), visto = Date.now();
        total += pedidos; gastados += pedidos; apartados -= p.costo;
        // Solo es un aviso si la lectura anterior es reciente: entre dos lecturas de hace una hora cabe cualquier cosa.
        if (antes?.renglones && antes.leido_en && visto - Date.parse(antes.leido_en) <= 4 * MIN) avisos.push(...avisosDe(JSON.parse(antes.renglones) as Renglon[], renglones, Date.parse(antes.leido_en), visto));
        // La cuenta va desde que se apartó, no desde que terminó de leerse: así el latido siguiente lo encuentra a tiempo.
        const proxima = ahoraMs + (activo(renglones, visto) ? GRUPOS[g].activo_ms : GRUPOS[g].cada_ms) - 2_000;
        await db.prepare("UPDATE vuelos_mx_tableros SET leido_en = ?, proxima_en = ?, ok = 1, detalle = ?, renglones = ? WHERE aeropuerto = ?").bind(iso(visto), iso(proxima), `${renglones.length} vuelos en ${pedidos} pedidos`, JSON.stringify(renglones), p.icao).run();
        leidos.push(p.iata);
      } catch (e) {
        const detalle = String(e instanceof Error ? e.message : e).slice(0, 200);
        gastados += p.costo; apartados -= p.costo; // no se sabe cuántos alcanzó a hacer: se cuenta lo que se esperaba
        await db.prepare("UPDATE vuelos_mx_tableros SET ok = 0, proxima_en = ?, detalle = ? WHERE aeropuerto = ?").bind(iso(Date.now() + GRUPOS[g].cada_ms), detalle, p.icao).run();
        fallas.push(`${p.iata}: ${detalle}`);
      }
    }
  }));
  return { leidos, fallas, avisos, pedidos: total };
}

/** Todo lo que se tiene: los renglones de cada aeropuerto leído hace menos de `vigenciaMs`, más el AICM de sus últimas seis horas. */
export async function renglonesVigentes(env: Env, ahoraMs: number, vigenciaMs = 30 * MIN): Promise<{ renglones: Renglon[]; tableros: Tablero[] }> {
  const db = env.DB_PLATAFORMA;
  const tableros = (await db.prepare("SELECT aeropuerto, grupo, pedido_en, proxima_en, leido_en, ok, detalle, renglones FROM vuelos_mx_tableros").all<Tablero>()).results;
  const renglones: Renglon[] = [];
  for (const t of tableros) if (t.renglones && t.leido_en && ahoraMs - Date.parse(t.leido_en) <= vigenciaMs) renglones.push(...(JSON.parse(t.renglones) as Renglon[]));
  const aicm = (await db.prepare("SELECT programado, sentido, vuelo, aerolinea, ciudad, terminal, sala, estatus, estatus_desde, en_tablero FROM vuelos_aicm WHERE programado >= ? AND programado <= ?").bind(iso(ahoraMs - 6 * HORA), iso(ahoraMs + 3 * HORA)).all<FilaAicm>()).results;
  renglones.push(...renglonesAicm(aicm));
  return { renglones, tableros };
}

export const AVISO_ESTIMACION = "La posición de un vuelo en un mapa hecho con estos datos es una estimación: ningún tablero dice dónde va un avión. Aquí va de dónde salió, a dónde va y a qué hora lo dicen sus aeropuertos; el vuelo se dibuja entre los dos, de la hora en que despegó a la hora en que se le espera, por el camino que suelen seguir los vuelos de esa ruta (`caminos`, aprendido de vuelos de días anteriores) o, donde no se ha aprendido, por el más corto. No es su posición real.";

/** El tablero nacional como se publica: los vuelos en el aire, los aeropuertos que nombran y de cuándo es cada tablero. */
export async function estadoNacional(env: Env, ahoraMs: number) {
  const { renglones, tableros } = await renglonesVigentes(env, ahoraMs);
  const { enVuelo, sinUbicar, porSalir, demorados } = tramos(renglones, ahoraMs);
  const aeropuertos: Record<string, { iata: string | null; nombre: string; ciudad: string | null; pais: string | null; lat: number; lon: number }> = {};
  for (const t of enVuelo) for (const i of [t.origen, t.destino]) if (!aeropuertos[i]) { const a = fichaAeropuerto(i); if (a) { const { icao: _, ...resto } = a; aeropuertos[i] = resto; } }
  const porPuerto = new Map(tableros.map((t) => [t.aeropuerto, t]));
  // El camino usual de las rutas que van en el aire: cuánto se aparta de la línea recta en cada tramo.
  const caminos: Record<string, { n: number; desvio: number[] }> = {};
  for (const t of enVuelo) { const k = `${t.origen}-${t.destino}`, p = CAMINOS.rutas[k]; if (p && !caminos[k] && p.desvio.some((v) => v !== 0)) caminos[k] = { n: p.n, desvio: p.desvio }; }
  return {
    ahora: iso(ahoraMs), aviso: AVISO_ESTIMACION,
    caminos_de: { fuente: CAMINOS.fuente, dias: CAMINOS.dias, vuelos: CAMINOS.vuelos }, caminos,
    fuentes: (Object.entries(GRUPOS) as [Grupo, (typeof GRUPOS)[Grupo]][]).map(([grupo, g]) => ({ grupo, nombre: g.nombre, sitio: g.sitio, aeropuertos: PUERTOS.filter((p) => p.grupo === grupo).length })),
    totales: { en_vuelo: enVuelo.length, por_salir: porSalir, demorados_sin_hora: demorados, renglones: renglones.length, sin_ubicar: sinUbicar },
    vuelos: enVuelo, aeropuertos,
    tableros: PUERTOS.map((p) => { const t = porPuerto.get(p.icao); return { aeropuerto: p.icao, iata: p.iata, nombre: p.nombre, grupo: p.grupo, leido_en: p.grupo === "aicm" ? null : t?.leido_en ?? null, ok: p.grupo === "aicm" ? true : t?.ok === 1, detalle: p.grupo === "aicm" ? "lo custodia el observatorio cada 5 minutos (/api/v1/vuelos/aicm)" : t?.detalle ?? null }; }),
  };
}
export type EstadoNacional = Awaited<ReturnType<typeof estadoNacional>>;


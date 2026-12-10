// Focos de calor sobre México, de NASA FIRMS: las anomalías térmicas que detectan desde el espacio los instrumentos VIIRS (en
// los satélites NOAA-20 y NOAA-21, píxel de 375 m) y MODIS (en Aqua, píxel de 1 km). Segunda fuente del molde
// (src/fuentes/molde.ts) y la primera por evento.
//
// Qué es un foco. Un píxel en el que el satélite midió una temperatura anómala al pasar: un incendio, una quema agrícola, un
// quemador industrial o un volcán. No todo foco es un incendio, y la posición es el centro del píxel, no el lugar exacto del
// fuego. Así lo define la fuente y así se publica.
//
// De dónde sale. FIRMS publica, sin llave, un archivo CSV por instrumento y región con las detecciones de las últimas 24 horas.
// México viene en la región «Central America». La fuente declara (FAQ de FIRMS, leída el 6 de diciembre de 2026) que los
// satélites pasan en general dos veces al día, que las detecciones quedan disponibles a más tardar 3 horas después del paso,
// «en la medida de lo posible», y que estos archivos se actualizan cada 60 minutos. El archivo de Suomi NPP sigue en el
// servidor pero está vacío desde el 12 de noviembre de 2026 y la página de descargas ya no lo lista: no se lee.
//
// Escalón 2 de la jerarquía de fuentes: la NASA procesa las observaciones y publica las detecciones; es quien produce el dato.
//
// Cómo se lee. Cada 5 minutos se pregunta por la versión de los tres archivos (un pedido de cabeceras a cada uno) y solo se
// baja el que cambió: el servidor no atiende pedidos condicionales, así que la pregunta por cabeceras es la forma de no bajar
// 300 KB cada vez. Preguntar también es un refresco (PROTOCOLO.md §2). De cada archivo que cambió se guardan los focos que
// caen en alguna de las 32 entidades, cada uno con su entidad y su municipio (src/focos/territorio.ts); los demás, otros países
// y el mar, se cuentan y no se guardan.
//
// La latencia se mide, no se supone. Cada foco nuevo queda con el instante en que el observatorio lo vio, y la diferencia con
// el paso del satélite es la latencia de entrega que se reporta al pulso. La primera vez que se lee un archivo no hay con qué
// compararlo: esos focos entran sin latencia.
import type { Env } from "../index";
import type { Contexto, Fuente, Lectura } from "../fuentes/molde";
import { fila, filas } from "../lib/db";
import { territorio, type Asignada, type Territorio } from "./territorio";

export const FIRMS_BASE = "https://firms.modaps.eosdis.nasa.gov/data/active_fire/";
export type Archivo = { archivo: string; plataforma: string; instrumento: "VIIRS" | "MODIS"; resolucion_m: number; satelites: string[]; brillo: string; ruta: string };
/** Los tres archivos que se leen. `satelites` es lo que el archivo puede traer en su columna `satellite`. */
export const ARCHIVOS: Archivo[] = [
  { archivo: "viirs-noaa20", plataforma: "NOAA-20", instrumento: "VIIRS", resolucion_m: 375, satelites: ["N20"], brillo: "bright_ti4", ruta: "noaa-20-viirs-c2/csv/J1_VIIRS_C2_Central_America_24h.csv" },
  { archivo: "viirs-noaa21", plataforma: "NOAA-21", instrumento: "VIIRS", resolucion_m: 375, satelites: ["N21"], brillo: "bright_ti4", ruta: "noaa-21-viirs-c2/csv/J2_VIIRS_C2_Central_America_24h.csv" },
  // Terra dejó de observar el 1 de diciembre de 2026 (aviso de NASA Earthdata); si el archivo trajera una fila suya, se entiende.
  { archivo: "modis", plataforma: "Aqua", instrumento: "MODIS", resolucion_m: 1000, satelites: ["A", "T"], brillo: "brightness", ruta: "modis-c6.1/csv/MODIS_C6_1_Central_America_24h.csv" },
];
export const ATRIBUCION = "Focos de calor: NASA FIRMS (LANCE, parte de ESDIS de la NASA), https://earthdata.nasa.gov/firms";
export const AVISO = "Un foco de calor es una anomalía térmica que un satélite detectó en un píxel: puede ser un incendio, una quema agrícola, un quemador industrial o un volcán. La posición es el centro del píxel (375 m en VIIRS, 1 km en MODIS), no el lugar exacto del fuego. La fuente entrega los datos «tal cual».";
const CABECERAS = { "user-agent": "observatorio datosmexico.org (focos de calor; pregunta cada 5 min)" };
// Los archivos terminan en .csv, y la red de Cloudflare guarda copia de esa extensión hasta dos horas cuando el servidor no
// dice otra cosa: sin esto, el Worker puede recibir una versión vieja del archivo en vez de la que la fuente publica ahora.
// Así pasó el primer día en producción (6 de diciembre de 2026, 21:00 UTC). `no-store` pide siempre a la fuente.
const SIN_COPIA = { cache: "no-store" } as const;
const FUTURO_TOLERADO_MS = 10 * 60_000;      // un paso fechado más de diez minutos adelante del observatorio no se entiende
const PASADO_TOLERADO_MS = 10 * 86_400_000;  // un archivo de «24 horas» no trae pasos de hace más de diez días
const FILAS_POR_SENTENCIA = 400;
const RELLENO_POR_LECTURA = 1_000;           // focos guardados sin municipio que se completan en cada lectura

export type Foco = { satelite: string; adquirido_en: string; lat: number; lon: number; entidad: string; borde: boolean; municipio: string | null; municipio_borde: boolean; confianza: string | null; frp_mw: number | null; brillo_k: number | null; barrido_km: number | null; trayecto_km: number | null; dia_noche: string | null; version: string | null };
export type Interpretado = { filas: number; focos: Foco[]; fuera: number; ilegibles: number; adquirido_min: string | null; adquirido_max: string | null };

const numero = (v: string | undefined): number | null => { if (v === undefined || v.trim() === "") return null; const n = Number(v); return Number.isFinite(n) ? n : null; };
const texto = (v: string | undefined): string | null => (v !== undefined && v.trim() ? v.trim() : null);

/** Lee un archivo CSV de la fuente y se queda con los focos que caen en alguna entidad. Lanza si el archivo no es el esperado:
 *  un archivo que no se entiende no es un refresco. */
export function interpretar(csv: string, archivo: Archivo, ahoraMs: number, entidadDe: (lon: number, lat: number) => Asignada | null): Interpretado {
  const lineas = csv.split(/\r?\n/).filter((l) => l.trim() !== "");
  if (lineas.length === 0) throw new Error(`FIRMS: el archivo ${archivo.archivo} llegó vacío, sin encabezado`);
  const cols = lineas[0].split(",").map((c) => c.trim().toLowerCase());
  const col = (n: string) => cols.indexOf(n);
  const iLat = col("latitude"), iLon = col("longitude"), iFecha = col("acq_date"), iHora = col("acq_time"), iSat = col("satellite");
  if ([iLat, iLon, iFecha, iHora, iSat].some((i) => i < 0)) throw new Error(`FIRMS: el archivo ${archivo.archivo} no trae las columnas esperadas`);
  const iConf = col("confidence"), iFrp = col("frp"), iBrillo = col(archivo.brillo), iBarrido = col("scan"), iTray = col("track"), iDia = col("daynight"), iVer = col("version");
  const focos = new Map<string, Foco>(); let fuera = 0, ilegibles = 0, min: string | null = null, max: string | null = null;
  for (const linea of lineas.slice(1)) {
    const c = linea.split(",");
    const lat = numero(c[iLat]), lon = numero(c[iLon]), sat = texto(c[iSat]), fecha = texto(c[iFecha]), hora = texto(c[iHora])?.padStart(4, "0");
    if (lat === null || lon === null || Math.abs(lat) > 90 || Math.abs(lon) > 180 || !sat || !archivo.satelites.includes(sat) || !fecha || !/^\d{4}-\d{2}-\d{2}$/.test(fecha) || !hora || !/^([01]\d|2[0-3])[0-5]\d$/.test(hora)) { ilegibles++; continue; }
    const t = Date.parse(`${fecha}T${hora.slice(0, 2)}:${hora.slice(2)}:00Z`);
    if (!Number.isFinite(t) || t > ahoraMs + FUTURO_TOLERADO_MS || t < ahoraMs - PASADO_TOLERADO_MS) { ilegibles++; continue; }
    const adquirido = new Date(t).toISOString();
    if (min === null || adquirido < min) min = adquirido;
    if (max === null || adquirido > max) max = adquirido;
    const e = entidadDe(lon, lat);
    if (!e) { fuera++; continue; }
    focos.set(`${sat}|${adquirido}|${lat}|${lon}`, {
      satelite: sat, adquirido_en: adquirido, lat, lon, entidad: e.clave, borde: e.borde, municipio: null, municipio_borde: false, confianza: iConf >= 0 ? texto(c[iConf]) : null, frp_mw: iFrp >= 0 ? numero(c[iFrp]) : null, brillo_k: iBrillo >= 0 ? numero(c[iBrillo]) : null,
      barrido_km: iBarrido >= 0 ? numero(c[iBarrido]) : null, trayecto_km: iTray >= 0 ? numero(c[iTray]) : null, dia_noche: iDia >= 0 ? texto(c[iDia]) : null, version: iVer >= 0 ? texto(c[iVer]) : null,
    });
  }
  const filasArchivo = lineas.length - 1;
  if (filasArchivo > 0 && ilegibles === filasArchivo) throw new Error(`FIRMS: no se entendió ninguna de las ${filasArchivo} filas del archivo ${archivo.archivo}`);
  return { filas: filasArchivo, focos: [...focos.values()], fuera, ilegibles, adquirido_min: min, adquirido_max: max };
}

/** Le pone a cada foco su municipio (clave geoestadística de cinco dígitos), buscándolo entre los de su entidad. */
export async function ponerMunicipios(focos: Foco[], T: Pick<Territorio, "municipiosDe">): Promise<void> {
  for (const f of focos) {
    const h = (await T.municipiosDe(f.entidad))(f.lon, f.lat);
    f.municipio = h?.clave ?? null; f.municipio_borde = h?.borde ?? false;
  }
}

/** Los focos que se guardaron antes de que existiera el cruce con municipios lo reciben aquí, hasta mil por lectura. */
async function rellenarMunicipios(db: D1Database): Promise<number> {
  const sin = await filas<{ id: number; lat: number; lon: number; entidad: string }>(db, "SELECT rowid AS id, lat, lon, entidad FROM focos_calor WHERE municipio IS NULL LIMIT ?", [RELLENO_POR_LECTURA]);
  if (sin.length === 0) return 0;
  const T = await territorio(), puestos: [number, string, number][] = [];
  for (const f of sin) { const h = (await T.municipiosDe(f.entidad))(f.lon, f.lat); if (h) puestos.push([f.id, h.clave, h.borde ? 1 : 0]); }
  if (puestos.length) await db.prepare("UPDATE focos_calor SET municipio = json_extract(j.value, '$[1]'), municipio_borde = json_extract(j.value, '$[2]') FROM json_each(?) AS j WHERE focos_calor.rowid = json_extract(j.value, '$[0]')").bind(JSON.stringify(puestos)).run();
  return puestos.length;
}

/** La versión de un archivo según sus cabeceras: su etiqueta y, si no la trae, su fecha de modificación. */
function versionDe(r: Response): { version: string; modificado: string | null } | null {
  const etiqueta = r.headers.get("etag"), fecha = r.headers.get("last-modified");
  const t = fecha ? Date.parse(fecha) : NaN;
  const version = etiqueta ?? fecha;
  return version ? { version, modificado: Number.isFinite(t) ? new Date(t).toISOString() : null } : null;
}

const duracion = (s: number) => (s >= 3600 ? `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min` : `${Math.round(s / 60)} min`);

/** Una lectura: pregunta por la versión de los tres archivos, baja los que cambiaron y guarda los focos que no tenía. */
export async function leerFocos(env: Env, instante: Date, ctx: Contexto): Promise<Lectura> {
  const db = env.DB_PLATAFORMA, visto = instante.toISOString();
  const previos = new Map((await filas<{ archivo: string; version: string; modificado: string | null; en_mexico: number }>(db, "SELECT archivo, version, modificado, en_mexico FROM focos_archivos")).map((r) => [r.archivo, r]));
  const versiones = await Promise.all(ARCHIVOS.map(async (a) => {
    const r = await ctx.fetch(FIRMS_BASE + a.ruta, { method: "HEAD", signal: ctx.signal, headers: CABECERAS, ...SIN_COPIA });
    if (!r.ok) throw new Error(`FIRMS respondió ${r.status} al preguntar por ${a.archivo}`);
    const v = versionDe(r);
    if (!v) throw new Error(`FIRMS: ${a.archivo} no trae etiqueta ni fecha de modificación`);
    return v;
  }));
  // No se retrocede: una versión distinta con fecha anterior a la que ya se tiene es una copia atrasada, no un cambio.
  const atrasada = (a: Archivo, v: { version: string; modificado: string | null }) => { const p = previos.get(a.archivo); return !!p && p.version !== v.version && v.modificado !== null && p.modificado !== null && v.modificado < p.modificado; };
  const atrasados = ARCHIVOS.filter((a, i) => atrasada(a, versiones[i]));
  const cambiados = ARCHIVOS.filter((a, i) => previos.get(a.archivo)?.version !== versiones[i].version && !atrasados.includes(a));
  const enMexico = (extra: Map<string, number> = new Map()) => ARCHIVOS.reduce((n, a) => n + (extra.get(a.archivo) ?? previos.get(a.archivo)?.en_mexico ?? 0), 0);
  // La fuente vuelve a publicar cada hora aunque el contenido sea el mismo: la etiqueta no cambia y la fecha sí. Se anota la fecha.
  const republicados = ARCHIVOS.map((a, i) => ({ a, v: versiones[i] })).filter(({ a, v }) => previos.get(a.archivo)?.version === v.version && v.modificado !== null && previos.get(a.archivo)?.modificado !== v.modificado);
  const anotarFechas = republicados.map(({ a, v }) => db.prepare("UPDATE focos_archivos SET modificado = ? WHERE archivo = ?").bind(v.modificado, a.archivo));
  const rellenados = await rellenarMunicipios(db);
  const relleno = `${atrasados.length ? `; llegó una versión anterior de ${atrasados.map((a) => a.archivo).join(", ")} y no se retrocede` : ""}${rellenados ? `; ${rellenados} focos de antes recibieron su municipio` : ""}`;
  if (cambiados.length === 0) {
    if (anotarFechas.length) await db.batch(anotarFechas);
    return { items: enMexico(), nuevos: 0, detalle: `sin cambios en los ${ARCHIVOS.length} archivos${republicados.length ? `; la fuente volvió a publicar ${republicados.map((r) => r.a.archivo).join(", ")} con el mismo contenido` : ""}${relleno}` };
  }

  const T = await territorio(), { entidadDe } = T;
  const bajados = await Promise.all(cambiados.map(async (a) => {
    const r = await ctx.fetch(FIRMS_BASE + a.ruta, { signal: ctx.signal, headers: CABECERAS, ...SIN_COPIA });
    if (!r.ok) throw new Error(`FIRMS respondió ${r.status} al bajar ${a.archivo}`);
    const v = versionDe(r);
    if (!v) throw new Error(`FIRMS: ${a.archivo} llegó sin etiqueta ni fecha de modificación`);
    if (atrasada(a, v)) throw new Error(`FIRMS: al bajar ${a.archivo} llegó una versión anterior a la que ya se tiene`);
    return { a, v, inicial: !previos.has(a.archivo), i: interpretar(await r.text(), a, instante.getTime(), entidadDe) };
  }));
  for (const b of bajados) await ponerMunicipios(b.i.focos, T);

  // Todo o nada: los focos de los archivos que cambiaron y su nueva versión se guardan en una sola transacción.
  const sentencias: D1PreparedStatement[] = [...anotarFechas];
  for (const { a, v, inicial, i } of bajados) {
    const filasJson = i.focos.map((f) => [f.satelite, f.adquirido_en, f.lat, f.lon, f.entidad, f.borde ? 1 : 0, f.confianza, f.frp_mw, f.brillo_k, f.barrido_km, f.trayecto_km, f.dia_noche, f.version,
      inicial ? null : Math.max(0, Math.round((instante.getTime() - Date.parse(f.adquirido_en)) / 1000)), f.municipio, f.municipio_borde ? 1 : 0]);
    for (let k = 0; k < filasJson.length; k += FILAS_POR_SENTENCIA) {
      sentencias.push(db.prepare("INSERT OR IGNORE INTO focos_calor (satelite, adquirido_en, lat, lon, entidad, borde, confianza, frp_mw, brillo_k, barrido_km, trayecto_km, dia_noche, version, visto_en, latencia_s, municipio, municipio_borde) SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]'), json_extract(value, '$[3]'), json_extract(value, '$[4]'), json_extract(value, '$[5]'), json_extract(value, '$[6]'), json_extract(value, '$[7]'), json_extract(value, '$[8]'), json_extract(value, '$[9]'), json_extract(value, '$[10]'), json_extract(value, '$[11]'), json_extract(value, '$[12]'), ?, json_extract(value, '$[13]'), json_extract(value, '$[14]'), json_extract(value, '$[15]') FROM json_each(?)")
        .bind(visto, JSON.stringify(filasJson.slice(k, k + FILAS_POR_SENTENCIA))));
    }
    sentencias.push(db.prepare("INSERT OR REPLACE INTO focos_archivos (archivo, version, modificado, leido_en, filas, en_mexico, fuera, ilegibles, adquirido_min, adquirido_max) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .bind(a.archivo, v.version, v.modificado, visto, i.filas, i.focos.length, i.fuera, i.ilegibles, i.adquirido_min, i.adquirido_max));
  }
  await db.batch(sentencias);

  // Lo nuevo es lo que quedó con el sello de esta lectura: lo que ya estaba en custodia conserva el suyo.
  const n = await fila<{ nuevos: number; medidos: number | null; peor: number | null }>(db, "SELECT COUNT(*) AS nuevos, SUM(latencia_s IS NOT NULL) AS medidos, MAX(latencia_s) AS peor FROM focos_calor WHERE visto_en = ?", [visto]);
  const nuevos = n?.nuevos ?? 0, medidos = n?.medidos ?? 0, peor = n?.peor ?? null;
  const items = enMexico(new Map(bajados.map((b) => [b.a.archivo, b.i.focos.length])));
  const ilegibles = bajados.reduce((s, b) => s + b.i.ilegibles, 0);
  return {
    items, nuevos,
    ...(medidos > 0 && peor !== null ? { evento: { n: medidos, latencia_max_ms: peor * 1000 } } : {}),
    detalle: `cambiaron ${bajados.map((b) => b.a.archivo).join(", ")}; ${items} focos en México en los archivos, ${nuevos} nuevos${medidos > 0 && peor !== null ? `, latencia máxima ${duracion(peor)}` : nuevos > 0 ? ", carga inicial sin latencia" : ""}${ilegibles ? `, ${ilegibles} filas ilegibles` : ""}${relleno}`,
  };
}

export const FOCOS: Fuente = {
  ficha: {
    dato: "focos-calor",
    nombre: "Focos de calor detectados por satélite en México (NASA FIRMS)",
    fuente: "NASA FIRMS (Fire Information for Resource Management System): detecciones de VIIRS en NOAA-20 y NOAA-21 y de MODIS en Aqua",
    fuente_url: "https://firms.modaps.eosdis.nasa.gov/active_fire/",
    escalon: 2,
    escalon_motivo: "La NASA procesa las observaciones de los instrumentos y publica las detecciones en FIRMS: es quien produce el dato. El escalón 1 sería recibir la señal de los satélites con una antena del observatorio, que todavía no existe. En México la CONABIO tiene un sistema de alerta de incendios (incendios.conabio.gob.mx, que respondía el 6 de diciembre de 2026); no se ha evaluado como fuente.",
    licencia: "La NASA promueve el intercambio pleno y abierto de sus datos y pide citarlos como «NASA FIRMS». Se entregan «tal cual»: quien los usa asume la responsabilidad (aviso de LANCE).",
    licencia_url: "https://www.earthdata.nasa.gov/data/tools/firms/faq",
    atribucion: ATRIBUCION,
    fuente_tipo: "evento",
    reloj_fuente_ms: null,
    // Lo que declara la fuente: las detecciones quedan disponibles a más tardar 3 horas después del paso del satélite, «en la
    // medida de lo posible», y estos archivos se actualizan cada 60 minutos. Sumadas, 4 horas. Es la cota mientras no haya
    // eventos en la ventana; cuando los hay, el pulso usa la latencia medida y corrige al alza si la realidad la supera.
    latencia_fuente_ms: 4 * 3_600_000,
    // Los archivos cambian cada hora: con una pregunta cada 5 minutos, lo nuevo se ve a lo más 5 minutos después de publicado.
    cadencia_ms: 300_000,
    cupo_diario: null,
    declara_minuto: 27,
    ruta_comprobacion: "/api/v1/fuentes/focos-calor/comprobacion",
    ruta_toma: "/api/v1/focos/ahora",
  },
  lector: leerFocos,
};

// ECOBICI: cuántas bicicletas y cuántos anclajes libres hay en cada cicloestación de la Ciudad de México. Tercera fuente del
// molde (src/fuentes/molde.ts) y la primera que publica su propio reloj.
//
// De dónde sale. ECOBICI ofrece en su página de datos abiertos (https://ecobici.cdmx.gob.mx/datos-abiertos/) el estado del
// sistema «en tiempo real» con el estándar GBFS, sin llave. Cada respuesta dice cuándo se actualizó (`last_updated`) y cada
// cuánto vuelve a publicarse (`ttl`, 10 segundos). Medido el 7 de diciembre de 2026 (UTC), siete lecturas: se republicó cada
// 11 segundos, con un hueco de 22. El archivo se sirve desde los servidores del operador (gbfs.mex.lyftbikes.com).
//
// Escalón 2 de la jerarquía de fuentes: lo publica el propio sistema, que es quien cuenta sus bicicletas.
//
// Cómo se lee. Cada 20 segundos se baja el estado de todas las estaciones (unos 170 KB) y se compara con el que ya se tenía:
// solo se guarda la estación cuyo estado cambió. Una respuesta cuya actualización tiene más de un minuto no es un refresco: el
// observatorio no reporta como dato por minuto lo que la fuente dejó de mover. La ficha de las estaciones (nombre, posición,
// capacidad) se lee una vez al día y cuando aparece una estación que no se conocía; cada una queda con su alcaldía
// (src/focos/territorio.ts).
//
// Cuando el sistema cierra. Las cicloestaciones prestan bicicletas de 05:00 a 00:30 (horario oficial). Al cerrar, la fuente
// marca casi todas las estaciones sin renta, pone en cero las bicicletas disponibles y pasa todas las ancladas a «no
// disponibles» (`num_bikes_disabled`); siguen recibiendo devoluciones. Visto la primera noche en producción: cerró a las
// 00:30:15 y abrió a las 05:00:15 del 7 de diciembre de 2026. Por eso ese campo no son «bicicletas descompuestas», y por eso
// cada respuesta dice si el sistema está abierto: lo decide lo que reporta la fuente, no el reloj. El observatorio sigue
// leyendo toda la noche; la clase del dato es del reloj del refresco, no del servicio de bicicletas.
//
// Lo que no da la fuente. Historia: el estándar entrega solo el estado del momento. La serie de cambios por estación existe
// porque el observatorio la guarda.
import type { Env } from "../index";
import type { Contexto, Fuente, Lectura } from "../fuentes/molde";
import { filas } from "../lib/db";
import { territorio } from "../focos/territorio";

export const GBFS_BASE = "https://gbfs.mex.lyftbikes.com/gbfs/es/";
export const URL_ESTADO = `${GBFS_BASE}station_status.json`;
export const URL_ESTACIONES = `${GBFS_BASE}station_information.json`;
export const HORARIO = "Las cicloestaciones prestan bicicletas de 05:00 a 00:30, los 365 días del año";
export const HORARIO_URL = "https://ecobici.cdmx.gob.mx/horario-y-ubicaciones/";
/** El sistema está abierto si al menos la mitad de sus estaciones está rentando. De día rentan casi todas (641 a 675 de 677
 *  en lo visto) y de noche casi ninguna (2 a 14): no hay términos medios que confundan. */
export const sistemaAbierto = (rentando: number, estaciones: number) => estaciones > 0 && rentando * 2 >= estaciones;
export const ATRIBUCION = "Datos de ECOBICI, sistema de bicicletas públicas de la Ciudad de México (https://ecobici.cdmx.gob.mx/datos-abiertos/)";
const CABECERAS = { accept: "application/json", "user-agent": "observatorio datosmexico.org (ecobici; un pedido cada 20 s)" };
// Se pide siempre a la fuente: el `fetch` de un Worker pasa por la caché de la zona (ver src/focos/fuente.ts).
const SIN_COPIA = { cache: "no-store" } as const;
const VIGENCIA_MS = 60_000;           // lo que la fuente entrega con más de un minuto de antigüedad no es un refresco
const RELOJ_TOLERANCIA_MS = 60_000;   // una actualización fechada más de un minuto adelante del observatorio no se entiende
const FICHA_CADA_MS = 86_400_000;     // la ficha de las estaciones se vuelve a leer una vez al día
const FILAS_POR_SENTENCIA = 400;

export type Estado = { estacion: string; bicis: number; descompuestas: number; anclajes: number; anclajes_descompuestos: number; renta: boolean; recibe: boolean; instalada: boolean; reportado_en: string | null };
export type Interpretado = { actualizado_en: string; edad_s: number; ttl_s: number | null; estaciones: Estado[]; ilegibles: number };
export type Ficha = { estacion: string; clave: string | null; nombre: string | null; lat: number | null; lon: number | null; capacidad: number | null };

const entero = (v: unknown): number | null => (typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : null);
const numero = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const texto = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim().replace(/\s+/g, " ") : typeof v === "number" ? String(v) : null);
const si = (v: unknown): boolean => v === 1 || v === true;
const segundo = (unix: number) => new Date(unix * 1000).toISOString();

/** Lee el estado de las estaciones que entrega la fuente. Lanza si la respuesta no es la esperada o si su actualización tiene
 *  más de un minuto: una lectura que no se entiende, o que trae lo de hace rato, no es un refresco. */
export function interpretar(cuerpo: unknown, ahoraMs: number): Interpretado {
  const c = cuerpo as { last_updated?: unknown; ttl?: unknown; data?: { stations?: unknown } } | null;
  if (!c || typeof c !== "object" || !Array.isArray(c.data?.stations)) throw new Error("ECOBICI: respuesta sin lista de estaciones");
  const actualizado = entero(c.last_updated);
  if (actualizado === null || actualizado === 0) throw new Error("ECOBICI: respuesta sin instante de actualización");
  const edadMs = ahoraMs - actualizado * 1000;
  if (edadMs < -RELOJ_TOLERANCIA_MS) throw new Error(`ECOBICI: su reloj va ${Math.round(-edadMs / 1000)} s adelante del observatorio`);
  if (edadMs > VIGENCIA_MS) throw new Error(`ECOBICI: la fuente lleva ${Math.round(edadMs / 1000)} s sin actualizarse`);
  const estaciones = new Map<string, Estado>(); let ilegibles = 0;
  for (const s of c.data!.stations as Record<string, unknown>[]) {
    const estacion = texto(s?.station_id), bicis = entero(s?.num_bikes_available), anclajes = entero(s?.num_docks_available);
    if (!estacion || bicis === null || anclajes === null) { ilegibles++; continue; }
    const reportado = entero(s.last_reported);
    estaciones.set(estacion, {
      estacion, bicis, descompuestas: entero(s.num_bikes_disabled) ?? 0, anclajes, anclajes_descompuestos: entero(s.num_docks_disabled) ?? 0,
      renta: si(s.is_renting), recibe: si(s.is_returning), instalada: si(s.is_installed), reportado_en: reportado ? segundo(reportado) : null,
    });
  }
  return { actualizado_en: segundo(actualizado), edad_s: Math.max(0, Math.round(edadMs / 1000)), ttl_s: entero(c.ttl), estaciones: [...estaciones.values()], ilegibles };
}

/** Lee la ficha de las estaciones (nombre, posición y capacidad). */
export function interpretarFichas(cuerpo: unknown): Ficha[] {
  const c = cuerpo as { data?: { stations?: unknown } } | null;
  if (!c || typeof c !== "object" || !Array.isArray(c.data?.stations)) throw new Error("ECOBICI: ficha de estaciones sin lista");
  const out = new Map<string, Ficha>();
  for (const s of c.data!.stations as Record<string, unknown>[]) {
    const estacion = texto(s?.station_id);
    if (!estacion) continue;
    const lat = numero(s.lat), lon = numero(s.lon), enRango = lat !== null && lon !== null && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
    out.set(estacion, { estacion, clave: texto(s.short_name), nombre: texto(s.name), lat: enRango ? lat : null, lon: enRango ? lon : null, capacidad: entero(s.capacity) });
  }
  return [...out.values()];
}

const firma = (e: { bicis: number; descompuestas: number; anclajes: number; anclajes_descompuestos: number; renta: boolean | number; recibe: boolean | number; instalada: boolean | number }) =>
  `${e.bicis},${e.descompuestas},${e.anclajes},${e.anclajes_descompuestos},${+e.renta}${+e.recibe}${+e.instalada}`;
type FilaEstado = { estacion: string; bicis: number; descompuestas: number; anclajes: number; anclajes_descompuestos: number; renta: number; recibe: number; instalada: number; en_fuente: number; reportado_en: string | null };

/** Baja la ficha de las estaciones y la guarda, cada una con su alcaldía. Las que la fuente todavía no describe quedan anotadas
 *  sin nombre, para no volver a preguntar por ellas en cada lectura. Devuelve cuántas fichas guardó. */
export async function leerFichas(env: Env, instante: Date, ctx: Contexto, sinFicha: string[]): Promise<number> {
  const r = await ctx.fetch(URL_ESTACIONES, { signal: ctx.signal, headers: CABECERAS, ...SIN_COPIA });
  if (!r.ok) throw new Error(`ECOBICI respondió ${r.status} al pedir la ficha de las estaciones`);
  const fichas = interpretarFichas(await r.json());
  const T = await territorio(), leido = instante.toISOString();
  const filasJson: unknown[][] = [];
  for (const f of fichas) {
    let alcaldia: string | null = null, borde = 0;
    if (f.lat !== null && f.lon !== null) {
      const entidad = T.entidadDe(f.lon, f.lat);
      const hallada = entidad ? (await T.municipiosDe(entidad.clave))(f.lon, f.lat) : null;
      if (hallada) { alcaldia = hallada.clave; borde = hallada.borde || entidad!.borde ? 1 : 0; }
    }
    filasJson.push([f.estacion, f.clave, f.nombre, f.lat, f.lon, f.capacidad, alcaldia, borde]);
  }
  const db = env.DB_PLATAFORMA, sentencias: D1PreparedStatement[] = [];
  for (let k = 0; k < filasJson.length; k += FILAS_POR_SENTENCIA) {
    sentencias.push(db.prepare("INSERT INTO ecobici_estaciones (estacion, clave, nombre, lat, lon, capacidad, alcaldia, alcaldia_borde, vista_en, actualizada_en) SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]'), json_extract(value, '$[3]'), json_extract(value, '$[4]'), json_extract(value, '$[5]'), json_extract(value, '$[6]'), json_extract(value, '$[7]'), ?, ? FROM json_each(?) WHERE true ON CONFLICT (estacion) DO UPDATE SET clave = excluded.clave, nombre = excluded.nombre, lat = excluded.lat, lon = excluded.lon, capacidad = excluded.capacidad, alcaldia = excluded.alcaldia, alcaldia_borde = excluded.alcaldia_borde, actualizada_en = excluded.actualizada_en")
      .bind(leido, leido, JSON.stringify(filasJson.slice(k, k + FILAS_POR_SENTENCIA))));
  }
  const descritas = new Set(fichas.map((f) => f.estacion)), huerfanas = sinFicha.filter((e) => !descritas.has(e));
  if (huerfanas.length) sentencias.push(db.prepare("INSERT OR IGNORE INTO ecobici_estaciones (estacion, vista_en, actualizada_en) SELECT value, ?, ? FROM json_each(?)").bind(leido, leido, JSON.stringify(huerfanas)));
  if (sentencias.length) await db.batch(sentencias);
  return fichas.length;
}

/** Una lectura: baja el estado de todas las estaciones, guarda las que cambiaron y el resumen de la lectura. */
export async function leerEcobici(env: Env, instante: Date, ctx: Contexto): Promise<Lectura> {
  const r = await ctx.fetch(URL_ESTADO, { signal: ctx.signal, headers: CABECERAS, ...SIN_COPIA });
  if (!r.ok) throw new Error(`ECOBICI respondió ${r.status}`);
  const leido = instante.toISOString();
  const i = interpretar(await r.json(), instante.getTime());
  const db = env.DB_PLATAFORMA;
  const previos = new Map((await filas<FilaEstado>(db, "SELECT estacion, bicis, descompuestas, anclajes, anclajes_descompuestos, renta, recibe, instalada, en_fuente, reportado_en FROM ecobici_estado")).map((p) => [p.estacion, p]));
  const enFuente = [...previos.values()].filter((p) => p.en_fuente === 1).length;
  // Una respuesta con menos de la mitad de las estaciones que se conocen es una falla de la fuente, no la baja de cientos de ellas.
  if (enFuente >= 20 && i.estaciones.length < enFuente / 2) throw new Error(`ECOBICI: la respuesta trae ${i.estaciones.length} estaciones y se conocían ${enFuente}`);

  // [estacion, reportado, bicis, descompuestas, anclajes, anclajes descompuestos, renta, recibe, instalada, en la fuente, inicial]
  const cambios: unknown[][] = [];
  const vistas = new Set<string>();
  for (const e of i.estaciones) {
    vistas.add(e.estacion);
    const p = previos.get(e.estacion);
    if (p && p.en_fuente === 1 && firma(p) === firma(e)) continue;
    cambios.push([e.estacion, e.reportado_en, e.bicis, e.descompuestas, e.anclajes, e.anclajes_descompuestos, e.renta ? 1 : 0, e.recibe ? 1 : 0, e.instalada ? 1 : 0, 1, p ? 0 : 1]);
  }
  // La estación que dejó de venir en la fuente queda anotada como ausente, con sus últimos números.
  for (const p of previos.values()) if (p.en_fuente === 1 && !vistas.has(p.estacion)) cambios.push([p.estacion, p.reportado_en, p.bicis, p.descompuestas, p.anclajes, p.anclajes_descompuestos, p.renta, p.recibe, p.instalada, 0, 0]);
  const observados = cambios.filter((c) => c[10] === 0).length, iniciales = cambios.length - observados;

  const suma = (f: (e: Estado) => number) => i.estaciones.reduce((n, e) => n + f(e), 0);
  const total = { bicis: suma((e) => e.bicis), descompuestas: suma((e) => e.descompuestas), anclajes: suma((e) => e.anclajes), anclajes_descompuestos: suma((e) => e.anclajes_descompuestos), en_servicio: suma((e) => (e.renta ? 1 : 0)) };
  // Todo o nada: los cambios, el estado vigente y el resumen de la lectura se guardan en una sola transacción.
  const sentencias: D1PreparedStatement[] = [];
  const COLUMNAS = "json_extract(value, '$[0]'), ?, json_extract(value, '$[1]'), json_extract(value, '$[2]'), json_extract(value, '$[3]'), json_extract(value, '$[4]'), json_extract(value, '$[5]'), json_extract(value, '$[6]'), json_extract(value, '$[7]'), json_extract(value, '$[8]'), json_extract(value, '$[9]')";
  for (let k = 0; k < cambios.length; k += FILAS_POR_SENTENCIA) {
    const lote = JSON.stringify(cambios.slice(k, k + FILAS_POR_SENTENCIA));
    sentencias.push(db.prepare(`INSERT OR IGNORE INTO ecobici_cambios (estacion, visto_en, reportado_en, bicis, descompuestas, anclajes, anclajes_descompuestos, renta, recibe, instalada, en_fuente, inicial) SELECT ${COLUMNAS}, json_extract(value, '$[10]') FROM json_each(?)`).bind(leido, lote));
    sentencias.push(db.prepare(`INSERT OR REPLACE INTO ecobici_estado (estacion, cambio_en, reportado_en, bicis, descompuestas, anclajes, anclajes_descompuestos, renta, recibe, instalada, en_fuente) SELECT ${COLUMNAS} FROM json_each(?)`).bind(leido, lote));
  }
  sentencias.push(db.prepare("INSERT OR REPLACE INTO ecobici_lecturas (leido_en, actualizado_en, edad_s, ttl_s, estaciones, en_servicio, bicis, descompuestas, anclajes, anclajes_descompuestos, cambios, ilegibles) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(leido, i.actualizado_en, i.edad_s, i.ttl_s, i.estaciones.length, total.en_servicio, total.bicis, total.descompuestas, total.anclajes, total.anclajes_descompuestos, observados, i.ilegibles));
  await db.batch(sentencias);

  // La ficha de las estaciones: una vez al día, o en cuanto aparece una estación sin ficha. Se intenta solo en la primera
  // lectura de cada minuto, y si falla no tumba la lectura del estado, que ya quedó guardada.
  let nota = "";
  if (instante.getUTCSeconds() < 20) {
    const fichas = await filas<{ estacion: string; actualizada_en: string | null }>(db, "SELECT estacion, actualizada_en FROM ecobici_estaciones");
    const conocidas = new Set(fichas.map((f) => f.estacion)), sinFicha = i.estaciones.map((e) => e.estacion).filter((e) => !conocidas.has(e));
    const ultima = fichas.reduce<string | null>((m, f) => (f.actualizada_en && (!m || f.actualizada_en > m) ? f.actualizada_en : m), null);
    if (sinFicha.length || !ultima || instante.getTime() - Date.parse(ultima) >= FICHA_CADA_MS) {
      try { nota = `; se leyó la ficha de ${await leerFichas(env, instante, ctx, sinFicha)} estaciones`; }
      catch (e) { nota = `; no se pudo leer la ficha de las estaciones: ${String(e instanceof Error ? e.message : e).slice(0, 80)}`; }
    }
  }
  // Con el sistema cerrado la fuente dice «cero disponibles»: lo que hay son las bicicletas ancladas.
  const cuenta = sistemaAbierto(total.en_servicio, i.estaciones.length) ? `${total.bicis} bicicletas disponibles` : `sistema cerrado (rentan ${total.en_servicio}), ${total.bicis + total.descompuestas} bicicletas ancladas`;
  return {
    items: i.estaciones.length, nuevos: cambios.length,
    detalle: `${i.estaciones.length} estaciones, ${cuenta}, ${iniciales ? `${iniciales} conocidas en esta lectura, ` : ""}${observados} con cambio; la fuente se actualizó ${i.edad_s} s antes${i.ilegibles ? `, ${i.ilegibles} ilegibles` : ""}${nota}`,
  };
}

export const ECOBICI: Fuente = {
  ficha: {
    dato: "ecobici-estaciones",
    nombre: "Bicicletas y anclajes disponibles en cada cicloestación de ECOBICI (Ciudad de México)",
    fuente: "ECOBICI, sistema de bicicletas públicas de la Ciudad de México: su fuente pública en tiempo real (GBFS)",
    fuente_url: "https://ecobici.cdmx.gob.mx/datos-abiertos/",
    escalon: 2,
    escalon_motivo: "ECOBICI publica el estado de sus cicloestaciones en su página de datos abiertos: lo publica el propio sistema, que es quien cuenta sus bicicletas. El archivo sale de los servidores de su operador (gbfs.mex.lyftbikes.com; el archivo declara «BKT» como operador). El escalón 1 sería contar las bicicletas de cada estación por cuenta propia.",
    licencia: "La página de datos abiertos de ECOBICI ofrece esta fuente sin declarar una licencia: el campo `license_url` del archivo viene vacío y los términos del sitio tratan del servicio de renta, no de la reutilización de los datos (leídos el 7 de diciembre de 2026, UTC). Se usa con crédito a la fuente.",
    licencia_url: "https://ecobici.cdmx.gob.mx/datos-abiertos/",
    atribucion: ATRIBUCION,
    fuente_tipo: "calendario",
    // La fuente declara que vuelve a publicar cada 10 segundos (`ttl`). Medido el 7 de diciembre de 2026 (UTC), siete lecturas:
    // cada 11 segundos, con un hueco de 22. Se declaran 30. Y se hace cumplir: una respuesta con más de 60 segundos no cuenta.
    reloj_fuente_ms: 30_000,
    latencia_fuente_ms: null,
    // Tres lecturas por minuto: si una falla, el intervalo entre refrescos sigue dentro del minuto.
    cadencia_ms: 20_000,
    cupo_diario: null,
    declara_minuto: 41,
    ruta_comprobacion: "/api/v1/fuentes/ecobici-estaciones/comprobacion",
    ruta_toma: "/api/v1/ecobici/ahora",
  },
  lector: leerEcobici,
};

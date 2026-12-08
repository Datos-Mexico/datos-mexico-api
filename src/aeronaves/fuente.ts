// Aeronaves en vuelo alrededor de la Ciudad de México, leídas de adsb.lol: una red de receptores ADS-B de voluntarios que
// publica lo que recibe bajo ODbL 1.0. Es la primera fuente del molde (src/fuentes/molde.ts).
//
// Escalón 3 de la jerarquía de fuentes. No se encontró una publicación oficial mexicana de posiciones en tiempo real: en
// datos.gob.mx y en los sitios de SENEAM y AFAC lo que hay es estadística mensual (consultados el 3 y 4 de diciembre de
// 2026). El escalón 1 sería recibir la señal de cada aeronave con una antena del observatorio, y el observatorio todavía
// no tiene una. Queda dicho en la ficha, y la ficha se publica.
//
// Qué se guarda y qué no. Se guardan posición, altitud, velocidad, rumbo, indicativo de llamada, tipo y categoría. No se
// guardan la matrícula ni las aeronaves que la fuente marca como militares, con dirección de privacidad (PIA) o con petición
// de limitar sus datos (LADD); se cuentan y se dice cuántas fueron. La dirección ICAO se guarda para seguir a la misma
// aeronave entre lecturas y no se publica.
import type { Env } from "../index";
import type { Contexto, Fuente, Lectura } from "../fuentes/molde";

export const CENTRO = { lat: 19.4326, lon: -99.1332, nombre: "Zócalo de la Ciudad de México" };
export const RADIO_NM = 250; // el máximo que admite la fuente: unos 463 km
export const ADSB_LOL_URL = `https://api.adsb.lol/v2/point/${CENTRO.lat}/${CENTRO.lon}/${RADIO_NM}`;
export const ATRIBUCION = "Contiene información de adsb.lol, disponible bajo la Open Database License (ODbL) 1.0";
const POSICION_VIGENTE_S = 60;          // la fuente da por vigente una posición de hasta 60 segundos
const RELOJ_TOLERANCIA_MS = 5 * 60_000; // si el reloj de la fuente y el del observatorio difieren más, la lectura no vale
const CUSTODIA_POSICIONES_H = 48;       // las posiciones se conservan 48 horas; el resumen de cada lectura, siempre
const OMITIR = 1 | 4 | 8;               // dbFlags de la fuente: 1 militar, 4 PIA, 8 LADD

export type Aeronave = {
  hex: string; posicion_en: string; lat: number; lon: number; alt_ft: number | null; en_tierra: boolean; vel_kt: number | null; rumbo: number | null; vuelo: string | null; tipo: string | null; categoria: string | null; origen: string | null;
  /** Segundos que tenía la posición cuando la fuente armó su respuesta, y cuánto sube o baja la aeronave (pies por minuto). */
  edad_s: number; vertical_fpm: number | null;
};
export type Interpretada = { generado_en: string; aeronaves: Aeronave[]; omitidas: number; ilegibles: number };

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const txt = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

/** Lee la respuesta de la fuente y se queda con las aeronaves que tienen posición vigente dentro del círculo. Lanza si la
 *  respuesta no es la esperada: una lectura que no se entiende no es un refresco. */
export function interpretar(cuerpo: unknown, ahoraMs: number): Interpretada {
  const c = cuerpo as { ac?: unknown; now?: unknown; msg?: unknown } | null;
  if (!c || typeof c !== "object" || !Array.isArray(c.ac)) throw new Error("adsb.lol: respuesta sin lista de aeronaves");
  if (c.msg !== "No error") throw new Error(`adsb.lol: ${String(c.msg).slice(0, 80)}`);
  const generado = num(c.now);
  if (generado === null) throw new Error("adsb.lol: respuesta sin instante de generación");
  if (Math.abs(ahoraMs - generado) > RELOJ_TOLERANCIA_MS) throw new Error(`adsb.lol: su reloj difiere ${Math.round((ahoraMs - generado) / 1000)} s del observatorio`);
  const aeronaves = new Map<string, Aeronave>(); let omitidas = 0, ilegibles = 0;
  for (const a of c.ac as Record<string, unknown>[]) {
    if ((num(a?.dbFlags) ?? 0) & OMITIR) { omitidas++; continue; }
    const hex = txt(a?.hex), lat = num(a?.lat), lon = num(a?.lon), edad = num(a?.seen_pos);
    if (!hex || lat === null || lon === null || edad === null || edad < 0 || edad > POSICION_VIGENTE_S || Math.abs(lat) > 90 || Math.abs(lon) > 180) { ilegibles++; continue; }
    const enTierra = a.alt_baro === "ground";
    aeronaves.set(hex.toLowerCase(), {
      hex: hex.toLowerCase(), posicion_en: new Date(Math.floor((generado - edad * 1000) / 1000) * 1000).toISOString(), lat, lon,
      alt_ft: enTierra ? null : num(a.alt_baro), en_tierra: enTierra, vel_kt: num(a.gs), rumbo: num(a.track), vuelo: txt(a.flight), tipo: txt(a.t), categoria: txt(a.category), origen: txt(a.type),
      edad_s: edad, vertical_fpm: enTierra ? null : num(a.baro_rate) ?? num(a.geom_rate),
    });
  }
  return { generado_en: new Date(generado).toISOString(), aeronaves: [...aeronaves.values()], omitidas, ilegibles };
}

/** Una lectura: pide el círculo a la fuente, guarda las posiciones que no tenía y el resumen de la lectura. */
export async function leerAeronaves(env: Env, instante: Date, ctx: Contexto): Promise<Lectura> {
  const r = await ctx.fetch(ADSB_LOL_URL, { signal: ctx.signal, headers: { accept: "application/json", "user-agent": "observatorio datosmexico.org (aeronaves; un pedido cada 90 s)", ...(env.ADSB_LOL_LLAVE ? { "x-api-key": env.ADSB_LOL_LLAVE } : {}) } });
  if (r.status === 429) throw new Error("adsb.lol: cupo del día agotado (429)");
  if (!r.ok) throw new Error(`adsb.lol respondió ${r.status}`);
  const leido = instante.toISOString();
  const i = interpretar(await r.json(), instante.getTime());
  const db = env.DB_PLATAFORMA;
  const sentencias = i.aeronaves.map((a) => db.prepare("INSERT OR IGNORE INTO aeronaves_posiciones (hex, posicion_en, leido_en, lat, lon, alt_ft, en_tierra, vel_kt, rumbo, vuelo, tipo, categoria, origen) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").bind(a.hex, a.posicion_en, leido, a.lat, a.lon, a.alt_ft, a.en_tierra ? 1 : 0, a.vel_kt, a.rumbo, a.vuelo, a.tipo, a.categoria, a.origen));
  const hechas = sentencias.length ? await db.batch(sentencias) : [];
  const nuevas = hechas.reduce((n, x) => n + (x.meta?.changes ?? 0), 0);
  const cierre = [db.prepare("INSERT OR REPLACE INTO aeronaves_lecturas (leido_en, generado_en, aeronaves, nuevas, omitidas, ilegibles) VALUES (?, ?, ?, ?, ?, ?)").bind(leido, i.generado_en, i.aeronaves.length, nuevas, i.omitidas, i.ilegibles)];
  // Una vez por hora se sueltan las posiciones de más de 48 horas.
  if (instante.getUTCMinutes() === 0) cierre.push(db.prepare("DELETE FROM aeronaves_posiciones WHERE leido_en < ?").bind(new Date(instante.getTime() - CUSTODIA_POSICIONES_H * 3600_000).toISOString()));
  await db.batch(cierre);
  return { items: i.aeronaves.length, nuevos: nuevas, detalle: `${i.aeronaves.length} aeronaves, ${nuevas} posiciones nuevas, ${i.omitidas} omitidas, ${i.ilegibles} ilegibles` };
}

export const AERONAVES: Fuente = {
  ficha: {
    dato: "aeronaves-centro",
    nombre: "Aeronaves en vuelo a 250 millas náuticas de la Ciudad de México",
    fuente: "adsb.lol, red de receptores ADS-B de voluntarios",
    fuente_url: "https://www.adsb.lol/",
    escalon: 3,
    escalon_motivo: "No se encontró una publicación oficial mexicana de posiciones en tiempo real: en datos.gob.mx y en los sitios de SENEAM y AFAC lo que hay es estadística mensual (consultados el 3 y 4 de diciembre de 2026). Recibir la señal de cada aeronave de primera mano pide una antena del observatorio, que todavía no existe. Lo mejor alcanzable es una red de receptores de voluntarios, y se dice.",
    licencia: "Open Database License (ODbL) 1.0: obliga a dar crédito y a compartir bajo la misma licencia lo que se derive de la base",
    licencia_url: "https://www.adsb.lol/docs/open-data/api",
    atribucion: ATRIBUCION,
    fuente_tipo: "calendario",
    // La fuente arma su respuesta al momento. Medido el 4 de diciembre de 2026 (UTC), seis lecturas: llegó con 328 a 688 ms
    // de antigüedad. La fuente declara 0.5 s. Se declara un segundo.
    reloj_fuente_ms: 1_000,
    latencia_fuente_ms: null,
    // Con la llave gratuita la fuente concede 1,000 pedidos al día: uno cada 90 segundos son 960.
    cadencia_ms: 90_000,
    cupo_diario: 1_000,
    declara_minuto: 13,
    ruta_comprobacion: "/api/v1/fuentes/aeronaves-centro/comprobacion",
  },
  lector: leerAeronaves,
  // Sin llave la fuente cuenta los pedidos por dirección IP, y las de salida de Cloudflare son compartidas: no se consulta.
  // Y con llave, sus 1,000 pedidos al día se pueden gastar de dos maneras: uno cada 90 segundos todo el día (este dato, fuera de
  // clase por su cadencia) o uno cada 20 segundos solo mientras alguien mira (`aeronaves-entrega`, src/aeronaves/envivo.ts).
  // No alcanzan para las dos. Se gastan en la segunda, y este dato queda apagado salvo que se pida lo contrario.
  inactiva: (env) => (!env.ADSB_LOL_LLAVE ? "falta la llave de adsb.lol" : env.AERONAVES_CADA_90S === "1" ? null : "el cupo de la llave se gasta en las lecturas a pedido de aeronaves-entrega"),
};

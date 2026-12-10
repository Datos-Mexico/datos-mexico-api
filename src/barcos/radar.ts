// Barcos en el mar frente a Veracruz, vistos por radar. Sexta fuente del molde (src/fuentes/molde.ts).
//
// De dónde sale. El satélite Sentinel-1, del programa Copernicus de la Unión Europea, pasa sobre Veracruz cada tres días y su
// radar ve los barcos en el mar: de día o de noche, con nubes o sin ellas. Leer una imagen pesa cientos de megabytes y no cabe
// en un Worker: la procesa scripts/barcos_radar.mjs en las máquinas de GitHub (.github/workflows/barcos-radar.yml), que deja
// por cada pasada un resumen y una imagen en los «releases» de este repositorio, y un índice con las pasadas publicadas. Esta
// fuente consulta el índice, recoge lo que falte, lo guarda en custodia y lo reporta al pulso.
//
// Escalón 1: la medición es del satélite, pero qué es un barco lo decide el observatorio, con un guion público.
//
// Fuente por evento: el evento es «hay una pasada nueva». La latencia se mide desde el instante de la pasada hasta la lectura
// en que el observatorio la recogió. No es un dato por minuto ni pretende serlo: el satélite pasa cada tres días.
//
// Qué no dice. Ni qué barco es ni qué lleva. Un barco chico puede no verse, y puede haber ecos falsos.
import type { Env } from "../index";
import type { Contexto, Fuente, Lectura } from "../fuentes/molde";
import { filas } from "../lib/db";

export const PUBLICACION = "https://github.com/Datos-Mexico/datos-mexico-api/releases/download";
export type ArchivoRadar = "resumen.json" | "radar.webp";
const PASADA = /^\d{8}T\d{6}$/;
/** Dónde publica el guion el índice de pasadas y los archivos de cada una: en el «release» de su mes. */
export const urlIndice = (base: string = PUBLICACION) => `${base}/barcos-radar/indice.json`;
export const urlDe = (pasada: string, archivo: ArchivoRadar, base: string = PUBLICACION) => `${base}/barcos-radar-${pasada.slice(0, 4)}-${pasada.slice(4, 6)}/${pasada}.${archivo}`;
/** Dónde queda la imagen en el almacén del observatorio. */
export const claveDe = (pasada: string) => `barcos/radar/${pasada}/radar.webp`;
export const atribucion = (cuando: string) => `Contiene datos modificados de Copernicus Sentinel (${cuando.slice(0, 4)})`;
const CABECERAS = { "user-agent": "observatorio datosmexico.org (barcos; pasadas del radar)" };
const SIN_COPIA = { cache: "no-store" } as const;
const CADENCIA_MS = 1_800_000;     // se consulta el índice cada 30 minutos
const VENTANA = 8;                 // se recogen las pasadas que falten entre las ocho más recientes del índice
const MAX_INDICE = 200_000, MAX_RESUMEN = 200_000, MAX_IMAGEN = 3_000_000;
const CERCA_KM = 50;
/** La caja donde puede caer un barco de esta fuente: el mar frente a Veracruz, con margen. */
const CAJA = { oeste: -98.5, este: -93.5, sur: 17.5, norte: 22 };

const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
const numero = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const par = (v: unknown): v is [number, number] => Array.isArray(v) && v.length === 2 && v.every(numero);

export type BarcoRadar = { lon: number; lat: number; km: number; largo_m: number; ancho_m: number; contraste: number };
export type ResumenRadar = {
  pasada: string; cuando: string; satelite: string; orbita: number; sentido: "ascendente" | "descendente"; puerto: [number, number]; huella: [number, number][];
  barcos: BarcoRadar[]; fijos: { lon: number; lat: number; km: number }[]; comparadas: { pasada: string; cuando: string; barcos: number }[];
  imagen: { ancho: number; alto: number; esquinas: [number, number][]; bytes: number; sha256: string };
};

/** Comprueba que el resumen publicado es el de esa pasada y trae lo que la API sirve. Lanza si no: una pasada que no se
 *  entiende no entra. */
export function validarResumen(cuerpo: unknown, pasada: string): ResumenRadar {
  const r = cuerpo as ResumenRadar | null;
  if (!r || typeof r !== "object" || r.pasada !== pasada) throw new Error(`el resumen publicado no es el de la pasada ${pasada}`);
  if (typeof r.cuando !== "string" || Number.isNaN(Date.parse(r.cuando)) || typeof r.satelite !== "string" || !Number.isInteger(r.orbita) || (r.sentido !== "ascendente" && r.sentido !== "descendente")) throw new Error(`el resumen de la pasada ${pasada} no dice cuándo ni con qué satélite fue`);
  // El nombre de la pasada es el instante en que empieza: la hora que declara no puede alejarse de él.
  const inicio = Date.parse(`${pasada.slice(0, 4)}-${pasada.slice(4, 6)}-${pasada.slice(6, 8)}T${pasada.slice(9, 11)}:${pasada.slice(11, 13)}:${pasada.slice(13, 15)}Z`);
  if (Math.abs(Date.parse(r.cuando) - inicio) > 120_000) throw new Error(`el resumen de la pasada ${pasada} dice una hora que no es la suya`);
  const enCaja = (b: { lon: number; lat: number }) => numero(b?.lon) && numero(b?.lat) && b.lon >= CAJA.oeste && b.lon <= CAJA.este && b.lat >= CAJA.sur && b.lat <= CAJA.norte;
  if (!Array.isArray(r.barcos) || !r.barcos.every((b) => enCaja(b) && numero(b.km) && b.km >= 0 && numero(b.largo_m) && b.largo_m > 0 && numero(b.ancho_m) && numero(b.contraste))) throw new Error(`el resumen de la pasada ${pasada} trae un barco fuera del mar de Veracruz o sin medidas`);
  if (!Array.isArray(r.fijos) || !r.fijos.every(enCaja) || !Array.isArray(r.comparadas) || !r.comparadas.every((c) => PASADA.test(c?.pasada) && Number.isInteger(c.barcos)) || !Array.isArray(r.huella) || r.huella.length < 4 || !r.huella.every(par) || !par(r.puerto)) throw new Error(`el resumen de la pasada ${pasada} está incompleto`);
  const i = r.imagen;
  if (!i || !Number.isInteger(i.ancho) || !Number.isInteger(i.alto) || !Number.isInteger(i.bytes) || i.bytes <= 0 || !/^[0-9a-f]{64}$/.test(i.sha256 ?? "") || !Array.isArray(i.esquinas) || i.esquinas.length !== 4 || !i.esquinas.every(par)) throw new Error(`el resumen de la pasada ${pasada} no describe su imagen`);
  return r;
}

async function bajar(ctx: Contexto, url: string, que: string, maximo: number): Promise<ArrayBuffer> {
  const r = await ctx.fetch(url, { signal: ctx.signal, headers: CABECERAS, ...SIN_COPIA });
  if (!r.ok) throw new Error(`GitHub respondió ${r.status} al bajar ${que}`);
  const b = await r.arrayBuffer();
  if (b.byteLength === 0 || b.byteLength > maximo) throw new Error(`${que} pesa ${b.byteLength} bytes: no es lo esperado`);
  return b;
}

/** Una lectura: consulta el índice y, si entre las pasadas más recientes hay alguna que no esté en custodia, recoge la más
 *  antigua de ellas (una por lectura). Consultar es un refresco. */
export async function leerRadar(env: Env, instante: Date, ctx: Contexto): Promise<Lectura> {
  const db = env.DB_PLATAFORMA, ahora = instante.getTime(), base = env.BARCOS_RADAR_PUBLICACION_URL ?? PUBLICACION;
  const tenidas = new Set((await filas<{ pasada: string }>(db, "SELECT pasada FROM barcos_radar_pasadas")).map((f) => f.pasada));
  const ri = await ctx.fetch(urlIndice(base), { signal: ctx.signal, headers: CABECERAS, ...SIN_COPIA });
  // Mientras el guion no haya publicado su primera pasada, el índice no existe: no es una falla.
  if (ri.status === 404) { if (tenidas.size) throw new Error("el índice de pasadas ya no aparece publicado"); return { items: 0, nuevos: 0, detalle: "todavía no hay pasadas del radar publicadas" }; }
  if (!ri.ok) throw new Error(`GitHub respondió ${ri.status} al pedir el índice de pasadas`);
  const bi = await ri.arrayBuffer(); if (bi.byteLength > MAX_INDICE) throw new Error(`el índice de pasadas pesa ${bi.byteLength} bytes: no es lo esperado`);
  let indice: { pasadas?: { pasada?: unknown }[] }; try { indice = JSON.parse(new TextDecoder().decode(bi)); } catch { throw new Error("el índice de pasadas no es JSON"); }
  if (!Array.isArray(indice?.pasadas)) throw new Error("el índice de pasadas no trae su lista");
  const publicadas = indice.pasadas.map((p) => p?.pasada).filter((p): p is string => typeof p === "string" && PASADA.test(p)).sort();
  const faltan = publicadas.slice(-VENTANA).filter((p) => !tenidas.has(p));
  if (!faltan.length) return { items: tenidas.size, nuevos: 0, detalle: publicadas.length ? `al día: ${tenidas.size} pasadas en custodia, la última es la ${publicadas.at(-1)}` : "el índice todavía no trae pasadas" };

  const pasada = faltan[0];
  const [bResumen, bImagen] = await Promise.all([bajar(ctx, urlDe(pasada, "resumen.json", base), `el resumen de la pasada ${pasada}`, MAX_RESUMEN), bajar(ctx, urlDe(pasada, "radar.webp", base), `la imagen de la pasada ${pasada}`, MAX_IMAGEN)]);
  const texto = new TextDecoder().decode(bResumen);
  let cuerpo: unknown; try { cuerpo = JSON.parse(texto); } catch { throw new Error(`el resumen de la pasada ${pasada} no es JSON`); }
  const resumen = validarResumen(cuerpo, pasada);
  const c = new Uint8Array(bImagen, 0, 12), ascii = (a: number, b: number) => String.fromCharCode(...c.subarray(a, b));
  if (ascii(0, 4) !== "RIFF" || ascii(8, 12) !== "WEBP") throw new Error(`la imagen de la pasada ${pasada} no es un WebP`);
  const sha = hex(await crypto.subtle.digest("SHA-256", bImagen));
  if (bImagen.byteLength !== resumen.imagen.bytes || sha !== resumen.imagen.sha256) throw new Error(`la imagen de la pasada ${pasada} no es la que describe su resumen`);

  const visto = instante.toISOString(), latenciaMs = Math.max(0, ahora - Date.parse(resumen.cuando)), cerca = resumen.barcos.filter((b) => b.km <= CERCA_KM).length;
  // Primero la imagen y al final la fila: la pasada existe para la API cuando ya está completa en el almacén.
  await env.DATOS.put(claveDe(pasada), bImagen, { httpMetadata: { contentType: "image/webp" }, customMetadata: { sha256: sha, origen: urlDe(pasada, "radar.webp", base) } });
  await db.prepare("INSERT OR REPLACE INTO barcos_radar_pasadas (pasada, cuando, satelite, orbita, sentido, barcos, cerca, visto_en, latencia_s, imagen_bytes, imagen_sha256, resumen) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(pasada, resumen.cuando, resumen.satelite, resumen.orbita, resumen.sentido, resumen.barcos.length, cerca, visto, Math.round(latenciaMs / 1000), bImagen.byteLength, sha, texto).run();
  return {
    items: tenidas.size + 1, nuevos: 1, evento: { n: 1, latencia_max_ms: latenciaMs },
    detalle: `entró la pasada ${pasada}: ${resumen.barcos.length} barcos en el mar, ${cerca} a ${CERCA_KM} km o menos del puerto; llegó ${(latenciaMs / 3_600_000).toFixed(1)} h después de la pasada${faltan.length > 1 ? `; faltan ${faltan.length - 1} más` : ""}`,
  };
}

export const BARCOS_RADAR: Fuente = {
  ficha: {
    dato: "barcos-radar-veracruz",
    nombre: "Barcos en el mar frente a Veracruz, vistos por el radar del satélite Sentinel-1",
    fuente: "Copernicus Sentinel-1 (Unión Europea, operado por la Agencia Espacial Europea): sus imágenes de radar, procesadas por el observatorio",
    fuente_url: "https://sentinels.copernicus.eu/copernicus/sentinel-1",
    escalon: 1,
    escalon_motivo: "El puerto de Veracruz publica qué buques tiene atracados, pero no dónde están los que esperan mar adentro, y no se encontró una publicación abierta y sin llave de posiciones de barcos en aguas mexicanas (consultado el 7 de diciembre de 2026). El radar del satélite mide directamente: un barco devuelve mucha más señal que el mar. La medición es del satélite; decidir qué es un barco es trabajo del observatorio, con un guion público (scripts/barcos_radar.mjs).",
    licencia: "Datos de Copernicus Sentinel: acceso gratuito, completo y abierto; obliga a dar crédito y a decir que los datos fueron modificados",
    licencia_url: "https://sentinels.copernicus.eu/documents/247904/690755/Sentinel_Data_Legal_Notice",
    atribucion: "Contiene datos modificados de Copernicus Sentinel",
    fuente_tipo: "evento",
    reloj_fuente_ms: null,
    // El satélite pasa cada tres días y su imagen tarda horas en publicarse: no se declara latencia. El pulso usa la que se
    // mide en cada pasada y el dato queda fuera de clase; se dice.
    latencia_fuente_ms: null,
    cadencia_ms: CADENCIA_MS,
    cupo_diario: null,
    declara_minuto: 41,
    ruta_comprobacion: "/api/v1/fuentes/barcos-radar-veracruz/comprobacion",
    ruta_toma: "/api/v1/barcos/veracruz/radar",
  },
  lector: leerRadar,
};

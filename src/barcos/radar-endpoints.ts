import { OpenAPIRoute, contentJson } from "chanfana";
import { z } from "zod";
import type { AppContext } from "../index";
import { fila, filas } from "../lib/db";
import { RESP_429 } from "../lib/comun";
import { ErrorHttp } from "../lib/errores";
import { ESCALONES, PULSO, SISTEMA } from "../fuentes/molde";
import { BARCOS_RADAR, atribucion, claveDe } from "./radar";

const TAG = ["barcos"];
const { ficha } = BARCOS_RADAR;
const PASADAS_MAX = 200;
const Procedencia = z.object({ fuente: z.string(), fuente_url: z.string(), escalon: z.object({ numero: z.number().int(), nombre: z.string(), motivo: z.string() }), licencia: z.string(), licencia_url: z.string(), atribucion: z.string(), aviso: z.string() });
const procedencia = (cuando?: string) => ({
  fuente: ficha.fuente, fuente_url: ficha.fuente_url, escalon: { numero: ficha.escalon, nombre: ESCALONES[ficha.escalon], motivo: ficha.escalon_motivo }, licencia: ficha.licencia, licencia_url: ficha.licencia_url, atribucion: cuando ? atribucion(cuando) : ficha.atribucion,
  aviso: "Cada barco es un punto que el radar vio mucho más brillante que el mar que lo rodea y que no estaba en ese lugar en las dos pasadas anteriores de la misma órbita (lo que sí estaba, como un islote o un arrecife, va en `fijos`). El radar no dice qué barco es ni qué lleva. Un barco de menos de unos 50 metros puede no verse y puede haber ecos falsos. El largo y el ancho son una estimación a partir de la mancha en la imagen: pueden fallar por decenas de metros. `km` es la distancia a la boca de la bahía vieja del puerto. No es en vivo: el satélite pasa cada tres días y su imagen tarda horas en publicarse.",
});
const Dpm = z.object({ sistema: z.string(), dato: z.string(), ficha: z.string() });
const dpm = { sistema: SISTEMA, dato: ficha.dato, ficha: `${PULSO}/datos/${SISTEMA}/${ficha.dato}` };
const PasadaZ = z.object({
  pasada: z.string().describe("Identificador de la pasada: el instante en que empieza (AAAAMMDDTHHMMSS, UTC)."), cuando: z.string().describe("Instante de la pasada."), satelite: z.string(), orbita: z.number().int().describe("Órbita relativa: las pasadas de la misma órbita ven lo mismo y son comparables."), sentido: z.enum(["ascendente", "descendente"]),
  barcos: z.number().int().describe("Barcos detectados en el mar."), cerca: z.number().int().describe("De esos, a 50 km o menos de la boca del puerto."),
  visto_en: z.string().describe("Lectura en que el observatorio recogió la pasada."), latencia_s: z.number().int().describe("Segundos entre la pasada y esa lectura."),
  enlaces: z.object({ pasada: z.string(), imagen: z.string() }),
});
type Fila = { pasada: string; cuando: string; satelite: string; orbita: number; sentido: "ascendente" | "descendente"; barcos: number; cerca: number; visto_en: string; latencia_s: number; imagen_sha256: string };
const COLUMNAS = "pasada, cuando, satelite, orbita, sentido, barcos, cerca, visto_en, latencia_s, imagen_sha256";
// La imagen lleva su huella en la dirección: si una pasada se vuelve a procesar, cambia la dirección.
const comoPasada = ({ imagen_sha256, ...p }: Fila) => ({ ...p, enlaces: { pasada: `/api/v1/barcos/veracruz/radar/${p.pasada}`, imagen: `/api/v1/barcos/veracruz/radar/${p.pasada}/imagen?h=${imagen_sha256.slice(0, 12)}` } });
const PASADA = /^\d{8}T\d{6}$/;

/** La pasada pedida, o la más reciente en custodia si se pide `ultima`. */
async function pasadaPedida(c: AppContext): Promise<string> {
  const p = c.req.param("pasada") ?? "";
  if (PASADA.test(p)) return p;
  if (p !== "ultima") throw new ErrorHttp(404, "la pasada va como AAAAMMDDTHHMMSS, o `ultima`");
  const u = await fila<{ pasada: string | null }>(c.env.DB_PLATAFORMA, "SELECT pasada FROM barcos_radar_pasadas ORDER BY cuando DESC LIMIT 1");
  if (!u?.pasada) throw new ErrorHttp(404, "el observatorio todavía no tiene ninguna pasada del radar en custodia");
  return u.pasada;
}

export class BarcosRadarPasadas extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "barcos_radar_pasadas", summary: "Las pasadas del radar sobre el mar de Veracruz que el observatorio tiene en custodia",
    description: "Una fila por pasada del satélite Sentinel-1 ya procesada, de la más reciente a la más antigua (hasta 200): cuántos barcos se vieron en el mar, cuántos a 50 km o menos del puerto y cuánto tardó la pasada en llegar. El detalle de cada una está en `enlaces`. El satélite pasa cada tres días, alternando dos órbitas.",
    responses: { "200": { description: "Pasadas en custodia.", ...contentJson(z.object({ procedencia: Procedencia, dpm: Dpm, pasadas: z.array(PasadaZ) })) }, ...RESP_429 },
  };
  async handle(c: AppContext) {
    const pasadas = await filas<Fila>(c.env.DB_PLATAFORMA, `SELECT ${COLUMNAS} FROM barcos_radar_pasadas ORDER BY cuando DESC LIMIT ?`, [PASADAS_MAX]);
    return { procedencia: procedencia(pasadas[0]?.cuando), dpm, pasadas: pasadas.map(comoPasada) };
  }
}

export class BarcosRadarPasada extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "barcos_radar_pasada", summary: "Los barcos que vio el radar en una pasada",
    description: "Una pasada (`pasada` como AAAAMMDDTHHMMSS, o `ultima`): cada barco con su posición, su distancia al puerto y su largo estimado; los puntos fijos que se descartaron; las pasadas de la misma órbita con que se comparó, con sus cuentas; la huella de lo que alcanzó a ver el radar, y la descripción de la imagen (`imagen.esquinas` son sus cuatro esquinas en longitud y latitud; está en proyección de Mercator). `enlaces.imagen` lleva a la imagen.",
    request: { params: z.object({ pasada: z.string() }) },
    responses: { "200": { description: "La pasada.", ...contentJson(z.object({ procedencia: Procedencia, dpm: Dpm, pasada: PasadaZ, resumen: z.record(z.string(), z.unknown()).describe("El resumen tal como lo dejó el guion que procesa la pasada.") })) }, "404": { description: "Esa pasada no está en custodia.", ...contentJson(z.object({ detail: z.string() })) }, ...RESP_429 },
  };
  async handle(c: AppContext) {
    const pasada = await pasadaPedida(c);
    const f = await fila<Fila & { resumen: string }>(c.env.DB_PLATAFORMA, `SELECT ${COLUMNAS}, resumen FROM barcos_radar_pasadas WHERE pasada = ?`, [pasada]);
    if (!f) throw new ErrorHttp(404, `el observatorio no tiene en custodia la pasada ${pasada}`);
    const { resumen, ...p } = f;
    return { procedencia: procedencia(p.cuando), dpm, pasada: comoPasada(p), resumen: JSON.parse(resumen) as Record<string, unknown> };
  }
}

export class BarcosRadarImagen extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "barcos_radar_imagen", summary: "La imagen del radar de una pasada",
    description: "La imagen del radar (banda VH) en WebP y en proyección de Mercator; sus esquinas están en el resumen de la pasada. El mar va en azul, la tierra en gris y lo muy brillante (barcos, ciudades) en blanco; lo que la pasada no cubrió es transparente.",
    request: { params: z.object({ pasada: z.string() }) },
    responses: { "200": { description: "WebP." }, "404": { description: "Esa pasada no está en custodia.", ...contentJson(z.object({ detail: z.string() })) }, ...RESP_429 },
  };
  async handle(c: AppContext) {
    const pasada = await pasadaPedida(c), o = await c.env.DATOS.get(claveDe(pasada));
    if (!o) throw new ErrorHttp(404, `el observatorio no tiene en custodia la pasada ${pasada}`);
    // Con la huella en la dirección la imagen no cambia nunca; sin ella (o con `ultima`) se vuelve a preguntar pronto.
    const fija = PASADA.test(c.req.param("pasada") ?? "") && /^[0-9a-f]{12}$/.test(c.req.query("h") ?? "");
    return new Response(o.body, { headers: { "content-type": "image/webp", "content-length": String(o.size), "cache-control": fija ? "public, max-age=604800, immutable" : "public, max-age=300", ...(o.customMetadata?.sha256 ? { "x-sha256": o.customMetadata.sha256 } : {}) } });
  }
}

import { OpenAPIRoute, contentJson } from "chanfana";
import { z } from "zod";
import type { AppContext } from "../index";
import { fila, filas } from "../lib/db";
import { RESP_429 } from "../lib/comun";
import { ErrorHttp } from "../lib/errores";
import { ESCALONES, PULSO, SISTEMA } from "../fuentes/molde";
import { AERONAVES_DIA, ATRIBUCION, claveDe } from "./dia";

const TAG = ["aeronaves"];
const { ficha } = AERONAVES_DIA;
const DIAS_MAX = 400;
const Procedencia = z.object({ fuente: z.string(), fuente_url: z.string(), escalon: z.object({ numero: z.number().int(), nombre: z.string(), motivo: z.string() }), licencia: z.string(), licencia_url: z.string(), atribucion: z.string(), aviso: z.string() });
const procedencia = {
  fuente: ficha.fuente, fuente_url: ficha.fuente_url, escalon: { numero: ficha.escalon, nombre: ESCALONES[ficha.escalon], motivo: ficha.escalon_motivo }, licencia: ficha.licencia, licencia_url: ficha.licencia_url, atribucion: ATRIBUCION,
  aviso: "Es lo que algún receptor de la red alcanzó a oír, no el tráfico completo: donde no hay receptores no hay aeronaves. Cada día va de las 00:00 a las 24:00 UTC (de las 18:00 del día anterior a las 18:00, hora del centro de México). Se cuentan las aeronaves sobre las 32 entidades, con los contornos del Marco Geoestadístico 2025 del INEGI. No se publican matrículas ni direcciones ICAO; el indicativo, solo si es de aerolínea. Las aeronaves que la fuente marca como militares o con petición de privacidad no entran.",
};
const Dpm = z.object({ sistema: z.string(), dato: z.string(), ficha: z.string() });
const dpm = { sistema: SISTEMA, dato: ficha.dato, ficha: `${PULSO}/datos/${SISTEMA}/${ficha.dato}` };
const DiaZ = z.object({
  fecha: z.string().describe("Día UTC (AAAA-MM-DD)."), visto_en: z.string().describe("Lectura en que el observatorio recogió el día."), latencia_s: z.number().int().describe("Segundos entre el fin del día y esa lectura."),
  archivo: z.string().nullable().describe("Publicación de adsb.lol de la que salió."), sobre_mexico: z.number().int().describe("Aeronaves distintas sobre las 32 entidades."), omitidas: z.number().int().describe("Militares o con petición de privacidad: no entran en nada."),
  a_la_vez_mediana: z.number().int().nullable(), a_la_vez_maximo: z.number().int().describe("El mayor número de aeronaves sobre México en un mismo minuto."), minuto_del_maximo: z.string().nullable(),
  enlaces: z.object({ resumen: z.string(), corredores: z.string(), instante: z.string() }),
});
type FilaDia = { fecha: string; visto_en: string; latencia_s: number; archivo: string | null; sobre_mexico: number; omitidas: number; a_la_vez_mediana: number | null; a_la_vez_maximo: number; minuto_del_maximo: string | null; corredores_sha256: string };
const COLUMNAS = "fecha, visto_en, latencia_s, archivo, sobre_mexico, omitidas, a_la_vez_mediana, a_la_vez_maximo, minuto_del_maximo, corredores_sha256";
// La imagen y el instante llevan en su dirección la huella de la imagen: si un día se vuelve a procesar, cambia la dirección.
const comoDia = ({ corredores_sha256, ...d }: FilaDia) => ({ ...d, enlaces: { resumen: `/api/v1/aeronaves/dias/${d.fecha}`, corredores: `/api/v1/aeronaves/dias/${d.fecha}/corredores?h=${corredores_sha256.slice(0, 12)}`, instante: `/api/v1/aeronaves/dias/${d.fecha}/instante?h=${corredores_sha256.slice(0, 12)}` } });
const FECHA = /^\d{4}-\d{2}-\d{2}$/;

/** La fecha pedida, o la del último día en custodia si se pide `ultimo`. */
async function fechaPedida(c: AppContext): Promise<string> {
  const p = c.req.param("fecha") ?? "";
  if (FECHA.test(p)) return p;
  if (p !== "ultimo") throw new ErrorHttp(404, "la fecha va como AAAA-MM-DD, o `ultimo`");
  const u = await fila<{ fecha: string | null }>(c.env.DB_PLATAFORMA, "SELECT MAX(fecha) AS fecha FROM aeronaves_dias");
  if (!u?.fecha) throw new ErrorHttp(404, "el observatorio todavía no tiene ningún día de aeronaves en custodia");
  return u.fecha;
}

export class AeronavesDias extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "aeronaves_dias", summary: "Los días de aeronaves que el observatorio tiene en custodia",
    description: "Una fila por día procesado del archivo diario de adsb.lol, del más reciente al más antiguo (hasta 400): cuántas aeronaves pasaron sobre México, cuántas a la vez y cuánto tardó el día en llegar. El detalle de cada día está en `enlaces`. Cada día va de las 00:00 a las 24:00 UTC.",
    responses: { "200": { description: "Días en custodia.", ...contentJson(z.object({ procedencia: Procedencia, dpm: Dpm, dias: z.array(DiaZ) })) }, ...RESP_429 },
  };
  async handle(c: AppContext) {
    const dias = await filas<FilaDia>(c.env.DB_PLATAFORMA, `SELECT ${COLUMNAS} FROM aeronaves_dias ORDER BY fecha DESC LIMIT ?`, [DIAS_MAX]);
    return { procedencia, dpm, dias: dias.map(comoDia) };
  }
}

export class AeronavesDia extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "aeronaves_dia", summary: "El cielo de un día sobre México",
    description: "El resumen de un día (`fecha` como AAAA-MM-DD, o `ultimo`): aeronaves distintas sobre México, cuántas había a la vez en cada uno de los 1,440 minutos del día (`por_minuto`, en UTC) y por hora, aeronaves y minutos de presencia por entidad, las entidades donde no se oyó ninguna, y la descripción de la imagen de corredores (`corredores.esquinas` son sus cuatro esquinas en longitud y latitud; la imagen está en proyección de Mercator). `enlaces` lleva a la imagen y al instante de más tráfico.",
    request: { params: z.object({ fecha: z.string() }) },
    responses: { "200": { description: "El día.", ...contentJson(z.object({ procedencia: Procedencia, dpm: Dpm, dia: DiaZ, resumen: z.record(z.string(), z.unknown()).describe("El resumen tal como lo dejó el guion que procesa el día.") })) }, "404": { description: "Ese día no está en custodia.", ...contentJson(z.object({ detail: z.string() })) }, ...RESP_429 },
  };
  async handle(c: AppContext) {
    const fecha = await fechaPedida(c);
    const f = await fila<FilaDia & { resumen: string }>(c.env.DB_PLATAFORMA, `SELECT ${COLUMNAS}, resumen FROM aeronaves_dias WHERE fecha = ?`, [fecha]);
    if (!f) throw new ErrorHttp(404, `el observatorio no tiene en custodia el ${fecha}`);
    const { resumen, ...dia } = f;
    return { procedencia, dpm, dia: comoDia(dia), resumen: JSON.parse(resumen) as Record<string, unknown> };
  }
}

async function archivoDelDia(c: AppContext, archivo: "corredores.png" | "instante.json", tipo: string): Promise<Response> {
  const fecha = await fechaPedida(c);
  const o = await c.env.DATOS.get(claveDe(fecha, archivo));
  if (!o) throw new ErrorHttp(404, `el observatorio no tiene en custodia el ${fecha}`);
  // Con la huella en la dirección el archivo no cambia nunca; sin ella (o con `ultimo`) se vuelve a preguntar pronto.
  const fijo = FECHA.test(c.req.param("fecha") ?? "") && /^[0-9a-f]{12}$/.test(c.req.query("h") ?? "");
  return new Response(o.body, { headers: { "content-type": tipo, "content-length": String(o.size), "cache-control": fijo ? "public, max-age=604800, immutable" : "public, max-age=300", ...(o.customMetadata?.sha256 ? { "x-sha256": o.customMetadata.sha256 } : {}) } });
}

export class AeronavesDiaCorredores extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "aeronaves_dia_corredores", summary: "Imagen de los corredores de un día",
    description: "Los recorridos de todas las aeronaves del día en una sola imagen PNG transparente, en proyección de Mercator; sus esquinas están en el resumen del día. Cada línea suma luz: donde se cruzan muchas, brilla. El color va de dorado (menos de 10,000 pies) a azul (30,000 o más). Se dibuja lo que pasó sobre México y el mar que lo rodea.",
    request: { params: z.object({ fecha: z.string() }) },
    responses: { "200": { description: "PNG." }, "404": { description: "Ese día no está en custodia.", ...contentJson(z.object({ detail: z.string() })) }, ...RESP_429 },
  };
  async handle(c: AppContext) { return archivoDelDia(c, "corredores.png", "image/png"); }
}

export class AeronavesDiaInstante extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "aeronaves_dia_instante", summary: "Las aeronaves del minuto con más tráfico de un día",
    description: "La posición de cada aeronave en vuelo en el minuto con más aeronaves sobre México de ese día, con su altitud, su rumbo, su tipo y los minutos anteriores de su recorrido (`estela`). `vuelo` solo va si el indicativo es de aerolínea. `sobre_mexico` es `false` para las que iban sobre el mar que rodea al país.",
    request: { params: z.object({ fecha: z.string() }) },
    responses: { "200": { description: "JSON con las aeronaves del instante." }, "404": { description: "Ese día no está en custodia.", ...contentJson(z.object({ detail: z.string() })) }, ...RESP_429 },
  };
  async handle(c: AppContext) { return archivoDelDia(c, "instante.json", "application/json; charset=utf-8"); }
}

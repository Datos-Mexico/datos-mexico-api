import { OpenAPIRoute, contentJson } from "chanfana";
import { z } from "zod";
import type { AppContext } from "../index";
import { fila } from "../lib/db";
import { RESP_429 } from "../lib/comun";
import { ErrorHttp } from "../lib/errores";
import { FUENTES, fuentePorDato } from "./catalogo";
import { API_PUBLICA, ESCALONES, MINUTO_MS, PULSO, SISTEMA, comprobacion, pedidosPorDia, ultimaVerificacion, type Escalon, type Fuente } from "./molde";

const TAG = ["fuentes"];
const RESP_404 = { "404": { description: "No hay una fuente en vivo con ese identificador.", ...contentJson(z.object({ detail: z.string() })) } };
const FuentePublica = z.object({
  dato: z.string(), nombre: z.string(), fuente: z.string(), fuente_url: z.string(),
  escalon: z.object({ numero: z.number().int(), nombre: z.string(), motivo: z.string() }),
  condiciones: z.object({ licencia: z.string(), url: z.string(), atribucion: z.string() }),
  relojes: z.object({
    fuente_tipo: z.enum(["calendario", "evento"]),
    fuente_ms: z.number().int().nullable().describe("Fuente por calendario: cada cuánto publica. `null` en una fuente por evento o si no se sabe."),
    latencia_fuente_ms: z.number().int().nullable().describe("Fuente por evento: latencia declarada entre el evento y su llegada. `null` en una fuente por calendario o si no se sabe."),
    refresco_ms: z.number().int().describe("Cada cuánto vuelve el observatorio por el dato."),
    verificacion: z.string().nullable().describe("Instante de la última lectura correcta."),
  }),
  cupo: z.object({ diario: z.number().int().nullable().describe("Pedidos al día que la fuente concede; `null` si no declara cupo."), pedidos_por_dia: z.number().int().describe("Los que hace el observatorio con su cadencia.") }),
  activa: z.boolean(), motivo_inactiva: z.string().nullable(),
  lecturas: z.object({ ultima: z.string().nullable(), ultima_hora: z.object({ correctas: z.number().int(), fallidas: z.number().int() }) }),
  dpm: z.object({ sistema: z.string(), dato: z.string(), ficha: z.string(), comprobacion: z.string() }),
});

async function fuentePublica(c: AppContext, f: Fuente, ahora: Date): Promise<z.infer<typeof FuentePublica>> {
  const { ficha } = f; const hace1h = new Date(ahora.getTime() - 60 * MINUTO_MS).toISOString();
  const ultima = (await fila<{ t: string | null }>(c.env.DB_PLATAFORMA, "SELECT MAX(leido_en) AS t FROM fuentes_lecturas WHERE dato = ?", [ficha.dato]))?.t ?? null;
  const hora = await fila<{ bien: number | null; mal: number | null }>(c.env.DB_PLATAFORMA, "SELECT SUM(ok) AS bien, SUM(1 - ok) AS mal FROM fuentes_lecturas WHERE dato = ? AND leido_en >= ?", [ficha.dato, hace1h]);
  const motivo = f.inactiva?.(c.env) ?? null;
  return {
    dato: ficha.dato, nombre: ficha.nombre, fuente: ficha.fuente, fuente_url: ficha.fuente_url,
    escalon: { numero: ficha.escalon, nombre: ESCALONES[ficha.escalon], motivo: ficha.escalon_motivo },
    condiciones: { licencia: ficha.licencia, url: ficha.licencia_url, atribucion: ficha.atribucion },
    relojes: { fuente_tipo: ficha.fuente_tipo, fuente_ms: ficha.fuente_tipo === "calendario" ? ficha.reloj_fuente_ms : null, latencia_fuente_ms: ficha.fuente_tipo === "evento" ? ficha.latencia_fuente_ms : null, refresco_ms: ficha.cadencia_ms, verificacion: await ultimaVerificacion(c.env, ficha.dato) },
    cupo: { diario: ficha.cupo_diario, pedidos_por_dia: pedidosPorDia(ficha.cadencia_ms) },
    activa: motivo === null, motivo_inactiva: motivo,
    lecturas: { ultima, ultima_hora: { correctas: hora?.bien ?? 0, fallidas: hora?.mal ?? 0 } },
    dpm: { sistema: SISTEMA, dato: ficha.dato, ficha: `${PULSO}/datos/${SISTEMA}/${ficha.dato}`, comprobacion: `${API_PUBLICA}${ficha.ruta_comprobacion}` },
  };
}

export class FuentesCatalogo extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "fuentes_catalogo", summary: "Las fuentes en vivo del observatorio, cada una con su escalón, sus condiciones de uso y sus tres relojes",
    description: "Cada fuente en vivo que el observatorio va a buscar, custodia y reporta al pulso del Protocolo DPM. Dice quién la produce, en qué escalón de la jerarquía de fuentes cae y por qué, bajo qué condiciones se usa, cada cuánto publica la fuente, cada cuánto vuelve el observatorio por ella y cuándo la leyó bien por última vez. La clase de cada dato no se dice aquí: la fija el pulso y se lee en `dpm.ficha`.",
    responses: { "200": { description: "Jerarquía y fuentes.", ...contentJson(z.object({ jerarquia: z.array(z.object({ numero: z.number().int(), nombre: z.string() })), fuentes: z.array(FuentePublica) })) }, ...RESP_429 },
  };
  async handle(c: AppContext) {
    const ahora = new Date();
    return { jerarquia: (Object.keys(ESCALONES).map(Number) as Escalon[]).map((n) => ({ numero: n, nombre: ESCALONES[n] })), fuentes: await Promise.all(FUENTES.map((f) => fuentePublica(c, f, ahora))) };
  }
}
export class FuentesComprobacion extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "fuentes_comprobacion", summary: "Comprobación de cara pública de una fuente en vivo para el pulso DPM",
    description: "Lo que el pulso consulta cada diez minutos para cotejar lo que el observatorio le reporta de este dato: el instante del último refresco y cuántos hubo en la última hora. Cuenta solo las lecturas correctas; un intento fallido no es un refresco.",
    request: { params: z.object({ dato: z.string() }) },
    responses: { "200": { description: "Último refresco y refrescos de la última hora.", ...contentJson(z.object({ ultimo_refresco: z.string().nullable(), refrescos_ultima_hora: z.number().int() })) }, ...RESP_404, ...RESP_429 },
  };
  async handle(c: AppContext) {
    const f = fuentePorDato(c.req.param("dato") ?? "");
    if (!f) throw new ErrorHttp(404, "No hay una fuente en vivo con ese identificador");
    return comprobacion(c.env, f.ficha.dato);
  }
}

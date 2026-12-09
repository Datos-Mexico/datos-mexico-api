// La cara pública de las aeronaves en vivo: qué se leyó por última vez, cuántas páginas miran, cuánto queda del cupo del día
// y con qué latencia llegó cada entrega. La conexión de las páginas es un WebSocket (`/api/v1/aeronaves/en-vivo`, en
// `src/index.ts`); estas rutas son de solo lectura y **no hacen que se lea la fuente**: un programa que las consulte no gasta
// el cupo de las personas.
import { OpenAPIRoute, contentJson } from "chanfana";
import { z } from "zod";
import type { AppContext } from "../index";
import { RESP_429 } from "../lib/comun";
import { ESCALONES, PULSO, SISTEMA } from "../fuentes/molde";
import { AERONAVES, ATRIBUCION, CENTRO, RADIO_NM } from "./fuente";
import { CADA_MS, DATO, cifrasAeronaves, minutosAeronaves } from "./envivo";
import { FRESCA_S, TABLAS_ATRIBUCION, TABLAS_FUENTE } from "./vista";

const TAG = ["aeronaves"];
const libre = z.record(z.string(), z.unknown());
const ok = (descripcion: string, esquema: z.ZodTypeAny) => ({ "200": { description: descripcion, ...contentJson(esquema) } });
const iso = (d: Date | number) => new Date(d).toISOString();
const { ficha } = AERONAVES;

export const REGLA_ENTREGA = `Se lee la fuente solo mientras alguna página del observatorio está abierta y a la vista: un pedido cada ${CADA_MS / 1000} segundos; sin nadie, ninguno. Cada lectura se entrega por WebSocket y el navegador confirma. Latencia de una entrega = del instante de la posición más vieja que la persona tenía en pantalla (la de la lectura anterior; en la primera, la de esa misma) al instante en que llega la confirmación, con el reloj del servidor. Una posición cuenta si tenía a lo más ${FRESCA_S} segundos al llegar; las más viejas se entregan marcadas y no cuentan. No es el tráfico completo: solo lo que algún receptor de la red alcanzó a oír.`;

export class AeronavesEntrega extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "aeronaves_entrega", summary: "Aeronaves en vivo: la última lectura, quién mira y las latencias medidas",
    description: `El dato \`datos-mexico/${DATO}\` del Protocolo DPM: las aeronaves a 250 millas náuticas (unos 463 km) del Zócalo de la Ciudad de México, con su aerolínea, su modelo y su ruta habitual. ${REGLA_ENTREGA} \`ultima\` es lo último que se leyó, con su hora: si nadie mira, puede tener horas; consultar esta ruta no hace que se lea de nuevo. No se publican la matrícula ni la dirección ICAO (cada aeronave lleva un identificador que solo sirve ese día), ni las aeronaves que la fuente marca como militares o con petición de privacidad; el indicativo de llamada solo va si es de un operador. La ruta es la habitual de ese indicativo según una base abierta de voluntarios, no la del día según la aerolínea. Conexión: WebSocket en wss://api.datosmexico.org/api/v1/aeronaves/en-vivo.`,
    responses: { ...ok("Cifras de la entrega y última lectura.", libre), ...RESP_429 },
  };
  async handle(c: AppContext) {
    const x = await cifrasAeronaves(c.env);
    return {
      procedencia: { fuente: ficha.fuente, fuente_url: ficha.fuente_url, escalon: { numero: ficha.escalon, nombre: ESCALONES[ficha.escalon], motivo: ficha.escalon_motivo }, licencia: ficha.licencia, licencia_url: ficha.licencia_url, atribucion: ATRIBUCION },
      tablas: { ...TABLAS_FUENTE, atribucion: TABLAS_ATRIBUCION, nota: "De aquí salen el nombre de la aerolínea, el modelo y la ruta habitual de cada indicativo. La mantienen voluntarios: la ruta puede estar vieja." },
      centro: CENTRO, radio_nm: RADIO_NM, cada_ms: CADA_MS, fresca_s: FRESCA_S, regla: REGLA_ENTREGA,
      ...x, dpm: { sistema: SISTEMA, dato: DATO, ficha: `${PULSO}/datos/${SISTEMA}/${DATO}` },
    };
  }
}

export class AeronavesEntregaMinutos extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "aeronaves_entrega_minutos", summary: "Registro de la entrega de aeronaves en vivo, minuto por minuto (solo lectura)",
    description: "Un renglón por minuto cerrado hace más de dos minutos con entregas a páginas a la vista: cuántas fueron, la peor latencia del minuto (ms, reloj del servidor), cuántas posiciones vivas trajo la fuente y la más vieja de ellas al llegar, y si el minuto ya se reportó al pulso del Protocolo DPM. Sin datos de visitantes. Hasta 35 días.",
    request: { query: z.object({ horas: z.coerce.number().int().min(1).max(840).optional() }) },
    responses: { ...ok("Minutos.", libre), ...RESP_429 },
  };
  async handle(c: AppContext) {
    const d = await this.getValidatedData<typeof this.schema>();
    const hasta = iso(Date.now() + 60_000), desde = iso(Date.now() - (d.query.horas ?? 24) * 3600_000);
    return { desde, regla: REGLA_ENTREGA, minutos: await minutosAeronaves(c.env, desde, hasta) };
  }
}

/** Dirección pública de comprobación del dato (protocolo 0.4 §8 bis): última entrega y entregas de la última hora. */
export class AeronavesComprobacionEntrega extends OpenAPIRoute {
  schema = { tags: TAG, operationId: "aeronaves_comprobacion_entrega", summary: "Comprobación de cara pública de las aeronaves en vivo para el pulso DPM", responses: { ...ok("Última entrega y entregas de la última hora.", z.object({ ultimo_refresco: z.string().nullable(), refrescos_ultima_hora: z.number().int() })), ...RESP_429 } };
  async handle(c: AppContext) { const x = await cifrasAeronaves(c.env); return { ultimo_refresco: x.ultimo_refresco, refrescos_ultima_hora: x.refrescos_ultima_hora }; }
}

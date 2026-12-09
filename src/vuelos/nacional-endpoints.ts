// La cara pública del tablero nacional de vuelos.
import { OpenAPIRoute, contentJson } from "chanfana";
import { z } from "zod";
import type { AppContext } from "../index";
import { RESP_429 } from "../lib/comun";
import { PULSO, SISTEMA } from "../fuentes/molde";
import { AVISO_ESTIMACION, PUERTOS, estadoNacional } from "./nacional";
import { CADA_MS, DATO, cifrasVuelos, minutosVuelos } from "./envivo";

const libre = z.record(z.string(), z.unknown());
const ok = (descripcion: string, esquema: z.ZodTypeAny) => ({ "200": { description: descripcion, ...contentJson(esquema) } });
const iso = (d: Date | number) => new Date(d).toISOString();
export const REGLA_ENTREGA = `Los tableros se leen solo mientras alguna página del observatorio está abierta y a la vista: cada ${CADA_MS / 1000} segundos los aeropuertos donde hay un vuelo por salir o por llegar, cada varios minutos los demás. Un aviso es un vuelo que su aeropuerto acaba de dar por despegado o por aterrizado. Entran al Protocolo DPM solo los de los nueve aeropuertos de ASUR, que son los que le ponen hora a cada despegue y a cada aterrizaje. Latencia de una entrega = de esa hora (o del momento en que se vio el cambio, si el tablero se adelantó) al instante en que el navegador confirma que recibió el aviso, con el reloj del servidor. No mide la posición de los aviones, que es una estimación.`;

export class VuelosMexico extends OpenAPIRoute {
  schema = {
    tags: ["vuelos"], operationId: "vuelos_mexico", summary: "Los vuelos que van en el aire sobre México, según los tableros de sus aeropuertos",
    description: `El tablero público de salidas y llegadas de ${PUERTOS.length} aeropuertos de México (AICM, y los de ASUR, OMA y GAP), junto. De cada vuelo que según esos tableros va en el aire: su aerolínea, de dónde salió y a dónde va, la hora en que despegó y la hora en que se le espera, y lo que dice de él cada aeropuerto (hora programada y corregida, terminal, sala, estatus). ${AVISO_ESTIMACION} Los tableros se leen solo mientras alguien mira una página del observatorio; consultar esta ruta no hace que se lean: responde con lo último que se leyó, y \`tableros\` dice de cuándo es lo de cada aeropuerto. No trae los vuelos entre aeropuertos sin tablero público (Santa Lucía, Tulum, Puebla y otros), ni los que solo cruzan el país.`,
    responses: { ...ok("Vuelos en el aire, aeropuertos y de cuándo es cada tablero.", libre), ...RESP_429 },
  };
  async handle(c: AppContext) { return estadoNacional(c.env, Date.now()); }
}

export class VuelosEntrega extends OpenAPIRoute {
  schema = {
    tags: ["vuelos"], operationId: "vuelos_entrega", summary: "Despegues y aterrizajes recién anunciados, quién mira y las latencias medidas",
    description: `El dato \`datos-mexico/${DATO}\` del Protocolo DPM. ${REGLA_ENTREGA} \`avisos\` trae los de la última hora, de todos los aeropuertos; los que no son de ASUR van con \`hora: null\`. Conexión: WebSocket en wss://api.datosmexico.org/api/v1/vuelos/en-vivo.`,
    responses: { ...ok("Cifras de la entrega y avisos de la última hora.", libre), ...RESP_429 },
  };
  async handle(c: AppContext) { return { regla: REGLA_ENTREGA, cada_ms: CADA_MS, ...(await cifrasVuelos(c.env)), dpm: { sistema: SISTEMA, dato: DATO, ficha: `${PULSO}/datos/${SISTEMA}/${DATO}` } }; }
}

export class VuelosEntregaMinutos extends OpenAPIRoute {
  schema = {
    tags: ["vuelos"], operationId: "vuelos_entrega_minutos", summary: "Registro de la entrega de avisos de vuelos, minuto por minuto (solo lectura)",
    description: "Un renglón por minuto cerrado hace más de dos con entregas a páginas a la vista: cuántas fueron, la peor latencia (ms, reloj del servidor), cuántos avisos con hora trajo la fuente y el que más tardó en verse, y si el minuto ya se reportó al pulso. Sin datos de visitantes. Hasta 35 días.",
    request: { query: z.object({ horas: z.coerce.number().int().min(1).max(840).optional() }) },
    responses: { ...ok("Minutos.", libre), ...RESP_429 },
  };
  async handle(c: AppContext) {
    const d = await this.getValidatedData<typeof this.schema>();
    const hasta = iso(Date.now() + 60_000), desde = iso(Date.now() - (d.query.horas ?? 24) * 3600_000);
    return { desde, regla: REGLA_ENTREGA, minutos: await minutosVuelos(c.env, desde, hasta) };
  }
}

/** Dirección pública de comprobación del dato (protocolo 0.4 §8 bis): última entrega y entregas de la última hora. */
export class VuelosComprobacionEntrega extends OpenAPIRoute {
  schema = { tags: ["vuelos"], operationId: "vuelos_comprobacion_entrega", summary: "Comprobación de cara pública de la entrega de avisos de vuelos para el pulso DPM", responses: { ...ok("Última entrega y entregas de la última hora.", z.object({ ultimo_refresco: z.string().nullable(), refrescos_ultima_hora: z.number().int() })), ...RESP_429 } };
  async handle(c: AppContext) { const x = await cifrasVuelos(c.env); return { ultimo_refresco: x.ultimo_refresco, refrescos_ultima_hora: x.refrescos_ultima_hora }; }
}

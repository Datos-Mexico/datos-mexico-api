import { OpenAPIRoute, contentJson } from "chanfana";
import { z } from "zod";
import type { AppContext } from "../index";
import { RESP_429 } from "../lib/comun";
import { API_PUBLICA, PULSO, SISTEMA } from "../fuentes/molde";
import { AGENTES, ASISTENTES, CATEGORIA_ASISTENTE, resumenAsistentes, serieAsistentes } from "./asistentes";
import { DATOS_CONTADOS, METODO, diasPublicos } from "./personas";
import { CLIENTE_DE_VERIFICACION, resumenConector } from "./conector";

const TAG = ["uso"];
const DATO = ASISTENTES.ficha.dato;

const QUE_CUENTA = "Cada vez que un asistente de inteligencia artificial leyó el observatorio porque una persona le preguntó algo, y obtuvo respuesta. Solo se cuentan las visitas que Cloudflare verifica como de un asistente que actúa por encargo (categoría «" + CATEGORIA_ASISTENTE + "»).";
const QUE_NO = "No es un número de personas ni de preguntas: una pregunta puede traer varias lecturas, y el observatorio no ve a quien pregunta. No cuenta a los robots que leen para entrenar modelos ni a los que arman índices de búsqueda. No cuenta lo que una persona lee del observatorio dentro de la respuesta de su asistente sin que el asistente venga.";

const Procedencia = z.object({
  quien_cuenta: z.string(), quien_verifica: z.string(), que_cuenta: z.string(), que_no: z.string(),
  asistentes_nombrados: z.array(z.object({ agente: z.string(), operador: z.string(), documento: z.string() })).describe("Los asistentes que se nombran por separado y el documento de su operador donde dice que ese agente lee por encargo de una persona. Los demás van como «otro»."),
});
const Dpm = z.object({ sistema: z.string(), dato: z.string(), ficha: z.string(), comprobacion: z.string() });
const procedencia = () => ({
  quien_cuenta: "Observatorio Datos México, en sus propios servidores",
  quien_verifica: "Cloudflare, que opera la red por la que llegan las visitas y verifica de dónde viene cada robot",
  que_cuenta: QUE_CUENTA, que_no: QUE_NO, asistentes_nombrados: AGENTES.map((a) => ({ ...a })),
});
const dpm = () => ({ sistema: SISTEMA, dato: DATO, ficha: `${PULSO}/datos/${SISTEMA}/${DATO}`, comprobacion: `${API_PUBLICA}${ASISTENTES.ficha.ruta_comprobacion}` });

export class UsoAsistentes extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "uso_asistentes",
    summary: "Lecturas del observatorio hechas por asistentes de inteligencia artificial a nombre de una persona",
    description: "Cuántas veces un asistente (ChatGPT, Claude, Perplexity u otro) vino a leer datosmexico.org o api.datosmexico.org porque una persona le preguntó algo. El observatorio anota cada una en su propia puerta en el momento en que ocurre, y dos veces por minuto pone la cuenta al día; solo entran las visitas que Cloudflare verifica como de un asistente. La unidad es la lectura: no es un número de personas ni de preguntas.",
    responses: {
      "200": { description: "Las lecturas contadas.", ...contentJson(z.object({
        procedencia: Procedencia, dpm: Dpm,
        contado_hasta: z.string().nullable().describe("Instante de la última cuenta que incluyó alguna lectura."),
        desde: z.string().nullable().describe("Instante de la primera lectura contada: antes de esa fecha no hay conteo."),
        ultima: z.string().nullable(),
        lecturas: z.object({ ultima_hora: z.number().int(), ultimas_24_horas: z.number().int(), ultimos_7_dias: z.number().int(), total: z.number().int() }),
        por_agente: z.array(z.object({ agente: z.string(), operador: z.string().nullable(), lecturas: z.number().int() })).describe("Últimos 7 días."),
        por_sitio: z.array(z.object({ sitio: z.string(), lecturas: z.number().int() })).describe("Últimos 7 días."),
        rutas: z.array(z.object({ sitio: z.string(), ruta: z.string(), lecturas: z.number().int() })).describe("Las 25 rutas más leídas en los últimos 7 días: lo que la gente le pregunta a su asistente y el observatorio responde."),
      })) },
      ...RESP_429,
    },
  };
  async handle(c: AppContext) {
    return { procedencia: procedencia(), dpm: dpm(), ...(await resumenAsistentes(c.env.DB_PLATAFORMA, new Date())) };
  }
}

export class UsoAsistentesSerie extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "uso_asistentes_serie",
    summary: "Lecturas de asistentes, hora por hora",
    description: "Las lecturas de asistentes de cada hora (UTC) de las últimas `horas`. Las horas sin lecturas van en cero.",
    request: { query: z.object({ horas: z.coerce.number().int().min(1).max(168).default(48).describe("Cuántas horas hacia atrás, de 1 a 168.") }) },
    responses: {
      "200": { description: "La serie.", ...contentJson(z.object({ procedencia: Procedencia, dpm: Dpm, horas: z.number().int(), serie: z.array(z.object({ hora: z.string(), lecturas: z.number().int() })) })) },
      ...RESP_429,
    },
  };
  async handle(c: AppContext) {
    const { query } = await this.getValidatedData<typeof this.schema>();
    return { procedencia: procedencia(), dpm: dpm(), horas: query.horas, serie: await serieAsistentes(c.env.DB_PLATAFORMA, new Date(), query.horas) };
  }
}

export class UsoPersonas extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "uso_personas",
    summary: "Personas distintas que el observatorio atendió, día por día",
    description: "El conteo diario que el observatorio le reporta al pulso del Protocolo DPM (§7): personas distintas que, en un día, abrieron una página del observatorio en un navegador o recibieron desde ella un dato en vivo (ECOBICI, el clima, el tablero de vuelos, las aeronaves). Desde el protocolo 0.12.0 al pulso se le reporta a todas (`reportadas` es igual a `personas`), con los datos en vivo que recibieron; antes solo a quien recibió un dato que tuvo clase ese día. De cada pedido se guarda solo una huella que sirve ese día (SHA-256 de la dirección y el navegador con una sal al azar); al cerrar el día se cuenta, y las huellas y la sal se borran. Nunca se guarda una dirección y en el navegador no se guarda nada. La cifra pública la enuncia el pulso, en `/dpm/v1/estado`.",
    responses: {
      "200": { description: "Los días contados.", ...contentJson(z.object({
        metodo: z.string(), datos: z.array(z.string()).describe("Los datos en vivo cuya entrega se anota por separado. Quien solo abre una página cuenta como persona y no agrega ningún dato."),
        que_no: z.string(),
        contando_desde: z.string().nullable().describe("Desde cuándo cuenta el observatorio. El día en que empezó quedó a medias y no se reporta."),
        pulso: z.string(),
        dias: z.array(z.object({ fecha: z.string().describe("Día civil de America/Mexico_City."), personas: z.number().int().describe("Personas distintas del día."), completo: z.boolean(), reportado_en: z.string().nullable().describe("Cuándo aceptó el pulso el conteo; `null` si aún no o si el día quedó a medias."), reportadas: z.number().int().nullable().describe("El número que se le dijo al pulso. Desde el protocolo 0.12.0 es igual a `personas`; en los días anteriores, quienes recibieron algún dato que tuvo clase ese día. `null` si aún no se reporta."), datos: z.array(z.string()).nullable().describe("Los datos en vivo que esas personas recibieron.") })),
      })) },
      ...RESP_429,
    },
  };
  async handle(c: AppContext) {
    return {
      metodo: METODO, datos: [...new Set(DATOS_CONTADOS.map((d) => d.dato))],
      que_no: "No cuenta a quien consulta la API con un programa propio ni a los robots. Una persona con dos navegadores, o que cambia de red, cuenta dos veces; dos personas con la misma red y el mismo navegador pueden contar una.",
      ...(await diasPublicos(c.env.DB_PLATAFORMA)), pulso: `${PULSO}/estado`,
    };
  }
}

export class UsoConector extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "uso_conector",
    summary: "Llamadas al conector del observatorio para asistentes de inteligencia artificial",
    description: "Cuántas veces un programa (un asistente de inteligencia artificial, casi siempre) usó una herramienta del conector del observatorio (`/mcp`, Model Context Protocol) para contestar: buscar datos, leer una ruta, lugares cerca de un punto, bicicletas cerca de un punto. Cada llamada se anota una vez, cuando ocurre. De la llamada se guarda cuándo fue, qué herramienta, cómo se llama a sí mismo el programa y si la herramienta entregó datos; los argumentos no se guardan nunca, porque pueden traer la ubicación de una persona. La unidad es la llamada: no es un número de personas ni de preguntas, y no se suma con las lecturas de asistentes.",
    responses: {
      "200": { description: "Las llamadas contadas.", ...contentJson(z.object({
        quien_cuenta: z.string(), que_cuenta: z.string(), que_no: z.string(), conector: z.string(),
        desde: z.string().nullable().describe("Instante de la primera llamada contada: antes de esa fecha no hay conteo."),
        ultima: z.string().nullable(),
        llamadas: z.object({ ultima_hora: z.number().int(), ultimas_24_horas: z.number().int(), ultimos_7_dias: z.number().int(), total: z.number().int() }),
        por_herramienta: z.array(z.object({ herramienta: z.string(), llamadas: z.number().int(), con_datos: z.number().int().describe("En cuántas la herramienta entregó datos; en las demás contestó con un error (un argumento que no servía, un dato que no existe).") })).describe("Últimos 7 días."),
        por_cliente: z.array(z.object({ cliente: z.string(), llamadas: z.number().int() })).describe("Últimos 7 días. El nombre es el que el programa declara de sí mismo: no está verificado."),
      })) },
      ...RESP_429,
    },
  };
  async handle(c: AppContext) {
    return {
      quien_cuenta: "Observatorio Datos México, en sus propios servidores",
      que_cuenta: "Cada llamada a una herramienta del conector que llegó bien formada, haya entregado datos o no.",
      que_no: `No es un número de personas ni de preguntas: una pregunta puede traer varias llamadas. Nadie verifica quién llama: el conector es público y cualquier programa puede usarlo, así que el nombre del cliente es lo que el programa dice de sí. No se cuentan las comprobaciones del propio observatorio (cliente «${CLIENTE_DE_VERIFICACION}»). No se suma con las lecturas de asistentes, que son visitas verificadas por Cloudflare.`,
      conector: `${API_PUBLICA}/mcp`,
      ...(await resumenConector(c.env.DB_PLATAFORMA, new Date())),
    };
  }
}

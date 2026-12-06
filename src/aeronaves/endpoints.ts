import { OpenAPIRoute, contentJson } from "chanfana";
import { z } from "zod";
import type { AppContext } from "../index";
import { fila, filas } from "../lib/db";
import { RESP_429 } from "../lib/comun";
import { ESCALONES, PULSO, SISTEMA } from "../fuentes/molde";
import { AERONAVES, ATRIBUCION, CENTRO, RADIO_NM } from "./fuente";

const TAG = ["aeronaves"];
const { ficha } = AERONAVES;
const Procedencia = z.object({ fuente: z.string(), fuente_url: z.string(), escalon: z.object({ numero: z.number().int(), nombre: z.string(), motivo: z.string() }), licencia: z.string(), licencia_url: z.string(), atribucion: z.string() });
const procedencia = { fuente: ficha.fuente, fuente_url: ficha.fuente_url, escalon: { numero: ficha.escalon, nombre: ESCALONES[ficha.escalon], motivo: ficha.escalon_motivo }, licencia: ficha.licencia, licencia_url: ficha.licencia_url, atribucion: ATRIBUCION };
const Dpm = z.object({ sistema: z.string(), dato: z.string(), ficha: z.string() });
const dpm = { sistema: SISTEMA, dato: ficha.dato, ficha: `${PULSO}/datos/${SISTEMA}/${ficha.dato}` };
const Aeronave = z.object({
  vuelo: z.string().nullable().describe("Indicativo de llamada que transmite la aeronave."),
  tipo: z.string().nullable().describe("Designador de tipo OACI, de la base de la fuente."),
  categoria: z.string().nullable().describe("Categoría del emisor, A0 a D7."),
  lat: z.number(), lon: z.number(),
  alt_ft: z.number().int().nullable().describe("Altitud barométrica en pies; `null` si está en tierra o no la transmite."),
  en_tierra: z.boolean(), vel_kt: z.number().nullable().describe("Velocidad respecto al suelo, en nudos."), rumbo: z.number().nullable().describe("Rumbo verdadero sobre el suelo, en grados."),
  posicion_en: z.string().describe("Instante de la posición según la fuente, al segundo. No es el instante de la lectura."),
  origen: z.string().nullable().describe("Cómo obtuvo la fuente la posición: `adsb_icao`, `mlat`, `tisb_icao`…"),
});
type FilaAeronave = Omit<z.infer<typeof Aeronave>, "en_tierra"> & { en_tierra: number };
type FilaLectura = { leido_en: string; generado_en: string; aeronaves: number; nuevas: number; omitidas: number; ilegibles: number };

export class AeronavesAhora extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "aeronaves_ahora", summary: "Aeronaves en vuelo alrededor de la Ciudad de México, según la última lectura",
    description: "Las aeronaves con posición vigente a 250 millas náuticas (unos 463 km) del Zócalo de la Ciudad de México, tal como llegaron en la última lectura correcta que el observatorio hizo de adsb.lol, una red de receptores ADS-B de voluntarios. Cada posición trae su propio instante: una aeronave puede llevar hasta 60 segundos sin transmitir y seguir en la lista. La lista no es el tráfico completo: solo aparece lo que algún receptor de la red alcanzó a oír. No se publican la matrícula ni las aeronaves que la fuente marca como militares o con petición de privacidad; `omitidas` dice cuántas fueron. La clase del dato la fija el pulso del Protocolo DPM y se lee en `dpm.ficha`.",
    responses: { "200": { description: "Última lectura y sus aeronaves.", ...contentJson(z.object({
      procedencia: Procedencia, centro: z.object({ lat: z.number(), lon: z.number(), nombre: z.string() }), radio_nm: z.number().int(),
      lectura: z.object({ leido_en: z.string().describe("Instante en que el observatorio leyó la fuente."), generado_en: z.string().describe("Instante en que la fuente dice haber generado la respuesta."), aeronaves: z.number().int(), omitidas: z.number().int().describe("Militares o con petición de privacidad: no se guardan ni se publican."), ilegibles: z.number().int().describe("Sin posición vigente o con datos fuera de rango.") }).nullable(),
      refresco_ms: z.number().int().describe("Cada cuánto vuelve el observatorio por el dato."), dpm: Dpm, aeronaves: z.array(Aeronave),
    })) }, ...RESP_429 },
  };
  async handle(c: AppContext) {
    const lectura = await fila<FilaLectura>(c.env.DB_PLATAFORMA, "SELECT leido_en, generado_en, aeronaves, nuevas, omitidas, ilegibles FROM aeronaves_lecturas ORDER BY leido_en DESC LIMIT 1");
    // De cada aeronave, su posición más reciente; entran las que la fuente daba por vigentes en la última lectura (60 s).
    const aeronaves = lectura ? await filas<FilaAeronave>(c.env.DB_PLATAFORMA, "SELECT vuelo, tipo, categoria, lat, lon, alt_ft, en_tierra, vel_kt, rumbo, MAX(posicion_en) AS posicion_en, origen FROM aeronaves_posiciones WHERE posicion_en >= ? GROUP BY hex ORDER BY posicion_en DESC", [new Date(Date.parse(lectura.generado_en) - 61_000).toISOString()]) : [];
    return {
      procedencia, centro: CENTRO, radio_nm: RADIO_NM,
      lectura: lectura ? { leido_en: lectura.leido_en, generado_en: lectura.generado_en, aeronaves: lectura.aeronaves, omitidas: lectura.omitidas, ilegibles: lectura.ilegibles } : null,
      refresco_ms: ficha.cadencia_ms, dpm, aeronaves: aeronaves.map((a) => ({ ...a, en_tierra: a.en_tierra === 1 })),
    };
  }
}

export class AeronavesSerie extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "aeronaves_serie", summary: "Cuántas aeronaves había en cada lectura",
    description: "Una fila por lectura correcta: el instante, cuántas aeronaves con posición vigente había en el círculo y cuántas se omitieron. `horas` de 1 a 168 (por omisión 24).",
    request: { query: z.object({ horas: z.number().int().min(1).max(168).default(24).optional() }) },
    responses: { "200": { description: "Lecturas de las últimas horas, de la más antigua a la más reciente.", ...contentJson(z.object({ procedencia: Procedencia, desde: z.string(), dpm: Dpm, lecturas: z.array(z.object({ leido_en: z.string(), aeronaves: z.number().int(), omitidas: z.number().int() })) })) }, ...RESP_429 },
  };
  async handle(c: AppContext) {
    const horas = Math.min(168, Math.max(1, Math.trunc(Number(c.req.query("horas") ?? 24)) || 24));
    const desde = new Date(Date.now() - horas * 3600_000).toISOString();
    const lecturas = await filas<{ leido_en: string; aeronaves: number; omitidas: number }>(c.env.DB_PLATAFORMA, "SELECT leido_en, aeronaves, omitidas FROM aeronaves_lecturas WHERE leido_en >= ? ORDER BY leido_en", [desde]);
    return { procedencia, desde, dpm, lecturas };
  }
}

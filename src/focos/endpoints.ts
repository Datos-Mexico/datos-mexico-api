import { OpenAPIRoute, contentJson } from "chanfana";
import { z } from "zod";
import type { AppContext } from "../index";
import { fila, filas } from "../lib/db";
import { RESP_429 } from "../lib/comun";
import { ESCALONES, PULSO, SISTEMA } from "../fuentes/molde";
import { ARCHIVOS, ATRIBUCION, AVISO, FOCOS } from "./fuente";
import { ENTIDADES } from "./entidades-nombres";

const TAG = ["focos"];
const { ficha } = FOCOS;
const LIMITE_LISTA = 5_000;
const POR_MUNICIPIO = 20;
const nombreDe = new Map(ENTIDADES);
// Los nombres de los 2,478 municipios se cargan la primera vez que una respuesta los necesita.
let nombresMunicipio: Promise<Map<string, string>> | null = null;
const municipios = () => (nombresMunicipio ??= import("./municipios-nombres").then(({ MUNICIPIOS }) => new Map(MUNICIPIOS)));
const Procedencia = z.object({ fuente: z.string(), fuente_url: z.string(), escalon: z.object({ numero: z.number().int(), nombre: z.string(), motivo: z.string() }), licencia: z.string(), licencia_url: z.string(), atribucion: z.string(), aviso: z.string(), territorio: z.string() });
const procedencia = {
  fuente: ficha.fuente, fuente_url: ficha.fuente_url, escalon: { numero: ficha.escalon, nombre: ESCALONES[ficha.escalon], motivo: ficha.escalon_motivo }, licencia: ficha.licencia, licencia_url: ficha.licencia_url, atribucion: ATRIBUCION, aviso: AVISO,
  territorio: "Cada foco se asigna a su entidad y a su municipio con los contornos del Marco Geoestadístico 2025 del INEGI, simplificados a 100 m. A 200 m o menos de un borde pueden diferir de los que darían los contornos íntegros. Los focos fuera de las 32 entidades (otros países y el mar) no se guardan.",
};
const Dpm = z.object({ sistema: z.string(), dato: z.string(), ficha: z.string() });
const dpm = { sistema: SISTEMA, dato: ficha.dato, ficha: `${PULSO}/datos/${SISTEMA}/${ficha.dato}` };
const ArchivoLeido = z.object({
  archivo: z.string(), plataforma: z.string(), instrumento: z.string(), resolucion_m: z.number().int(),
  modificado: z.string().nullable().describe("Fecha de modificación que la fuente declara para la versión leída."), leido_en: z.string().nullable().describe("Cuándo bajó el observatorio esa versión; `null` si todavía no lo ha leído."),
  filas: z.number().int().nullable().describe("Focos en el archivo, en toda la región."), en_mexico: z.number().int().nullable(), fuera: z.number().int().nullable().describe("Otros países y el mar: no se guardan."),
  ilegibles: z.number().int().nullable(), paso_mas_reciente: z.string().nullable().describe("Instante del paso de satélite más reciente que trae el archivo."),
});
const Foco = z.object({
  lat: z.number(), lon: z.number(), adquirido_en: z.string().describe("Instante del paso del satélite (UTC, al minuto)."), satelite: z.string().describe("N20 o N21 (VIIRS, 375 m) o A (MODIS en Aqua, 1 km)."),
  entidad: z.string().describe("Clave INEGI de la entidad."), borde: z.boolean().describe("`true` si la entidad se asignó por cercanía: a 100 m o menos del contorno simplificado."),
  municipio: z.string().nullable().describe("Clave geoestadística del municipio (entidad + municipio, cinco dígitos); `null` mientras un foco anterior al cruce no se completa."),
  municipio_nombre: z.string().nullable().describe("Nombre del municipio, como lo da el INEGI."),
  confianza: z.string().nullable().describe("VIIRS: `low`, `nominal` o `high`. MODIS: de 0 a 100."), frp_mw: z.number().nullable().describe("Potencia radiativa del fuego en el píxel, en megawatts."),
  dia_noche: z.string().nullable().describe("`D` o `N`."), visto_en: z.string().describe("Lectura en que el observatorio lo vio por primera vez."), latencia_s: z.number().int().nullable().describe("Segundos entre el paso del satélite y esa lectura; `null` en la carga inicial."),
});
type FilaArchivo = { archivo: string; modificado: string | null; leido_en: string; filas: number; en_mexico: number; fuera: number; ilegibles: number; adquirido_max: string | null };
type FilaFoco = Omit<z.infer<typeof Foco>, "borde" | "municipio_nombre"> & { borde: number };

async function archivosLeidos(db: D1Database) {
  const leidos = new Map((await filas<FilaArchivo>(db, "SELECT archivo, modificado, leido_en, filas, en_mexico, fuera, ilegibles, adquirido_max FROM focos_archivos")).map((r) => [r.archivo, r]));
  return ARCHIVOS.map((a) => {
    const l = leidos.get(a.archivo);
    return { archivo: a.archivo, plataforma: a.plataforma, instrumento: a.instrumento, resolucion_m: a.resolucion_m, modificado: l?.modificado ?? null, leido_en: l?.leido_en ?? null, filas: l?.filas ?? null, en_mexico: l?.en_mexico ?? null, fuera: l?.fuera ?? null, ilegibles: l?.ilegibles ?? null, paso_mas_reciente: l?.adquirido_max ?? null };
  });
}
const entero = (v: string | undefined, min: number, max: number, omision: number) => Math.min(max, Math.max(min, Math.trunc(Number(v ?? omision)) || omision));

export class FocosAhora extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "focos_ahora", summary: "Focos de calor detectados sobre México en las últimas horas",
    description: "Los focos de calor que los satélites detectaron sobre las 32 entidades en las últimas `horas` (de 1 a 168; por omisión 24), contados por entidad y por satélite, y la lista de los más recientes (hasta 5,000). Un foco es una anomalía térmica en un píxel: puede ser un incendio, una quema agrícola, un quemador industrial o un volcán; la posición es el centro del píxel. La fuente es NASA FIRMS (VIIRS en NOAA-20 y NOAA-21, MODIS en Aqua). No es un dato por minuto y no se presume: los satélites pasan en general dos veces al día y la fuente publica cada paso a más tardar unas horas después. Cada foco trae cuándo pasó el satélite y cuándo lo vio el observatorio. `entidad` (clave INEGI de dos dígitos) o `municipio` (cinco dígitos) limitan la lista y los conteos. `por_municipio` trae los 20 municipios con más focos de la ventana.",
    request: { query: z.object({ horas: z.number().int().min(1).max(168).default(24).optional(), entidad: z.string().regex(/^\d{2}$/).optional(), municipio: z.string().regex(/^\d{5}$/).optional() }) },
    responses: { "200": { description: "Conteos y focos de la ventana.", ...contentJson(z.object({
      procedencia: Procedencia, archivos: z.array(ArchivoLeido), ventana: z.object({ desde: z.string(), horas: z.number().int(), entidad: z.string().nullable(), municipio: z.string().nullable() }),
      total: z.number().int(), paso_mas_reciente: z.string().nullable().describe("El paso de satélite más reciente con algún foco en la ventana."),
      por_entidad: z.array(z.object({ clave: z.string(), nombre: z.string(), focos: z.number().int() })),
      por_municipio: z.array(z.object({ clave: z.string(), nombre: z.string(), entidad: z.string(), entidad_nombre: z.string(), focos: z.number().int() })).describe("Los 20 municipios con más focos en la ventana."), por_satelite: z.array(z.object({ satelite: z.string(), focos: z.number().int() })),
      refresco_ms: z.number().int().describe("Cada cuánto pregunta el observatorio a la fuente."), dpm: Dpm, truncado: z.boolean().describe("`true` si la ventana tiene más focos que los 5,000 de la lista; los conteos siempre son completos."), focos: z.array(Foco),
    })) }, ...RESP_429 },
  };
  async handle(c: AppContext) {
    const db = c.env.DB_PLATAFORMA;
    const horas = entero(c.req.query("horas"), 1, 168, 24);
    const ent = /^\d{2}$/.test(c.req.query("entidad") ?? "") ? (c.req.query("entidad") as string) : null;
    const mun = /^\d{5}$/.test(c.req.query("municipio") ?? "") ? (c.req.query("municipio") as string) : null;
    const desde = new Date(Date.now() - horas * 3600_000).toISOString();
    const donde = `adquirido_en >= ?${ent ? " AND entidad = ?" : ""}${mun ? " AND municipio = ?" : ""}`, args = [desde, ...(ent ? [ent] : []), ...(mun ? [mun] : [])];
    const [archivos, porEntidad, porMunicipio, porSatelite, resumen, lista, nombres] = await Promise.all([
      archivosLeidos(db),
      filas<{ entidad: string; focos: number }>(db, `SELECT entidad, COUNT(*) AS focos FROM focos_calor WHERE ${donde} GROUP BY entidad ORDER BY focos DESC, entidad`, args),
      filas<{ municipio: string; focos: number }>(db, `SELECT municipio, COUNT(*) AS focos FROM focos_calor WHERE ${donde} AND municipio IS NOT NULL GROUP BY municipio ORDER BY focos DESC, municipio LIMIT ${POR_MUNICIPIO}`, args),
      filas<{ satelite: string; focos: number }>(db, `SELECT satelite, COUNT(*) AS focos FROM focos_calor WHERE ${donde} GROUP BY satelite ORDER BY satelite`, args),
      fila<{ total: number; ultimo: string | null }>(db, `SELECT COUNT(*) AS total, MAX(adquirido_en) AS ultimo FROM focos_calor WHERE ${donde}`, args),
      filas<FilaFoco>(db, `SELECT lat, lon, adquirido_en, satelite, entidad, borde, municipio, confianza, frp_mw, dia_noche, visto_en, latencia_s FROM focos_calor WHERE ${donde} ORDER BY adquirido_en DESC, satelite, lat, lon LIMIT ${LIMITE_LISTA}`, args),
      municipios(),
    ]);
    const total = resumen?.total ?? 0;
    return {
      procedencia, archivos, ventana: { desde, horas, entidad: ent, municipio: mun }, total, paso_mas_reciente: resumen?.ultimo ?? null,
      por_entidad: porEntidad.map((e) => ({ clave: e.entidad, nombre: nombreDe.get(e.entidad) ?? e.entidad, focos: e.focos })),
      por_municipio: porMunicipio.map((m) => ({ clave: m.municipio, nombre: nombres.get(m.municipio) ?? m.municipio, entidad: m.municipio.slice(0, 2), entidad_nombre: nombreDe.get(m.municipio.slice(0, 2)) ?? m.municipio.slice(0, 2), focos: m.focos })),
      por_satelite: porSatelite,
      refresco_ms: ficha.cadencia_ms, dpm, truncado: total > lista.length, focos: lista.map((f) => ({ ...f, borde: f.borde === 1, municipio_nombre: f.municipio ? nombres.get(f.municipio) ?? null : null })),
    };
  }
}

export class FocosSerie extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "focos_serie", summary: "Focos de calor por día y la latencia medida de la fuente",
    description: "Una fila por día (UTC, según el paso del satélite) de los últimos `dias` (de 1 a 366; por omisión 30): cuántos focos hubo sobre las 32 entidades y, de los que el observatorio vio llegar, cuánto tardó la fuente en entregarlos (segundos entre el paso del satélite y la lectura en que aparecieron: mínima, media y máxima). La fuente declara que publica a más tardar 3 horas después del paso y que sus archivos cambian cada hora; aquí queda lo medido. `entidad` (dos dígitos) o `municipio` (cinco) limitan la serie.",
    request: { query: z.object({ dias: z.number().int().min(1).max(366).default(30).optional(), entidad: z.string().regex(/^\d{2}$/).optional(), municipio: z.string().regex(/^\d{5}$/).optional() }) },
    responses: { "200": { description: "Días con focos, del más antiguo al más reciente.", ...contentJson(z.object({
      procedencia: Procedencia, desde: z.string(), entidad: z.string().nullable(), municipio: z.string().nullable(), dpm: Dpm,
      dias: z.array(z.object({ dia: z.string(), focos: z.number().int(), latencia_s: z.object({ medidos: z.number().int().describe("Focos de ese día con latencia medida."), minima: z.number().int().nullable(), media: z.number().int().nullable(), maxima: z.number().int().nullable() }) })),
    })) }, ...RESP_429 },
  };
  async handle(c: AppContext) {
    const dias = entero(c.req.query("dias"), 1, 366, 30);
    const ent = /^\d{2}$/.test(c.req.query("entidad") ?? "") ? (c.req.query("entidad") as string) : null;
    const mun = /^\d{5}$/.test(c.req.query("municipio") ?? "") ? (c.req.query("municipio") as string) : null;
    const desde = `${new Date(Date.now() - (dias - 1) * 86_400_000).toISOString().slice(0, 10)}T00:00:00.000Z`;
    const rs = await filas<{ dia: string; focos: number; medidos: number | null; minima: number | null; media: number | null; maxima: number | null }>(c.env.DB_PLATAFORMA,
      `SELECT substr(adquirido_en, 1, 10) AS dia, COUNT(*) AS focos, SUM(latencia_s IS NOT NULL) AS medidos, MIN(latencia_s) AS minima, CAST(ROUND(AVG(latencia_s)) AS INTEGER) AS media, MAX(latencia_s) AS maxima FROM focos_calor WHERE adquirido_en >= ?${ent ? " AND entidad = ?" : ""}${mun ? " AND municipio = ?" : ""} GROUP BY dia ORDER BY dia`, [desde, ...(ent ? [ent] : []), ...(mun ? [mun] : [])]);
    return { procedencia, desde, entidad: ent, municipio: mun, dpm, dias: rs.map((r) => ({ dia: r.dia, focos: r.focos, latencia_s: { medidos: r.medidos ?? 0, minima: r.minima, media: r.media, maxima: r.maxima } })) };
  }
}

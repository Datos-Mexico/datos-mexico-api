import { OpenAPIRoute, contentJson } from "chanfana";
import { z } from "zod";
import type { AppContext } from "../index";
import { fila, filas } from "../lib/db";
import { RESP_429 } from "../lib/comun";
import { ErrorHttp } from "../lib/errores";
import { ESCALONES, PULSO, SISTEMA } from "../fuentes/molde";
import { ATRIBUCION, ECOBICI } from "./fuente";

const TAG = ["ecobici"];
const { ficha } = ECOBICI;
const PUNTOS_MAX = 1_500;          // puntos que puede traer una serie
const CAMBIOS_MAX = 2_000;         // cambios que puede traer la historia de una estación
const PASOS = [1, 5, 15, 60];      // minutos por punto de la serie
// Los nombres de las alcaldías salen de los 2,478 municipios del INEGI y se cargan la primera vez que una respuesta los necesita.
let nombresMunicipio: Promise<Map<string, string>> | null = null;
const municipios = () => (nombresMunicipio ??= import("../focos/municipios-nombres").then(({ MUNICIPIOS }) => new Map(MUNICIPIOS)));
const Procedencia = z.object({ fuente: z.string(), fuente_url: z.string(), escalon: z.object({ numero: z.number().int(), nombre: z.string(), motivo: z.string() }), licencia: z.string(), licencia_url: z.string(), atribucion: z.string(), aviso: z.string() });
const procedencia = {
  fuente: ficha.fuente, fuente_url: ficha.fuente_url, escalon: { numero: ficha.escalon, nombre: ESCALONES[ficha.escalon], motivo: ficha.escalon_motivo }, licencia: ficha.licencia, licencia_url: ficha.licencia_url, atribucion: ATRIBUCION,
  aviso: "Son las bicicletas y los anclajes que la fuente reporta en cada cicloestación, no un conteo propio. Una bicicleta «disponible» puede no estar en condiciones de uso aunque la fuente no la marque como descompuesta. La alcaldía de cada estación se asigna con los contornos del Marco Geoestadístico 2025 del INEGI.",
};
const Dpm = z.object({ sistema: z.string(), dato: z.string(), ficha: z.string() });
const dpm = { sistema: SISTEMA, dato: ficha.dato, ficha: `${PULSO}/datos/${SISTEMA}/${ficha.dato}` };
const LecturaZ = z.object({
  leido_en: z.string().describe("Instante en que el observatorio leyó la fuente."), actualizado_en: z.string().describe("Instante en que la fuente dice haber actualizado lo que entregó."),
  edad_s: z.number().int().describe("Segundos entre esa actualización y la lectura."), cambios: z.number().int().describe("Estaciones cuyo estado cambió respecto de la lectura anterior."),
});
const Totales = z.object({
  estaciones: z.number().int(), en_servicio: z.number().int().describe("Estaciones que están rentando."), capacidad: z.number().int().nullable().describe("Anclajes de las estaciones con ficha."),
  bicis: z.number().int().describe("Bicicletas disponibles para rentar."), descompuestas: z.number().int().describe("Bicicletas ancladas que la fuente marca como no disponibles."),
  anclajes: z.number().int().describe("Anclajes libres para devolver."), anclajes_descompuestos: z.number().int(),
});
const EstacionZ = z.object({
  estacion: z.string().describe("Identificador de la estación en la fuente."), clave: z.string().nullable().describe("Número de la cicloestación: el «710» de «CE-710»."), nombre: z.string().nullable(),
  lat: z.number().nullable(), lon: z.number().nullable(), capacidad: z.number().int().nullable(),
  alcaldia: z.string().nullable().describe("Clave geoestadística de la alcaldía (cinco dígitos)."), alcaldia_nombre: z.string().nullable(),
  bicis: z.number().int(), descompuestas: z.number().int(), anclajes: z.number().int(), anclajes_descompuestos: z.number().int(),
  renta: z.boolean(), recibe: z.boolean(), instalada: z.boolean(),
  reportado_en: z.string().nullable().describe("Último reporte de la estación según la fuente, cuando el observatorio vio este estado."),
  cambio_en: z.string().describe("Lectura del observatorio en que se vio este estado por primera vez: lleva así desde entonces."),
});
type FilaEstacion = Omit<z.infer<typeof EstacionZ>, "renta" | "recibe" | "instalada" | "alcaldia_nombre"> & { renta: number; recibe: number; instalada: number };
type FilaLectura = { leido_en: string; actualizado_en: string; edad_s: number; cambios: number; estaciones: number; en_servicio: number; bicis: number; descompuestas: number; anclajes: number; anclajes_descompuestos: number };
const SELECT_ESTACION = "SELECT e.estacion, s.clave, s.nombre, s.lat, s.lon, s.capacidad, s.alcaldia, e.bicis, e.descompuestas, e.anclajes, e.anclajes_descompuestos, e.renta, e.recibe, e.instalada, e.reportado_en, e.cambio_en FROM ecobici_estado e LEFT JOIN ecobici_estaciones s ON s.estacion = e.estacion";
const comoEstacion = (f: FilaEstacion, nombres: Map<string, string>) => ({ ...f, alcaldia_nombre: f.alcaldia ? nombres.get(f.alcaldia) ?? null : null, renta: f.renta === 1, recibe: f.recibe === 1, instalada: f.instalada === 1 });

export class EcobiciAhora extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "ecobici_ahora", summary: "Bicicletas y anclajes disponibles en cada cicloestación de ECOBICI, según la última lectura",
    description: "El estado de cada cicloestación de ECOBICI (Ciudad de México) tal como lo entregó la fuente pública del sistema en la última lectura correcta del observatorio, que vuelve por él cada 20 segundos. `lectura` dice cuándo se leyó y cuándo dice la fuente que actualizó lo que entregó. Con `alcaldia` (clave geoestadística de cinco dígitos, por ejemplo `09015`) se limita a una alcaldía. La clase del dato la fija el pulso del Protocolo DPM y se lee en `dpm.ficha`.",
    request: { query: z.object({ alcaldia: z.string().regex(/^\d{5}$/).optional() }) },
    responses: { "200": { description: "Última lectura y sus estaciones.", ...contentJson(z.object({
      procedencia: Procedencia, lectura: LecturaZ.nullable(), totales: Totales,
      por_alcaldia: z.array(z.object({ alcaldia: z.string().nullable(), nombre: z.string().nullable(), estaciones: z.number().int(), capacidad: z.number().int().nullable(), bicis: z.number().int(), descompuestas: z.number().int(), anclajes: z.number().int() })),
      refresco_ms: z.number().int().describe("Cada cuánto vuelve el observatorio por el dato."), dpm: Dpm, estaciones: z.array(EstacionZ),
    })) }, ...RESP_429 },
  };
  async handle(c: AppContext) {
    const alcaldia = /^\d{5}$/.test(c.req.query("alcaldia") ?? "") ? c.req.query("alcaldia")! : null;
    const db = c.env.DB_PLATAFORMA, nombres = await municipios();
    const lectura = await fila<FilaLectura>(db, "SELECT leido_en, actualizado_en, edad_s, cambios, estaciones, en_servicio, bicis, descompuestas, anclajes, anclajes_descompuestos FROM ecobici_lecturas ORDER BY leido_en DESC LIMIT 1");
    const todas = (await filas<FilaEstacion>(db, `${SELECT_ESTACION} WHERE e.en_fuente = 1 ORDER BY CAST(s.clave AS INTEGER), e.estacion`)).map((f) => comoEstacion(f, nombres));
    const estaciones = alcaldia ? todas.filter((e) => e.alcaldia === alcaldia) : todas;
    const grupos = new Map<string, { alcaldia: string | null; nombre: string | null; estaciones: number; capacidad: number | null; bicis: number; descompuestas: number; anclajes: number }>();
    for (const e of todas) {
      const g = grupos.get(e.alcaldia ?? "") ?? { alcaldia: e.alcaldia, nombre: e.alcaldia_nombre, estaciones: 0, capacidad: null, bicis: 0, descompuestas: 0, anclajes: 0 };
      g.estaciones++; g.bicis += e.bicis; g.descompuestas += e.descompuestas; g.anclajes += e.anclajes; if (e.capacidad !== null) g.capacidad = (g.capacidad ?? 0) + e.capacidad;
      grupos.set(e.alcaldia ?? "", g);
    }
    const suma = (f: (e: (typeof estaciones)[number]) => number) => estaciones.reduce((n, e) => n + f(e), 0);
    return {
      procedencia, lectura: lectura ? { leido_en: lectura.leido_en, actualizado_en: lectura.actualizado_en, edad_s: lectura.edad_s, cambios: lectura.cambios } : null,
      totales: { estaciones: estaciones.length, en_servicio: suma((e) => (e.renta ? 1 : 0)), capacidad: estaciones.some((e) => e.capacidad !== null) ? suma((e) => e.capacidad ?? 0) : null, bicis: suma((e) => e.bicis), descompuestas: suma((e) => e.descompuestas), anclajes: suma((e) => e.anclajes), anclajes_descompuestos: suma((e) => e.anclajes_descompuestos) },
      por_alcaldia: [...grupos.values()].sort((a, b) => b.estaciones - a.estaciones),
      refresco_ms: ficha.cadencia_ms, dpm, estaciones,
    };
  }
}

export class EcobiciSerie extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "ecobici_serie", summary: "Bicicletas disponibles en todo el sistema a lo largo del tiempo",
    description: "La suma de todas las cicloestaciones en cada tramo de tiempo, a partir de las lecturas del observatorio: bicicletas disponibles (promedio, mínimo y máximo del tramo), anclajes libres, estaciones en servicio y cuántos cambios de estado se vieron. `horas` de 1 a 168 (por omisión 24). `paso` es la duración de cada tramo en minutos: 1, 5, 15 o 60; si no se da, o si daría más de 1,500 puntos, se elige el menor que quepa.",
    request: { query: z.object({ horas: z.number().int().min(1).max(168).default(24).optional(), paso: z.number().int().optional() }) },
    responses: { "200": { description: "Serie del sistema, del tramo más antiguo al más reciente.", ...contentJson(z.object({
      procedencia: Procedencia, desde: z.string(), paso_min: z.number().int(), dpm: Dpm,
      puntos: z.array(z.object({ desde: z.string().describe("Inicio del tramo."), lecturas: z.number().int(), bicis: z.number().describe("Promedio del tramo."), bicis_min: z.number().int(), bicis_max: z.number().int(), descompuestas: z.number(), anclajes: z.number(), en_servicio: z.number().int().describe("Mínimo del tramo."), cambios: z.number().int(), edad_max_s: z.number().int().describe("La mayor antigüedad con que la fuente entregó una lectura del tramo.") })),
    })) }, ...RESP_429 },
  };
  async handle(c: AppContext) {
    const horas = Math.min(168, Math.max(1, Math.trunc(Number(c.req.query("horas") ?? 24)) || 24));
    const pedido = Math.trunc(Number(c.req.query("paso")));
    const cabe = (p: number) => (horas * 60) / p <= PUNTOS_MAX;
    const paso = PASOS.includes(pedido) && cabe(pedido) ? pedido : PASOS.find((p) => p >= (PASOS.includes(pedido) ? pedido : 1) && cabe(p)) ?? 60;
    const desdeMs = Math.floor((Date.now() - horas * 3600_000) / (paso * 60_000)) * paso * 60_000, desde = new Date(desdeMs).toISOString();
    const puntos = await filas<{ tramo: number; lecturas: number; bicis: number; bicis_min: number; bicis_max: number; descompuestas: number; anclajes: number; en_servicio: number; cambios: number; edad_max_s: number }>(c.env.DB_PLATAFORMA,
      "SELECT CAST(strftime('%s', leido_en) AS INTEGER) / CAST(? AS INTEGER) AS tramo, COUNT(*) AS lecturas, ROUND(AVG(bicis), 1) AS bicis, MIN(bicis) AS bicis_min, MAX(bicis) AS bicis_max, ROUND(AVG(descompuestas), 1) AS descompuestas, ROUND(AVG(anclajes), 1) AS anclajes, MIN(en_servicio) AS en_servicio, SUM(cambios) AS cambios, MAX(edad_s) AS edad_max_s FROM ecobici_lecturas WHERE leido_en >= ? GROUP BY tramo ORDER BY tramo", [paso * 60, desde]);
    return { procedencia, desde, paso_min: paso, dpm, puntos: puntos.map(({ tramo, ...p }) => ({ desde: new Date(tramo * paso * 60_000).toISOString(), ...p })) };
  }
}

export class EcobiciEstacion extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "ecobici_estacion", summary: "La historia de una cicloestación: cada cambio de su estado",
    description: "El estado vigente de una cicloestación y cada cambio que el observatorio le vio en las últimas `horas` (1 a 168; por omisión 24), del más reciente al más antiguo, hasta 2,000. La fuente no da historia: esta serie existe desde que el observatorio la guarda. `estacion` es el identificador que le da la fuente (el que trae `/api/v1/ecobici/ahora`).",
    request: { params: z.object({ estacion: z.string() }), query: z.object({ horas: z.number().int().min(1).max(168).default(24).optional() }) },
    responses: { "200": { description: "La estación y sus cambios.", ...contentJson(z.object({
      procedencia: Procedencia, dpm: Dpm, estacion: EstacionZ, desde: z.string(), truncado: z.boolean(),
      cambios: z.array(z.object({ visto_en: z.string().describe("Lectura del observatorio en que se vio el cambio."), reportado_en: z.string().nullable(), bicis: z.number().int(), descompuestas: z.number().int(), anclajes: z.number().int(), anclajes_descompuestos: z.number().int(), renta: z.boolean(), recibe: z.boolean(), en_fuente: z.boolean().describe("`false` si la estación dejó de venir en la fuente."), inicial: z.boolean().describe("`true` si es el estado con que el observatorio conoció la estación, no un cambio observado.") })),
    })) }, "404": { description: "El observatorio no conoce esa estación.", ...contentJson(z.object({ detail: z.string() })) }, ...RESP_429 },
  };
  async handle(c: AppContext) {
    const id = c.req.param("estacion"), db = c.env.DB_PLATAFORMA;
    const f = await fila<FilaEstacion>(db, `${SELECT_ESTACION} WHERE e.estacion = ?`, [id]);
    if (!f) throw new ErrorHttp(404, `el observatorio no conoce la estación '${id}' de ECOBICI`);
    const horas = Math.min(168, Math.max(1, Math.trunc(Number(c.req.query("horas") ?? 24)) || 24));
    const desde = new Date(Date.now() - horas * 3600_000).toISOString();
    const cambios = await filas<{ visto_en: string; reportado_en: string | null; bicis: number; descompuestas: number; anclajes: number; anclajes_descompuestos: number; renta: number; recibe: number; en_fuente: number; inicial: number }>(db,
      "SELECT visto_en, reportado_en, bicis, descompuestas, anclajes, anclajes_descompuestos, renta, recibe, en_fuente, inicial FROM ecobici_cambios WHERE estacion = ? AND visto_en >= ? ORDER BY visto_en DESC LIMIT ?", [id, desde, CAMBIOS_MAX + 1]);
    return {
      procedencia, dpm, estacion: comoEstacion(f, await municipios()), desde, truncado: cambios.length > CAMBIOS_MAX,
      cambios: cambios.slice(0, CAMBIOS_MAX).map((k) => ({ ...k, renta: k.renta === 1, recibe: k.recibe === 1, en_fuente: k.en_fuente === 1, inicial: k.inicial === 1 })),
    };
  }
}

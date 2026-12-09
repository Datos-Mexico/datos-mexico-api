import { OpenAPIRoute, contentJson } from "chanfana";
import { z } from "zod";
import type { AppContext } from "../index";
import { filas } from "../lib/db";
import { ErrorHttp } from "../lib/errores";
import { RESP_429 } from "../lib/comun";
import { DATASETS } from "./datasets";
import { conteos } from "./conteos";

const TAG = ["catalogo"];
const ok = (d: string, e: z.ZodTypeAny) => ({ "200": { description: d, ...contentJson(e) } });
type Columna = { nombre: string; tipo: string; nulo: boolean; llave_primaria: boolean };

const Tabla = z.object({ nombre: z.string(), filas: z.number().int(), columnas: z.number().int() });
const Dataset = z.object({ clave: z.string(), nombre: z.string(), fuente: z.string(), fuente_url: z.string(), licencia: z.string(), descripcion: z.string(), periodicidad: z.string(), corte: z.string().nullable(), contado_en: z.string(), unidad_corte: z.string(), prefijo_api: z.string(), n_tablas: z.number().int(), n_filas: z.number().int(), tablas: z.array(Tabla), notas: z.array(z.string()), esquema_url: z.string() });

export class CatalogoDatasets extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "catalogo_datasets", summary: "Qué datos tenemos y hasta cuándo",
    description: "Catálogo vivo de las bases de datos del observatorio: fuente, licencia, periodicidad, corte más reciente contenido, tablas con su número de filas y columnas, y el prefijo de la API donde se consultan. Contar las filas es recorrer cada tabla entera, así que las cuentas y el corte se guardan y se rehacen a lo más una vez al día (cada diez minutos en lo que cambia cada minuto); `contado_en` dice de cuándo son las de cada base. Lo que no aparece aquí, no lo tenemos.",
    responses: { ...ok("Catálogo de bases de datos.", z.object({ generado: z.string(), n_datasets: z.number().int(), datasets: z.array(Dataset) })), ...RESP_429 },
  };
  async handle(c: AppContext) {
    const cuentas = await conteos(c.env, DATASETS, Date.now(), (p) => c.executionCtx.waitUntil(p));
    const datasets = DATASETS.map((d) => {
      const k = cuentas.get(d.clave)!, tablas = k.tablas;
      return { clave: d.clave, nombre: d.nombre, fuente: d.fuente, fuente_url: d.fuente_url, licencia: d.licencia, descripcion: d.descripcion, periodicidad: d.periodicidad, corte: k.corte, contado_en: k.contado_en, unidad_corte: d.unidad_corte, prefijo_api: d.prefijo_api, n_tablas: tablas.length, n_filas: tablas.reduce((s, t) => s + t.filas, 0), tablas, notas: d.notas, esquema_url: `/api/v1/catalogo/datasets/${d.clave}/esquema` };
    });
    return { generado: new Date().toISOString(), n_datasets: datasets.length, datasets };
  }
}

const ColumnaZ = z.object({ nombre: z.string(), tipo: z.string(), nulo: z.boolean(), llave_primaria: z.boolean() });
const Relacion = z.object({ desde_tabla: z.string(), desde_columna: z.string(), hacia_tabla: z.string(), hacia_columna: z.string() });
const TablaEsquema = z.object({ nombre: z.string(), filas: z.number().int(), columnas: z.array(ColumnaZ), llave_primaria: z.array(z.string()) });
export class CatalogoEsquema extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "catalogo_esquema", summary: "Esquema de una base: tablas, columnas y relaciones",
    description: "Esquema legible por máquina de una base del observatorio: cada tabla con sus columnas (tipo, nulabilidad, llave primaria) y las relaciones (llaves foráneas) entre tablas. Es la fuente para dibujar el diagrama de relaciones.",
    request: { params: z.object({ dataset: z.string() }) },
    responses: { ...ok("Esquema de la base.", z.object({ clave: z.string(), nombre: z.string(), n_tablas: z.number().int(), tablas: z.array(TablaEsquema), relaciones: z.array(Relacion) })), "404": { description: "Base inexistente.", ...contentJson(z.object({ detail: z.string() })) }, ...RESP_429 },
  };
  async handle(c: AppContext) {
    const clave = c.req.param("dataset") ?? "";
    const d = DATASETS.find((x) => x.clave === clave);
    if (!d) throw new ErrorHttp(404, `dataset '${clave}' no existe. Válidos: ${DATASETS.map((x) => x.clave).join(", ")}`);
    const db = c.env[d.binding] as D1Database;
    const tablas = (await conteos(c.env, [d], Date.now(), (p) => c.executionCtx.waitUntil(p))).get(d.clave)!.tablas;
    const out = []; const relaciones = [];
    for (const t of tablas) {
      const cols = await filas<{ name: string; type: string; notnull: number; pk: number }>(db, `PRAGMA table_info("${t.nombre}")`);
      const fks = await filas<{ table: string; from: string; to: string }>(db, `PRAGMA foreign_key_list("${t.nombre}")`);
      out.push({ nombre: t.nombre, filas: t.filas, columnas: cols.map((x) => ({ nombre: x.name, tipo: x.type, nulo: !x.notnull, llave_primaria: x.pk > 0 })), llave_primaria: cols.filter((x) => x.pk > 0).sort((a, b) => a.pk - b.pk).map((x) => x.name) });
      for (const f of fks) relaciones.push({ desde_tabla: t.nombre, desde_columna: f.from, hacia_tabla: f.table, hacia_columna: f.to });
    }
    return { clave: d.clave, nombre: d.nombre, n_tablas: out.length, tablas: out, relaciones };
  }
}

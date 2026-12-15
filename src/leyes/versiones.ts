// Comparar versiones, artículo por artículo (src/leyes/schema_versiones.sql). Cada vez que la Cámara publica un .doc nuevo de
// una ley y se divide otra vez (src/leyes/textos.ts), los artículos que cambiaron quedan con su texto de antes y de después.
// Aquí se dan, con lo que cambió palabra por palabra (src/lib/diff.ts).
import { OpenAPIRoute, contentJson } from "chanfana";
import { z } from "zod";
import type { AppContext } from "../index";
import { fila, filas } from "../lib/db";
import { RESP_429 } from "../lib/comun";
import { ErrorHttp } from "../lib/errores";
import { comparar, cuenta } from "../lib/diff";

const TAG = ["leyes"];
const CLAVE = /^[a-z0-9_.-]{1,60}$/;
const ARTICULO = /^[a-z0-9ñ-]{1,40}$/;
const DESDE = "2026-12-15";
const SITIO = "https://datosmexico.org";
const aviso = `Las versiones se guardan desde que el observatorio guarda cada ley (${DESDE}): cada vez que la Cámara publica un texto nuevo, lo que cambió queda aquí. La comparación es entre textos compilados por la Cámara; lo que vale es el decreto publicado en el DOF.`;
const base = (c: AppContext) => new URL(c.req.url).origin;

const Trozos = z.array(z.tuple([z.enum(["=", "-", "+"]), z.string()])).describe("Lo que cambió: «=» igual, «-» quitado, «+» agregado, en orden.");
const Paso = z.object({ doc_nuevo: z.string(), doc_anterior: z.string(), ultima_reforma_anterior: z.string().nullable(), ultima_reforma_nueva: z.string().nullable(), detectado_en: z.string(), modificados: z.number().int(), nuevos: z.number().int(), eliminados: z.number().int() });
type FilaPaso = z.infer<typeof Paso> & { clave: string; nombre?: string };

export class LeyesCambiosRecientes extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "leyes_cambios_recientes", summary: "Las leyes cuyo texto cambió, artículo por artículo, de la más reciente a la más antigua",
    description: `Cada vez que la Cámara publicó un texto nuevo de una ley o un reglamento y cambiaron artículos: cuántos se modificaron, cuántos son nuevos y cuántos se eliminaron, con la última reforma antes y después. ${aviso}`,
    request: { query: z.object({ limite: z.number().int().min(1).max(200).default(50).optional() }) },
    responses: { "200": { description: "Cambios.", ...contentJson(z.object({ aviso: z.string(), desde: z.string(), cambios: z.array(Paso.extend({ ley: z.object({ clave: z.string(), nombre: z.string(), url: z.string(), url_sitio: z.string() }) })) })) }, ...RESP_429 },
  };
  async handle(c: AppContext) {
    const limite = Math.min(200, Math.max(1, Math.trunc(Number(c.req.query("limite") ?? 50)) || 50)), b = base(c);
    const lista = await filas<FilaPaso>(c.env.DB_PLATAFORMA, `SELECT c.*, l.nombre FROM leyes_cambios c JOIN leyes l ON l.clave = c.clave ORDER BY c.detectado_en DESC LIMIT ${limite}`).catch(() => []);
    return { aviso, desde: DESDE, cambios: lista.map(({ clave, nombre, ...p }) => ({ ...p, ley: { clave, nombre: nombre ?? clave, url: `${b}/api/v1/leyes/${clave}/cambios`, url_sitio: `${SITIO}/leyes?ley=${clave}` } })) };
  }
}

export class LeyCambios extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "leyes_cambios", summary: "Las versiones de una ley: qué artículos cambiaron en cada una",
    description: `De la ley \`clave\`, cada vez que la Cámara publicó un texto nuevo: la última reforma antes y después y la lista de artículos modificados, nuevos y eliminados, cada uno con la dirección de su comparación. ${aviso}`,
    request: { params: z.object({ clave: z.string().regex(CLAVE) }) },
    responses: { "200": { description: "Versiones.", ...contentJson(z.object({ aviso: z.string(), desde: z.string(), ley: z.object({ clave: z.string(), nombre: z.string() }), cambios: z.array(Paso.extend({ articulos: z.array(z.object({ articulo: z.string(), etiqueta: z.string(), cambio: z.enum(["modificado", "nuevo", "eliminado"]), url: z.string() })) })) })) }, "404": { description: "No existe esa ley." }, ...RESP_429 },
  };
  async handle(c: AppContext) {
    const db = c.env.DB_PLATAFORMA, b = base(c), clave = (c.req.param("clave") ?? "").toLowerCase();
    const l = CLAVE.test(clave) ? await fila<{ nombre: string }>(db, "SELECT nombre FROM leyes WHERE clave = ?", [clave]) : null;
    if (!l) throw new ErrorHttp(404, "no existe esa ley; ver /api/v1/leyes");
    const [pasos, arts] = await Promise.all([
      filas<FilaPaso>(db, "SELECT * FROM leyes_cambios WHERE clave = ? ORDER BY detectado_en DESC", [clave]).catch(() => []),
      filas<{ doc_nuevo: string; articulo: string; etiqueta: string; cambio: "modificado" | "nuevo" | "eliminado" }>(db, "SELECT doc_nuevo, articulo, etiqueta, cambio FROM leyes_articulos_versiones WHERE clave = ?", [clave]).catch(() => []),
    ]);
    return {
      aviso, desde: DESDE, ley: { clave, nombre: l.nombre },
      cambios: pasos.map(({ clave: _c, ...p }) => ({ ...p, articulos: arts.filter((a) => a.doc_nuevo === p.doc_nuevo).map((a) => ({ articulo: a.articulo, etiqueta: a.etiqueta, cambio: a.cambio, url: `${b}/api/v1/leyes/${clave}/articulos/${encodeURIComponent(a.articulo)}/versiones` })) })),
    };
  }
}

export class ArticuloVersiones extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "leyes_articulo_versiones", summary: "Las versiones de un artículo, comparadas palabra por palabra",
    description: `Cada vez que cambió el texto del artículo \`articulo\` de la ley \`clave\`: el texto de antes, el de después y lo que cambió palabra por palabra (los párrafos iguales se reconocen enteros), con la última reforma de cada versión. De la más reciente a la más antigua. ${aviso}`,
    request: { params: z.object({ clave: z.string().regex(CLAVE), articulo: z.string().regex(ARTICULO) }) },
    responses: { "200": { description: "Versiones.", ...contentJson(z.object({ aviso: z.string(), desde: z.string(), ley: z.object({ clave: z.string(), nombre: z.string() }), articulo: z.string(), versiones: z.array(z.object({
      detectado_en: z.string(), ultima_reforma_anterior: z.string().nullable(), ultima_reforma_nueva: z.string().nullable(), cambio: z.enum(["modificado", "nuevo", "eliminado"]), etiqueta: z.string(),
      texto_anterior: z.string().nullable(), texto_nuevo: z.string().nullable(), truncado: z.boolean(), diferencias: Trozos, palabras: z.object({ quitadas: z.number().int(), agregadas: z.number().int() }),
    })) })) }, "404": { description: "No existe esa ley." }, ...RESP_429 },
  };
  async handle(c: AppContext) {
    const db = c.env.DB_PLATAFORMA, clave = (c.req.param("clave") ?? "").toLowerCase(), articulo = decodeURIComponent(c.req.param("articulo") ?? "").toLowerCase();
    const l = CLAVE.test(clave) && ARTICULO.test(articulo) ? await fila<{ nombre: string }>(db, "SELECT nombre FROM leyes WHERE clave = ?", [clave]) : null;
    if (!l) throw new ErrorHttp(404, "no existe esa ley o ese artículo");
    const vs = await filas<{ etiqueta: string; cambio: "modificado" | "nuevo" | "eliminado"; texto_anterior: string | null; texto_nuevo: string | null; truncado: number; detectado_en: string; ultima_reforma_anterior: string | null; ultima_reforma_nueva: string | null }>(db,
      `SELECT v.etiqueta, v.cambio, v.texto_anterior, v.texto_nuevo, v.truncado, v.detectado_en, c.ultima_reforma_anterior, c.ultima_reforma_nueva
       FROM leyes_articulos_versiones v JOIN leyes_cambios c ON c.clave = v.clave AND c.doc_nuevo = v.doc_nuevo
       WHERE v.clave = ? AND v.articulo = ? ORDER BY v.detectado_en DESC`, [clave, articulo]).catch(() => []);
    return {
      aviso, desde: DESDE, ley: { clave, nombre: l.nombre }, articulo,
      versiones: vs.map((v) => { const d = comparar(v.texto_anterior ?? "", v.texto_nuevo ?? ""); return { ...v, truncado: v.truncado === 1, diferencias: d, palabras: cuenta(d) }; }),
    };
  }
}

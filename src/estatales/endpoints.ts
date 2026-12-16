// Rutas de las leyes estatales (src/estatales/): los estados, las leyes de cada uno, cada ley con sus artículos, cada artículo,
// la copia del archivo del congreso y el buscador en el texto de todas.
import { OpenAPIRoute, contentJson } from "chanfana";
import { z } from "zod";
import type { AppContext } from "../index";
import { EN_PARES, fila, filas, listaJson } from "../lib/db";
import { RESP_429 } from "../lib/comun";
import { ErrorHttp } from "../lib/errores";
import { consultaFts } from "../leyes/endpoints";
import { ESTADOS, estadoPorClave } from "./estados";

const TAG = ["estados"];
const CLAVE = /^[a-z0-9_]{1,90}$/;
const ARTICULO = /^[a-z0-9ñ-]{1,40}$/;
const base = (c: AppContext) => new URL(c.req.url).origin;
const aviso = "Texto tal como lo publica el congreso de cada estado en su sitio (su compilación); lo que tiene validez oficial es lo publicado en el periódico oficial del estado.";
const estadoO404 = (c: AppContext) => { const e = estadoPorClave(c.req.param("estado") ?? ""); if (!e) throw new ErrorHttp(404, `no existe ese estado; los que hay: ${ESTADOS.map((x) => x.clave).join(", ")}`); return e; };

type FilaLey = { clave: string; nombre: string; tipo: string; ultima_reforma: string | null; url_doc: string | null; url_pdf: string | null; url_detalle: string | null; archivo_r2: string | null; archivo_formato: string | null; archivo_sha: string | null; articulos_n: number | null; leido_en: string | null; retirada_en: string | null; error: string | null };
const ley = (b: string, estado: string, l: FilaLey) => ({
  clave: l.clave, nombre: l.nombre, tipo: l.tipo, ultima_reforma: l.ultima_reforma, articulos: l.articulos_n, retirada_en: l.retirada_en,
  url: `${b}/api/v1/estados/${estado}/leyes/${l.clave}`, url_word_oficial: l.url_doc, url_pdf_oficial: l.url_pdf, url_detalle_oficial: l.url_detalle,
  copia: l.archivo_r2 ? { url: `${b}/api/v1/estados/${estado}/leyes/${l.clave}/archivo`, formato: l.archivo_formato, sha256: l.archivo_sha, leido_en: l.leido_en } : null,
});
const Ley = z.object({ clave: z.string(), nombre: z.string(), tipo: z.string(), ultima_reforma: z.string().nullable(), articulos: z.number().int().nullable(), retirada_en: z.string().nullable(), url: z.string(), url_word_oficial: z.string().nullable(), url_pdf_oficial: z.string().nullable(), url_detalle_oficial: z.string().nullable(), copia: z.object({ url: z.string(), formato: z.string().nullable(), sha256: z.string().nullable(), leido_en: z.string().nullable() }).nullable() });

export class Estados extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "estados", summary: "Las leyes de los estados: los estados que tiene el observatorio",
    description: `Cada estado cuyas leyes guarda el observatorio, con su congreso, su fuente, cuántas leyes y cuántas ya divididas en artículos. ${aviso}`,
    responses: { "200": { description: "Estados.", ...contentJson(z.object({ aviso: z.string(), estados: z.array(z.object({ estado: z.string(), nombre: z.string(), congreso: z.string(), fuente_url: z.string(), leyes: z.number().int(), con_articulos: z.number().int(), lista_leida_en: z.string().nullable(), lista_error: z.string().nullable().describe("Si la última lectura de la lista falló, por qué (se reintenta en una hora).") })) })) }, ...RESP_429 },
  };
  async handle(c: AppContext) {
    const db = c.env.DB_PLATAFORMA;
    const [cuentas, listas] = await Promise.all([
      filas<{ estado: string; leyes: number; con_articulos: number }>(db, "SELECT estado, COUNT(*) AS leyes, SUM(articulos_n > 0) AS con_articulos FROM est_leyes WHERE retirada_en IS NULL GROUP BY estado").catch(() => []),
      filas<{ estado: string; leida_en: string; error: string | null }>(db, "SELECT estado, leida_en, error FROM est_listas").catch(() => []),
    ]);
    return { aviso, estados: ESTADOS.map((e) => ({ estado: e.clave, nombre: e.nombre, congreso: e.congreso, fuente_url: e.fuente_url, leyes: cuentas.find((x) => x.estado === e.clave)?.leyes ?? 0, con_articulos: cuentas.find((x) => x.estado === e.clave)?.con_articulos ?? 0, lista_leida_en: listas.find((x) => x.estado === e.clave)?.leida_en ?? null, lista_error: listas.find((x) => x.estado === e.clave)?.error ?? null })) };
  }
}

export class EstadoLeyes extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "estado_leyes", summary: "Las leyes vigentes de un estado",
    description: `Las leyes, códigos, reglamentos y la constitución del estado \`estado\` (por ejemplo \`nl\`), con su última reforma según su congreso, sus archivos oficiales y la copia del observatorio. ${aviso}`,
    request: { params: z.object({ estado: z.string().regex(/^[a-z]{2,4}$/) }) },
    responses: { "200": { description: "Leyes.", ...contentJson(z.object({ aviso: z.string(), estado: z.object({ clave: z.string(), nombre: z.string(), congreso: z.string(), fuente_url: z.string() }), leyes: z.array(Ley) })) }, "404": { description: "Sin ese estado." }, ...RESP_429 },
  };
  async handle(c: AppContext) {
    const e = estadoO404(c), b = base(c);
    const ls = await filas<FilaLey>(c.env.DB_PLATAFORMA, "SELECT * FROM est_leyes WHERE estado = ? AND retirada_en IS NULL ORDER BY CASE tipo WHEN 'constitucion' THEN 0 WHEN 'codigo' THEN 1 WHEN 'ley' THEN 2 ELSE 3 END, nombre", [e.clave]).catch(() => []);
    return { aviso, estado: { clave: e.clave, nombre: e.nombre, congreso: e.congreso, fuente_url: e.fuente_url }, leyes: ls.map((l) => ley(b, e.clave, l)) };
  }
}

export class EstadoLey extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "estado_ley", summary: "Una ley de un estado, con sus artículos",
    description: "La ley `clave` del estado `estado`: sus datos, sus archivos y la lista de sus artículos (número, ubicación y primeras palabras). El texto de cada artículo, en /api/v1/estados/{estado}/leyes/{clave}/articulos/{articulo}.",
    request: { params: z.object({ estado: z.string().regex(/^[a-z]{2,4}$/), clave: z.string().regex(CLAVE) }) },
    responses: { "200": { description: "Ley.", ...contentJson(z.object({ aviso: z.string(), estado: z.string(), ley: Ley, articulos: z.array(z.object({ articulo: z.string(), etiqueta: z.string(), ubicacion: z.array(z.string()), inicio: z.string() })) })) }, "404": { description: "Sin esa ley." }, ...RESP_429 },
  };
  async handle(c: AppContext) {
    const e = estadoO404(c), b = base(c), clave = c.req.param("clave") ?? "";
    const l = await fila<FilaLey>(c.env.DB_PLATAFORMA, "SELECT * FROM est_leyes WHERE estado = ? AND clave = ?", [e.clave, clave]).catch(() => null);
    if (!l) throw new ErrorHttp(404, `no existe esa ley en ${e.nombre}; ver /api/v1/estados/${e.clave}`);
    const arts = await filas<{ articulo: string; etiqueta: string; ubicacion: string | null; inicio: string }>(c.env.DB_PLATAFORMA, "SELECT articulo, etiqueta, ubicacion, substr(texto, 1, 220) AS inicio FROM est_articulos WHERE estado = ? AND clave = ? ORDER BY orden", [e.clave, clave]);
    return { aviso, estado: e.clave, ley: ley(b, e.clave, l), articulos: arts.map((a) => ({ articulo: a.articulo, etiqueta: a.etiqueta, ubicacion: JSON.parse(a.ubicacion ?? "[]"), inicio: a.inicio })) };
  }
}

export class EstadoArticulo extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "estado_articulo", summary: "Un artículo de una ley de un estado",
    description: "El texto del artículo `articulo` de la ley `clave` del estado `estado`, tal como lo publica su congreso, con el anterior y el siguiente.",
    request: { params: z.object({ estado: z.string().regex(/^[a-z]{2,4}$/), clave: z.string().regex(CLAVE), articulo: z.string().regex(ARTICULO) }) },
    responses: { "200": { description: "Artículo.", ...contentJson(z.object({ estado: z.string(), ley: z.object({ clave: z.string(), nombre: z.string() }), articulo: z.object({ articulo: z.string(), etiqueta: z.string(), ubicacion: z.array(z.string()), texto: z.string() }), anterior: z.string().nullable(), siguiente: z.string().nullable() })) }, "404": { description: "Sin ese artículo." }, ...RESP_429 },
  };
  async handle(c: AppContext) {
    const e = estadoO404(c), clave = c.req.param("clave") ?? "", articulo = decodeURIComponent(c.req.param("articulo") ?? "").toLowerCase(), db = c.env.DB_PLATAFORMA;
    const [l, a] = await Promise.all([
      fila<{ nombre: string }>(db, "SELECT nombre FROM est_leyes WHERE estado = ? AND clave = ?", [e.clave, clave]),
      fila<{ articulo: string; orden: number; etiqueta: string; ubicacion: string | null; texto: string }>(db, "SELECT articulo, orden, etiqueta, ubicacion, texto FROM est_articulos WHERE estado = ? AND clave = ? AND articulo = ?", [e.clave, clave, articulo]),
    ]);
    if (!l || !a) throw new ErrorHttp(404, "no existe ese artículo");
    const v = await filas<{ articulo: string; orden: number }>(db, "SELECT articulo, orden FROM est_articulos WHERE estado = ? AND clave = ? AND orden IN (?, ?)", [e.clave, clave, a.orden - 1, a.orden + 1]);
    return { estado: e.clave, ley: { clave, nombre: l.nombre }, articulo: { articulo: a.articulo, etiqueta: a.etiqueta, ubicacion: JSON.parse(a.ubicacion ?? "[]"), texto: a.texto }, anterior: v.find((x) => x.orden === a.orden - 1)?.articulo ?? null, siguiente: v.find((x) => x.orden === a.orden + 1)?.articulo ?? null };
  }
}

export class EstadoArchivo extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "estado_archivo", summary: "La copia del archivo de una ley estatal, tal como lo publica su congreso",
    description: "El Word o el PDF de la ley, sin cambios, como lo bajó el observatorio del sitio del congreso. Su huella SHA-256 va en el encabezado `x-sha256`.",
    request: { params: z.object({ estado: z.string().regex(/^[a-z]{2,4}$/), clave: z.string().regex(CLAVE) }) },
    responses: { "200": { description: "Archivo." }, "404": { description: "Sin copia." } },
  };
  async handle(c: AppContext) {
    const e = estadoO404(c), clave = c.req.param("clave") ?? "";
    const l = await fila<{ archivo_r2: string | null; archivo_formato: string | null; archivo_sha: string | null }>(c.env.DB_PLATAFORMA, "SELECT archivo_r2, archivo_formato, archivo_sha FROM est_leyes WHERE estado = ? AND clave = ?", [e.clave, clave]);
    const o = l?.archivo_r2 ? await c.env.DATOS.get(l.archivo_r2) : null;
    if (!o || !l) throw new ErrorHttp(404, "el observatorio no tiene copia de esa ley");
    const tipo = l.archivo_formato === "pdf" ? "application/pdf" : l.archivo_formato === "docx" ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document" : "application/msword";
    return new Response(o.body, { headers: { "content-type": tipo, "content-disposition": `inline; filename="${l.archivo_r2!.slice(l.archivo_r2!.lastIndexOf("/") + 18)}"`, "x-sha256": l.archivo_sha ?? "", "cache-control": "public, max-age=86400" } });
  }
}

export class EstadosBuscar extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "estados_buscar", summary: "Buscar en el texto de las leyes estatales",
    description: "Los artículos de las leyes estatales que contienen todas las palabras de `q`, sin distinguir acentos ni mayúsculas (frase entre comillas, junta). Con `estado`, solo en ese estado.",
    request: { query: z.object({ q: z.string().min(2).max(300), estado: z.string().regex(/^[a-z]{2,4}$/).optional(), limite: z.number().int().min(1).max(100).default(20).optional() }) },
    responses: { "200": { description: "Artículos.", ...contentJson(z.object({ consulta: z.string(), resultados: z.array(z.object({ estado: z.string(), ley: z.string(), nombre: z.string(), articulo: z.string(), fragmento: z.string(), url: z.string() })) })) }, "422": { description: "Sin palabras." }, ...RESP_429 },
  };
  async handle(c: AppContext) {
    const db = c.env.DB_PLATAFORMA, b = base(c);
    const consulta = consultaFts((c.req.query("q") ?? "").slice(0, 300));
    if (!consulta) throw new ErrorHttp(422, "la búsqueda no trae palabras");
    const estado = c.req.query("estado");
    const limite = Math.min(100, Math.max(1, Math.trunc(Number(c.req.query("limite") ?? 20)) || 20));
    const rs = await filas<{ estado: string; clave: string; articulo: string; fragmento: string }>(db, `SELECT estado, clave, articulo, snippet(est_fts, 0, '«', '»', '…', 24) AS fragmento FROM est_fts WHERE est_fts MATCH ? ${estado ? "AND estado = ?" : ""} ORDER BY rank LIMIT ${limite}`, estado ? [consulta, estado] : [consulta]);   // `rank` es el mismo orden que bm25(), hecho por el buscador sin leer cada fila: con filtro de estado, 0.14 s en vez de 1.2 s (medido el 16-dic-2026)
    const nombres = rs.length ? await filas<{ estado: string; clave: string; nombre: string }>(db, `SELECT estado, clave, nombre FROM est_leyes WHERE (estado, clave) IN ${EN_PARES}`, [listaJson(rs.map((r) => [r.estado, r.clave]))]) : [];   // hasta 100 pares (ver `EN_LISTA` en lib/db.ts)
    return { consulta, resultados: rs.map((r) => ({ estado: r.estado, ley: r.clave, nombre: nombres.find((x) => x.estado === r.estado && x.clave === r.clave)?.nombre ?? r.clave, articulo: r.articulo, fragmento: r.fragmento, url: `${b}/api/v1/estados/${r.estado}/leyes/${r.clave}/articulos/${r.articulo}` })) };
  }
}

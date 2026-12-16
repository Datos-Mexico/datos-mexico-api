// Rutas de la Resolución Miscelánea Fiscal (src/rmf/): los años, las publicaciones de cada año, sus reglas, cada regla con lo
// que le hizo cada modificación, el buscador y la copia de cada PDF tal como lo publica el DOF.
import { OpenAPIRoute, contentJson } from "chanfana";
import { z } from "zod";
import type { AppContext } from "../index";
import { EN_LISTA, EN_PARES, fila, filas, listaJson } from "../lib/db";
import { RESP_429 } from "../lib/comun";
import { ErrorHttp } from "../lib/errores";
import { urlNota } from "../dof/fuente";
import { consultaFts } from "../leyes/endpoints";

const TAG = ["rmf"];
const ANIO = /^\d{4}$/;
const REGLA = /^(?:[ivx]{1,4}\.)?\d{1,2}(?:\.\d{1,3}){1,4}$/;
const base = (c: AppContext) => new URL(c.req.url).origin;
const procedencia = {
  fuente: "Diario Oficial de la Federación: la Resolución Miscelánea Fiscal de cada año, sus resoluciones de modificaciones y sus anexos, que publica el Servicio de Administración Tributaria (SHCP). Los PDF, de dof.gob.mx; el texto de cada nota, del servicio SIDOF de la Secretaría de Gobernación.",
  aviso: "Cada regla sale del texto que publicó el DOF. Las modificaciones se muestran como las publicó el DOF (con «…» donde el texto no cambia); el observatorio no arma un texto compilado. Lo que vale es lo publicado en el DOF.",
  licencia: "Textos oficiales (Ley Federal del Derecho de Autor, art. 14, fr. VIII): se publican completos y apegados al texto oficial.",
};
const Procedencia = z.object({ fuente: z.string(), aviso: z.string(), licencia: z.string() });

type FilaDoc = { nota: number; ejercicio: number | null; tipo: string; numero: number | null; fecha: string; titulo: string; estado: string; fuente: string | null; archivos: string | null; reglas: number | null; edicion: string | null; pagina: number | null; ejemplar: number | null };
const Documento = z.object({
  nota: z.number().int(), tipo: z.string(), numero: z.number().int().nullable(), fecha: z.string(), titulo: z.string(), estado: z.string().describe("listo, pendiente, sin_texto (solo el ejemplar firmado) o error."),
  fuente: z.string().nullable(), reglas: z.number().int().nullable(), url_oficial: z.string(), url_ejemplar: z.string().nullable(),
  archivos: z.array(z.object({ url: z.string().describe("La copia del observatorio."), url_oficial: z.string(), sha256: z.string(), bytes: z.number().int(), paginas: z.number().int().nullable(), formato: z.string().describe("pdf (de dof.gob.mx) o doc/docx (el Word del SIDOF, cuando la nota es muy grande para traer su texto).") })),
});
function documento(b: string, d: FilaDoc) {
  const archivos = JSON.parse(d.archivos ?? "[]") as { url: string; sha256: string; bytes: number; paginas: number | null; formato?: string }[];
  return {
    nota: d.nota, tipo: d.tipo, numero: d.numero, fecha: d.fecha, titulo: d.titulo, estado: d.estado, fuente: d.fuente, reglas: d.reglas,
    url_oficial: urlNota(d.nota, d.fecha), url_ejemplar: d.ejemplar && d.edicion ? `${b}/api/v1/dof/ejemplar/${d.fecha}/${d.edicion}${d.pagina ? `#page=${d.pagina}` : ""}` : null,
    archivos: archivos.map((a, i) => ({ url: `${b}/api/v1/rmf/archivos/${d.nota}/${i + 1}`, url_oficial: a.url, sha256: a.sha256, bytes: a.bytes, paginas: a.paginas, formato: a.formato ?? "pdf" })),
  };
}
const CONSULTA_DOCS = "SELECT r.*, n.edicion, n.pagina, (SELECT 1 FROM dof_ejemplares e WHERE e.fecha = r.fecha AND e.edicion = n.edicion) AS ejemplar FROM rmf_documentos r LEFT JOIN dof_notas n ON n.codigo = r.nota";

export class RmfEjercicios extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "rmf_ejercicios", summary: "La Resolución Miscelánea Fiscal: los años que tiene el observatorio",
    description: "Cada año de la Resolución Miscelánea Fiscal que el observatorio tiene del DOF: cuántas publicaciones (la resolución, sus modificaciones, sus anexos), cuántas reglas y la publicación más reciente. Llegan conforme el índice del DOF baja hacia 2003.",
    responses: { "200": { description: "Años.", ...contentJson(z.object({ procedencia: Procedencia, ejercicios: z.array(z.object({ ejercicio: z.number().int(), publicaciones: z.number().int(), modificaciones: z.number().int(), anexos: z.number().int(), reglas: z.number().int(), resolucion: z.string().nullable(), ultima: z.string() })), pendientes: z.number().int() })) }, ...RESP_429 },
  };
  async handle(c: AppContext) {
    const db = c.env.DB_PLATAFORMA;
    const [ej, reglas, pend] = await Promise.all([
      filas<{ ejercicio: number; publicaciones: number; modificaciones: number; anexos: number; resolucion: string | null; ultima: string }>(db, "SELECT ejercicio, COUNT(*) AS publicaciones, SUM(tipo = 'modificacion') AS modificaciones, SUM(tipo = 'anexo') AS anexos, MIN(CASE WHEN tipo = 'resolucion' THEN fecha END) AS resolucion, MAX(fecha) AS ultima FROM rmf_documentos WHERE ejercicio IS NOT NULL GROUP BY ejercicio ORDER BY ejercicio DESC").catch(() => []),
      filas<{ ejercicio: number; n: number }>(db, "SELECT ejercicio, COUNT(*) AS n FROM rmf_reglas GROUP BY ejercicio").catch(() => []),
      fila<{ n: number }>(db, "SELECT COUNT(*) AS n FROM rmf_documentos WHERE estado IN ('pendiente', 'error')").catch(() => null),
    ]);
    return { procedencia, ejercicios: ej.map((e) => ({ ...e, reglas: reglas.find((r) => r.ejercicio === e.ejercicio)?.n ?? 0 })), pendientes: pend?.n ?? 0 };
  }
}

export class RmfEjercicio extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "rmf_ejercicio", summary: "La Miscelánea de un año: sus publicaciones en el DOF",
    description: "Las publicaciones del DOF de la Resolución Miscelánea Fiscal del año `anio`, en orden: la resolución, sus modificaciones, sus anexos y aclaraciones; cada una con su nota del DOF, su ejemplar firmado y la copia de sus PDF con su huella SHA-256.",
    request: { params: z.object({ anio: z.string().regex(ANIO) }) },
    responses: { "200": { description: "Publicaciones.", ...contentJson(z.object({ procedencia: Procedencia, ejercicio: z.number().int(), reglas: z.number().int(), documentos: z.array(Documento) })) }, "404": { description: "Sin ese año." }, ...RESP_429 },
  };
  async handle(c: AppContext) {
    const anio = Number(c.req.param("anio")), b = base(c);
    const [docs, n] = await Promise.all([
      filas<FilaDoc>(c.env.DB_PLATAFORMA, `${CONSULTA_DOCS} WHERE r.ejercicio = ? ORDER BY r.fecha, r.nota`, [anio]).catch(() => []),
      fila<{ n: number }>(c.env.DB_PLATAFORMA, "SELECT COUNT(*) AS n FROM rmf_reglas WHERE ejercicio = ?", [anio]).catch(() => null),
    ]);
    if (!docs.length) throw new ErrorHttp(404, `el observatorio no tiene publicaciones de la Miscelánea para ${anio}; ver /api/v1/rmf`);
    return { procedencia, ejercicio: anio, reglas: n?.n ?? 0, documentos: docs.map((d) => documento(b, d)) };
  }
}

export class RmfReglas extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "rmf_reglas", summary: "Las reglas de la Miscelánea de un año",
    description: "Las reglas de la Resolución Miscelánea Fiscal del año `anio`, en su orden, con su título y su ubicación (título, capítulo, sección), y cuántas veces la tocó una modificación; las derogadas, marcadas. Las adicionadas después, al final.",
    request: { params: z.object({ anio: z.string().regex(ANIO) }) },
    responses: { "200": { description: "Reglas.", ...contentJson(z.object({ ejercicio: z.number().int(), reglas: z.array(z.object({ regla: z.string(), numero: z.string(), titulo: z.string().nullable(), ubicacion: z.array(z.string()), origen: z.string(), cambios: z.number().int(), derogada: z.boolean() })) })) }, ...RESP_429 },
  };
  async handle(c: AppContext) {
    const anio = Number(c.req.param("anio"));
    const [rs, cs] = await Promise.all([
      filas<{ regla: string; numero: string; titulo: string | null; ubicacion: string | null; origen: string }>(c.env.DB_PLATAFORMA, "SELECT regla, numero, titulo, ubicacion, origen FROM rmf_reglas WHERE ejercicio = ? ORDER BY orden, regla", [anio]).catch(() => []),
      filas<{ regla: string; n: number; derogada: number }>(c.env.DB_PLATAFORMA, "SELECT regla, COUNT(DISTINCT nota) AS n, MAX(accion = 'derogada') AS derogada FROM rmf_cambios WHERE ejercicio = ? GROUP BY regla", [anio]).catch(() => []),
    ]);
    const porRegla = new Map(cs.map((x) => [x.regla, x]));
    return { ejercicio: anio, reglas: rs.map((r) => ({ regla: r.regla, numero: r.numero, titulo: r.titulo, ubicacion: JSON.parse(r.ubicacion ?? "[]"), origen: r.origen, cambios: porRegla.get(r.regla)?.n ?? 0, derogada: !!porRegla.get(r.regla)?.derogada })) };
  }
}

export class RmfRegla extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "rmf_regla", summary: "Una regla de la Miscelánea, con lo que le hizo cada modificación",
    description: "La regla `regla` (por ejemplo `2.7.1.1`) de la Resolución Miscelánea Fiscal del año `anio`: su texto como lo publicó la resolución, con su fundamento; y, de la más antigua a la más reciente, cada modificación que la reformó, la adicionó o la derogó, con el texto que publicó de ella (completo, o con «…» donde no cambia) y su DOF. Trae también la regla anterior y la siguiente.",
    request: { params: z.object({ anio: z.string().regex(ANIO), regla: z.string().regex(REGLA) }) },
    responses: { "200": { description: "Regla.", ...contentJson(z.object({
      procedencia: Procedencia, ejercicio: z.number().int(),
      regla: z.object({ regla: z.string(), numero: z.string(), titulo: z.string().nullable(), ubicacion: z.array(z.string()), texto: z.string().nullable(), origen: z.string().nullable(), publicacion: Documento.nullable() }),
      cambios: z.array(z.object({ fecha: z.string(), accion: z.string(), titulo: z.string().nullable(), texto: z.string().nullable(), completo: z.boolean(), publicacion: Documento })),
      anterior: z.string().nullable(), siguiente: z.string().nullable(),
    })) }, "404": { description: "No existe esa regla." }, ...RESP_429 },
  };
  async handle(c: AppContext) {
    const db = c.env.DB_PLATAFORMA, b = base(c), anio = Number(c.req.param("anio")), regla = (c.req.param("regla") ?? "").toLowerCase();
    if (!REGLA.test(regla)) throw new ErrorHttp(404, "no existe esa regla");
    const [r, cs] = await Promise.all([
      fila<{ regla: string; orden: number; numero: string; titulo: string | null; ubicacion: string | null; texto: string; origen: string; nota: number }>(db, "SELECT regla, orden, numero, titulo, ubicacion, texto, origen, nota FROM rmf_reglas WHERE ejercicio = ? AND regla = ?", [anio, regla]).catch(() => null),
      filas<{ nota: number; fecha: string; accion: string; titulo: string | null; texto: string | null; completo: number }>(db, "SELECT nota, fecha, accion, titulo, texto, completo FROM rmf_cambios WHERE ejercicio = ? AND regla = ? ORDER BY fecha, nota, accion", [anio, regla]).catch(() => []),
    ]);
    if (!r && !cs.length) throw new ErrorHttp(404, `la Miscelánea para ${anio} no tiene la regla ${regla}; ver /api/v1/rmf/${anio}/reglas`);
    const notas = [...new Set([...(r ? [r.nota] : []), ...cs.map((x) => x.nota)])];
    const docs = await filas<FilaDoc>(db, `${CONSULTA_DOCS} WHERE r.nota IN (${notas.map(() => "?").join(", ")})`, notas);
    const doc = (n: number) => { const d = docs.find((x) => x.nota === n); return d ? documento(b, d) : null; };
    const vecinos = r ? await filas<{ regla: string; orden: number }>(db, "SELECT regla, orden FROM rmf_reglas WHERE ejercicio = ? AND origen = 'resolucion' AND orden IN (?, ?)", [anio, r.orden - 1, r.orden + 1]) : [];
    const ultimo = [...cs].reverse().find((x) => x.titulo);
    return {
      procedencia, ejercicio: anio,
      regla: { regla, numero: r?.numero ?? `${regla}.`, titulo: r?.titulo ?? ultimo?.titulo ?? null, ubicacion: JSON.parse(r?.ubicacion ?? "[]"), texto: r?.texto ?? null, origen: r?.origen ?? null, publicacion: r ? doc(r.nota) : null },
      cambios: cs.map((x) => ({ fecha: x.fecha, accion: x.accion, titulo: x.titulo, texto: x.texto, completo: x.completo === 1, publicacion: doc(x.nota)! })).filter((x) => x.publicacion),
      anterior: vecinos.find((v) => r && v.orden === r.orden - 1)?.regla ?? null, siguiente: vecinos.find((v) => r && v.orden === r.orden + 1)?.regla ?? null,
    };
  }
}

export class RmfBuscar extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "rmf_buscar", summary: "Buscar en las reglas de la Miscelánea",
    description: "Las reglas (y los textos que publicaron sus modificaciones) que contienen todas las palabras de `q`, sin distinguir acentos ni mayúsculas; una frase entre comillas se busca junta. Con `anio`, solo en ese año.",
    request: { query: z.object({ q: z.string().min(2).max(300), anio: z.string().regex(ANIO).optional(), limite: z.number().int().min(1).max(100).default(20).optional() }) },
    responses: { "200": { description: "Reglas.", ...contentJson(z.object({ consulta: z.string(), resultados: z.array(z.object({ ejercicio: z.number().int(), regla: z.string(), titulo: z.string().nullable(), nota: z.number().int(), de_modificacion: z.boolean(), fragmento: z.string(), url: z.string() })) })) }, "422": { description: "Sin palabras." }, ...RESP_429 },
  };
  async handle(c: AppContext) {
    const db = c.env.DB_PLATAFORMA, b = base(c);
    const consulta = consultaFts((c.req.query("q") ?? "").slice(0, 300));
    if (!consulta) throw new ErrorHttp(422, "la búsqueda no trae palabras");
    const anio = ANIO.test(c.req.query("anio") ?? "") ? Number(c.req.query("anio")) : null;
    const limite = Math.min(100, Math.max(1, Math.trunc(Number(c.req.query("limite") ?? 20)) || 20));
    const rs = await filas<{ ejercicio: number; regla: string; nota: number; fragmento: string }>(db,
      `SELECT ejercicio, regla, nota, snippet(rmf_fts, 0, '«', '»', '…', 24) AS fragmento FROM rmf_fts WHERE rmf_fts MATCH ? ${anio ? "AND ejercicio = ?" : ""} ORDER BY bm25(rmf_fts), ejercicio DESC LIMIT ${limite}`, anio ? [consulta, anio] : [consulta]);
    const titulos = rs.length ? await filas<{ ejercicio: number; regla: string; titulo: string | null; nota: number }>(db, `SELECT ejercicio, regla, titulo, nota FROM rmf_reglas WHERE (ejercicio, regla) IN ${EN_PARES}`, [listaJson(rs.map((r) => [Number(r.ejercicio), r.regla]))]) : [];   // hasta 100 pares (ver `EN_LISTA` en lib/db.ts)
    return {
      consulta, resultados: rs.map((r) => { const t = titulos.find((x) => x.ejercicio === Number(r.ejercicio) && x.regla === r.regla); return { ejercicio: Number(r.ejercicio), regla: r.regla, titulo: t?.titulo ?? null, nota: Number(r.nota), de_modificacion: !t || t.nota !== Number(r.nota), fragmento: r.fragmento, url: `${b}/api/v1/rmf/${r.ejercicio}/reglas/${r.regla}` }; }),
    };
  }
}

export class RmfArchivo extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "rmf_archivo", summary: "Un PDF de la Miscelánea, tal como lo publica el DOF",
    description: "El archivo `n` (1, 2…) de la publicación `nota`: el PDF que el DOF publica en dof.gob.mx, guardado sin cambios por el observatorio. Su huella SHA-256 va en el encabezado `x-sha256` y en /api/v1/rmf/{anio}.",
    request: { params: z.object({ nota: z.string().regex(/^\d{1,9}$/), n: z.string().regex(/^\d{1,2}$/) }) },
    responses: { "200": { description: "PDF.", content: { "application/pdf": { schema: z.string() } } }, "404": { description: "No existe." } },
  };
  async handle(c: AppContext) {
    const d = await fila<{ archivos: string | null }>(c.env.DB_PLATAFORMA, "SELECT archivos FROM rmf_documentos WHERE nota = ?", [Number(c.req.param("nota"))]);
    const a = (JSON.parse(d?.archivos ?? "[]") as { r2: string; sha256: string; url: string; formato?: string }[])[Number(c.req.param("n")) - 1];
    if (!a) throw new ErrorHttp(404, "no existe ese archivo");
    const o = await c.env.DATOS.get(a.r2);
    if (!o) throw new ErrorHttp(404, "el archivo no está en custodia");
    const formato = a.formato ?? "pdf", nombre = formato === "pdf" ? a.url.slice(a.url.lastIndexOf("/") + 1) : `${c.req.param("nota")}.${formato}`;
    const tipo = formato === "doc" ? "application/msword" : formato === "docx" ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document" : "application/pdf";
    return new Response(o.body, { headers: { "content-type": tipo, "content-disposition": `${formato === "pdf" ? "inline" : "attachment"}; filename="${nombre}"`, "x-sha256": a.sha256, "cache-control": "public, max-age=86400, immutable" } });
  }
}

// Los criterios del SAT: Anexo 7 (normativos) y Anexo 3 (no vinculativos sobre prácticas fiscales indebidas).
const CLAVE_CRITERIO = /^\d{1,3}(?:-[a-z]{2,8}){1,4}-(?:n|pi|nv)$/;
const aClave = (c: string) => c.toLowerCase().replace(/\//g, "-");
const procedenciaCriterios = {
  fuente: "Diario Oficial de la Federación: el Anexo 7 (compilación de criterios normativos) y el Anexo 3 (criterios no vinculativos de las disposiciones fiscales) de la Resolución Miscelánea Fiscal de cada año, y cada modificación posterior a esos anexos, que publica el SAT.",
  aviso: "La compilación de enero trae todos los criterios; cada modificación posterior, solo los que adiciona, cambia o deroga. El observatorio arma con ellas la lista vigente; lo que vale es lo publicado en el DOF.",
  licencia: procedencia.licencia,
};
type FilaCriterio = { clave: string; estado: string; anexo: number; orden: number; numero: number; leyes: string; tipo: string; titulo: string; texto?: string; origen?: string | null; nota: number; fecha: string };
const Resumen = z.object({ clave: z.string().describe("Como la escribe el anexo: «59/ISR/IVA/N»."), id: z.string().describe("Para la dirección: «59-isr-iva-n»."), estado: z.string(), anexo: z.number().int(), leyes: z.array(z.string()), tipo: z.string().describe("N normativo (Anexo 7); PI no vinculativo (Anexo 3); NV no vinculativo derogado."), titulo: z.string(), fecha: z.string().describe("La publicación de donde sale su texto."), url: z.string() });
const resumen = (b: string, anio: number, x: FilaCriterio) => ({ clave: x.clave, id: aClave(x.clave), estado: x.estado, anexo: x.anexo, leyes: JSON.parse(x.leyes) as string[], tipo: x.tipo, titulo: x.titulo, fecha: x.fecha, url: `${b}/api/v1/rmf/${anio}/criterios/${aClave(x.clave)}${x.estado === "derogado" ? "?estado=derogado" : ""}` });

export class RmfCriterios extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "rmf_criterios", summary: "Los criterios del SAT de un año (Anexos 7 y 3 de la Miscelánea)",
    description: "Los criterios normativos (Anexo 7) y no vinculativos (Anexo 3) de la Resolución Miscelánea Fiscal del año `anio`, vigentes y derogados, en el orden del anexo, con lo que adicionaron, cambiaron o derogaron las modificaciones posteriores. Filtros: `anexo` (7 o 3), `ley` (CFF, ISR, IVA…), `estado` (vigente o derogado) y `q` (palabras en el texto, sin distinguir acentos).",
    request: { params: z.object({ anio: z.string().regex(ANIO) }), query: z.object({ anexo: z.enum(["3", "7"]).optional(), ley: z.string().regex(/^[A-Za-z]{2,8}$/).optional(), estado: z.enum(["vigente", "derogado"]).optional(), q: z.string().min(2).max(300).optional() }) },
    responses: { "200": { description: "Criterios.", ...contentJson(z.object({ procedencia: Procedencia, ejercicio: z.number().int(), total: z.number().int(), criterios: z.array(Resumen.extend({ fragmento: z.string().nullable() })), cambios: z.array(z.object({ clave: z.string(), id: z.string(), accion: z.string(), fecha: z.string(), nota: z.number().int(), titulo: z.string().nullable() })) })) }, "404": { description: "Sin criterios de ese año." }, ...RESP_429 },
  };
  async handle(c: AppContext) {
    const db = c.env.DB_PLATAFORMA, b = base(c), anio = Number(c.req.param("anio"));
    const anexo = c.req.query("anexo"), ley = (c.req.query("ley") ?? "").toUpperCase(), estado = c.req.query("estado"), q = c.req.query("q");
    const donde: string[] = ["c.ejercicio = ?"], args: (string | number)[] = [anio];
    if (anexo === "3" || anexo === "7") { donde.push("c.anexo = ?"); args.push(Number(anexo)); }
    if (/^[A-Z]{2,8}$/.test(ley)) { donde.push("EXISTS (SELECT 1 FROM json_each(c.leyes) WHERE value = ?)"); args.push(ley); }
    if (estado === "vigente" || estado === "derogado") { donde.push("c.estado = ?"); args.push(estado); }
    let fragmentos = new Map<string, string>();
    if (q) {
      const consulta = consultaFts(q.slice(0, 300));
      if (!consulta) throw new ErrorHttp(422, "la búsqueda no trae palabras");
      const rs = await filas<{ clave: string; estado: string; fragmento: string }>(db, "SELECT clave, estado, snippet(rmf_criterios_fts, 0, '«', '»', '…', 24) AS fragmento FROM rmf_criterios_fts WHERE rmf_criterios_fts MATCH ? AND ejercicio = ? ORDER BY bm25(rmf_criterios_fts) LIMIT 200", [consulta, anio]).catch(() => []);
      fragmentos = new Map(rs.map((r) => [`${r.clave}|${r.estado}`, r.fragmento]));
      if (!rs.length) return { procedencia: procedenciaCriterios, ejercicio: anio, total: 0, criterios: [], cambios: [] };
      // Hasta 200 criterios hallados: van en una sola variable (ver `EN_LISTA` en lib/db.ts). Con una por criterio la consulta
      // fallaba y, como abajo un fallo se lee como «no hay», la búsqueda de una palabra común devolvía una lista vacía.
      donde.push(`(c.clave || '|' || c.estado) IN ${EN_LISTA}`); args.push(listaJson(rs.map((r) => `${r.clave}|${r.estado}`)));
    }
    const [cs, cambios] = await Promise.all([
      filas<FilaCriterio>(db, `SELECT c.clave, c.estado, c.anexo, c.orden, c.numero, c.leyes, c.tipo, c.titulo, c.nota, c.fecha FROM rmf_criterios c WHERE ${donde.join(" AND ")} ORDER BY c.orden`, args).catch(() => []),
      filas<{ clave: string; accion: string; fecha: string; nota: number; titulo: string | null }>(db, "SELECT clave, accion, fecha, nota, titulo FROM rmf_criterios_cambios WHERE ejercicio = ? ORDER BY fecha DESC, clave", [anio]).catch(() => []),
    ]);
    if (!cs.length && !q && !anexo && !ley && !estado) throw new ErrorHttp(404, `el observatorio no tiene criterios del SAT para ${anio}; ver /api/v1/rmf/${anio}`);
    const orden = q ? [...fragmentos.keys()] : null;
    const lista = orden ? [...cs].sort((a, x) => orden.indexOf(`${a.clave}|${a.estado}`) - orden.indexOf(`${x.clave}|${x.estado}`)) : cs;
    return { procedencia: procedenciaCriterios, ejercicio: anio, total: lista.length, criterios: lista.map((x) => ({ ...resumen(b, anio, x), fragmento: fragmentos.get(`${x.clave}|${x.estado}`) ?? null })), cambios: cambios.map((x) => ({ ...x, id: aClave(x.clave) })) };
  }
}

export class RmfCriterio extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "rmf_criterio", summary: "Un criterio del SAT, con su texto, su origen y sus cambios",
    description: "El criterio `clave` (por ejemplo `1-cff-n` para «1/CFF/N», o `59-isr-iva-n`) de la Miscelánea del año `anio`: su texto como lo publicó el anexo, su origen (primer antecedente y, si se derogó, cuándo y por qué), la publicación del DOF de donde sale y lo que le hicieron las modificaciones posteriores. Un número derogado se vuelve a usar: con `estado=derogado` se pide el derogado.",
    request: { params: z.object({ anio: z.string().regex(ANIO), clave: z.string().regex(CLAVE_CRITERIO) }), query: z.object({ estado: z.enum(["vigente", "derogado"]).optional() }) },
    responses: { "200": { description: "Criterio.", ...contentJson(z.object({ procedencia: Procedencia, ejercicio: z.number().int(), criterio: Resumen.extend({ texto: z.string(), origen: z.string().nullable(), publicacion: Documento.nullable(), otro_estado: z.string().nullable().describe("Si el mismo número existe también vigente o derogado, la dirección del otro.") }), cambios: z.array(z.object({ fecha: z.string(), accion: z.string(), titulo: z.string().nullable(), texto: z.string().nullable(), publicacion: Documento.nullable() })), anterior: z.string().nullable(), siguiente: z.string().nullable() })) }, "404": { description: "No existe ese criterio." }, ...RESP_429 },
  };
  async handle(c: AppContext) {
    const db = c.env.DB_PLATAFORMA, b = base(c), anio = Number(c.req.param("anio")), id = (c.req.param("clave") ?? "").toLowerCase();
    if (!CLAVE_CRITERIO.test(id)) throw new ErrorHttp(404, "no existe ese criterio");
    const clave = id.toUpperCase().replace(/-/g, "/"), pedido = c.req.query("estado");
    const versiones = await filas<FilaCriterio>(db, "SELECT clave, estado, anexo, orden, numero, leyes, tipo, titulo, texto, origen, nota, fecha FROM rmf_criterios WHERE ejercicio = ? AND clave = ?", [anio, clave]).catch(() => []);
    const x = versiones.find((v) => v.estado === (pedido ?? "vigente")) ?? (pedido ? undefined : versiones[0]);
    if (!x) throw new ErrorHttp(404, `la Miscelánea para ${anio} no tiene el criterio ${clave}${pedido ? ` ${pedido}` : ""}; ver /api/v1/rmf/${anio}/criterios`);
    const otro = versiones.find((v) => v.estado !== x.estado);
    const [cambios, vecinos] = await Promise.all([
      filas<{ nota: number; fecha: string; accion: string; titulo: string | null; texto: string | null }>(db, "SELECT nota, fecha, accion, titulo, texto FROM rmf_criterios_cambios WHERE ejercicio = ? AND clave = ? ORDER BY fecha, nota", [anio, clave]).catch(() => []),
      filas<{ clave: string; estado: string; orden: number }>(db, "SELECT clave, estado, orden FROM rmf_criterios WHERE ejercicio = ? AND orden IN (?, ?)", [anio, x.orden - 1, x.orden + 1]).catch(() => []),
    ]);
    const notas = [...new Set([x.nota, ...cambios.map((k) => k.nota)])];
    const docs = await filas<FilaDoc>(db, `${CONSULTA_DOCS} WHERE r.nota IN (${notas.map(() => "?").join(", ")})`, notas).catch(() => []);
    const doc = (n: number) => { const d = docs.find((k) => k.nota === n); return d ? documento(b, d) : null; };
    const dir = (v: { clave: string; estado: string } | undefined) => (v ? `${b}/api/v1/rmf/${anio}/criterios/${aClave(v.clave)}${v.estado === "derogado" ? "?estado=derogado" : ""}` : null);
    return {
      procedencia: procedenciaCriterios, ejercicio: anio,
      criterio: { ...resumen(b, anio, x), texto: x.texto ?? "", origen: x.origen ?? null, publicacion: doc(x.nota), otro_estado: dir(otro) },
      cambios: cambios.map((k) => ({ fecha: k.fecha, accion: k.accion, titulo: k.titulo, texto: k.texto, publicacion: doc(k.nota) })),
      anterior: dir(vecinos.find((v) => v.orden === x.orden - 1)), siguiente: dir(vecinos.find((v) => v.orden === x.orden + 1)),
    };
  }
}

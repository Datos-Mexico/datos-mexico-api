// Rutas de las tesis del TFJA (src/tfja/): el resumen, las tesis con filtros y buscador, cada tesis y los números de la Revista.
import { OpenAPIRoute, contentJson } from "chanfana";
import { z } from "zod";
import type { AppContext } from "../index";
import { fila, filas } from "../lib/db";
import { RESP_429 } from "../lib/comun";
import { ErrorHttp } from "../lib/errores";
import { consultaFts } from "../leyes/endpoints";

const TAG = ["tfja"];
const CLAVE = /^(?:X|IX|VIII|VII|VI|V|IV)-(?:J|P|CASR|CASE|CASA|TASR)-[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*$/;
const base = (c: AppContext) => new URL(c.req.url).origin;
const procedencia = {
  fuente: "Revista del Tribunal Federal de Justicia Administrativa (tfja.gob.mx), número por número: las jurisprudencias y los precedentes de la Sala Superior y los criterios aislados de las salas regionales y especializadas.",
  aviso: "Solo las tesis, tal como las publica la Revista. La Revista y su PDF son del TFJA: aquí se ligan, no se copian. Cada número se coteja con su propio índice.",
  licencia: "Las tesis son texto judicial (Ley Federal del Derecho de Autor, art. 14, fr. VIII): se publican completas y apegadas al texto oficial.",
};
const Procedencia = z.object({ fuente: z.string(), aviso: z.string(), licencia: z.string() });
type FilaTesis = { clave: string; tipo: string; epoca: string; organo: string; materia: string | null; rubro: string; texto?: string; datos?: string; sentencia?: string | null; revista: string; anio: number; mes: number; orden: number };
const MES = ["", "enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const Resumen = z.object({ clave: z.string(), tipo: z.string(), epoca: z.string(), organo: z.string(), materia: z.string().nullable(), rubro: z.string(), revista: z.object({ anio: z.number().int(), mes: z.number().int(), nombre: z.string(), url_oficial: z.string() }), url: z.string() });
const resumen = (b: string, x: FilaTesis) => ({ clave: x.clave, tipo: x.tipo, epoca: x.epoca, organo: x.organo, materia: x.materia, rubro: x.rubro, revista: { anio: x.anio, mes: x.mes, nombre: `Revista del TFJA, ${MES[x.mes]} de ${x.anio}`, url_oficial: x.revista }, url: `${b}/api/v1/tfja/tesis/${x.clave}` });

export class TfjaResumen extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "tfja_resumen", summary: "Las tesis del TFJA: cuántas y de qué números de la Revista",
    responses: { "200": { description: "Resumen.", ...contentJson(z.object({ procedencia: Procedencia, tesis: z.record(z.string(), z.number().int()), revistas: z.object({ total: z.number().int(), leidas: z.number().int(), pendientes: z.number().int(), con_diferencias: z.number().int().describe("Números cuyas tesis leídas no coinciden con su índice.") }), mas_reciente: z.object({ anio: z.number().int(), mes: z.number().int() }).nullable() })) }, ...RESP_429 },
  };
  async handle(c: AppContext) {
    const db = c.env.DB_PLATAFORMA;
    const [tipos, rev, ultima] = await Promise.all([
      filas<{ tipo: string; n: number }>(db, "SELECT tipo, COUNT(*) AS n FROM tfja_tesis GROUP BY tipo").catch(() => []),
      fila<{ total: number; leidas: number; pendientes: number; dif: number }>(db, "SELECT COUNT(*) AS total, SUM(estado = 'listo') AS leidas, SUM(estado != 'listo') AS pendientes, SUM(estado = 'listo' AND indice > 0 AND tesis != indice) AS dif FROM tfja_revistas").catch(() => null),
      fila<{ anio: number; mes: number }>(db, "SELECT anio, mes FROM tfja_revistas WHERE estado = 'listo' ORDER BY anio DESC, mes DESC LIMIT 1").catch(() => null),
    ]);
    return { procedencia, tesis: Object.fromEntries(tipos.map((t) => [t.tipo, t.n])), revistas: { total: rev?.total ?? 0, leidas: rev?.leidas ?? 0, pendientes: rev?.pendientes ?? 0, con_diferencias: rev?.dif ?? 0 }, mas_reciente: ultima ?? null };
  }
}

export class TfjaTesisLista extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "tfja_tesis", summary: "Las tesis del TFJA, con filtros y buscador",
    description: "De la más reciente a la más antigua. Filtros: `tipo` (jurisprudencia, precedente, criterio_aislado), `epoca` (IX, VIII…), `organo` (parte del nombre: «Primera Sección», «Metropolitana»…), `materia` (parte de la ley: «Código Fiscal») y `q` (palabras en el rubro y el texto, sin distinguir acentos; una frase entre comillas se busca junta).",
    request: { query: z.object({ tipo: z.enum(["jurisprudencia", "precedente", "criterio_aislado"]).optional(), epoca: z.string().regex(/^[IVX]{1,4}$/).optional(), organo: z.string().max(100).optional(), materia: z.string().max(150).optional(), q: z.string().min(2).max(300).optional(), limite: z.number().int().min(1).max(200).default(50).optional(), desde: z.number().int().min(0).default(0).optional() }) },
    responses: { "200": { description: "Tesis.", ...contentJson(z.object({ procedencia: Procedencia, total: z.number().int(), tesis: z.array(Resumen.extend({ fragmento: z.string().nullable() })) })) }, ...RESP_429 },
  };
  async handle(c: AppContext) {
    const db = c.env.DB_PLATAFORMA, b = base(c);
    const donde: string[] = [], args: (string | number)[] = [];
    const tipo = c.req.query("tipo"), epoca = c.req.query("epoca"), organo = c.req.query("organo"), materia = c.req.query("materia"), q = c.req.query("q");
    if (tipo && ["jurisprudencia", "precedente", "criterio_aislado"].includes(tipo)) { donde.push("t.tipo = ?"); args.push(tipo); }
    if (epoca && /^[IVX]{1,4}$/.test(epoca)) { donde.push("t.epoca = ?"); args.push(epoca); }
    if (organo) { donde.push("instr(lower(t.organo), lower(?)) > 0"); args.push(organo.slice(0, 100)); }
    if (materia) { donde.push("instr(lower(t.materia), lower(?)) > 0"); args.push(materia.slice(0, 150)); }
    const limite = Math.min(200, Math.max(1, Math.trunc(Number(c.req.query("limite") ?? 50)) || 50)), desde = Math.max(0, Math.trunc(Number(c.req.query("desde") ?? 0)) || 0);
    if (q) {
      const consulta = consultaFts(q.slice(0, 300));
      if (!consulta) throw new ErrorHttp(422, "la búsqueda no trae palabras");
      const rs = await filas<FilaTesis & { fragmento: string }>(db, `SELECT t.*, snippet(tfja_fts, 0, '«', '»', '…', 24) AS fragmento FROM tfja_fts f JOIN tfja_tesis t ON t.clave = f.clave WHERE tfja_fts MATCH ? ${donde.length ? `AND ${donde.join(" AND ")}` : ""} ORDER BY bm25(tfja_fts) LIMIT ? OFFSET ?`, [consulta, ...args, limite, desde]).catch(() => []);
      return { procedencia, total: rs.length, tesis: rs.map((x) => ({ ...resumen(b, x), fragmento: x.fragmento })) };
    }
    const w = donde.length ? `WHERE ${donde.join(" AND ")}` : "";
    const [total, rs] = await Promise.all([
      fila<{ n: number }>(db, `SELECT COUNT(*) AS n FROM tfja_tesis t ${w}`, args).catch(() => null),
      filas<FilaTesis>(db, `SELECT clave, tipo, epoca, organo, materia, rubro, revista, anio, mes, orden FROM tfja_tesis t ${w} ORDER BY anio DESC, mes DESC, orden LIMIT ? OFFSET ?`, [...args, limite, desde]).catch(() => []),
    ]);
    return { procedencia, total: total?.n ?? 0, tesis: rs.map((x) => ({ ...resumen(b, x), fragmento: null })) };
  }
}

export class TfjaTesis extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "tfja_una_tesis", summary: "Una tesis del TFJA",
    description: "La tesis `clave` (por ejemplo `IX-J-2aS-84`): su materia, rubro, texto y datos (el juicio, quién lo resolvió, la sesión en que se aprobó y sus precedentes), y el número de la Revista donde se publicó, con su liga oficial.",
    request: { params: z.object({ clave: z.string().regex(CLAVE) }) },
    responses: { "200": { description: "Tesis.", ...contentJson(z.object({ procedencia: Procedencia, tesis: Resumen.extend({ texto: z.string(), datos: z.string(), sentencia: z.string().nullable().describe("El extracto de la sentencia que la Revista publica después de la tesis, si lo trae.") }) })) }, "404": { description: "No existe." }, ...RESP_429 },
  };
  async handle(c: AppContext) {
    const clave = c.req.param("clave") ?? "";
    if (!CLAVE.test(clave)) throw new ErrorHttp(404, "no existe esa tesis");
    const x = await fila<FilaTesis>(c.env.DB_PLATAFORMA, "SELECT * FROM tfja_tesis WHERE clave = ?", [clave]).catch(() => null);
    if (!x) throw new ErrorHttp(404, `el observatorio no tiene la tesis ${clave}; ver /api/v1/tfja/tesis`);
    return { procedencia, tesis: { ...resumen(base(c), x), texto: x.texto ?? "", datos: x.datos ?? "", sentencia: x.sentencia ?? null } };
  }
}

export class TfjaRevistas extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "tfja_revistas", summary: "Los números de la Revista del TFJA que lee el observatorio",
    responses: { "200": { description: "Números.", ...contentJson(z.object({ procedencia: Procedencia, revistas: z.array(z.object({ epoca: z.string(), anio: z.number().int(), mes: z.number().int(), estado: z.string(), tesis: z.number().int().nullable(), indice: z.number().int().nullable(), paginas: z.number().int().nullable(), sha256: z.string().nullable(), url_oficial: z.string(), error: z.string().nullable() })) })) }, ...RESP_429 },
  };
  async handle(c: AppContext) {
    const rs = await filas<{ url: string; epoca: string; anio: number; mes: number; estado: string; tesis: number | null; indice: number | null; paginas: number | null; sha256: string | null; error: string | null }>(c.env.DB_PLATAFORMA, "SELECT url, epoca, anio, mes, estado, tesis, indice, paginas, sha256, error FROM tfja_revistas ORDER BY anio DESC, mes DESC").catch(() => []);
    return { procedencia, revistas: rs.map(({ url, ...r }) => ({ ...r, url_oficial: url, error: r.estado === "listo" ? null : r.error })) };
  }
}

// Rutas de las sentencias de la Suprema Corte publicadas en el DOF (src/sentencias/): la lista con sus filtros y su buscador,
// cada sentencia con su encabezado, sus puntos resolutivos y su votación, y su texto completo.
import { OpenAPIRoute, contentJson } from "chanfana";
import { z } from "zod";
import type { AppContext } from "../index";
import { EN_LISTA, fila, filas, listaJson } from "../lib/db";
import { RESP_429 } from "../lib/comun";
import { ErrorHttp } from "../lib/errores";
import { urlNota } from "../dof/fuente";
import { consultaFts } from "../leyes/endpoints";

const TAG = ["sentencias"];
const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const base = (c: AppContext) => new URL(c.req.url).origin;
const procedencia = {
  fuente: "Diario Oficial de la Federación: las sentencias que la Suprema Corte de Justicia de la Nación manda publicar (acciones de inconstitucionalidad, controversias constitucionales y otras), con su texto, del servicio SIDOF de la Secretaría de Gobernación.",
  aviso: "Los puntos resolutivos, el encabezado y la votación se leen del texto publicado, tal cual. El Semanario Judicial de la Federación (tesis y jurisprudencia) no se incluye: su sitio no permite la lectura automática.",
  licencia: "Textos oficiales (Ley Federal del Derecho de Autor, art. 14, fr. VIII): se publican completos y apegados al texto oficial.",
};
const Procedencia = z.object({ fuente: z.string(), aviso: z.string(), licencia: z.string() });

type Fila = { nota: number; fecha: string; titulo: string; instancia: string | null; tipo: string | null; expediente: string | null; promovente: string | null; demandados: string | null; ponente: string | null; resolutivos: string | null; votacion: string | null; invalida: number | null; estado: string; caracteres: number | null; edicion: string | null; pagina: number | null; ejemplar: number | null; leyes: string | null };
const Resumen = z.object({
  nota: z.number().int(), fecha: z.string(), titulo: z.string(), instancia: z.string().nullable(), tipo: z.string().nullable(), expediente: z.string().nullable(),
  promovente: z.string().nullable(), invalida: z.boolean().nullable().describe("Si algún punto resolutivo declara la invalidez de una norma."), estado: z.string(),
  leyes: z.array(z.string()).describe("Leyes y reglamentos federales de la biblioteca que nombran sus resolutivos."), url: z.string(), url_oficial: z.string(),
});
const CONSULTA = `SELECT s.*, n.edicion, n.pagina, (SELECT 1 FROM dof_ejemplares e WHERE e.fecha = s.fecha AND e.edicion = n.edicion) AS ejemplar,
  (SELECT group_concat(l.clave) FROM scjn_sentencias_leyes l WHERE l.nota = s.nota) AS leyes FROM scjn_sentencias s LEFT JOIN dof_notas n ON n.codigo = s.nota`;
const resumen = (b: string, s: Fila) => ({ nota: s.nota, fecha: s.fecha, titulo: s.titulo, instancia: s.instancia, tipo: s.tipo, expediente: s.expediente, promovente: s.promovente, invalida: s.invalida === null ? null : s.invalida === 1, estado: s.estado, leyes: s.leyes ? s.leyes.split(",") : [], url: `${b}/api/v1/sentencias/${s.nota}`, url_oficial: urlNota(s.nota, s.fecha) });

export class Sentencias extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "sentencias", summary: "Las sentencias de la Suprema Corte publicadas en el DOF",
    description: "Las sentencias que la Suprema Corte manda publicar en el Diario Oficial, de la más reciente a la más antigua. `q` busca en su texto completo (sin acentos; frase entre comillas, junta); `tipo` (por ejemplo `accion de inconstitucionalidad`, `controversia constitucional`), `ley` (clave de la biblioteca: las que nombran esa ley en sus resolutivos), `invalida=1` (solo las que declaran la invalidez de una norma), `desde` y `hasta` (fecha del DOF).",
    request: { query: z.object({ q: z.string().max(300).optional(), tipo: z.string().max(60).optional(), ley: z.string().regex(/^[a-z0-9_.-]{1,60}$/).optional(), invalida: z.enum(["0", "1"]).optional(), desde: z.string().regex(FECHA).optional(), hasta: z.string().regex(FECHA).optional(), limite: z.number().int().min(1).max(200).default(50).optional() }) },
    responses: { "200": { description: "Sentencias.", ...contentJson(z.object({ procedencia: Procedencia, total: z.number().int(), sentencias: z.array(Resumen.extend({ fragmento: z.string().nullable() })) })) }, ...RESP_429 },
  };
  async handle(c: AppContext) {
    const db = c.env.DB_PLATAFORMA, b = base(c);
    const limite = Math.min(200, Math.max(1, Math.trunc(Number(c.req.query("limite") ?? 50)) || 50));
    const cond: string[] = [], args: unknown[] = [];
    const tipo = c.req.query("tipo"), ley = c.req.query("ley"), inv = c.req.query("invalida"), desde = c.req.query("desde"), hasta = c.req.query("hasta");
    if (tipo) { cond.push("s.tipo = ?"); args.push(tipo); }
    if (ley) { cond.push("s.nota IN (SELECT nota FROM scjn_sentencias_leyes WHERE clave = ?)"); args.push(ley); }
    if (inv === "1" || inv === "0") { cond.push("s.invalida = ?"); args.push(Number(inv)); }
    if (desde && FECHA.test(desde)) { cond.push("s.fecha >= ?"); args.push(desde); }
    if (hasta && FECHA.test(hasta)) { cond.push("s.fecha <= ?"); args.push(hasta); }
    const consulta = c.req.query("q") ? consultaFts(c.req.query("q")!.slice(0, 300)) : null;
    if (c.req.query("q") && !consulta) throw new ErrorHttp(422, "la búsqueda no trae palabras");
    if (consulta) {
      // Primero el orden, sin fragmentos. Armar un fragmento recorre el texto entero de su sentencia (cientos de miles de
      // letras): con los 300 de una vez cada búsqueda le costaba a la base 2.5 s (ordenar, 0.08 s), y tres búsquedas seguidas
      // la saturaban («D1 DB is overloaded») y tumbaban por unos segundos toda lectura de la API. Medido el 16-dic-2026.
      // `ORDER BY rank` es el mismo orden que `bm25()`, pero lo hace el buscador sin leer cada fila.
      const hallados = await filas<{ fila: number; nota: number }>(db, "SELECT rowid AS fila, nota FROM scjn_fts WHERE scjn_fts MATCH ? ORDER BY rank LIMIT 300", [consulta]);
      const mejor = new Map<number, number>();   // de cada sentencia, su mejor trozo
      for (const h of hallados) if (!mejor.has(Number(h.nota))) mejor.set(Number(h.nota), Number(h.fila));
      if (!mejor.size) return { procedencia, total: 0, sentencias: [] };
      const notas = [...mejor.keys()];
      // Hasta 300 sentencias halladas: van en una sola variable (ver `EN_LISTA` en lib/db.ts).
      const halladas = await filas<Fila>(db, `${CONSULTA} WHERE s.nota IN ${EN_LISTA}${cond.length ? ` AND ${cond.join(" AND ")}` : ""}`, [listaJson(notas), ...args]);
      const orden = new Map(notas.map((n, i) => [n, i]));
      const out = halladas.sort((x, y) => orden.get(x.nota)! - orden.get(y.nota)!).slice(0, limite);
      // Y los fragmentos, solo de las que se entregan.
      const armados = out.length ? await filas<{ fila: number; fragmento: string }>(db, `SELECT rowid AS fila, snippet(scjn_fts, 0, '«', '»', '…', 28) AS fragmento FROM scjn_fts WHERE scjn_fts MATCH ? AND rowid IN ${EN_LISTA}`, [consulta, listaJson(out.map((s) => mejor.get(s.nota)!))]) : [];
      const fragmentos = new Map(armados.map((f) => [Number(f.fila), f.fragmento]));
      return { procedencia, total: halladas.length, sentencias: out.map((s) => ({ ...resumen(b, s), fragmento: fragmentos.get(mejor.get(s.nota)!) ?? null })) };
    }
    const donde = cond.length ? `WHERE ${cond.join(" AND ")}` : "";
    const [total, lista] = await Promise.all([
      fila<{ n: number }>(db, `SELECT COUNT(*) AS n FROM scjn_sentencias s ${donde}`, args),
      filas<Fila>(db, `${CONSULTA} ${donde} ORDER BY s.fecha DESC, s.nota DESC LIMIT ${limite}`, args),
    ]);
    return { procedencia, total: total?.n ?? 0, sentencias: lista.map((s) => ({ ...resumen(b, s), fragmento: null })) };
  }
}

export class SentenciaFicha extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "sentencia", summary: "Una sentencia de la Suprema Corte: encabezado, puntos resolutivos y votación",
    description: "La sentencia publicada en la nota `nota` del DOF: instancia, tipo de asunto y expediente, promovente, demandados y ponente, sus puntos resolutivos y su votación tal cual, las leyes federales que nombran sus resolutivos, y su nota y su ejemplar firmado del DOF. Su texto completo, en /api/v1/sentencias/{nota}/texto.",
    request: { params: z.object({ nota: z.string().regex(/^\d{1,9}$/) }) },
    responses: { "200": { description: "Sentencia.", ...contentJson(z.object({ procedencia: Procedencia, sentencia: Resumen.extend({ demandados: z.string().nullable(), ponente: z.string().nullable(), resolutivos: z.array(z.string()), votacion: z.string().nullable(), caracteres: z.number().int().nullable(), url_ejemplar: z.string().nullable(), url_texto: z.string() }) })) }, "404": { description: "No existe." }, ...RESP_429 },
  };
  async handle(c: AppContext) {
    const b = base(c), nota = Number(c.req.param("nota"));
    const s = await fila<Fila>(c.env.DB_PLATAFORMA, `${CONSULTA} WHERE s.nota = ?`, [nota]).catch(() => null);
    if (!s) throw new ErrorHttp(404, "el observatorio no tiene esa sentencia; ver /api/v1/sentencias");
    return { procedencia, sentencia: { ...resumen(b, s), demandados: s.demandados, ponente: s.ponente, resolutivos: JSON.parse(s.resolutivos ?? "[]"), votacion: s.votacion, caracteres: s.caracteres, url_ejemplar: s.ejemplar && s.edicion ? `${b}/api/v1/dof/ejemplar/${s.fecha}/${s.edicion}${s.pagina ? `#page=${s.pagina}` : ""}` : null, url_texto: `${b}/api/v1/sentencias/${nota}/texto` } };
  }
}

export class SentenciaTexto extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "sentencia_texto", summary: "El texto completo de una sentencia, en párrafos",
    description: "El texto de la sentencia publicada en la nota `nota` del DOF, en párrafos, tal como lo publicó el DOF.",
    request: { params: z.object({ nota: z.string().regex(/^\d{1,9}$/) }) },
    responses: { "200": { description: "Texto.", ...contentJson(z.object({ nota: z.number().int(), fecha: z.string(), titulo: z.string(), parrafos: z.array(z.string()) })) }, "404": { description: "No existe." }, ...RESP_429 },
  };
  async handle(c: AppContext) {
    const nota = Number(c.req.param("nota"));
    const s = await fila<{ texto_r2: string | null }>(c.env.DB_PLATAFORMA, "SELECT texto_r2 FROM scjn_sentencias WHERE nota = ?", [nota]).catch(() => null);
    const o = s?.texto_r2 ? await c.env.DATOS.get(s.texto_r2) : null;
    if (!o) throw new ErrorHttp(404, "el observatorio no tiene el texto de esa sentencia");
    return new Response(o.body, { headers: { "content-type": "application/json; charset=utf-8", "cache-control": "public, max-age=3600" } });
  }
}

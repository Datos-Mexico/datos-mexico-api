// Rutas de los avisos (src/avisos/avisos.ts): en JSON y como canal Atom, que cualquier lector de RSS sigue. Y el canal Atom de
// cualquier búsqueda en el DOF.
import { OpenAPIRoute, contentJson } from "chanfana";
import { z } from "zod";
import type { AppContext } from "../index";
import { filas } from "../lib/db";
import { RESP_429 } from "../lib/comun";
import { urlNota } from "../dof/fuente";
import { buscarNotasDof } from "../dof/endpoints";

const TAG = ["avisos"];
const SITIO = "https://datosmexico.org";
const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const TIPOS = ["reforma", "expide", "abroga", "fe_de_erratas", "aclaracion", "sentencia"] as const;
const NOMBRE_TIPO: Record<string, string> = { reforma: "reforma", expide: "se expide", abroga: "se abroga", fe_de_erratas: "fe de erratas", aclaracion: "aclaración", sentencia: "sentencia o declaratoria" };
const procedencia = {
  fuente: "Diario Oficial de la Federación (índice de cada día, del servicio SIDOF de la Secretaría de Gobernación), comparado con las leyes y los reglamentos federales de la biblioteca (Cámara de Diputados, LeyesBiblio)",
  aviso: "El aviso sale del título de la nota del DOF. Lo que vale es lo publicado en el DOF; la compilación de la Cámara se actualiza después.",
};

type FilaAviso = { nota: number; clave: string; nombre: string; tipo: string; fecha: string; edicion: string | null; pagina: number | null; titulo: string; visto_en: string; ejemplar: number | null };

async function leerAvisos(c: AppContext) {
  const db = c.env.DB_PLATAFORMA;
  const leyes = (c.req.query("ley") ?? "").split(",").map((x) => x.trim()).filter((x) => /^[a-z0-9_]{1,60}$/.test(x)).slice(0, 50);
  const tipo = TIPOS.find((t) => t === c.req.query("tipo"));
  const desde = FECHA.test(c.req.query("desde") ?? "") ? c.req.query("desde")! : null;
  const limite = Math.min(200, Math.max(1, Math.trunc(Number(c.req.query("limite") ?? 50)) || 50));
  const cond: string[] = [], args: unknown[] = [];
  if (leyes.length) { cond.push(`a.clave IN (${leyes.map(() => "?").join(", ")})`); args.push(...leyes); }
  if (tipo) { cond.push("a.tipo = ?"); args.push(tipo); }
  if (desde) { cond.push("a.fecha >= ?"); args.push(desde); }
  const lista = await filas<FilaAviso>(db,
    `SELECT a.*, (SELECT 1 FROM dof_ejemplares e WHERE e.fecha = a.fecha AND e.edicion = a.edicion) AS ejemplar FROM leyes_avisos a ${cond.length ? `WHERE ${cond.join(" AND ")}` : ""} ORDER BY a.fecha DESC, a.nota DESC, a.clave LIMIT ${limite}`, args);
  const base = new URL(c.req.url).origin;
  return { leyes, tipo: tipo ?? null, avisos: lista.map((a) => ({
    ley: a.clave ? { clave: a.clave, url: `${base}/api/v1/leyes/${a.clave}`, url_sitio: `${SITIO}/leyes?ley=${a.clave}` } : null,
    nombre: a.nombre, tipo: a.tipo, fecha: a.fecha, titulo: a.titulo, visto_en: a.visto_en,
    nota: { codigo: a.nota, edicion: a.edicion, pagina: a.pagina, url_oficial: urlNota(a.nota, a.fecha), url_ejemplar: a.ejemplar && a.edicion ? `${base}/api/v1/dof/ejemplar/${a.fecha}/${a.edicion}${a.pagina ? `#page=${a.pagina}` : ""}` : null },
  })) };
}

const Aviso = z.object({
  ley: z.object({ clave: z.string(), url: z.string(), url_sitio: z.string() }).nullable().describe("La ley o el reglamento de la biblioteca; null si la nota expide una ley que la biblioteca aún no tiene."),
  nombre: z.string(), tipo: z.enum(TIPOS), fecha: z.string(), titulo: z.string().describe("El título de la nota del DOF, tal cual."), visto_en: z.string(),
  nota: z.object({ codigo: z.number().int(), edicion: z.string().nullable(), pagina: z.number().int().nullable(), url_oficial: z.string(), url_ejemplar: z.string().nullable() }),
});
const FILTROS = z.object({
  ley: z.string().max(2000).optional().describe("Claves de la biblioteca separadas por comas (`lft,cff,reg_lft`)."),
  tipo: z.enum(TIPOS).optional(), desde: z.string().regex(FECHA).optional(), limite: z.number().int().min(1).max(200).default(50).optional(),
});

export class Avisos extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "avisos_reforma", summary: "Avisos de reforma de las leyes y los reglamentos federales, del DOF",
    description: "Cada nota del Diario Oficial que reforma, expide, abroga o corrige (fe de erratas, aclaración) una ley o un reglamento federal de la biblioteca, o una sentencia o declaratoria que lo nombra; de la más reciente a la más antigua. Sale del índice del DOF el mismo día en que se publica, sin esperar a que la Cámara actualice su compilación. `ley` filtra por claves (separadas por comas), `tipo` por lo que hace y `desde` por fecha. El mismo resultado, como canal Atom para un lector de RSS, en /api/v1/avisos.xml.",
    request: { query: FILTROS },
    responses: { "200": { description: "Avisos.", ...contentJson(z.object({ procedencia: z.object({ fuente: z.string(), aviso: z.string() }), leyes: z.array(z.string()), tipo: z.string().nullable(), canal: z.string(), avisos: z.array(Aviso) })) }, ...RESP_429 },
  };
  async handle(c: AppContext) {
    const r = await leerAvisos(c);
    const u = new URL(c.req.url); u.pathname = "/api/v1/avisos.xml";
    return { procedencia, leyes: r.leyes, tipo: r.tipo, canal: u.toString(), avisos: r.avisos };
  }
}

const xml = (s: string) => s.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[ch]!);
/** Un canal Atom (RFC 4287). La fecha de cada entrada es la de su publicación en el DOF, a mediodía de la Ciudad de México. */
function atom(o: { id: string; titulo: string; yo: string; alterno: string; entradas: { id: string; titulo: string; fecha: string; enlace: string; otros: [string, string][]; resumen: string }[] }) {
  const cuando = (f: string) => `${f}T12:00:00-06:00`;
  const actualizado = o.entradas[0] ? cuando(o.entradas[0].fecha) : new Date().toISOString();
  return `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xml:lang="es-MX">
  <id>${xml(o.id)}</id>
  <title>${xml(o.titulo)}</title>
  <updated>${actualizado}</updated>
  <author><name>Datos México</name><uri>${SITIO}</uri></author>
  <link rel="self" type="application/atom+xml" href="${xml(o.yo)}"/>
  <link rel="alternate" type="text/html" href="${xml(o.alterno)}"/>
  <rights>Textos oficiales del Diario Oficial de la Federación (Ley Federal del Derecho de Autor, art. 14, fr. VIII).</rights>
${o.entradas.map((e) => `  <entry>
    <id>${xml(e.id)}</id>
    <title>${xml(e.titulo)}</title>
    <updated>${cuando(e.fecha)}</updated>
    <published>${cuando(e.fecha)}</published>
    <link rel="alternate" type="text/html" href="${xml(e.enlace)}"/>
${e.otros.map(([rel, href]) => `    <link rel="related" title="${xml(rel)}" href="${xml(href)}"/>`).join("\n")}
    <summary>${xml(e.resumen)}</summary>
  </entry>`).join("\n")}
</feed>
`;
}
const respuestaAtom = (cuerpo: string) => new Response(cuerpo, { headers: { "content-type": "application/atom+xml; charset=utf-8", "cache-control": "public, max-age=300" } });

export class AvisosAtom extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "avisos_reforma_atom", summary: "Avisos de reforma, como canal Atom (RSS)",
    description: "Lo mismo que /api/v1/avisos, como canal Atom para cualquier lector de RSS. Con `ley` se sigue una sola ley o un grupo («lft,reg_lft»).",
    request: { query: FILTROS },
    responses: { "200": { description: "Canal Atom.", content: { "application/atom+xml": { schema: z.string() } } }, ...RESP_429 },
  };
  async handle(c: AppContext) {
    const r = await leerAvisos(c);
    const uno = r.leyes.length === 1 ? r.avisos.find((a) => a.ley?.clave === r.leyes[0])?.nombre ?? r.leyes[0] : null;
    return respuestaAtom(atom({
      id: `tag:datosmexico.org,2026:avisos:${r.leyes.join(",") || "todas"}:${r.tipo ?? "todos"}`,
      titulo: uno ? `Avisos del DOF: ${uno}` : r.leyes.length ? `Avisos del DOF: ${r.leyes.join(", ")}` : "Avisos de reforma de las leyes federales (DOF)",
      yo: c.req.url, alterno: r.leyes.length === 1 ? `${SITIO}/leyes?ley=${r.leyes[0]}` : `${SITIO}/leyes`,
      entradas: r.avisos.map((a) => ({
        id: `tag:datosmexico.org,2026:dof:${a.nota.codigo}:${a.ley?.clave ?? "nueva"}`,
        titulo: `${a.nombre}: ${NOMBRE_TIPO[a.tipo] ?? a.tipo} (DOF ${a.fecha.slice(8, 10)}-${a.fecha.slice(5, 7)}-${a.fecha.slice(0, 4)})`,
        fecha: a.fecha, enlace: a.nota.url_oficial,
        otros: [...(a.nota.url_ejemplar ? [["Ejemplar firmado del DOF", a.nota.url_ejemplar] as [string, string]] : []), ...(a.ley ? [["La ley en Datos México", a.ley.url_sitio] as [string, string]] : [])],
        resumen: a.titulo,
      })),
    }));
  }
}

export class DofNotasAtom extends OpenAPIRoute {
  schema = {
    tags: ["dof"], operationId: "dof_notas_atom", summary: "Una búsqueda en el DOF, como canal Atom (RSS)",
    description: "Las notas del DOF que cumplen la búsqueda (los mismos filtros de /api/v1/dof/notas: `q`, `organo`, `poder`, `desde`, `hasta`, `limite`), como canal Atom: cada nota nueva que la cumpla llega al lector de RSS el día que el DOF la publica. Por ejemplo, `?q=norma oficial mexicana` o `?organo=salarios minimos`.",
    request: { query: z.object({ q: z.string().max(200).optional(), organo: z.string().max(200).optional(), poder: z.string().max(200).optional(), desde: z.string().regex(FECHA).optional(), hasta: z.string().regex(FECHA).optional(), limite: z.number().int().min(1).max(200).default(50).optional() }) },
    responses: { "200": { description: "Canal Atom.", content: { "application/atom+xml": { schema: z.string() } } }, ...RESP_429 },
  };
  async handle(c: AppContext) {
    const r = await buscarNotasDof(c.env.DB_PLATAFORMA, new URL(c.req.url).origin, (k) => c.req.query(k));
    const q = [c.req.query("q"), c.req.query("organo"), c.req.query("poder")].filter(Boolean).join(" · ");
    return respuestaAtom(atom({
      id: `tag:datosmexico.org,2026:dof-busqueda:${new URL(c.req.url).search}`,
      titulo: q ? `DOF: ${q}` : "Diario Oficial de la Federación", yo: c.req.url, alterno: `${SITIO}/dof`,
      entradas: r.notas.map((n) => ({
        id: `tag:datosmexico.org,2026:dof:${n.codigo}`, titulo: n.titulo, fecha: n.fecha, enlace: n.url_oficial,
        otros: n.url_ejemplar ? [["Ejemplar firmado del DOF", n.url_ejemplar]] : [],
        resumen: [n.organo, `Edición ${n.edicion === "MAT" ? "matutina" : n.edicion === "VES" ? "vespertina" : "extraordinaria"}`, n.pagina ? `página ${n.pagina}` : null].filter(Boolean).join(" · "),
      })),
    }));
  }
}

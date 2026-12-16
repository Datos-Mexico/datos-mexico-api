// Rutas de las leyes federales (src/leyes/fuente.ts): la lista, la ficha de cada ley con su historia, el texto vigente y cada
// documento tal como los publica la Cámara, las reformas más recientes de todas las leyes y lo que el observatorio tiene.
//
// Cada entrada de la historia se liga al Diario Oficial de la Federación que el observatorio guarda (src/dof/): el día, la
// nota del DOF que corresponde a la reforma (por su título) y el ejemplar firmado en la página donde empieza. Es la
// diferencia con la compilación de la Cámara: lo informativo queda junto a lo oficial.
import { OpenAPIRoute, contentJson } from "chanfana";
import { z } from "zod";
import type { AppContext } from "../index";
import { EN_LISTA, fila, filas, listaJson } from "../lib/db";
import { RESP_429 } from "../lib/comun";
import { ErrorHttp } from "../lib/errores";
import { ESCALONES, PULSO, SISTEMA } from "../fuentes/molde";
import { urlIndice, urlNota } from "../dof/fuente";
import { ATRIBUCION, AVISO, LEYES_FEDERALES, urlDocumento, urlListaReglamentos, urlReformas, urlTexto } from "./fuente";
import { paginasDeReformas, type Documento } from "./diputados";
import { plano } from "../lib/plano";

const TAG = ["leyes"];
const { ficha } = LEYES_FEDERALES;
const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const CLAVE = /^[a-z0-9_.-]{1,60}$/;
const Procedencia = z.object({ fuente: z.string(), fuente_url: z.string(), escalon: z.object({ numero: z.number().int(), nombre: z.string(), motivo: z.string() }), licencia: z.string(), licencia_url: z.string(), atribucion: z.string(), aviso: z.string() });
const procedencia = { fuente: ficha.fuente, fuente_url: ficha.fuente_url, escalon: { numero: ficha.escalon, nombre: ESCALONES[ficha.escalon], motivo: ficha.escalon_motivo }, licencia: ficha.licencia, licencia_url: ficha.licencia_url, atribucion: ATRIBUCION, aviso: AVISO };
const dpm = { sistema: SISTEMA, dato: ficha.dato, ficha: `${PULSO}/datos/${SISTEMA}/${ficha.dato}` };

/** Para comparar títulos: sin acentos, sin mayúsculas, sin signos. */
const normalizar = plano;
const prefijoComun = (a: string, b: string) => { let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++; return i; };

type FilaNotaDof = { codigo: number; fecha: string; edicion: string; titulo: string; pagina: number | null };
type FilaEjemplarDof = { fecha: string; edicion: string; firma_verificada: number | null };

/** La nota del DOF de ese día cuyo título es el de la entrada: igual, o igual en al menos el 95 % del más corto de los dos
 *  (la Cámara a veces corta o puntúa distinto). Sin una así, ninguna: no se adivina. */
export function notaQueCorresponde(titulo: string | null, notas: FilaNotaDof[]): FilaNotaDof | null {
  if (!titulo) return null;
  const t = normalizar(titulo);
  if (t.length < 30) return null;
  let mejor: FilaNotaDof | null = null, puntos = 0;
  for (const n of notas) {
    const u = normalizar(n.titulo);
    const p = u === t ? 2 : prefijoComun(u, t) / Math.min(u.length, t.length);
    if (p > puntos) { mejor = n; puntos = p; }
  }
  return puntos >= 0.95 ? mejor : null;
}

/** La nota del DOF de ese día que nombra la ley o el reglamento («DECRETO por el que se reforma el Reglamento de la Ley
 *  Aduanera»). Si la nombran varias, la que lo hace más al principio de su título. */
export function notaQueLaNombra(nombre: string | null, notas: FilaNotaDof[]): FilaNotaDof | null {
  if (!nombre || nombre.length < 12) return null;
  let mejor: FilaNotaDof | null = null, donde = Infinity;
  for (const n of notas) { const i = normalizar(n.titulo).indexOf(nombre); if (i >= 0 && i < donde) { mejor = n; donde = i; } }
  return mejor;
}

const Dof = z.object({
  fecha: z.string(), url_indice_oficial: z.string().describe("El índice de ese día en el sitio del DOF."),
  en_custodia: z.boolean().describe("`true` si el observatorio tiene ese día del DOF."),
  dia: z.string().nullable().describe("El día en la API del observatorio."),
  nota: z.object({ codigo: z.number().int(), edicion: z.string(), titulo: z.string(), pagina: z.number().int().nullable(), url_oficial: z.string(), url_ejemplar: z.string().nullable().describe("El ejemplar firmado, en la página donde empieza la nota.") }).nullable().describe("La nota del DOF de ese día con el mismo título; `null` si no se encontró una que corresponda sin duda."),
  ejemplares: z.array(z.object({ edicion: z.string(), url: z.string(), firma_verificada: z.boolean().nullable() })),
});
const Doc = z.object({ archivo: z.string(), fecha: z.string().nullable(), clase: z.string(), imagen: z.boolean().describe("Imagen escaneada de la página del DOF."), url_oficial: z.string().describe("El documento en el sitio de la Cámara."), url: z.string().nullable().describe("El documento desde el observatorio, si ya está en custodia."), sha256: z.string().nullable() });
const Entrada = z.object({
  clave: z.string(), archivo: z.string(), numero: z.string().nullable(), tipo: z.string().describe("original, reforma, fe_de_erratas, aclaracion, cantidades, tarifa, acuerdo, aviso, sentencia, declaratoria, lista, abrogacion, antecedente u otro."),
  titulo: z.string().nullable(), fecha: z.string().nullable().describe("Fecha del DOF de su documento principal."), documentos: z.array(Doc), proceso_legislativo: z.array(z.string()), dof: Dof.nullable(),
});
const Texto = z.object({ sha256: z.string(), archivo: z.string(), bytes: z.number().int(), paginas: z.number().int().nullable(), ultima_reforma: z.string().nullable().describe("La última reforma que declaraba la lista al guardarlo."), modificado_en: z.string().nullable().describe("Cuándo lo publicó la Cámara, según su servidor."), capturado_en: z.string(), latencia_s: z.number().int().nullable(), url: z.string(), url_oficial: z.string() });
const Ley = z.object({
  clave: z.string(), numero: z.number().int().nullable(), nombre: z.string(), publicada: z.string().nullable(), publicada_texto: z.string().nullable(), ultima_reforma: z.string().nullable(), ultima_reforma_texto: z.string().nullable(), nota: z.string().nullable(),
  retirada_en: z.string().nullable().describe("Cuándo salió de la lista de la Cámara; `null` si sigue."), entradas: z.number().int().describe("Entradas en su historia."), reformas: z.number().int().describe("Decretos de reforma."),
  texto: Texto.nullable().describe("El texto vigente más reciente en custodia."), url: z.string(), url_texto_oficial: z.string(), url_reformas_oficial: z.string(),
  tipo: z.string().describe("ley o reglamento."),
  relacionadas: z.array(z.object({ clave: z.string(), nombre: z.string(), tipo: z.string() })).describe("De una ley, sus reglamentos; de un reglamento, la ley que reglamenta (por su nombre)."),
});

type FilaLey = { clave: string; numero: number | null; nombre: string; publicada: string | null; publicada_texto: string | null; ultima_reforma: string | null; ultima_reforma_texto: string | null; nota: string | null; archivo: string; retirada_en: string | null; tipo: string };
type FilaTexto = { clave: string; sha256: string; archivo: string; bytes: number; paginas: number | null; ultima_reforma: string | null; modificado_en: string | null; capturado_en: string; latencia_s: number | null; origen: string };
type FilaEntrada = { clave: string; archivo: string; numero: string | null; tipo: string; titulo: string | null; fecha: string | null; documentos: string; proceso_legislativo: string | null };

const base = (c: AppContext) => new URL(c.req.url).origin;
const texto = (b: string, t: FilaTexto, ultimo: boolean) => ({ sha256: t.sha256, archivo: t.archivo, bytes: t.bytes, paginas: t.paginas, ultima_reforma: t.ultima_reforma, modificado_en: t.modificado_en, capturado_en: t.capturado_en, latencia_s: t.latencia_s, url: `${b}/api/v1/leyes/${t.clave}/texto${ultimo ? "" : `?version=${t.sha256.slice(0, 16)}`}`, url_oficial: t.origen });
const nombreArchivo = (ruta: string) => ruta.slice(ruta.lastIndexOf("/") + 1);

/** Las entradas con sus documentos y su DOF: lo que se pide a la base va junto, por día. */
async function entradasConDof(c: AppContext, filasEntrada: FilaEntrada[]) {
  const db = c.env.DB_PLATAFORMA, b = base(c);
  const fechas = [...new Set(filasEntrada.map((e) => e.fecha).filter((f): f is string => !!f))];
  const claves = [...new Set(filasEntrada.map((e) => e.clave))];
  const enLotes = async <T,>(xs: string[], sql: (marcas: string) => string): Promise<T[]> => {
    const out: T[] = [];
    for (let i = 0; i < xs.length; i += 90) { const parte = xs.slice(i, i + 90); out.push(...await filas<T>(db, sql(parte.map(() => "?").join(", ")), parte)); }
    return out;
  };
  const [dias, notas, ejemplares, custodia, nombres] = await Promise.all([
    enLotes<{ fecha: string }>(fechas, (m) => `SELECT fecha FROM dof_dias WHERE fecha IN (${m})`).catch(() => []),
    enLotes<FilaNotaDof>(fechas, (m) => `SELECT codigo, fecha, edicion, titulo, pagina FROM dof_notas WHERE fecha IN (${m})`).catch(() => []),
    enLotes<FilaEjemplarDof>(fechas, (m) => `SELECT fecha, edicion, firma_verificada FROM dof_ejemplares WHERE fecha IN (${m})`).catch(() => []),
    enLotes<{ ruta: string; sha256: string }>(claves, (m) => `SELECT ruta, sha256 FROM leyes_documentos WHERE clave IN (${m})`),
    enLotes<{ clave: string; nombre: string }>(claves, (m) => `SELECT clave, nombre FROM leyes WHERE clave IN (${m})`),
  ]);
  const nombrePlano = new Map(nombres.map((x) => [x.clave, normalizar(x.nombre)]));
  const leidos = new Set(dias.map((d) => d.fecha)), guardados = new Map(custodia.map((d) => [d.ruta, d.sha256]));
  return filasEntrada.map((e) => {
    const docs = JSON.parse(e.documentos) as Documento[];
    const delDia = e.fecha ? notas.filter((n) => n.fecha === e.fecha) : [];
    const ejDelDia = e.fecha ? ejemplares.filter((x) => x.fecha === e.fecha) : [];
    // Sin título (la historia de los reglamentos no lo trae), la nota de ese día que nombra la ley o el reglamento.
    const n = e.titulo ? notaQueCorresponde(e.titulo, delDia) : notaQueLaNombra(nombrePlano.get(e.clave) ?? null, delDia);
    const urlEj = (ed: string) => `${b}/api/v1/dof/ejemplar/${e.fecha}/${ed}`;
    return {
      clave: e.clave, archivo: e.archivo, numero: e.numero, tipo: e.tipo, titulo: e.titulo, fecha: e.fecha,
      documentos: docs.map((d) => ({ ...d, url_oficial: urlDocumento(d.archivo), url: guardados.has(d.archivo) ? `${b}/api/v1/leyes/${e.clave}/documentos/${encodeURIComponent(nombreArchivo(d.archivo))}` : null, sha256: guardados.get(d.archivo) ?? null })),
      proceso_legislativo: e.proceso_legislativo ? (JSON.parse(e.proceso_legislativo) as string[]) : [],
      dof: e.fecha ? {
        fecha: e.fecha, url_indice_oficial: urlIndice(e.fecha), en_custodia: leidos.has(e.fecha), dia: leidos.has(e.fecha) ? `${b}/api/v1/dof/dia/${e.fecha}` : null,
        nota: n ? { codigo: n.codigo, edicion: n.edicion, titulo: n.titulo, pagina: n.pagina, url_oficial: urlNota(n.codigo, n.fecha), url_ejemplar: ejDelDia.some((x) => x.edicion === n.edicion) ? `${urlEj(n.edicion)}${n.pagina ? `#page=${n.pagina}` : ""}` : null } : null,
        ejemplares: ejDelDia.map((x) => ({ edicion: x.edicion, url: urlEj(x.edicion), firma_verificada: x.firma_verificada === null ? null : x.firma_verificada === 1 })),
      } : null,
    };
  });
}

/** La ley que reglamenta cada reglamento: la de nombre más largo contenido en el suyo («REGLAMENTO de la Ley Aduanera» →
 *  «LEY Aduanera»). De cada ley, sus reglamentos. */
function relaciones(todas: { clave: string; nombre: string; tipo: string }[]) {
  const leyes = todas.filter((x) => x.tipo === "ley").map((x) => ({ ...x, plano: normalizar(x.nombre) })).sort((a, b) => b.plano.length - a.plano.length);
  const out = new Map<string, { clave: string; nombre: string; tipo: string }[]>();
  for (const r of todas.filter((x) => x.tipo === "reglamento")) {
    const pr = normalizar(r.nombre), l = leyes.find((x) => x.plano.length > 6 && pr.includes(x.plano));
    if (!l) continue;
    out.set(r.clave, [{ clave: l.clave, nombre: l.nombre, tipo: "ley" }]);
    out.set(l.clave, [...(out.get(l.clave) ?? []), { clave: r.clave, nombre: r.nombre, tipo: "reglamento" }]);
  }
  return out;
}

function ley(b: string, l: FilaLey, t: FilaTexto | undefined, cuentas: { entradas: number; reformas: number } | undefined, relacionadas: { clave: string; nombre: string; tipo: string }[] = []) {
  return {
    clave: l.clave, numero: l.numero, nombre: l.nombre, publicada: l.publicada, publicada_texto: l.publicada_texto, ultima_reforma: l.ultima_reforma, ultima_reforma_texto: l.ultima_reforma_texto, nota: l.nota, retirada_en: l.retirada_en,
    entradas: cuentas?.entradas ?? 0, reformas: cuentas?.reformas ?? 0, texto: t ? texto(b, t, true) : null,
    url: `${b}/api/v1/leyes/${l.clave}`, url_texto_oficial: urlTexto(l.archivo), url_reformas_oficial: l.tipo === "reglamento" ? urlListaReglamentos() : urlReformas(paginasDeReformas(l.clave).at(-1)!),
    tipo: l.tipo, relacionadas,
  };
}

const ResumenArticulos = z.object({ n: z.number().int(), ultima_reforma: z.string().nullable().describe("La última reforma que dice el propio .doc del que salieron."), divididos_en: z.string().nullable(), url: z.string() });
async function resumenArticulos(c: AppContext, clave: string) {
  const r = await fila<{ articulos_n: number | null; articulos_ultima_reforma: string | null; articulos_en: string | null }>(c.env.DB_PLATAFORMA, "SELECT articulos_n, articulos_ultima_reforma, articulos_en FROM leyes WHERE clave = ?", [clave]).catch(() => null);
  return r?.articulos_n ? { n: r.articulos_n, ultima_reforma: r.articulos_ultima_reforma, divididos_en: r.articulos_en, url: `${base(c)}/api/v1/leyes/${clave}/articulos` } : null;
}
type FilaArticulo = { clave: string; articulo: string; orden: number; numero: string; etiqueta: string; ubicacion: string | null; texto: string; truncado: number; notas: string | null; eventos: string | null };
const Evento = z.object({ que: z.string().describe("Qué parte: artículo, párrafo, fracción, inciso…"), accion: z.string().describe("reformado, adicionado, derogado, recorrido, original, fe de erratas…"), fecha: z.string().describe("Fecha del DOF.") });
const ARTICULO_CLAVE = /^[a-z0-9ñ-]{1,40}$/;

const ULTIMO_TEXTO = "SELECT t.clave, t.sha256, t.archivo, t.bytes, t.paginas, t.ultima_reforma, t.modificado_en, t.capturado_en, t.latencia_s, t.origen FROM leyes_textos t WHERE t.capturado_en = (SELECT MAX(capturado_en) FROM leyes_textos u WHERE u.clave = t.clave)";

export class LeyesLista extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "leyes_lista", summary: "Las leyes federales vigentes, con su texto y su historia",
    description: "Las leyes federales vigentes de la lista de la Cámara de Diputados, en su orden: de cada una, su publicación original y su última reforma en el DOF, lo que la Cámara anota junto a su nombre, cuántas entradas tiene su historia y cuántas son decretos de reforma, y su texto vigente en custodia del observatorio (el PDF de la Cámara sin cambios, con su huella SHA-256). `q` busca en el nombre sin distinguir acentos ni mayúsculas. `retiradas=1` incluye las que ya salieron de la lista.",
    request: { query: z.object({ q: z.string().max(200).optional(), retiradas: z.enum(["0", "1"]).optional(), tipo: z.enum(["ley", "reglamento", "todos"]).default("ley").optional().describe("Leyes (por omisión), reglamentos de leyes federales, o todo.") }) },
    responses: { "200": { description: "Leyes.", ...contentJson(z.object({ procedencia: Procedencia, lista: z.object({ leida_en: z.string().nullable(), comprobada_en: z.string().nullable() }).describe("Cuándo se leyó completa la lista de la Cámara y cuándo se preguntó por última vez si cambió."), total: z.number().int(), refresco_ms: z.number().int(), dpm: z.object({ sistema: z.string(), dato: z.string(), ficha: z.string() }), leyes: z.array(Ley) })) }, ...RESP_429 },
  };
  async handle(c: AppContext) {
    const db = c.env.DB_PLATAFORMA, b = base(c);
    const q = normalizar((c.req.query("q") ?? "").slice(0, 200)), retiradas = c.req.query("retiradas") === "1";
    const tipo = ["ley", "reglamento", "todos"].includes(c.req.query("tipo") ?? "") ? c.req.query("tipo")! : "ley";
    const [leyes, textos, cuentas, lista] = await Promise.all([
      filas<FilaLey>(db, `SELECT clave, numero, nombre, publicada, publicada_texto, ultima_reforma, ultima_reforma_texto, nota, archivo, retirada_en, tipo FROM leyes ${retiradas ? "" : "WHERE retirada_en IS NULL"} ORDER BY tipo, numero IS NULL, numero, nombre`),
      filas<FilaTexto>(db, ULTIMO_TEXTO),
      filas<{ clave: string; entradas: number; reformas: number }>(db, "SELECT clave, COUNT(*) AS entradas, SUM(tipo = 'reforma') AS reformas FROM leyes_reformas GROUP BY clave"),
      fila<{ leida_en: string; comprobada_en: string }>(db, "SELECT leida_en, comprobada_en FROM leyes_lista WHERE id = 1"),
    ]);
    const porTexto = new Map(textos.map((t) => [t.clave, t])), porCuenta = new Map(cuentas.map((x) => [x.clave, x]));
    const rel = relaciones(leyes);
    const delTipo = tipo === "todos" ? leyes : leyes.filter((l) => l.tipo === tipo);
    const elegidas = q ? delTipo.filter((l) => normalizar(l.nombre).includes(q) || l.clave === q) : delTipo;
    return { procedencia, lista: { leida_en: lista?.leida_en ?? null, comprobada_en: lista?.comprobada_en ?? null }, total: elegidas.length, refresco_ms: ficha.cadencia_ms, dpm, leyes: elegidas.map((l) => ley(b, l, porTexto.get(l.clave), porCuenta.get(l.clave), rel.get(l.clave))) };
  }
}

export class LeyFicha extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "leyes_ficha", summary: "Una ley: su texto vigente, sus versiones y toda su historia, ligada al DOF",
    description: "La ley `clave` (el nombre de su página de reformas en la Cámara: `lft` es la Ley Federal del Trabajo, `cpeum` la Constitución, `cff` el Código Fiscal de la Federación). Trae cada texto vigente que el observatorio guardó (el más reciente primero) y su historia completa, de la más reciente a la más antigua: la publicación original, cada decreto de reforma, cada fe de erratas, cada sentencia de la Suprema Corte y cada actualización de cantidades, con sus documentos. Cada entrada se liga al Diario Oficial de la Federación de su fecha: la nota del DOF con el mismo título y el ejemplar firmado en la página donde empieza, si el observatorio tiene ese día.",
    request: { params: z.object({ clave: z.string().regex(CLAVE) }) },
    responses: { "200": { description: "La ley.", ...contentJson(z.object({ procedencia: Procedencia, ley: Ley, textos: z.array(Texto), articulos: ResumenArticulos.nullable(), historia: z.array(Entrada.extend({ articulos_tocados: z.array(z.object({ articulo: z.string(), etiqueta: z.string(), que: z.array(z.string()) })).describe("Los artículos del texto vigente que esta entrada reformó, adicionó o derogó, según las notas de la Cámara debajo de cada artículo.") })) })) }, "404": { description: "No existe esa ley." }, ...RESP_429 },
  };
  async handle(c: AppContext) {
    const db = c.env.DB_PLATAFORMA, b = base(c), clave = (c.req.param("clave") ?? "").toLowerCase();
    if (!CLAVE.test(clave)) throw new ErrorHttp(404, "no existe esa ley");
    const l = await fila<FilaLey>(db, "SELECT clave, numero, nombre, publicada, publicada_texto, ultima_reforma, ultima_reforma_texto, nota, archivo, retirada_en, tipo FROM leyes WHERE clave = ?", [clave]);
    if (!l) throw new ErrorHttp(404, `no existe la ley ${clave}; ver /api/v1/leyes`);
    const [textos, entradas] = await Promise.all([
      filas<FilaTexto>(db, "SELECT clave, sha256, archivo, bytes, paginas, ultima_reforma, modificado_en, capturado_en, latencia_s, origen FROM leyes_textos WHERE clave = ? ORDER BY capturado_en DESC", [clave]),
      filas<FilaEntrada>(db, "SELECT clave, archivo, numero, tipo, titulo, fecha, documentos, proceso_legislativo FROM leyes_reformas WHERE clave = ? ORDER BY fecha DESC, archivo DESC", [clave]),
    ]);
    const [historia, arts, resumen] = await Promise.all([
      entradasConDof(c, entradas),
      filas<{ articulo: string; etiqueta: string; eventos: string | null }>(db, "SELECT articulo, etiqueta, eventos FROM leyes_articulos WHERE clave = ? ORDER BY orden", [clave]).catch(() => []),
      resumenArticulos(c, clave),
    ]);
    // Por fecha del DOF, qué artículos tocó: de las notas «Párrafo reformado DOF …» de cada artículo.
    const porFecha = new Map<string, Map<string, { articulo: string; etiqueta: string; que: Set<string> }>>();
    for (const a of arts) for (const ev of JSON.parse(a.eventos ?? "[]") as { que: string; accion: string; fecha: string }[]) {
      if (!porFecha.has(ev.fecha)) porFecha.set(ev.fecha, new Map());
      const m = porFecha.get(ev.fecha)!;
      if (!m.has(a.articulo)) m.set(a.articulo, { articulo: a.articulo, etiqueta: a.etiqueta, que: new Set() });
      m.get(a.articulo)!.que.add(`${ev.que} ${ev.accion}`);
    }
    const conTocados = historia.map((e) => ({ ...e, articulos_tocados: e.fecha && e.tipo !== "original" ? [...(porFecha.get(e.fecha)?.values() ?? [])].map((x) => ({ articulo: x.articulo, etiqueta: x.etiqueta, que: [...x.que] })) : [] }));
    const todas = await filas<{ clave: string; nombre: string; tipo: string }>(db, "SELECT clave, nombre, tipo FROM leyes WHERE retirada_en IS NULL");
    return { procedencia, ley: ley(b, l, textos[0], { entradas: entradas.length, reformas: entradas.filter((e) => e.tipo === "reforma").length }, relaciones(todas).get(clave)), textos: textos.map((t, i) => texto(b, t, i === 0)), articulos: resumen, historia: conTocados };
  }
}

export class LeyTexto extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "leyes_texto", summary: "El texto vigente de una ley, en PDF, tal como lo publica la Cámara",
    description: "El PDF del texto vigente más reciente de la ley `clave` en custodia del observatorio, byte a byte el que publica la Cámara de Diputados. Con `version` (los primeros 16 caracteres de su huella, o más), un texto anterior. La cabecera `x-sha256` trae su huella. La compilación de la Cámara es de carácter informativo; la publicación oficial es el DOF.",
    request: { params: z.object({ clave: z.string().regex(CLAVE) }), query: z.object({ version: z.string().regex(/^[0-9a-f]{8,64}$/).optional() }) },
    responses: { "200": { description: "PDF." }, "404": { description: "El observatorio no tiene ese texto." }, ...RESP_429 },
  };
  async handle(c: AppContext) {
    const clave = (c.req.param("clave") ?? "").toLowerCase(), version = (c.req.query("version") ?? "").toLowerCase();
    if (!CLAVE.test(clave) || (version && !/^[0-9a-f]{8,64}$/.test(version))) throw new ErrorHttp(404, "no existe ese texto");
    const t = version
      ? await fila<{ archivo: string; clave_r2: string; sha256: string }>(c.env.DB_PLATAFORMA, "SELECT archivo, clave_r2, sha256 FROM leyes_textos WHERE clave = ? AND sha256 LIKE ? ORDER BY capturado_en DESC LIMIT 1", [clave, `${version}%`])
      : await fila<{ archivo: string; clave_r2: string; sha256: string }>(c.env.DB_PLATAFORMA, "SELECT archivo, clave_r2, sha256 FROM leyes_textos WHERE clave = ? ORDER BY capturado_en DESC LIMIT 1", [clave]);
    if (!t) throw new ErrorHttp(404, `el observatorio no tiene ese texto de ${clave}; ver /api/v1/leyes/${clave}`);
    const obj = await c.env.DATOS.get(t.clave_r2);
    if (!obj) throw new ErrorHttp(404, "el archivo no está en el almacén");
    return new Response(obj.body, { headers: { "content-type": "application/pdf", "content-length": String(obj.size), "content-disposition": `inline; filename="${t.archivo}"`, "x-sha256": t.sha256, "cache-control": version ? "public, max-age=86400" : "public, max-age=300" } });
  }
}

export class LeyDocumento extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "leyes_documento", summary: "Un documento de la historia de una ley, tal como lo publica la Cámara",
    description: "El PDF (o el ZIP de imágenes, en algunas publicaciones originales antiguas) de un documento de la historia de la ley `clave`: un decreto de reforma, una fe de erratas, una sentencia. `archivo` es su nombre en la Cámara, como aparece en la ficha de la ley. La cabecera `x-sha256` trae su huella.",
    request: { params: z.object({ clave: z.string().regex(CLAVE), archivo: z.string().max(200) }) },
    responses: { "200": { description: "El documento." }, "404": { description: "El observatorio no tiene ese documento." }, ...RESP_429 },
  };
  async handle(c: AppContext) {
    const clave = (c.req.param("clave") ?? "").toLowerCase(), archivo = decodeURIComponent(c.req.param("archivo") ?? "");
    if (!CLAVE.test(clave) || !archivo || archivo.includes("/")) throw new ErrorHttp(404, "no existe ese documento");
    const d = (await filas<{ ruta: string; clave_r2: string; sha256: string }>(c.env.DB_PLATAFORMA, "SELECT ruta, clave_r2, sha256 FROM leyes_documentos WHERE clave = ?", [clave])).find((x) => nombreArchivo(x.ruta) === archivo);
    if (!d) throw new ErrorHttp(404, `el observatorio no tiene ${archivo}; ver /api/v1/leyes/${clave}`);
    const obj = await c.env.DATOS.get(d.clave_r2);
    if (!obj) throw new ErrorHttp(404, "el archivo no está en el almacén");
    const zip = /\.zip$/i.test(d.ruta);
    return new Response(obj.body, { headers: { "content-type": zip ? "application/zip" : "application/pdf", "content-length": String(obj.size), "content-disposition": `${zip ? "attachment" : "inline"}; filename="${archivo.replace(/"/g, "")}"`, "x-sha256": d.sha256, "cache-control": "public, max-age=86400" } });
  }
}

export class LeyesReformas extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "leyes_reformas", summary: "Las reformas más recientes de todas las leyes federales, ligadas al DOF",
    description: "Las entradas de la historia de todas las leyes, de la más reciente a la más antigua: decretos de reforma, fe de erratas, sentencias, actualizaciones de cantidades. `desde` y `hasta` (AAAA-MM-DD) limitan las fechas del DOF; `tipo` filtra (por ejemplo `reforma` o `sentencia`); hasta `limite` entradas (de 1 a 200; por omisión 50). Un mismo decreto que reforma varias leyes aparece una vez por ley. Cada entrada trae su DOF, como en la ficha de la ley.",
    request: { query: z.object({ desde: z.string().regex(FECHA).optional(), hasta: z.string().regex(FECHA).optional(), tipo: z.string().regex(/^[a-z_]{3,20}$/).optional(), limite: z.number().int().min(1).max(200).default(50).optional() }) },
    responses: { "200": { description: "Entradas.", ...contentJson(z.object({ procedencia: Procedencia, total: z.number().int(), entradas: z.array(Entrada.extend({ ley: z.string().describe("Nombre de la ley.") })) })) }, ...RESP_429 },
  };
  async handle(c: AppContext) {
    const db = c.env.DB_PLATAFORMA;
    const desde = FECHA.test(c.req.query("desde") ?? "") ? c.req.query("desde")! : null, hasta = FECHA.test(c.req.query("hasta") ?? "") ? c.req.query("hasta")! : null;
    const tipo = /^[a-z_]{3,20}$/.test(c.req.query("tipo") ?? "") ? c.req.query("tipo")! : null;
    const limite = Math.min(200, Math.max(1, Math.trunc(Number(c.req.query("limite") ?? 50)) || 50));
    const cond: string[] = ["r.fecha IS NOT NULL"], args: unknown[] = [];
    if (desde) { cond.push("r.fecha >= ?"); args.push(desde); }
    if (hasta) { cond.push("r.fecha <= ?"); args.push(hasta); }
    if (tipo) { cond.push("r.tipo = ?"); args.push(tipo); }
    const donde = `WHERE ${cond.join(" AND ")}`;
    const [total, lista] = await Promise.all([
      fila<{ n: number }>(db, `SELECT COUNT(*) AS n FROM leyes_reformas r ${donde}`, args),
      filas<FilaEntrada & { ley: string }>(db, `SELECT r.clave, r.archivo, r.numero, r.tipo, r.titulo, r.fecha, r.documentos, r.proceso_legislativo, l.nombre AS ley FROM leyes_reformas r JOIN leyes l ON l.clave = r.clave ${donde} ORDER BY r.fecha DESC, r.clave, r.archivo DESC LIMIT ${limite}`, args),
    ]);
    const conDof = await entradasConDof(c, lista);
    return { procedencia, total: total?.n ?? 0, entradas: conDof.map((e, i) => ({ ...e, ley: lista[i].ley })) };
  }
}

export class LeyesCobertura extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "leyes_cobertura", summary: "Qué tiene el observatorio de las leyes federales",
    description: "Cuántas leyes tiene la lista de la Cámara, cuántos textos vigentes guarda el observatorio (y cuántas versiones, desde que empezó a mirar), cuántas entradas de historia y cuántos documentos tiene en custodia, con su peso; lo que falta por bajar y lo que no se pudo bajar tras varios intentos.",
    responses: { "200": { description: "Cobertura.", ...contentJson(z.object({
      procedencia: Procedencia, lista: z.object({ leyes: z.number().int(), reglamentos: z.number().int().describe("Reglamentos de leyes federales vigentes."), retiradas: z.number().int(), leida_en: z.string().nullable(), comprobada_en: z.string().nullable() }),
      textos: z.object({ leyes: z.number().int().describe("Leyes con al menos un texto en custodia."), versiones: z.number().int(), bytes: z.number().int(), con_latencia: z.number().int().describe("Textos nuevos que el observatorio vio llegar, con su latencia medida.") }),
      historia: z.object({ leyes: z.number().int(), entradas: z.number().int(), reformas: z.number().int(), documentos: z.number().int().describe("Documentos que la historia nombra."), en_custodia: z.number().int(), bytes: z.number().int() }),
      pendientes: z.record(z.string(), z.number().int()), faltantes: z.array(z.object({ tipo: z.string(), ruta: z.string(), intentos: z.number().int(), ultimo_error: z.string().nullable() })),
    })) }, ...RESP_429 },
  };
  async handle(c: AppContext) {
    const db = c.env.DB_PLATAFORMA;
    const [l, t, h, d, p, f, lista] = await Promise.all([
      fila<{ vigentes: number | null; retiradas: number | null; reglamentos: number | null }>(db, "SELECT SUM(retirada_en IS NULL AND tipo = 'ley') AS vigentes, SUM(retirada_en IS NOT NULL) AS retiradas, SUM(retirada_en IS NULL AND tipo = 'reglamento') AS reglamentos FROM leyes"),
      fila<{ leyes: number; versiones: number; bytes: number | null; con_latencia: number | null }>(db, "SELECT COUNT(DISTINCT clave) AS leyes, COUNT(*) AS versiones, SUM(bytes) AS bytes, SUM(latencia_s IS NOT NULL) AS con_latencia FROM leyes_textos"),
      fila<{ leyes: number; entradas: number; reformas: number | null; documentos: number | null }>(db, "SELECT COUNT(DISTINCT clave) AS leyes, COUNT(*) AS entradas, SUM(tipo = 'reforma') AS reformas, SUM(json_array_length(documentos)) AS documentos FROM leyes_reformas"),
      fila<{ n: number; bytes: number | null }>(db, "SELECT COUNT(*) AS n, SUM(bytes) AS bytes FROM leyes_documentos"),
      filas<{ tipo: string; n: number }>(db, "SELECT tipo, COUNT(*) AS n FROM leyes_pendientes GROUP BY tipo"),
      filas<{ tipo: string; ruta: string; intentos: number; ultimo_error: string | null }>(db, "SELECT tipo, ruta, intentos, ultimo_error FROM leyes_faltantes ORDER BY actualizado_en DESC LIMIT 100"),
      fila<{ leida_en: string; comprobada_en: string }>(db, "SELECT leida_en, comprobada_en FROM leyes_lista WHERE id = 1"),
    ]);
    return {
      procedencia,
      lista: { leyes: l?.vigentes ?? 0, reglamentos: l?.reglamentos ?? 0, retiradas: l?.retiradas ?? 0, leida_en: lista?.leida_en ?? null, comprobada_en: lista?.comprobada_en ?? null },
      textos: { leyes: t?.leyes ?? 0, versiones: t?.versiones ?? 0, bytes: t?.bytes ?? 0, con_latencia: t?.con_latencia ?? 0 },
      historia: { leyes: h?.leyes ?? 0, entradas: h?.entradas ?? 0, reformas: h?.reformas ?? 0, documentos: h?.documentos ?? 0, en_custodia: d?.n ?? 0, bytes: d?.bytes ?? 0 },
      pendientes: Object.fromEntries(p.map((x) => [x.tipo, x.n])), faltantes: f,
    };
  }
}

export class LeyArticulos extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "leyes_articulos", summary: "Los artículos del texto vigente de una ley",
    description: "Los artículos del cuerpo del texto vigente de la ley `clave`, en su orden, como salen del .doc que la Cámara publica junto al PDF: su número tal como lo escribe la ley, dónde está (libro, título, capítulo, sección), sus primeras palabras y cuántas veces lo tocó una reforma según las notas de la Cámara. El texto completo de cada uno, en `/api/v1/leyes/{clave}/articulos/{articulo}`.",
    request: { params: z.object({ clave: z.string().regex(CLAVE) }) },
    responses: { "200": { description: "Los artículos.", ...contentJson(z.object({ procedencia: Procedencia, ley: z.object({ clave: z.string(), nombre: z.string() }), resumen: ResumenArticulos.nullable(), articulos: z.array(z.object({ articulo: z.string(), numero: z.string(), etiqueta: z.string(), ubicacion: z.array(z.string()), inicio: z.string(), reformas: z.number().int(), ultima_vez: z.string().nullable().describe("La fecha del DOF más reciente en sus notas."), url: z.string() })) })) }, "404": { description: "No existe esa ley." }, ...RESP_429 },
  };
  async handle(c: AppContext) {
    const db = c.env.DB_PLATAFORMA, b = base(c), clave = (c.req.param("clave") ?? "").toLowerCase();
    if (!CLAVE.test(clave)) throw new ErrorHttp(404, "no existe esa ley");
    const l = await fila<{ nombre: string }>(db, "SELECT nombre FROM leyes WHERE clave = ?", [clave]);
    if (!l) throw new ErrorHttp(404, `no existe la ley ${clave}; ver /api/v1/leyes`);
    const arts = await filas<{ articulo: string; numero: string; etiqueta: string; ubicacion: string | null; inicio: string; eventos: string | null }>(db, "SELECT articulo, numero, etiqueta, ubicacion, substr(texto, 1, 240) AS inicio, eventos FROM leyes_articulos WHERE clave = ? ORDER BY orden", [clave]);
    return {
      procedencia, ley: { clave, nombre: l.nombre }, resumen: await resumenArticulos(c, clave),
      articulos: arts.map((a) => {
        const ev = JSON.parse(a.eventos ?? "[]") as { fecha: string }[];
        return { articulo: a.articulo, numero: a.numero, etiqueta: a.etiqueta, ubicacion: JSON.parse(a.ubicacion ?? "[]"), inicio: a.inicio, reformas: new Set(ev.map((e) => e.fecha)).size, ultima_vez: ev.map((e) => e.fecha).sort().at(-1) ?? null, url: `${b}/api/v1/leyes/${clave}/articulos/${encodeURIComponent(a.articulo)}` };
      }),
    };
  }
}

export class LeyArticulo extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "leyes_articulo", summary: "Un artículo de una ley: su texto vigente y cada reforma que lo tocó, con su DOF",
    description: "El artículo `articulo` (por ejemplo `123`, `3-bis`, `2-a`) del texto vigente de la ley `clave`: su texto, dónde está y las notas de reforma que la Cámara le pone debajo («Párrafo reformado DOF 15-01-2026»), ya leídas. Cada fecha se liga a la entrada de la historia de la ley de ese día y a su Diario Oficial (la nota y el ejemplar firmado en la página donde empieza, si el observatorio tiene ese día). Trae también el artículo anterior y el siguiente.",
    request: { params: z.object({ clave: z.string().regex(CLAVE), articulo: z.string().regex(ARTICULO_CLAVE) }) },
    responses: { "200": { description: "El artículo.", ...contentJson(z.object({
      procedencia: Procedencia, ley: z.object({ clave: z.string(), nombre: z.string(), url: z.string() }),
      articulo: z.object({ articulo: z.string(), numero: z.string(), etiqueta: z.string(), ubicacion: z.array(z.string()), texto: z.string(), truncado: z.boolean().describe("El texto pasa de 800 mil caracteres (una tarifa) y aquí va cortado; el completo está en el texto dividido de la ley, en R2, y en su PDF."), notas: z.array(z.string()), eventos: z.array(Evento) }),
      reformas: z.array(z.object({ fecha: z.string(), que: z.array(z.string()), entrada: Entrada.nullable().describe("La entrada de la historia de la ley de esa fecha, con sus documentos y su DOF.") })).describe("Una por fecha del DOF, de la más reciente a la más antigua."),
      anterior: z.string().nullable(), siguiente: z.string().nullable(),
      versiones: z.number().int().describe("Cuántas veces cambió su texto desde que el observatorio guarda la ley (15 de diciembre de 2026); cada versión, comparada palabra por palabra, en /api/v1/leyes/{clave}/articulos/{articulo}/versiones."),
    })) }, "404": { description: "No existe ese artículo." }, ...RESP_429 },
  };
  async handle(c: AppContext) {
    const db = c.env.DB_PLATAFORMA, b = base(c), clave = (c.req.param("clave") ?? "").toLowerCase(), articulo = decodeURIComponent(c.req.param("articulo") ?? "").toLowerCase();
    if (!CLAVE.test(clave) || !ARTICULO_CLAVE.test(articulo)) throw new ErrorHttp(404, "no existe ese artículo");
    const [l, a] = await Promise.all([
      fila<{ nombre: string }>(db, "SELECT nombre FROM leyes WHERE clave = ?", [clave]),
      fila<FilaArticulo>(db, "SELECT clave, articulo, orden, numero, etiqueta, ubicacion, texto, truncado, notas, eventos FROM leyes_articulos WHERE clave = ? AND articulo = ?", [clave, articulo]),
    ]);
    if (!l || !a) throw new ErrorHttp(404, `no existe el artículo ${articulo} de ${clave}; ver /api/v1/leyes/${clave}/articulos`);
    const eventos = JSON.parse(a.eventos ?? "[]") as { que: string; accion: string; fecha: string }[];
    const fechas = [...new Set(eventos.map((e) => e.fecha))].sort().reverse();
    const [vecinos, entradas, versiones] = await Promise.all([
      filas<{ articulo: string; orden: number }>(db, "SELECT articulo, orden FROM leyes_articulos WHERE clave = ? AND orden IN (?, ?)", [clave, a.orden - 1, a.orden + 1]),
      fechas.length ? filas<FilaEntrada>(db, `SELECT clave, archivo, numero, tipo, titulo, fecha, documentos, proceso_legislativo FROM leyes_reformas WHERE clave = ? AND fecha IN ${EN_LISTA} ORDER BY fecha DESC, archivo DESC`, [clave, listaJson(fechas)]) : Promise.resolve([] as FilaEntrada[]),
      fila<{ n: number }>(db, "SELECT COUNT(*) AS n FROM leyes_articulos_versiones WHERE clave = ? AND articulo = ?", [clave, articulo]).catch(() => null),
    ]);
    const conDof = await entradasConDof(c, entradas);
    // De varias entradas en una fecha (un decreto y su fe de erratas), primero la que no es original.
    const deFecha = (f: string) => conDof.filter((e) => e.fecha === f).sort((x, y) => (x.tipo === "reforma" ? -1 : 0) - (y.tipo === "reforma" ? -1 : 0))[0] ?? null;
    return {
      procedencia, ley: { clave, nombre: l.nombre, url: `${b}/api/v1/leyes/${clave}` },
      articulo: { articulo: a.articulo, numero: a.numero, etiqueta: a.etiqueta, ubicacion: JSON.parse(a.ubicacion ?? "[]"), texto: a.texto, truncado: a.truncado === 1, notas: JSON.parse(a.notas ?? "[]"), eventos },
      reformas: fechas.map((f) => ({ fecha: f, que: [...new Set(eventos.filter((e) => e.fecha === f).map((e) => `${e.que} ${e.accion}`))], entrada: deFecha(f) })),
      anterior: vecinos.find((v) => v.orden === a.orden - 1)?.articulo ?? null, siguiente: vecinos.find((v) => v.orden === a.orden + 1)?.articulo ?? null,
      versiones: versiones?.n ?? 0,
    };
  }
}

/** Las palabras de una búsqueda como consulta de FTS5: cada una entre comillas (así ningún signo es un operador), todas
 *  obligatorias; una frase entre comillas se busca junta. */
export function consultaFts(q: string): string | null {
  const partes: string[] = [];
  for (const m of q.matchAll(/"([^"]+)"|(\S+)/g)) {
    const t = plano(m[1] ?? m[2]);
    if (t) partes.push(`"${t}"`);
  }
  return partes.length ? partes.slice(0, 12).join(" ") : null;
}

export class LeyesBuscar extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "leyes_buscar", summary: "Buscar en el texto de las leyes federales, artículo por artículo",
    description: "Los artículos del texto vigente de las leyes federales que contienen todas las palabras de `q`, sin distinguir acentos ni mayúsculas; una frase entre comillas se busca junta («\"jornada de trabajo\"»). Con `ley`, solo en esa ley. Vienen de los más pertinentes a los menos (BM25), hasta `limite` (de 1 a 100; por omisión 20), cada uno con un fragmento donde aparecen las palabras.",
    request: { query: z.object({ q: z.string().min(2).max(300), ley: z.string().regex(CLAVE).optional(), limite: z.number().int().min(1).max(100).default(20).optional() }) },
    responses: { "200": { description: "Artículos.", ...contentJson(z.object({ procedencia: Procedencia, consulta: z.string(), resultados: z.array(z.object({ ley: z.string(), nombre: z.string(), tipo: z.string().describe("ley o reglamento."), articulo: z.string(), etiqueta: z.string(), ubicacion: z.array(z.string()), fragmento: z.string().describe("El texto alrededor de lo encontrado, con lo encontrado entre «»."), url: z.string() })) })) }, "422": { description: "Una búsqueda sin palabras." }, ...RESP_429 },
  };
  async handle(c: AppContext) {
    const db = c.env.DB_PLATAFORMA, b = base(c);
    const consulta = consultaFts((c.req.query("q") ?? "").slice(0, 300));
    if (!consulta) throw new ErrorHttp(422, "la búsqueda no trae palabras");
    const ley = (c.req.query("ley") ?? "").toLowerCase();
    const limite = Math.min(100, Math.max(1, Math.trunc(Number(c.req.query("limite") ?? 20)) || 20));
    const filtro = CLAVE.test(ley) ? "AND f.clave = ?" : "";
    // Un artículo muy largo está en varios trozos del buscador: se queda el mejor trozo de cada artículo.
    const crudos = await filas<{ clave: string; articulo: string; fragmento: string }>(db, `SELECT f.clave, f.articulo, snippet(leyes_articulos_fts, 0, '«', '»', '…', 28) AS fragmento FROM leyes_articulos_fts f WHERE leyes_articulos_fts MATCH ? ${filtro} ORDER BY rank LIMIT ${limite * 2}`, filtro ? [consulta, ley] : [consulta]);   // `rank` es el mismo orden que bm25(), hecho por el buscador sin leer cada fila: 0.07 s en vez de 0.27 s, y 199 filas leídas en vez de 41 962 (medido el 16-dic-2026)
    const vistos = new Set<string>();
    const encontrados = crudos.filter((e) => { const k = `${e.clave}|${e.articulo}`; if (vistos.has(k)) return false; vistos.add(k); return true; }).slice(0, limite);
    if (!encontrados.length) return { procedencia, consulta, resultados: [] };
    const llaves = encontrados.map((e) => `${e.clave}|${e.articulo}`);
    const datos = await filas<{ clave: string; articulo: string; etiqueta: string; ubicacion: string | null; nombre: string; tipo: string }>(db, `SELECT a.clave, a.articulo, a.etiqueta, a.ubicacion, l.nombre, l.tipo FROM leyes_articulos a JOIN leyes l ON l.clave = a.clave WHERE (a.clave || '|' || a.articulo) IN (${llaves.map(() => "?").join(", ")})`, llaves);
    const porLlave = new Map(datos.map((d) => [`${d.clave}|${d.articulo}`, d]));
    return {
      procedencia, consulta,
      resultados: encontrados.flatMap((e) => {
        const d = porLlave.get(`${e.clave}|${e.articulo}`);
        return d ? [{ ley: e.clave, nombre: d.nombre, tipo: d.tipo, articulo: e.articulo, etiqueta: d.etiqueta, ubicacion: JSON.parse(d.ubicacion ?? "[]"), fragmento: e.fragmento, url: `${b}/api/v1/leyes/${e.clave}/articulos/${encodeURIComponent(e.articulo)}` }] : [];
      }),
    };
  }
}

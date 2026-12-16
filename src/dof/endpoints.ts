// Rutas del Diario Oficial de la Federación (src/dof/fuente.ts): el índice de cada día, el ejemplar completo firmado tal como
// lo publica el DOF, la búsqueda en las notas guardadas y la serie diaria con lo que tardó el observatorio en tener cada ejemplar.
import { OpenAPIRoute, contentJson } from "chanfana";
import { z } from "zod";
import type { AppContext } from "../index";
import { EN_LISTA, fila, filas, listaJson } from "../lib/db";
import { RESP_429 } from "../lib/comun";
import { ErrorHttp } from "../lib/errores";
import { palabras } from "../lib/plano";
import { ESCALONES, PULSO, SISTEMA } from "../fuentes/molde";
import { ATRIBUCION, AVISO, DOF_DIARIO, EDICIONES, esAviso, esEdicion, fechaMx, nombreEdicion, urlIndice, urlNota, type Edicion } from "./fuente";

const TAG = ["dof"];
const { ficha } = DOF_DIARIO;
const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const Procedencia = z.object({ fuente: z.string(), fuente_url: z.string(), escalon: z.object({ numero: z.number().int(), nombre: z.string(), motivo: z.string() }), licencia: z.string(), licencia_url: z.string(), atribucion: z.string(), aviso: z.string() });
const procedencia = { fuente: ficha.fuente, fuente_url: ficha.fuente_url, escalon: { numero: ficha.escalon, nombre: ESCALONES[ficha.escalon], motivo: ficha.escalon_motivo }, licencia: ficha.licencia, licencia_url: ficha.licencia_url, atribucion: ATRIBUCION, aviso: AVISO };
const Dpm = z.object({ sistema: z.string(), dato: z.string(), ficha: z.string() });
const dpm = { sistema: SISTEMA, dato: ficha.dato, ficha: `${PULSO}/datos/${SISTEMA}/${ficha.dato}` };

const Ejemplar = z.object({
  edicion: z.string().describe("MAT (matutina), VES (vespertina) o EXT (extraordinaria)."), nombre: z.string(), archivo: z.string().describe("Nombre con que lo publica el DOF."),
  bytes: z.number().int(), sha256: z.string().describe("Huella del archivo: la copia del observatorio es byte a byte la del DOF."), paginas: z.number().int().nullable(),
  firmado_en: z.string().nullable().describe("Instante de la firma electrónica del DOF (UTC)."),
  firma: z.object({ lugar: z.string().nullable().describe("Lugar que declara la firma; en el DOF, DGADOF/SEGOB."), motivo: z.string().nullable().describe("Motivo que declara la firma, tal cual."), cubre_todo: z.boolean().nullable().describe("La firma cubre todo el archivo salvo ella misma."), algoritmo: z.string().nullable(), verificada: z.boolean().nullable().describe("La firma es válida para este archivo, comprobada con la llave pública del certificado que trae: el archivo no cambió desde que el DOF lo firmó. No se valida la cadena del certificado hasta su autoridad; eso lo hace cualquier lector de PDF. `null` si no se pudo verificar.") }),
  capturado_en: z.string().describe("Cuándo quedó en custodia del observatorio."), latencia_s: z.number().int().nullable().describe("Segundos entre la firma y la custodia; `null` si el observatorio no estaba mirando."),
  url: z.string().describe("El PDF desde el observatorio."), url_oficial: z.string().describe("El PDF desde el DOF."),
});
const Nota = z.object({
  codigo: z.number().int().describe("Código de la nota en el DOF."), fecha: z.string(), edicion: z.string(), seccion: z.string().nullable(), poder: z.string().nullable(), organo: z.string().nullable(),
  titulo: z.string(), tipo: z.string().nullable(), aviso: z.boolean().describe("`true` si es un aviso judicial o general (edictos, convocatorias, balances), que el DOF pone al final, aparte de las publicaciones."), pagina: z.number().int().nullable().describe("Página del ejemplar completo donde empieza."),
  url_oficial: z.string().describe("La nota en el sitio del DOF."), url_ejemplar: z.string().nullable().describe("La página del ejemplar completo en la copia del observatorio, si ya está en custodia."),
});
type FilaEjemplar = { fecha: string; edicion: Edicion; archivo: string; bytes: number; sha256: string; paginas: number | null; firmado_en: string | null; firma_lugar: string | null; firma_motivo: string | null; firma_cubre_todo: number | null; firma_algoritmo: string | null; firma_verificada: number | null; capturado_en: string; latencia_s: number | null; origen: string };
type FilaNota = { codigo: number; fecha: string; edicion: Edicion; seccion: string | null; poder: string | null; organo: string | null; titulo: string; tipo: string | null; pagina: number | null };

const bool = (v: number | null) => (v === null ? null : v === 1);
const rutaEjemplar = (base: string, fecha: string, ed: string) => `${base}/api/v1/dof/ejemplar/${fecha}/${ed}`;
const ejemplar = (base: string, e: FilaEjemplar) => ({
  edicion: e.edicion, nombre: nombreEdicion(e.edicion), archivo: e.archivo, bytes: e.bytes, sha256: e.sha256, paginas: e.paginas, firmado_en: e.firmado_en,
  firma: { lugar: e.firma_lugar, motivo: e.firma_motivo, cubre_todo: bool(e.firma_cubre_todo), algoritmo: e.firma_algoritmo, verificada: bool(e.firma_verificada) },
  capturado_en: e.capturado_en, latencia_s: e.latencia_s, url: rutaEjemplar(base, e.fecha, e.edicion), url_oficial: e.origen,
});
const nota = (base: string, n: FilaNota, enCustodia: Set<string>) => ({
  codigo: n.codigo, fecha: n.fecha, edicion: n.edicion, seccion: n.seccion, poder: n.poder, organo: n.organo, titulo: n.titulo, tipo: n.tipo, aviso: esAviso(n), pagina: n.pagina,
  url_oficial: urlNota(n.codigo, n.fecha), url_ejemplar: enCustodia.has(`${n.fecha}|${n.edicion}`) ? `${rutaEjemplar(base, n.fecha, n.edicion)}${n.pagina ? `#page=${n.pagina}` : ""}` : null,
});
const ORDEN_EDICION = "CASE edicion WHEN 'MAT' THEN 0 WHEN 'VES' THEN 1 ELSE 2 END";

const Dia = z.object({
  procedencia: Procedencia, fecha: z.string(), url_oficial: z.string().describe("El índice del día en el sitio del DOF."),
  leido: z.object({ primera_lectura: z.string().nullable(), ultima_lectura: z.string().nullable() }).describe("Desde cuándo y hasta cuándo el observatorio leyó este día."),
  ediciones: z.array(z.object({ edicion: z.string(), nombre: z.string(), notas: z.number().int(), publicaciones: z.number().int().describe("Notas que no son avisos."), avisos: z.number().int().describe("Avisos judiciales y generales."), ejemplar: Ejemplar.nullable() })),
  total: z.number().int(), refresco_ms: z.number().int(), dpm: Dpm, notas: z.array(Nota),
});

async function dia(c: AppContext, fecha: string) {
  const db = c.env.DB_PLATAFORMA, base = new URL(c.req.url).origin;
  const [leido, ejemplares, notas] = await Promise.all([
    fila<{ primera_lectura: string; ultima_lectura: string }>(db, "SELECT primera_lectura, ultima_lectura FROM dof_dias WHERE fecha = ?", [fecha]),
    filas<FilaEjemplar>(db, "SELECT fecha, edicion, archivo, bytes, sha256, paginas, firmado_en, firma_lugar, firma_motivo, firma_cubre_todo, firma_algoritmo, firma_verificada, capturado_en, latencia_s, origen FROM dof_ejemplares WHERE fecha = ?", [fecha]),
    filas<FilaNota>(db, `SELECT codigo, fecha, edicion, seccion, poder, organo, titulo, tipo, pagina FROM dof_notas WHERE fecha = ? ORDER BY ${ORDEN_EDICION}, orden, codigo`, [fecha]),
  ]);
  const enCustodia = new Set(ejemplares.map((e) => `${e.fecha}|${e.edicion}`));
  const ediciones = EDICIONES.map(({ edicion }) => ({ edicion, nombre: nombreEdicion(edicion), notas: notas.filter((n) => n.edicion === edicion).length, publicaciones: notas.filter((n) => n.edicion === edicion && !esAviso(n)).length, avisos: notas.filter((n) => n.edicion === edicion && esAviso(n)).length, ejemplar: ((e) => (e ? ejemplar(base, e) : null))(ejemplares.find((e) => e.edicion === edicion)) }))
    .filter((e) => e.notas > 0 || e.ejemplar);
  return { procedencia, fecha, url_oficial: urlIndice(fecha), leido: { primera_lectura: leido?.primera_lectura ?? null, ultima_lectura: leido?.ultima_lectura ?? null }, ediciones, total: notas.length, refresco_ms: ficha.cadencia_ms, dpm, notas: notas.map((n) => nota(base, n, enCustodia)) };
}

export class DofHoy extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "dof_hoy", summary: "El Diario Oficial de la Federación de hoy: índice y ejemplar completo firmado",
    description: "El día más reciente que el observatorio tiene del Diario Oficial de la Federación (normalmente hoy, en la Ciudad de México): cada edición (matutina, vespertina, extraordinaria) con su número de notas y su ejemplar completo en PDF, guardado tal como lo publica el DOF, con su huella SHA-256, el instante de su firma electrónica y lo que tardó el observatorio en tenerlo; y la lista de notas, cada una con su código del DOF, el poder y la dependencia que la publica, su título, la página donde empieza y sus enlaces. El índice sale del servicio SIDOF de la Secretaría de Gobernación y se lee cada 5 minutos.",
    responses: { "200": { description: "El día.", ...contentJson(Dia) }, ...RESP_429 },
  };
  async handle(c: AppContext) {
    const ultimo = await fila<{ fecha: string | null }>(c.env.DB_PLATAFORMA, "SELECT MAX(fecha) AS fecha FROM dof_dias WHERE notas > 0");
    return dia(c, ultimo?.fecha ?? fechaMx(Date.now()));
  }
}

export class DofDia extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "dof_dia", summary: "El Diario Oficial de la Federación de un día",
    description: "Lo mismo que `/api/v1/dof/hoy`, para el día `fecha` (AAAA-MM-DD, día de publicación). El observatorio tiene los días desde que empezó a leer el DOF; un día que no leyó vuelve sin notas.",
    request: { params: z.object({ fecha: z.string().regex(FECHA) }) },
    responses: { "200": { description: "El día.", ...contentJson(Dia) }, ...RESP_429 },
  };
  async handle(c: AppContext) {
    const fecha = c.req.param("fecha") ?? "";
    if (!FECHA.test(fecha) || Number.isNaN(Date.parse(`${fecha}T00:00:00Z`))) throw new ErrorHttp(422, "fecha debe ser AAAA-MM-DD");
    return dia(c, fecha);
  }
}

export class DofEjemplar extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "dof_ejemplar", summary: "El ejemplar completo de una edición del DOF, en PDF, tal como lo publica el DOF",
    description: "El PDF del ejemplar completo de la edición `edicion` (MAT, VES o EXT) del día `fecha`, byte a byte el que publica el DOF, con su firma electrónica. La cabecera `x-sha256` trae su huella. Lo único que tiene validez legal es lo publicado por el DOF; esta copia permite comprobarlo.",
    request: { params: z.object({ fecha: z.string().regex(FECHA), edicion: z.enum(["MAT", "VES", "EXT"]) }) },
    responses: { "200": { description: "PDF." }, "404": { description: "El observatorio no tiene ese ejemplar." }, ...RESP_429 },
  };
  async handle(c: AppContext) {
    const fecha = c.req.param("fecha") ?? "", ed = c.req.param("edicion") ?? "";
    if (!FECHA.test(fecha) || !esEdicion(ed)) throw new ErrorHttp(404, "no existe ese ejemplar");
    const e = await fila<{ archivo: string; clave_r2: string; sha256: string }>(c.env.DB_PLATAFORMA, "SELECT archivo, clave_r2, sha256 FROM dof_ejemplares WHERE fecha = ? AND edicion = ?", [fecha, ed]);
    if (!e) throw new ErrorHttp(404, `el observatorio no tiene el ejemplar ${ed} del ${fecha}; ver /api/v1/dof/dia/${fecha}`);
    const obj = await c.env.DATOS.get(e.clave_r2);
    if (!obj) throw new ErrorHttp(404, "el archivo no está en el almacén");
    return new Response(obj.body, { headers: { "content-type": "application/pdf", "content-length": String(obj.size), "content-disposition": `inline; filename="${e.archivo}"`, "x-sha256": e.sha256, "cache-control": "public, max-age=86400" } });
  }
}

export class DofNotas extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "dof_notas", summary: "Buscar en las notas del DOF que el observatorio tiene",
    description: "Las notas del Diario Oficial de la Federación guardadas por el observatorio, de la más reciente a la más antigua. `q` busca en el título sin distinguir acentos ni mayúsculas, palabra por palabra: cada palabra debe aparecer, en cualquier orden («tipo cambio» encuentra «Tipo de cambio…»); `organo` busca en la dependencia y `poder` en el primer nivel del índice, también sin acentos; `desde` y `hasta` (AAAA-MM-DD) limitan las fechas. Hasta `limite` notas (de 1 a 200; por omisión 50). Sin cuenta ni registro: la misma búsqueda para cualquiera.",
    request: { query: z.object({ q: z.string().max(200).optional(), organo: z.string().max(200).optional(), poder: z.string().max(200).optional(), desde: z.string().regex(FECHA).optional(), hasta: z.string().regex(FECHA).optional(), limite: z.number().int().min(1).max(200).default(50).optional() }) },
    responses: { "200": { description: "Notas.", ...contentJson(z.object({ procedencia: Procedencia, total: z.number().int().describe("Notas que cumplen el filtro."), notas: z.array(Nota) })) }, ...RESP_429 },
  };
  async handle(c: AppContext) {
    const r = await buscarNotasDof(c.env.DB_PLATAFORMA, new URL(c.req.url).origin, (k) => c.req.query(k));
    return { procedencia, ...r };
  }
}

/** La búsqueda de /api/v1/dof/notas, para ella y para su canal Atom (src/avisos/endpoints.ts). */
export async function buscarNotasDof(db: D1Database, base: string, query: (k: string) => string | undefined) {
  const q = (query("q") ?? "").trim().slice(0, 200), organo = (query("organo") ?? "").trim().slice(0, 200), poder = (query("poder") ?? "").trim().slice(0, 200);
  const desde = FECHA.test(query("desde") ?? "") ? query("desde")! : null, hasta = FECHA.test(query("hasta") ?? "") ? query("hasta")! : null;
  const limite = Math.min(200, Math.max(1, Math.trunc(Number(query("limite") ?? 50)) || 50));
  const condiciones: string[] = [], args: unknown[] = [];
  const like = (v: string) => `%${v.replace(/[\\%_]/g, (x) => `\\${x}`)}%`;
  // Cada palabra, en plano, contra el título en plano; las notas guardadas antes de esa columna se comparan con el título
  // original mientras el disparador las completa. El DOF escribe dependencias y poderes en mayúsculas sin acentos: lower()
  // basta para ellos.
  for (const p of palabras(q)) { condiciones.push("COALESCE(titulo_plano, titulo) LIKE ? ESCAPE '\\'"); args.push(like(p)); }
  for (const p of palabras(organo)) { condiciones.push("lower(organo) LIKE ? ESCAPE '\\'"); args.push(like(p)); }
  for (const p of palabras(poder)) { condiciones.push("lower(poder) LIKE ? ESCAPE '\\'"); args.push(like(p)); }
  // Una búsqueda hecha solo de signos no tiene palabras: no encuentra nada (no es «todo»).
  if ((q && !palabras(q).length) || (organo && !palabras(organo).length) || (poder && !palabras(poder).length)) condiciones.push("0");
  if (desde) { condiciones.push("fecha >= ?"); args.push(desde); }
  if (hasta) { condiciones.push("fecha <= ?"); args.push(hasta); }
  const donde = condiciones.length ? `WHERE ${condiciones.join(" AND ")}` : "";
  const [total, lista] = await Promise.all([
    fila<{ n: number }>(db, `SELECT COUNT(*) AS n FROM dof_notas ${donde}`, args),
    filas<FilaNota>(db, `SELECT codigo, fecha, edicion, seccion, poder, organo, titulo, tipo, pagina FROM dof_notas ${donde} ORDER BY fecha DESC, ${ORDEN_EDICION}, orden, codigo LIMIT ${limite}`, args),
  ]);
  const fechas = [...new Set(lista.map((n) => n.fecha))];
  const custodia = fechas.length ? await filas<{ fecha: string; edicion: string }>(db, `SELECT fecha, edicion FROM dof_ejemplares WHERE fecha IN ${EN_LISTA}`, [listaJson(fechas)]) : [];   // hasta 200 días distintos (ver `EN_LISTA` en lib/db.ts)
  const enCustodia = new Set(custodia.map((e) => `${e.fecha}|${e.edicion}`));
  return { total: total?.n ?? 0, notas: lista.map((n) => nota(base, n, enCustodia)) };
}

export class DofSerie extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "dof_serie", summary: "El DOF día por día: notas, ejemplares y lo que tardó el observatorio en tenerlos",
    description: "Una fila por día de publicación de los últimos `dias` (de 1 a 366; por omisión 30) que el observatorio leyó: cuántas notas trajo cada edición y, de cada ejemplar completo, cuándo se firmó, cuándo quedó en custodia y cuántos segundos pasaron. La latencia solo se mide si el observatorio estaba mirando cuando el DOF publicó.",
    request: { query: z.object({ dias: z.number().int().min(1).max(366).default(30).optional() }) },
    responses: { "200": { description: "Días, del más antiguo al más reciente.", ...contentJson(z.object({ procedencia: Procedencia, desde: z.string(), dpm: Dpm, dias: z.array(z.object({ fecha: z.string(), notas: z.record(z.string(), z.number().int()), ejemplares: z.array(z.object({ edicion: z.string(), firmado_en: z.string().nullable(), capturado_en: z.string(), latencia_s: z.number().int().nullable(), firma_verificada: z.boolean().nullable() })) })) })) }, ...RESP_429 },
  };
  async handle(c: AppContext) {
    const db = c.env.DB_PLATAFORMA;
    const dias = Math.min(366, Math.max(1, Math.trunc(Number(c.req.query("dias") ?? 30)) || 30));
    const desde = fechaMx(Date.now() - (dias - 1) * 86_400_000);
    const [leidos, notas, ejemplares] = await Promise.all([
      filas<{ fecha: string }>(db, "SELECT fecha FROM dof_dias WHERE fecha >= ? ORDER BY fecha", [desde]),
      filas<{ fecha: string; edicion: string; n: number }>(db, "SELECT fecha, edicion, COUNT(*) AS n FROM dof_notas WHERE fecha >= ? GROUP BY fecha, edicion", [desde]),
      filas<{ fecha: string; edicion: string; firmado_en: string | null; capturado_en: string; latencia_s: number | null; firma_verificada: number | null }>(db, "SELECT fecha, edicion, firmado_en, capturado_en, latencia_s, firma_verificada FROM dof_ejemplares WHERE fecha >= ? ORDER BY fecha, edicion", [desde]),
    ]);
    return {
      procedencia, desde, dpm,
      dias: leidos.map(({ fecha }) => ({
        fecha, notas: Object.fromEntries(notas.filter((n) => n.fecha === fecha).map((n) => [n.edicion, n.n])),
        ejemplares: ejemplares.filter((e) => e.fecha === fecha).map((e) => ({ edicion: e.edicion, firmado_en: e.firmado_en, capturado_en: e.capturado_en, latencia_s: e.latencia_s, firma_verificada: bool(e.firma_verificada) })),
      })),
    };
  }
}

export class DofCobertura extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "dof_cobertura", summary: "Qué tiene el observatorio del DOF: días, notas, ejemplares y el relleno del histórico",
    description: "Lo que el observatorio tiene del Diario Oficial de la Federación: desde y hasta qué día, cuántos días leyó, cuántas notas y cuántos ejemplares completos guarda (con su peso y cuántos traen la firma verificada), y cómo va el relleno del histórico, que baja día por día, del más reciente al más antiguo, lo publicado antes de que el observatorio empezara a leer el DOF. `faltantes` son los ejemplares que el DOF anuncia y no se pudieron bajar tras varios intentos; `pendientes`, los del día que todavía se están bajando.",
    responses: { "200": { description: "Cobertura.", ...contentJson(z.object({
      procedencia: Procedencia, desde: z.string().nullable(), hasta: z.string().nullable(), dias_leidos: z.number().int(), dias_con_notas: z.number().int(), notas: z.number().int().describe("Suma de las notas de cada día según su última lectura."),
      ejemplares: z.object({ total: z.number().int(), bytes: z.number().int(), firma_verificada: z.number().int(), firma_no_corresponde: z.number().int(), sin_firma_verificable: z.number().int() }),
      relleno: z.object({ siguiente: z.string(), hasta: z.string(), activo: z.boolean(), dias: z.number().int(), ejemplares: z.number().int(), bytes: z.number().int(), fallas_seguidas: z.number().int(), ultimo_error: z.string().nullable(), reanudar_en: z.string().nullable(), actualizado_en: z.string().nullable(), terminado_en: z.string().nullable() }).nullable(),
      faltantes: z.array(z.object({ fecha: z.string(), edicion: z.string(), intentos: z.number().int(), ultimo_error: z.string().nullable() })),
      pendientes: z.array(z.object({ fecha: z.string(), edicion: z.string(), anunciado_en: z.string(), intentos: z.number().int(), ultimo_error: z.string().nullable(), reintentar_en: z.string().nullable() })).describe("Ejemplares del día que el índice ya anunció y todavía no están en custodia."),
    })) }, ...RESP_429 },
  };
  async handle(c: AppContext) {
    const db = c.env.DB_PLATAFORMA;
    const [dias, ej, relleno, faltantes, pendientes] = await Promise.all([
      fila<{ desde: string | null; hasta: string | null; leidos: number; con_notas: number | null; notas: number | null }>(db, "SELECT MIN(fecha) AS desde, MAX(fecha) AS hasta, COUNT(*) AS leidos, SUM(notas > 0) AS con_notas, SUM(notas) AS notas FROM dof_dias"),
      fila<{ total: number; bytes: number | null; ok: number | null; mal: number | null }>(db, "SELECT COUNT(*) AS total, SUM(bytes) AS bytes, SUM(firma_verificada = 1) AS ok, SUM(firma_verificada = 0) AS mal FROM dof_ejemplares"),
      fila<{ siguiente: string; hasta: string; activo: number; dias: number; ejemplares: number; bytes: number; fallas_seguidas: number; ultimo_error: string | null; reanudar_en: string | null; actualizado_en: string | null; terminado_en: string | null }>(db, "SELECT siguiente, hasta, activo, dias, ejemplares, bytes, fallas_seguidas, ultimo_error, reanudar_en, actualizado_en, terminado_en FROM dof_relleno WHERE id = 1").catch(() => null),
      filas<{ fecha: string; edicion: string; intentos: number; ultimo_error: string | null }>(db, "SELECT fecha, edicion, intentos, ultimo_error FROM dof_faltantes ORDER BY fecha DESC, edicion").catch(() => []),
      filas<{ fecha: string; edicion: string; anunciado_en: string; intentos: number; ultimo_error: string | null; reintentar_en: string | null }>(db, "SELECT fecha, edicion, anunciado_en, intentos, ultimo_error, reintentar_en FROM dof_pendientes ORDER BY fecha DESC, edicion").catch(() => []),
    ]);
    const total = ej?.total ?? 0, ok = ej?.ok ?? 0, mal = ej?.mal ?? 0;
    return {
      procedencia, desde: dias?.desde ?? null, hasta: dias?.hasta ?? null, dias_leidos: dias?.leidos ?? 0, dias_con_notas: dias?.con_notas ?? 0, notas: dias?.notas ?? 0,
      ejemplares: { total, bytes: ej?.bytes ?? 0, firma_verificada: ok, firma_no_corresponde: mal, sin_firma_verificable: total - ok - mal },
      relleno: relleno ? { ...relleno, activo: relleno.activo === 1 } : null, faltantes, pendientes,
    };
  }
}

// Rutas de los indicadores (src/indicadores/dof.ts): los de hoy, la serie de cada uno, el que valía en una fecha y la tasa de
// recargos de la Ley de Ingresos de la Federación, leída de su texto (src/leyes/).
import { OpenAPIRoute, contentJson } from "chanfana";
import { z } from "zod";
import type { AppContext } from "../index";
import { fila, filas } from "../lib/db";
import { RESP_429 } from "../lib/comun";
import { ErrorHttp } from "../lib/errores";
import { ESCALONES, PULSO, SISTEMA } from "../fuentes/molde";
import { fechaMx } from "../dof/fuente";
import { DESDE, DOF_INDICADORES, TIPOS, tipoPorClave, tipoPorCodigo, ultimoValor, urlDofIndicador, type Tipo } from "./dof";
import { serieDeValores } from "./notas";

const TAG = ["indicadores"];
const { ficha } = DOF_INDICADORES;
const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const Procedencia = z.object({ fuente: z.string(), fuente_url: z.string(), escalon: z.object({ numero: z.number().int(), nombre: z.string(), motivo: z.string() }), licencia: z.string(), atribucion: z.string(), aviso: z.string() });
const procedencia = { fuente: ficha.fuente, fuente_url: ficha.fuente_url, escalon: { numero: ficha.escalon, nombre: ESCALONES[ficha.escalon], motivo: ficha.escalon_motivo }, licencia: ficha.licencia, atribucion: ficha.atribucion, aviso: "Valores tal como los publica el Diario Oficial de la Federación. Lo único que tiene validez legal es lo publicado por el DOF; esta copia permite consultarlo y comprobarlo." };
const dpm = { sistema: SISTEMA, dato: ficha.dato, ficha: `${PULSO}/datos/${SISTEMA}/${ficha.dato}` };
const Indicador = z.object({ clave: z.string(), codigo_dof: z.number().int(), nombre: z.string(), nombre_dof: z.string().describe("Como lo nombra el DOF."), unidad: z.string(), descripcion: z.string() });
const descr = (t: Tipo) => ({ clave: t.clave, codigo_dof: t.codigo, nombre: t.nombre, nombre_dof: t.nombre_dof, unidad: t.unidad, descripcion: t.descripcion });
const base = (c: AppContext) => new URL(c.req.url).origin;
const urlNota = (codigo: number, fecha: string) => `https://dof.gob.mx/nota_detalle.php?codigo=${codigo}&fecha=${fecha.slice(8, 10)}/${fecha.slice(5, 7)}/${fecha.slice(0, 4)}`;
const ValorPublicado = z.object({ serie: z.string(), periodo: z.string(), valor: z.number(), valor_texto: z.string().describe("Como lo escribe la nota."), base: z.string().nullable(), vigente_desde: z.string().nullable(), nota: z.object({ codigo: z.number().int(), fecha: z.string(), url_oficial: z.string(), fragmento: z.string().describe("La frase de la nota que dice el valor, tal cual.") }) });
type FilaValor = Awaited<ReturnType<typeof serieDeValores>>[number];
const publicado = (v: FilaValor) => ({ serie: v.serie, periodo: v.periodo, valor: v.valor, valor_texto: v.valor_texto, base: v.base, vigente_desde: v.vigente_desde, nota: { codigo: v.nota, fecha: v.fecha_dof, url_oficial: urlNota(v.nota, v.fecha_dof), fragmento: v.fragmento } });
const procedenciaNotas = (quien: string) => ({ ...procedencia, fuente: `Diario Oficial de la Federación, Secretaría de Gobernación: el texto de cada nota, del servicio SIDOF. ${quien}`, aviso: "Cada valor sale del texto de la nota del DOF que lo publica, con la frase en que lo dice. Lo único que tiene validez legal es lo publicado por el DOF." });
const SERIES_NOTAS: Record<string, { nombre: string; unidad: string; ruta: string }> = {
  "inpc": { nombre: "INPC del mes", unidad: "índice", ruta: "inpc" },
  "inpc-quincenal": { nombre: "INPC de la quincena", unidad: "índice", ruta: "inpc" },
  "uma-diario": { nombre: "UMA, valor diario", unidad: "pesos", ruta: "uma" },
  "uma-mensual": { nombre: "UMA, valor mensual", unidad: "pesos", ruta: "uma" },
  "uma-anual": { nombre: "UMA, valor anual", unidad: "pesos", ruta: "uma" },
  "salario-minimo-general": { nombre: "Salario mínimo general", unidad: "pesos por día", ruta: "salario-minimo" },
  "salario-minimo-zlfn": { nombre: "Salario mínimo, Zona Libre de la Frontera Norte", unidad: "pesos por día", ruta: "salario-minimo" },
  "salario-minimo-a": { nombre: "Salario mínimo, área geográfica A", unidad: "pesos por día", ruta: "salario-minimo" },
  "salario-minimo-b": { nombre: "Salario mínimo, área geográfica B", unidad: "pesos por día", ruta: "salario-minimo" },
  "salario-minimo-c": { nombre: "Salario mínimo, área geográfica C", unidad: "pesos por día", ruta: "salario-minimo" },
};

/** De cada serie de las notas, el valor que rige hoy: el INPC más reciente; la UMA y el salario mínimo que ya entraron en vigor. */
async function vigentesDeNotas(db: D1Database, hoy: string, b: string) {
  const series = Object.keys(SERIES_NOTAS);
  const todos = await serieDeValores(db, series).catch(() => []);
  const out = [];
  for (const s of series) {
    const vs = todos.filter((v) => v.serie === s && (!v.vigente_desde || v.vigente_desde <= hoy));
    const v = vs[vs.length - 1];
    if (!v) continue;
    // Las áreas A, B y C dejaron de existir: no son vigentes si hay un valor más reciente de la zona general.
    if (/^salario-minimo-[abc]$/.test(s) && todos.some((w) => w.serie === "salario-minimo-general" && w.periodo > v.periodo && w.periodo <= hoy)) continue;
    out.push({ ...publicado(v), nombre: SERIES_NOTAS[s].nombre, unidad: SERIES_NOTAS[s].unidad, serie_url: `${b}/api/v1/indicadores/${SERIES_NOTAS[s].ruta}` });
  }
  return out;
}

const PERIODO = /^\d{4}-\d{2}$/;
const serieRespuesta = z.object({ procedencia: Procedencia, n: z.number().int(), valores: z.array(ValorPublicado) });

export class Inpc extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "indicadores_inpc", summary: "El Índice Nacional de Precios al Consumidor, como lo publica el DOF",
    description: "El INPC de cada mes (y, con `quincenal=1`, el de cada quincena) tal como lo publica en el Diario Oficial el INEGI (hasta 2011, el Banco de México), con la base que declara la nota, la nota y la frase en que lo dice. `desde` y `hasta` en AAAA-MM. Los valores llegan conforme el observatorio lee las notas del DOF, del día de hoy hacia atrás hasta 2003.",
    request: { query: z.object({ desde: z.string().regex(PERIODO).optional(), hasta: z.string().regex(PERIODO).optional(), quincenal: z.enum(["0", "1"]).optional() }) },
    responses: { "200": { description: "Serie.", ...contentJson(serieRespuesta) }, ...RESP_429 },
  };
  async handle(c: AppContext) {
    const desde = PERIODO.test(c.req.query("desde") ?? "") ? c.req.query("desde") : undefined, hasta = PERIODO.test(c.req.query("hasta") ?? "") ? `${c.req.query("hasta")}-Q9` : undefined;
    const vs = await serieDeValores(c.env.DB_PLATAFORMA, c.req.query("quincenal") === "1" ? ["inpc", "inpc-quincenal"] : ["inpc"], desde, hasta);
    return { procedencia: procedenciaNotas("El INPC lo produce el INEGI (hasta junio de 2011, el Banco de México) y lo publica en el DOF por mandato de los artículos 20 y 20-bis del Código Fiscal de la Federación."), n: vs.length, valores: vs.map(publicado) };
  }
}

export class Uma extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "indicadores_uma", summary: "La Unidad de Medida y Actualización de cada año, como la publica el DOF",
    description: "El valor diario, mensual y anual de la UMA de cada año y desde cuándo rige, de la nota con que el INEGI lo publica en el Diario Oficial, con la frase en que lo dice.",
    responses: { "200": { description: "Serie.", ...contentJson(serieRespuesta) }, ...RESP_429 },
  };
  async handle(c: AppContext) {
    const orden = ["uma-diario", "uma-mensual", "uma-anual"];
    const vs = (await serieDeValores(c.env.DB_PLATAFORMA, orden)).sort((a, b) => a.periodo.localeCompare(b.periodo) || orden.indexOf(a.serie) - orden.indexOf(b.serie));
    return { procedencia: procedenciaNotas("La UMA la calcula el INEGI y la publica en el DOF (Ley para Determinar el Valor de la Unidad de Medida y Actualización, arts. 4 y 5)."), n: vs.length, valores: vs.map(publicado) };
  }
}

export class SalarioMinimo extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "indicadores_salario_minimo", summary: "Los salarios mínimos generales, como los publica el DOF",
    description: "El salario mínimo general diario de cada zona (la Zona Libre de la Frontera Norte y la del Salario Mínimo General; antes, las áreas geográficas A, B y C) y desde cuándo rige, de la resolución de la Comisión Nacional de los Salarios Mínimos publicada en el Diario Oficial, con la frase de sus resolutivos en que lo dice. Los salarios mínimos profesionales no se leen.",
    responses: { "200": { description: "Serie.", ...contentJson(serieRespuesta) }, ...RESP_429 },
  };
  async handle(c: AppContext) {
    const vs = await serieDeValores(c.env.DB_PLATAFORMA, Object.keys(SERIES_NOTAS).filter((s) => s.startsWith("salario-minimo-")));
    return { procedencia: procedenciaNotas("Los fija el Consejo de Representantes de la Comisión Nacional de los Salarios Mínimos (Ley Federal del Trabajo, arts. 94 y 570 a 574)."), n: vs.length, valores: vs.sort((a, b) => a.periodo.localeCompare(b.periodo) || a.serie.localeCompare(b.serie)).map(publicado) };
  }
}

const mesAnterior = (p: string) => { const [a, m] = p.split("-").map(Number); return m === 1 ? `${a - 1}-12` : `${a}-${String(m - 1).padStart(2, "0")}`; };

export class Actualizacion extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "indicadores_actualizacion", summary: "El factor de actualización del Código Fiscal de la Federación (art. 17-A)",
    description: "El factor con que se actualiza una cantidad entre el mes `desde` (el más antiguo del periodo) y el mes `hasta` (el más reciente), ambos AAAA-MM, según el artículo 17-A del Código Fiscal de la Federación: el INPC del mes anterior al más reciente entre el del mes anterior al más antiguo; si el INPC del mes anterior al más reciente aún no se publica, el último publicado; si el resultado es menor que 1, el factor es 1; y se calcula hasta el diezmilésimo (aquí, cortando en el cuarto decimal; también se da el cociente completo). Usa el INPC publicado en el DOF; si los dos índices están en bases distintas, no se calcula. Con el texto del artículo que lo manda, de la biblioteca.",
    request: { query: z.object({ desde: z.string().regex(PERIODO), hasta: z.string().regex(PERIODO) }) },
    responses: {
      "200": { description: "Factor.", ...contentJson(z.object({ desde: z.string(), hasta: z.string(), numerador: ValorPublicado, denominador: ValorPublicado, se_uso_el_ultimo_publicado: z.boolean(), cociente: z.number(), factor: z.number(), fundamento: z.array(z.object({ texto: z.string(), url: z.string() })) })) },
      "404": { description: "Falta un INPC." }, "422": { description: "Periodo al revés, o índices en bases distintas." }, ...RESP_429,
    },
  };
  async handle(c: AppContext) {
    const db = c.env.DB_PLATAFORMA, b = base(c);
    const desde = c.req.query("desde") ?? "", hasta = c.req.query("hasta") ?? "";
    if (!PERIODO.test(desde) || !PERIODO.test(hasta)) throw new ErrorHttp(422, "desde y hasta van en AAAA-MM");
    if (desde > hasta) throw new ErrorHttp(422, "desde es el mes más antiguo del periodo y hasta el más reciente");
    const mesNum = mesAnterior(hasta), mesDen = mesAnterior(desde);
    const inpc = await serieDeValores(db, ["inpc"]);
    const den = inpc.find((v) => v.periodo === mesDen);
    if (!den) throw new ErrorHttp(404, `el observatorio aún no tiene el INPC de ${mesDen} publicado en el DOF`);
    let num = inpc.find((v) => v.periodo === mesNum);
    const ultimo = !num;
    if (!num) num = inpc.filter((v) => v.periodo <= mesNum).pop();
    if (!num) throw new ErrorHttp(404, `el observatorio aún no tiene el INPC de ${mesNum} publicado en el DOF`);
    if (num.base !== den.base) throw new ErrorHttp(422, `el INPC de ${num.periodo} está publicado con base ${num.base} y el de ${den.periodo} con base ${den.base}: el DOF los publicó en bases distintas y este cálculo no los convierte`);
    const cociente = num.valor / den.valor;
    const factor = Math.max(1, Math.trunc(cociente * 10_000 + 1e-9) / 10_000);
    const art = await fila<{ articulo: string; texto: string }>(db, "SELECT articulo, texto FROM leyes_articulos WHERE clave = 'cff' AND articulo = '17-A'").catch(() => null);
    const fundamento = art ? art.texto.split("\n").filter((p) => /factor se obtendr|menor a 1|diezmil|no haya sido publicado/i.test(p)).map((texto) => ({ texto, url: `${b}/api/v1/leyes/cff/articulos/17-A` })) : [];
    return { desde, hasta, numerador: publicado(num), denominador: publicado(den), se_uso_el_ultimo_publicado: ultimo, cociente, factor, fundamento };
  }
}

export class IndicadoresHoy extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "indicadores_hoy", summary: "Los indicadores que publica el DOF, con su valor más reciente",
    description: "De cada indicador que publica el Diario Oficial de la Federación (tipo de cambio para solventar obligaciones en dólares, UDI, TIIE, TIIE de fondeo, CPP, CCP), el valor más reciente publicado para hoy o antes (hora de la Ciudad de México), tal como lo publica el DOF y como número, con la fecha a la que corresponde y su consulta en el sitio del DOF. Los que el DOF dejó de publicar quedan con su último valor y su fecha.",
    responses: { "200": { description: "Indicadores.", ...contentJson(z.object({ procedencia: Procedencia, hoy: z.string(), refresco_ms: z.number().int(), dpm: z.object({ sistema: z.string(), dato: z.string(), ficha: z.string() }), indicadores: z.array(Indicador.extend({ fecha: z.string().nullable(), valor: z.number().nullable(), valor_texto: z.string().nullable(), url_dof: z.string().nullable(), serie: z.string() })), de_sus_notas: z.array(ValorPublicado.extend({ nombre: z.string(), unidad: z.string(), serie_url: z.string() })).describe("El INPC más reciente, la UMA y los salarios mínimos vigentes, de las notas del DOF.") })) }, ...RESP_429 },
  };
  async handle(c: AppContext) {
    const db = c.env.DB_PLATAFORMA, hoy = fechaMx(Date.now()), b = base(c);
    const ult = await filas<{ tipo: number; fecha: string; valor_texto: string; valor: number | null }>(db, "SELECT i.tipo, i.fecha, i.valor_texto, i.valor FROM dof_indicadores i WHERE i.fecha = (SELECT MAX(fecha) FROM dof_indicadores j WHERE j.tipo = i.tipo AND j.fecha <= ?)", [hoy]);
    const porTipo = new Map(ult.map((u) => [u.tipo, u]));
    return {
      procedencia, hoy, refresco_ms: ficha.cadencia_ms, dpm,
      indicadores: TIPOS.filter((t) => porTipo.has(t.codigo)).map((t) => { const u = porTipo.get(t.codigo)!; return { ...descr(t), fecha: u.fecha, valor: u.valor, valor_texto: u.valor_texto, url_dof: urlDofIndicador(t.codigo, u.fecha, u.fecha), serie: `${b}/api/v1/indicadores/${t.clave}` }; }),
      de_sus_notas: await vigentesDeNotas(db, hoy, b),
    };
  }
}

export class IndicadorSerie extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "indicadores_serie", summary: "La serie de un indicador del DOF",
    description: "Cada valor publicado del indicador `clave` (por ejemplo `dolar`, `udis`, `tiie-28`) entre `desde` y `hasta` (AAAA-MM-DD; por omisión, el último año), del más antiguo al más reciente. El observatorio los tiene desde el 1 de enero de 2003 conforme avanza su relleno.",
    request: { params: z.object({ clave: z.string().regex(/^[a-z0-9-]{2,30}$/) }), query: z.object({ desde: z.string().regex(FECHA).optional(), hasta: z.string().regex(FECHA).optional() }) },
    responses: { "200": { description: "Serie.", ...contentJson(z.object({ procedencia: Procedencia, indicador: Indicador, desde: z.string(), hasta: z.string(), n: z.number().int(), valores: z.array(z.object({ fecha: z.string(), valor: z.number().nullable(), valor_texto: z.string() })) })) }, "404": { description: "No existe ese indicador." }, ...RESP_429 },
  };
  async handle(c: AppContext) {
    const t = tipoPorClave(c.req.param("clave") ?? "");
    if (!t) throw new ErrorHttp(404, `no existe el indicador; los que hay: ${TIPOS.map((x) => x.clave).join(", ")}`);
    const hasta = FECHA.test(c.req.query("hasta") ?? "") ? c.req.query("hasta")! : fechaMx(Date.now());
    const desde = FECHA.test(c.req.query("desde") ?? "") ? c.req.query("desde")! : new Date(Date.parse(`${hasta}T12:00:00Z`) - 365 * 86_400_000).toISOString().slice(0, 10);
    const valores = await filas<{ fecha: string; valor: number | null; valor_texto: string }>(c.env.DB_PLATAFORMA, "SELECT fecha, valor, valor_texto FROM dof_indicadores WHERE tipo = ? AND fecha BETWEEN ? AND ? ORDER BY fecha", [t.codigo, desde, hasta]);
    return { procedencia, indicador: descr(t), desde, hasta, n: valores.length, valores };
  }
}

export class IndicadorEnFecha extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "indicadores_en_fecha", summary: "El valor de un indicador del DOF en una fecha",
    description: "El valor del indicador `clave` publicado para la fecha `fecha` (AAAA-MM-DD) o, si el DOF no publicó uno para ese día (un fin de semana para el tipo de cambio), el último publicado antes, con su fecha. `exacto` dice si es el de ese mismo día.",
    request: { params: z.object({ clave: z.string().regex(/^[a-z0-9-]{2,30}$/), fecha: z.string().regex(FECHA) }) },
    responses: { "200": { description: "Valor.", ...contentJson(z.object({ procedencia: Procedencia, indicador: Indicador, pedida: z.string(), fecha: z.string(), exacto: z.boolean(), valor: z.number().nullable(), valor_texto: z.string(), url_dof: z.string() })) }, "404": { description: "No hay valor." }, ...RESP_429 },
  };
  async handle(c: AppContext) {
    const t = tipoPorClave(c.req.param("clave") ?? ""), pedida = c.req.param("fecha") ?? "";
    if (!t || !FECHA.test(pedida)) throw new ErrorHttp(404, "no existe ese indicador o la fecha no es AAAA-MM-DD");
    const v = await ultimoValor(c.env.DB_PLATAFORMA, t.codigo, pedida);
    if (!v) throw new ErrorHttp(404, `el observatorio no tiene un valor de ${t.clave} en o antes del ${pedida}; los tiene desde el ${DESDE} conforme avanza su relleno`);
    return { procedencia, indicador: descr(t), pedida, fecha: v.fecha, exacto: v.fecha === pedida, valor: v.valor, valor_texto: v.valor_texto, url_dof: urlDofIndicador(t.codigo, v.fecha, v.fecha) };
  }
}

// D1 no acepta patrones de LIKE de más de 50 bytes («LIKE or GLOB pattern too complex»): las frases se buscan con instr().

/** Las tasas de recargos del artículo de la Ley de Ingresos que las fija: «Al 1.38 por ciento mensual…». */
export function leerTasasDeRecargos(texto: string) {
  const num = (s: string | undefined) => (s ? Number(s.replace(",", ".")) : null);
  const prorroga = num(/prórroga[\s\S]*?\bI\.\s*Al\s+([\d.,]+)\s+por\s+ciento\s+mensual/i.exec(texto)?.[1]);
  const hasta12 = num(/hasta\s+(?:de\s+)?12\s+meses,?\s+la\s+tasa\s+de\s+recargos\s+será\s+(?:del?\s+)?([\d.,]+)\s+por\s+ciento/i.exec(texto)?.[1]);
  const hasta24 = num(/más\s+de\s+12\s+meses\s+y\s+hasta\s+(?:de\s+)?24\s+meses,?\s+la\s+tasa\s+de\s+recargos\s+será\s+(?:del?\s+)?([\d.,]+)\s+por\s+ciento/i.exec(texto)?.[1]);
  const mas24 = num(/superiores\s+a\s+24\s+meses[\s\S]*?la\s+tasa\s+de\s+recargos\s+será\s+(?:del?\s+)?([\d.,]+)\s+por\s+ciento/i.exec(texto)?.[1]);
  return { prorroga, parcialidades: { hasta_12_meses: hasta12, de_12_a_24_meses: hasta24, mas_de_24_meses_o_diferido: mas24 } };
}

export class Recargos extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "indicadores_recargos", summary: "La tasa de recargos del año, de la Ley de Ingresos de la Federación",
    description: "Las tasas mensuales de recargos que fija la Ley de Ingresos de la Federación del año `anio` (por omisión, el año en curso en la Ciudad de México): por prórroga y por pago a plazos en parcialidades, leídas del texto vigente del artículo que las fija, con ese texto tal cual. Y la tasa de recargos por mora, que el Código Fiscal de la Federación (art. 21) fija en un 50 % más que la de prórroga. Sale de la biblioteca de leyes del observatorio.",
    request: { query: z.object({ anio: z.number().int().min(2000).max(2100).optional() }) },
    responses: { "200": { description: "Tasas.", ...contentJson(z.object({ anio: z.number().int(), ley: z.object({ clave: z.string(), nombre: z.string(), articulo: z.string(), url: z.string() }), texto: z.string(), tasas_mensuales: z.object({ prorroga: z.number().nullable(), parcialidades: z.object({ hasta_12_meses: z.number().nullable(), de_12_a_24_meses: z.number().nullable(), mas_de_24_meses_o_diferido: z.number().nullable() }), mora: z.number().nullable().describe("La de prórroga más 50 %, según el art. 21 del CFF.") }), mora_fundamento: z.object({ texto: z.string(), url: z.string() }).nullable() })) }, "404": { description: "La biblioteca no tiene la Ley de Ingresos de ese año dividida en artículos." }, ...RESP_429 },
  };
  async handle(c: AppContext) {
    const db = c.env.DB_PLATAFORMA, b = base(c);
    const anio = Math.trunc(Number(c.req.query("anio") ?? fechaMx(Date.now()).slice(0, 4))) || Number(fechaMx(Date.now()).slice(0, 4));
    const clave = `lif_${anio}`;
    const arts = await filas<{ articulo: string; etiqueta: string; texto: string; nombre: string }>(db, "SELECT a.articulo, a.etiqueta, a.texto, l.nombre FROM leyes_articulos a JOIN leyes l ON l.clave = a.clave WHERE a.clave = ? AND instr(a.texto, 'prórroga para el pago de créditos fiscales') > 0 AND instr(a.texto, 'recargos') > 0", [clave]).catch(() => []);
    const a = arts[0];
    if (!a) throw new ErrorHttp(404, `la biblioteca no tiene la Ley de Ingresos de la Federación de ${anio} dividida en artículos; ver /api/v1/leyes/${clave}`);
    const tasas = leerTasasDeRecargos(a.texto);
    const mora = await fila<{ articulo: string; texto: string }>(db, "SELECT articulo, texto FROM leyes_articulos WHERE clave = 'cff' AND instr(texto, 'meses de mora será la que resulte de incrementar en 50%') > 0 LIMIT 1").catch(() => null);
    const parrafo = mora?.texto.split("\n").find((p) => /incrementar en 50/.test(p)) ?? null;
    return {
      anio, ley: { clave, nombre: a.nombre, articulo: a.etiqueta, url: `${b}/api/v1/leyes/${clave}/articulos/${a.articulo}` }, texto: a.texto,
      tasas_mensuales: { ...tasas, mora: tasas.prorroga !== null && mora ? Math.round(tasas.prorroga * 1.5 * 10_000) / 10_000 : null },
      mora_fundamento: mora && parrafo ? { texto: parrafo, url: `${b}/api/v1/leyes/cff/articulos/${mora.articulo}` } : null,
    };
  }
}

export class IndicadoresCobertura extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "indicadores_cobertura", summary: "Qué tiene el observatorio de los indicadores del DOF",
    description: "Desde y hasta qué día hay valores de los indicadores del DOF, cuánto falta de su historia, cuántos valores hay de cada uno, con el primero y el último; y cuántas notas del DOF se leyeron para sacar el INPC, la UMA y los salarios mínimos.",
    responses: { "200": { description: "Cobertura.", ...contentJson(z.object({ desde: z.string().nullable(), hasta: z.string().nullable(), dias: z.number().int().describe("Días con al menos un valor."), meta: z.string(), historia: z.object({ leidos: z.number().int(), total: z.number().int() }).describe("Pares (indicador, año) ya leídos de dof.gob.mx, de los que hay desde 2003."), indicadores: z.array(z.object({ clave: z.string(), nombre: z.string(), valores: z.number().int(), primero: z.string().nullable(), ultimo: z.string().nullable() })), notas: z.array(z.object({ clase: z.string(), leidas: z.number().int(), con_valores: z.number().int(), sin_valores: z.number().int(), con_error: z.number().int() })).describe("Las notas del DOF leídas para sacar el INPC, la UMA y los salarios mínimos; las que no dieron valores quedan para revisarse."), series: z.array(z.object({ serie: z.string(), n: z.number().int(), primero: z.string(), ultimo: z.string() })) })) }, ...RESP_429 },
  };
  async handle(c: AppContext) {
    const db = c.env.DB_PLATAFORMA;
    const [d, por] = await Promise.all([
      fila<{ desde: string | null; hasta: string | null; n: number; pares: number }>(db, "SELECT (SELECT MIN(fecha) FROM dof_indicadores) AS desde, (SELECT MAX(fecha) FROM dof_indicadores) AS hasta, (SELECT COUNT(DISTINCT fecha) FROM dof_indicadores) AS n, (SELECT COUNT(*) FROM dof_indicadores_historia) AS pares"),
      filas<{ tipo: number; n: number; primero: string; ultimo: string }>(db, "SELECT tipo, COUNT(*) AS n, MIN(fecha) AS primero, MAX(fecha) AS ultimo FROM dof_indicadores GROUP BY tipo"),
    ]);
    const [notas, series] = await Promise.all([
      filas<{ clase: string; leidas: number; con_valores: number; sin_valores: number; con_error: number }>(db, "SELECT clase, SUM(error IS NULL) AS leidas, SUM(error IS NULL AND n > 0) AS con_valores, SUM(error IS NULL AND n = 0) AS sin_valores, SUM(error IS NOT NULL) AS con_error FROM dof_valores_notas GROUP BY clase").catch(() => []),
      filas<{ serie: string; n: number; primero: string; ultimo: string }>(db, "SELECT serie, COUNT(DISTINCT periodo) AS n, MIN(periodo) AS primero, MAX(periodo) AS ultimo FROM dof_valores GROUP BY serie").catch(() => []),
    ]);
    return { desde: d?.desde ?? null, hasta: d?.hasta ?? null, dias: d?.n ?? 0, meta: DESDE, historia: { leidos: d?.pares ?? 0, total: TIPOS.length * (Number(fechaMx(Date.now()).slice(0, 4)) - Number(DESDE.slice(0, 4)) + 1) }, indicadores: por.map((p) => ({ clave: tipoPorCodigo(p.tipo)?.clave ?? String(p.tipo), nombre: tipoPorCodigo(p.tipo)?.nombre ?? String(p.tipo), valores: p.n, primero: p.primero, ultimo: p.ultimo })), notas, series };
  }
}

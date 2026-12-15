// Pulso del Protocolo DPM: rutas bajo /dpm/v1 (PULSO.md). El sistema reporta hechos; el pulso juzga.
import { OpenAPIRoute, contentJson } from "chanfana";
import { z } from "zod";
import type { AppContext } from "../index";
import { fila, filas } from "../lib/db";
import { ErrorHttp } from "../lib/errores";
import { RESP_401, RESP_403, SEGURIDAD, requiereAdmin } from "../lib/auth";
import { RESP_429 } from "../lib/comun";
import {
  CLASES, type Clase, EN_CLASE, ESTADOS, FUENTE_TIPOS, GRACIA_MS, RESULTADOS_COMPROBACION, MAX_ATRASO_MS, MAX_ATRASO_USUARIOS_DIAS, MAX_RESUMENES, MINUTO_MS, MODOS, MOTIVOS, type Motivo, PROTOCOLO_LEMA, PROTOCOLO_NOMBRE, PROTOCOLO_URL, PROTOCOLO_VERSION, SLUG, type Sistema, VIAS,
  cadenciaEnPalabras, e422, esFechaValida, fechaMx, iso, masFina, nuevaLlave, parseInstante, pisoMinuto, rangoUtcDeFechaMx, sha256hex, sistemaConLlave, sistemaPorId, slugRuta, sumarDias, validar, VENTANA_MS,
} from "./comun";
import { cicloPulso, comprobarCaraPublica, evaluarClases, evaluarEstados } from "./evaluacion";
import { avisarFallas } from "./avisos";
import { svgInsignia, svgInsigniaMinima, textoInsignia } from "./insignia";

const TAG = ["dpm"];
const Detalle = z.object({ detail: z.string() });
const RESP_422 = { "422": { description: "Validation Error", ...contentJson(z.object({ detail: z.array(z.object({ type: z.string(), loc: z.array(z.union([z.string(), z.number()])), msg: z.string(), input: z.unknown() })) })) } };
const RESP_404 = { "404": { description: "Sistema o dato no registrado.", ...contentJson(Detalle) } };
const RESP_401_LLAVE = { "401": { description: "Llave de reporte ausente o que no corresponde al sistema.", ...contentJson(Detalle) } };
const LLAVE = [{ LlaveDPM: [] }];
const ok = (d: string, e: z.ZodTypeAny) => ({ "200": { description: d, ...contentJson(e) } });
const CAMPOS_SISTEMA = "sistema, nombre, operador, url, estado, adhesion_declarada, llave_hash, creado_en";

type DatoFila = { sistema: string; dato: string; nombre: string; fuente: string; reloj_fuente_ms: number | null; fuente_tipo: "calendario" | "evento"; latencia_fuente_ms: number | null; via: "consulta" | "entrega"; url_comprobacion: string | null; toma_url: string | null; modo: "servido" | "custodiado"; ultima_verificacion: string | null; clase: Clase; clase_desde: string | null; w_ms: number | null; ventana_hasta: string | null; instante_evaluado: string | null; evaluado_en: string | null; declarado_en: string; a_demanda: number | null; motivo: Motivo | null; cota_ms: number | null; cadencia_ms: number | null };
const Comprobacion = z.object({ url: z.string().nullable(), ultima: z.object({ instante: z.string(), resultado: z.enum(RESULTADOS_COMPROBACION), detalle: z.string().nullable() }).nullable() });
const Toma = z.object({ url: z.string() }).nullable().describe("0.7.0: la dirección pública donde cualquiera se conecta y recibe el dato. `null`: el dato no declaró una (por ejemplo, porque no es público).");
const Ritmo = z.object({ por_segundo: z.number(), datos: z.number().int(), minutos: z.number().int() }).nullable().describe("0.7.0: cuántos datos por segundo trajo el dato mientras fluyó, en la misma hora sobre la que se calculó su clase: eventos de la fuente si la fuente es por evento, observaciones nuevas si es por calendario, entre los segundos de los minutos que reportaron. Solo resúmenes puntuales. Un dato se cuenta una vez, cuando entra; volver a entregarlo no lo vuelve a contar. `null`: sin ventana, o ningún minuto reportado en ella.");
const Cadencia = z.object({ ms: z.number().int(), texto: z.string() }).nullable().describe("0.12.0: la cadencia del dato, dicha en palabras, tenga clase o no. Vía de consulta: cada cuánto vuelve el sistema por él («cada 5 minutos»); si no volvió en la última hora, el mayor entre lo que lleva sin volver y lo que tardó la vez anterior. Consulta a demanda: el peor intervalo de una racha de consultas («cada 15 segundos, mientras alguien lo consulta»). Vía de entrega: lo que más tardó una entrega («llega en 7 segundos»). `null`: sin ventana.");
const DatoPublico = z.object({ sistema: z.string(), dato: z.string(), nombre: z.string(), fuente: z.string(), fuente_tipo: z.enum(FUENTE_TIPOS), via: z.enum(VIAS), a_demanda: z.boolean().describe("0.12.0: vía de consulta a demanda. El dato se refresca solo mientras alguien lo consulta; sin consultas conserva la clase de su hora más reciente con una racha medida."), modo: z.enum(MODOS), toma: Toma, ritmo: Ritmo, cadencia: Cadencia, al_dia: z.boolean().nullable().describe("0.12.0: el sistema vuelve por el dato al menos tan seguido como su fuente lo publica. Se dice de un dato por consulta con fuente por calendario. `null`: fuente por evento, vía de entrega, sin ventana o fuente sin periodo declarado."), motivo: z.enum(MOTIVOS).nullable().describe("0.12.0: por qué el dato no está en clase. `refresco`: su cadencia pasa de un minuto, que no es una falla; `fuente`: su fuente publica o entrega más lento que un minuto; `sin-cota`: no declaró el reloj de su fuente; `sin-comprobacion`: no declaró dirección de comprobación; `comprobacion`: tres comprobaciones seguidas sin coincidir. `null`: en clase o sin ventana."), comprobacion: Comprobacion, relojes: z.object({ fuente_ms: z.number().int().nullable().describe("Fuente por calendario: periodo de publicación. Fuente por evento: latencia de entrega declarada (el pulso la eleva si observa una mayor)."), refresco_peor_intervalo_ms: z.number().int().nullable().describe("Vía de consulta: peor intervalo entre consultas de la última ventana. Vía de entrega: peor latencia del evento a la persona."), verificacion: z.string().nullable() }), clase: z.enum(CLASES), clase_desde: z.string().nullable(), ventana: z.object({ desde: z.string(), hasta: z.string(), vigente: z.boolean() }).nullable().describe("La hora sobre la que se calculó la clase. Vía de entrega (0.6.0): si en la hora vigente nadie recibió el dato, es la hora más reciente con entregas (sin límite de antigüedad; la clase se sostiene mientras la comprobación de cara pública siga coincidiendo), y `vigente` es falso."), instante_evaluado: z.string().nullable(), evaluado_en: z.string().nullable(), declarado_en: z.string() });
type UltimaComprobacion = { instante: string; resultado: "coincide" | "no-coincide" | "sin-respuesta"; detalle: string | null };
async function ultimaComprobacion(c: AppContext, sistema: string, dato: string): Promise<UltimaComprobacion | null> { return fila<UltimaComprobacion>(c.env.DB_DPM, "SELECT instante, resultado, detalle FROM comprobaciones WHERE sistema = ? AND dato = ? ORDER BY instante DESC LIMIT 1", [sistema, dato]); }
type RitmoDeDato = { por_segundo: number; datos: number; minutos: number };
/**
 * §8 (0.7.0): el ritmo del dato en la hora de su clase. Lo que cuenta de cada minuto son los eventos de la fuente, si los reportó, o sus observaciones nuevas.
 * 0.8.0: un dato por entrega que reportó en la hora vigente (una emisión al aire, la reciba alguien o no) dice el ritmo de esa hora, aunque su clase venga
 * de su última hora con entregas o aún no tenga ninguna: lo que emite ahora es lo que trae ahora.
 */
async function ritmoDe(c: AppContext, d: DatoFila): Promise<RitmoDeDato | null> {
  const SUMA = "SELECT COUNT(*) AS minutos, SUM(CASE WHEN COALESCE(eventos, 0) > 0 THEN eventos ELSE observaciones END) AS n FROM resumenes WHERE sistema = ? AND dato = ? AND puntual = 1 AND minuto >= ? AND minuto < ?";
  if ((d.via ?? "consulta") === "entrega" && d.instante_evaluado && (d.ventana_hasta || d.clase === "sin-ventana")) {
    const hasta = d.instante_evaluado, desde = new Date(Date.parse(hasta) - VENTANA_MS).toISOString();
    const vigente = await fila<{ minutos: number; n: number | null }>(c.env.DB_DPM, SUMA, [d.sistema, d.dato, desde, hasta]);
    if (vigente && vigente.minutos > 0) { const datos = vigente.n ?? 0; return { por_segundo: Math.round((datos / (vigente.minutos * 60)) * 10_000) / 10_000, datos, minutos: vigente.minutos }; }
  }
  const v = ventanaDe(d);
  if (!v) return null;
  const r = await fila<{ minutos: number; n: number | null }>(c.env.DB_DPM, SUMA, [d.sistema, d.dato, v.desde, v.hasta]);
  if (!r || r.minutos === 0) return null;
  const datos = r.n ?? 0;
  return { por_segundo: Math.round((datos / (r.minutos * 60)) * 10_000) / 10_000, datos, minutos: r.minutos };
}
const datoPublico = (d: DatoFila, ultima: UltimaComprobacion | null = null, ritmo: RitmoDeDato | null = null) => ({ sistema: d.sistema, dato: d.dato, nombre: d.nombre, fuente: d.fuente, fuente_tipo: d.fuente_tipo ?? "calendario", via: d.via ?? "consulta", a_demanda: !!d.a_demanda, modo: d.modo, toma: d.toma_url ? { url: d.toma_url } : null, ritmo, cadencia: cadenciaDe(d), al_dia: alDia(d), motivo: d.clase === "fuera-de-clase" ? (d.motivo ?? null) : null, comprobacion: { url: d.url_comprobacion ?? null, ultima }, relojes: { fuente_ms: (d.fuente_tipo ?? "calendario") === "evento" ? d.latencia_fuente_ms : d.reloj_fuente_ms, refresco_peor_intervalo_ms: d.w_ms, verificacion: d.ultima_verificacion }, clase: d.clase, clase_desde: d.clase_desde, ventana: ventanaDe(d), instante_evaluado: d.instante_evaluado, evaluado_en: d.evaluado_en, declarado_en: d.declarado_en });
/** 0.12.0: la cadencia en palabras. Sale de lo que la evaluación midió; un dato evaluado antes de la 0.12.0 usa su peor intervalo. */
function cadenciaDe(d: DatoFila): { ms: number; texto: string } | null {
  const ms = d.cadencia_ms ?? d.w_ms;
  if (ms === null || ms === undefined || d.clase === "sin-ventana") return null;
  return { ms, texto: cadenciaEnPalabras(ms, d.via ?? "consulta", !!d.a_demanda) };
}
/** 0.12.0: al día con su fuente. Solo se dice de un dato por consulta cuya fuente publica por calendario: ahí hay un periodo
 *  con el cual medirse. Una fuente por evento no tiene periodo (lo suyo es la latencia, que ya es su cota), y en la vía de
 *  entrega la latencia ya va de la fuente a la persona. */
function alDia(d: DatoFila): boolean | null {
  if ((d.via ?? "consulta") !== "consulta" || (d.fuente_tipo ?? "calendario") !== "calendario" || d.clase === "sin-ventana" || d.cadencia_ms === null || d.cadencia_ms === undefined || d.cota_ms === null || d.cota_ms === undefined) return null;
  return d.cadencia_ms <= d.cota_ms;
}
function ventanaDe(d: DatoFila): { desde: string; hasta: string; vigente: boolean } | null {
  const hasta = d.ventana_hasta ?? d.instante_evaluado;
  if (!hasta || d.clase === "sin-ventana") return null;
  return { desde: new Date(Date.parse(hasta) - VENTANA_MS).toISOString(), hasta, vigente: !d.ventana_hasta };
}
const SistemaPublico = z.object({ sistema: z.string(), nombre: z.string(), operador: z.string(), url: z.string().nullable(), estado: z.enum(ESTADOS), adhesion_declarada: z.string(), estado_desde: z.string().nullable(), ultimo_reporte: z.string().nullable().describe("Instante en que el pulso recibió el último resumen por minuto de este sistema."), dias_reportados_7: z.number().int().describe("Días civiles (America/Mexico_City) de los últimos siete completos con al menos un resumen puntual; con siete pasa a verificada."), datos: z.array(DatoPublico) });
/** §2 antes que nada: lee `sistema` del cuerpo, exige la llave y solo entonces se valida el resto del cuerpo. */
async function cuerpoConLlave(c: AppContext): Promise<unknown> {
  const cuerpo = await c.req.json().catch(() => ({}));
  const sistema = (cuerpo as { sistema?: unknown })?.sistema;
  if (typeof sistema !== "string" || !SLUG.test(sistema)) throw new ErrorHttp(401, "Falta el campo sistema o no es válido; la llave de reporte se verifica contra él", { "WWW-Authenticate": "Bearer" });
  await sistemaConLlave(c, sistema);
  return cuerpo;
}
async function datosDe(c: AppContext, sistema: string): Promise<DatoFila[]> { return filas<DatoFila>(c.env.DB_DPM, "SELECT * FROM datos WHERE sistema = ? ORDER BY dato", [sistema]); }
async function datoPorId(c: AppContext, sistema: string, dato: string): Promise<DatoFila> {
  const d = await fila<DatoFila>(c.env.DB_DPM, "SELECT * FROM datos WHERE sistema = ? AND dato = ?", [sistema, dato]);
  if (!d) throw new ErrorHttp(404, `el dato ${dato} no está declarado en el catálogo de ${sistema}`);
  return d;
}
async function estadoDesde(c: AppContext, sistema: string): Promise<string | null> {
  return (await fila<{ desde: string }>(c.env.DB_DPM, "SELECT desde FROM estados WHERE sistema = ? ORDER BY desde DESC LIMIT 1", [sistema]))?.desde ?? null;
}
async function datosPublicos(c: AppContext, sistema: string) { const out = []; for (const d of await datosDe(c, sistema)) out.push(datoPublico(d, await ultimaComprobacion(c, d.sistema, d.dato), await ritmoDe(c, d))); return out; }
async function diasReportados7(c: AppContext, sistema: string): Promise<number> {
  const hoy = fechaMx(new Date()); const desde = rangoUtcDeFechaMx(sumarDias(hoy, -7)).inicio; const hasta = rangoUtcDeFechaMx(sumarDias(hoy, -1)).fin;
  const horas = await filas<{ h: string }>(c.env.DB_DPM, "SELECT DISTINCT substr(minuto, 1, 13) AS h FROM resumenes WHERE sistema = ? AND puntual = 1 AND minuto >= ? AND minuto < ?", [sistema, iso(desde), iso(hasta)]);
  return new Set(horas.map((r) => fechaMx(Date.parse(r.h + ":00:00.000Z")))).size;
}
const sistemaPublico = async (c: AppContext, s: Sistema) => ({ sistema: s.sistema, nombre: s.nombre, operador: s.operador, url: s.url, estado: s.estado, adhesion_declarada: s.adhesion_declarada, estado_desde: await estadoDesde(c, s.sistema), ultimo_reporte: (await fila<{ t: string | null }>(c.env.DB_DPM, "SELECT MAX(recibido) AS t FROM resumenes WHERE sistema = ?", [s.sistema]))?.t ?? null, dias_reportados_7: await diasReportados7(c, s.sistema), datos: await datosPublicos(c, s.sistema) });

// ------------------------------------------------------------------ lecturas públicas (§9)

/** Lo que cuenta de un minuto, con la misma regla del ritmo (§8, 0.7.0): los eventos de la fuente, si los reportó, o sus observaciones nuevas. */
const CUENTA_DEL_MINUTO = "CASE WHEN COALESCE(eventos, 0) > 0 THEN eventos ELSE observaciones END";

export class DpmEstado extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "dpm_estado", summary: "Estado del pulso: sistemas, clases vigentes, personas, latido y caudal",
    description: "De aquí sale toda cifra del Protocolo DPM. Sistemas adheridos con su estado; cada dato con su clase vigente (calculada por reloj al cierre de cada minuto, con cinco minutos de gracia), su cadencia en palabras y si está al día con su fuente; las personas atendidas el último día completo, sumadas por sistema; el latido (datos por segundo en la última hora, separando lo medido de lo emitido o calculado) y los dos caudales con su ventana (nunca sumados). Desde la 0.12.0 cuentan todos los sistemas adheridos desde su primer reporte; cada cifra dice además cuánto viene de sistemas con adhesión verificada.",
    responses: { ...ok("Estado del pulso.", z.object({
      protocolo: z.object({ nombre: z.string(), lema: z.string(), version: z.string(), url: z.string() }), calculado_en: z.string(), instante_evaluado: z.string().nullable(), sistemas: z.array(SistemaPublico),
      personas: z.object({ fecha: z.string(), total: z.number().int().nullable(), de_sistemas_verificados: z.number().int(), por_sistema: z.array(z.object({ sistema: z.string(), personas: z.number().int(), metodo: z.string(), adhesion: z.enum(ESTADOS) })), leyenda: z.string() }).describe("0.12.0: personas distintas que recibieron al menos un dato de cada sistema el último día completo (America/Mexico_City). Las cuenta cada sistema, con el método que declara y sin identificar a nadie. Cuentan todos los sistemas adheridos que reportaron ese día."),
      latido: z.object({ por_segundo: z.number(), medidos_por_segundo: z.number(), emitidos_o_calculados_por_segundo: z.number(), datos: z.number().int(), desde: z.string(), hasta: z.string(), nota: z.string() }).nullable().describe("0.12.0: datos por segundo que trajeron todos los sistemas en la última hora evaluada, con la regla del ritmo. Lo medido va aparte de lo emitido, calculado o simulado, que no es medición nueva."),
      caudal: z.object({ refresco: z.object({ observaciones_por_minuto: z.number().nullable(), observaciones: z.number().int(), de_sistemas_verificados: z.number().int(), ventana: z.string(), desde: z.string(), hasta: z.string() }), ingesta: z.object({ observaciones_por_minuto: z.number().nullable(), observaciones: z.number().int(), de_sistemas_verificados: z.number().int(), ventana: z.string(), desde: z.string(), hasta: z.string() }), nota: z.string() }),
      usuarios_dpm_diarios: z.object({ fecha: z.string(), total: z.number().int().nullable(), por_sistema: z.array(z.object({ sistema: z.string(), usuarios_distintos: z.number().int(), metodo: z.string(), cuenta: z.boolean(), motivo: z.string().nullable() })), leyenda: z.string() }).describe("Se conserva para quien ya la lee. Desde la 0.12.0 dice lo mismo que `personas`."),
      regla: z.string() })), ...RESP_429 },
  };
  async handle(c: AppContext) {
    const ahora = new Date();
    const sistemas = await filas<Sistema>(c.env.DB_DPM, `SELECT ${CAMPOS_SISTEMA} FROM sistemas ORDER BY adhesion_declarada, sistema`);
    const publicos = []; for (const s of sistemas) publicos.push(await sistemaPublico(c, s));
    const instante_evaluado = (await fila<{ t: string | null }>(c.env.DB_DPM, "SELECT MAX(instante_evaluado) AS t FROM datos"))?.t ?? null;
    // §8 caudal de refresco: observaciones custodiadas con verificación, de todos los sistemas adheridos (0.12.0), últimas 24 h, entre 1,440.
    const hace24h = iso(ahora.getTime() - 24 * 60 * MINUTO_MS), hace30d = iso(ahora.getTime() - 30 * 24 * 60 * MINUTO_MS);
    const refresco = await fila<{ n: number | null; v: number | null }>(c.env.DB_DPM, "SELECT SUM(r.observaciones) AS n, SUM(CASE WHEN s.estado = 'verificada' THEN r.observaciones ELSE 0 END) AS v FROM resumenes r JOIN datos d ON d.sistema = r.sistema AND d.dato = r.dato JOIN sistemas s ON s.sistema = r.sistema WHERE d.modo = 'custodiado' AND d.ultima_verificacion IS NOT NULL AND r.minuto >= ?", [hace24h]);
    const ingesta = await fila<{ n: number | null; v: number | null }>(c.env.DB_DPM, "SELECT SUM(i.observaciones) AS n, SUM(CASE WHEN s.estado = 'verificada' THEN i.observaciones ELSE 0 END) AS v FROM ingestas i JOIN sistemas s ON s.sistema = i.sistema WHERE i.verificacion_metodo IS NOT NULL AND i.fin >= ?", [hace30d]);
    const haySistemas = sistemas.length > 0;
    const redondeo = (x: number) => Math.round(x * 100) / 100;
    // §8 personas atendidas el último día completo en America/Mexico_City (0.12.0): todos los sistemas que reportaron ese día.
    const fecha = sumarDias(fechaMx(ahora), -1);
    const reportes = await filas<{ sistema: string; usuarios_distintos: number; metodo: string; estado: "declarada" | "verificada" }>(c.env.DB_DPM, "SELECT u.sistema, u.usuarios_distintos, u.metodo, s.estado FROM usuarios_dia u JOIN sistemas s ON s.sistema = u.sistema WHERE u.fecha = ? ORDER BY u.sistema", [fecha]);
    const total = reportes.length ? reportes.reduce((n, r) => n + r.usuarios_distintos, 0) : null;
    const deVerificados = reportes.filter((r) => r.estado === "verificada").reduce((n, r) => n + r.usuarios_distintos, 0);
    // §8 latido (0.12.0): lo que trajeron todos los sistemas en la última hora evaluada, con la regla del ritmo, entre 3,600.
    let latido = null;
    if (instante_evaluado) {
      const desde = iso(Date.parse(instante_evaluado) - VENTANA_MS);
      const l = await fila<{ n: number | null; e: number | null }>(c.env.DB_DPM, `SELECT SUM(${CUENTA_DEL_MINUTO}) AS n, SUM(CASE WHEN observaciones = 0 AND COALESCE(eventos, 0) > 0 THEN eventos ELSE 0 END) AS e FROM resumenes INDEXED BY resumenes_minuto WHERE minuto >= ? AND minuto < ? AND puntual = 1`, [desde, instante_evaluado]);
      const datos = l?.n ?? 0, emitidos = l?.e ?? 0, porSegundo = (x: number) => Math.round((x / 3600) * 10_000) / 10_000;
      latido = { por_segundo: porSegundo(datos), medidos_por_segundo: porSegundo(datos - emitidos), emitidos_o_calculados_por_segundo: porSegundo(emitidos), datos, desde, hasta: instante_evaluado, nota: "Datos por segundo de todos los sistemas en la última hora evaluada. Lo emitido, calculado o simulado no es medición nueva: va aparte y nunca entra al caudal." };
    }
    return {
      protocolo: { nombre: PROTOCOLO_NOMBRE, lema: PROTOCOLO_LEMA, version: PROTOCOLO_VERSION, url: PROTOCOLO_URL },
      calculado_en: iso(ahora), instante_evaluado, sistemas: publicos,
      personas: { fecha, total, de_sistemas_verificados: deVerificados, por_sistema: reportes.map((r) => ({ sistema: r.sistema, personas: r.usuarios_distintos, metodo: r.metodo, adhesion: r.estado })), leyenda: "Personas distintas que recibieron al menos un dato de cada sistema ese día. Las cuenta cada sistema, con el método que declara y sin identificar a nadie. Sumadas por sistema: quien usa dos sistemas cuenta dos veces." },
      latido,
      caudal: {
        refresco: { observaciones_por_minuto: haySistemas ? redondeo((refresco?.n ?? 0) / 1440) : null, observaciones: refresco?.n ?? 0, de_sistemas_verificados: refresco?.v ?? 0, ventana: "últimas 24 horas", desde: hace24h, hasta: iso(ahora) },
        ingesta: { observaciones_por_minuto: haySistemas ? redondeo((ingesta?.n ?? 0) / (30 * 1440)) : null, observaciones: ingesta?.n ?? 0, de_sistemas_verificados: ingesta?.v ?? 0, ventana: "últimos 30 días", desde: hace30d, hasta: iso(ahora) },
        nota: "Dos renglones separados que nunca se suman. Observaciones custodiadas y verificadas de todos los sistemas adheridos; `de_sistemas_verificados` dice cuántas vienen de los que ya tienen adhesión verificada.",
      },
      usuarios_dpm_diarios: { fecha, total, por_sistema: reportes.map((r) => ({ sistema: r.sistema, usuarios_distintos: r.usuarios_distintos, metodo: r.metodo, cuenta: true, motivo: null })), leyenda: "Dice lo mismo que `personas`. Sumados por sistema: una persona que usa dos sistemas adheridos cuenta dos veces." },
      regla: "Toda cifra del Protocolo DPM sale de este pulso, y cada una dice cómo se midió. Un valor null significa que aún no hay cifra que decir.",
    };
  }
}

export class DpmSistema extends OpenAPIRoute {
  schema = { tags: TAG, operationId: "dpm_sistema", summary: "Un sistema adherido: ficha, estado e historial de estados", request: { params: z.object({ sistema: z.string() }) }, responses: { ...ok("Sistema.", SistemaPublico.extend({ historial_estados: z.array(z.object({ desde: z.string(), estado: z.enum(ESTADOS) })) })), ...RESP_404, ...RESP_422, ...RESP_429 } };
  async handle(c: AppContext) {
    const s = await sistemaPorId(c, slugRuta(c.req.param("sistema"), "sistema"));
    const historial_estados = await filas<{ desde: string; estado: "declarada" | "verificada" }>(c.env.DB_DPM, "SELECT desde, estado FROM estados WHERE sistema = ? ORDER BY desde", [s.sistema]);
    return { ...(await sistemaPublico(c, s)), historial_estados };
  }
}
export class DpmDato extends OpenAPIRoute {
  schema = { tags: TAG, operationId: "dpm_dato", summary: "Un dato: catálogo vigente, clase vigente, peor intervalo y los tres relojes", request: { params: z.object({ sistema: z.string(), dato: z.string() }) }, responses: { ...ok("Dato.", DatoPublico), ...RESP_404, ...RESP_422, ...RESP_429 } };
  async handle(c: AppContext) { const d = await datoPorId(c, slugRuta(c.req.param("sistema"), "sistema"), slugRuta(c.req.param("dato"), "dato")); return datoPublico(d, await ultimaComprobacion(c, d.sistema, d.dato), await ritmoDe(c, d)); }
}
export class DpmDatoHistorial extends OpenAPIRoute {
  schema = { tags: TAG, operationId: "dpm_dato_historial", summary: "Historial de clases de un dato (no se edita) y versiones de su catálogo", request: { params: z.object({ sistema: z.string(), dato: z.string() }) }, responses: { ...ok("Historial.", z.object({ sistema: z.string(), dato: z.string(), clases: z.array(z.object({ desde: z.string(), clase: z.enum(CLASES), w_ms: z.number().int().nullable(), ventana_hasta: z.string().nullable() })), catalogo: z.array(z.object({ desde: z.string(), nombre: z.string(), fuente: z.string(), reloj_fuente_ms: z.number().int().nullable(), fuente_tipo: z.enum(FUENTE_TIPOS), latencia_fuente_ms: z.number().int().nullable(), via: z.enum(VIAS), a_demanda: z.boolean(), modo: z.enum(MODOS), ultima_verificacion: z.string().nullable(), nota: z.string().nullable() })) })), ...RESP_404, ...RESP_422, ...RESP_429 } };
  async handle(c: AppContext) {
    const d = await datoPorId(c, slugRuta(c.req.param("sistema"), "sistema"), slugRuta(c.req.param("dato"), "dato"));
    const clases = await filas<{ desde: string; clase: Clase; w_ms: number | null; ventana_hasta: string | null }>(c.env.DB_DPM, "SELECT desde, clase, w_ms, ventana_hasta FROM clases WHERE sistema = ? AND dato = ? ORDER BY desde", [d.sistema, d.dato]);
    const catalogo = await filas<{ desde: string; nombre: string; fuente: string; reloj_fuente_ms: number | null; fuente_tipo: "calendario" | "evento"; latencia_fuente_ms: number | null; via: "consulta" | "entrega"; a_demanda: number | null; modo: "servido" | "custodiado"; ultima_verificacion: string | null; nota: string | null }>(c.env.DB_DPM, "SELECT desde, nombre, fuente, reloj_fuente_ms, fuente_tipo, latencia_fuente_ms, via, a_demanda, modo, ultima_verificacion, nota FROM datos_historial WHERE sistema = ? AND dato = ? ORDER BY desde", [d.sistema, d.dato]);
    return { sistema: d.sistema, dato: d.dato, clases, catalogo: catalogo.map((k) => ({ ...k, a_demanda: !!k.a_demanda })) };
  }
}
export class DpmTomas extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "dpm_tomas", summary: "Las tomas: dónde conectarse a cada dato, con su clase y su ritmo",
    description: "0.7.0 (PROTOCOLO.md §6 bis). Un renglón por cada dato que declaró su toma: la dirección pública donde cualquiera se conecta y lo recibe, la clase vigente (qué tan fresco llega) y el ritmo (cuántos datos por segundo trae mientras fluye). Es la lista con que se arma una vista de todo lo que está vivo en los sistemas adheridos.",
    responses: { ...ok("Tomas declaradas.", z.object({ calculado_en: z.string(), tomas: z.array(z.object({ sistema: z.string(), sistema_nombre: z.string(), adhesion: z.enum(ESTADOS), dato: z.string(), nombre: z.string(), fuente_tipo: z.enum(FUENTE_TIPOS), via: z.enum(VIAS), toma: z.object({ url: z.string() }), clase: z.enum(CLASES), ventana: z.object({ desde: z.string(), hasta: z.string(), vigente: z.boolean() }).nullable(), ritmo: Ritmo })), sin_toma: z.number().int().describe("Datos declarados en el catálogo que no publican toma.") })), ...RESP_429 },
  };
  async handle(c: AppContext) {
    const sistemas = new Map((await filas<Sistema>(c.env.DB_DPM, `SELECT ${CAMPOS_SISTEMA} FROM sistemas`)).map((s) => [s.sistema, s]));
    const datos = await filas<DatoFila>(c.env.DB_DPM, "SELECT * FROM datos ORDER BY sistema, dato");
    const tomas = [];
    for (const d of datos) {
      const s = sistemas.get(d.sistema);
      if (!d.toma_url || !s) continue;
      tomas.push({ sistema: d.sistema, sistema_nombre: s.nombre, adhesion: s.estado, dato: d.dato, nombre: d.nombre, fuente_tipo: d.fuente_tipo ?? "calendario", via: d.via ?? "consulta", toma: { url: d.toma_url }, clase: d.clase, ventana: ventanaDe(d), ritmo: await ritmoDe(c, d) });
    }
    return { calculado_en: iso(new Date()), tomas, sin_toma: datos.length - tomas.length };
  }
}
const SERIE_MINUTOS = 15, SERIE_HORAS = 24, SERIE_CACHE_S = 20;
const DeLaSerie = z.object({ sistema: z.string(), dato: z.string() });

export class DpmSerie extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "dpm_serie", summary: "La serie: lo que el pulso recibió, minuto a minuto y hora por hora",
    description: "Lo que cada sistema le reportó al pulso, sin juicio: los resúmenes de los últimos 15 minutos (con el primer y el último instante de cada uno), el total de cada hora de las últimas 24 y los cambios de clase de ese día. Sirve para dibujar lo que de verdad llegó y cuándo, en vez del promedio de una hora. `datos` cuenta cada minuto con la regla del ritmo: los eventos de la fuente, si el sistema los reportó, o sus observaciones nuevas. De los datos que van por vía de entrega trae además cuántas entregas hubo, cuánto tardó la más lenta y en cuántos minutos todas llegaron en un minuto o menos. Un dato que no reportó nada en la ventana no aparece. La respuesta se guarda 20 segundos; las horas ya cerradas se vuelven a contar una vez por hora, así que un resumen que llegue tarde a una hora cerrada aparece en la siguiente. No cambia ninguna clase: eso lo fija la evaluación (PULSO.md §7).",
    responses: { ...ok("Serie.", z.object({
      calculado_en: z.string(),
      minutos: z.object({ desde: z.string(), hasta: z.string(), resumenes: z.array(DeLaSerie.extend({ minuto: z.string(), refrescos: z.number().int(), datos: z.number().int(), primero: z.string(), ultimo: z.string(), puntual: z.boolean(), eventos: z.number().int().nullable(), latencia_fuente_max_ms: z.number().int().nullable(), entregas: z.number().int().nullable(), latencia_entrega_max_ms: z.number().int().nullable().describe("Vía de entrega: lo que más tardó una entrega de ese minuto en llegar a la persona.") })) }),
      horas: z.object({ desde: z.string(), hasta: z.string(), totales: z.array(DeLaSerie.extend({ hora: z.string(), minutos: z.number().int().describe("Minutos de esa hora con reporte."), refrescos: z.number().int(), datos: z.number().int(), ultimo: z.string().describe("El último refresco reportado en esa hora."), eventos: z.number().int().describe("Eventos de la fuente reportados en esa hora."), entregas: z.number().int().describe("Entregas a personas reportadas en esa hora (vía de entrega)."), latencia_entrega_max_ms: z.number().int().nullable().describe("Lo que más tardó una entrega de esa hora."), minutos_con_entregas: z.number().int(), minutos_con_entregas_a_tiempo: z.number().int().describe("De los minutos con entregas, aquellos en que la más lenta tardó un minuto o menos.") })) }),
      clases: z.array(DeLaSerie.extend({ desde: z.string(), clase: z.enum(CLASES) })).describe("La clase vigente al empezar la ventana de 24 horas (con la fecha en que empezó, que puede ser anterior) y cada cambio dentro de ella."),
    })), ...RESP_429 },
  };
  async handle(c: AppContext) {
    // Barato a propósito: nada se calcula si nadie mira y, mire quien mire, cada parte se cuenta una sola vez por su plazo y
    // se guarda en la caché del borde: la respuesta, 20 s; la hora en curso y las clases, 60 s; las 23 horas ya cerradas,
    // hasta que cambie la hora. Las consultas van por el índice del minuto: leen las filas de su ventana, no la tabla.
    const borde = (globalThis as { caches?: { default?: Cache } }).caches?.default, u = new URL(c.req.url), base = u.origin + u.pathname, db = c.env.DB_DPM;
    const guardar = (clave: string, r: Response) => { if (borde) { try { c.executionCtx.waitUntil(borde.put(new Request(clave), r)); } catch { /* sin contexto de ejecución (pruebas): no se guarda */ } } };
    async function unaVez<T>(parte: string, segundos: number, calcula: () => Promise<T>): Promise<T> {
      const clave = `${base}?parte=${parte}`, guardada = borde ? await borde.match(new Request(clave)) : undefined;
      if (guardada) return guardada.json<T>();
      const v = await calcula();
      guardar(clave, new Response(JSON.stringify(v), { headers: { "content-type": "application/json", "cache-control": `public, max-age=${segundos}` } }));
      return v;
    }
    if (borde) { const guardada = await borde.match(new Request(base)); if (guardada) return new Response(guardada.body, guardada); }
    const ahora = Date.now(), horaActual = Math.floor(ahora / VENTANA_MS) * VENTANA_MS;
    const desdeMin = iso(pisoMinuto(ahora).getTime() - SERIE_MINUTOS * MINUTO_MS), desdeHora = iso(horaActual - (SERIE_HORAS - 1) * VENTANA_MS);
    type Hora = { sistema: string; dato: string; h: string; minutos: number; refrescos: number | null; datos: number | null; ultimo: string; eventos: number | null; entregas: number | null; lat: number | null; con_entregas: number | null; a_tiempo: number | null };
    type CambioDeClase = { sistema: string; dato: string; desde: string; clase: Clase };
    const porHora = (desde: string, hasta: string) => filas<Hora>(db, `SELECT sistema, dato, substr(minuto, 1, 13) AS h, COUNT(*) AS minutos, SUM(refrescos) AS refrescos, SUM(${CUENTA_DEL_MINUTO}) AS datos, MAX(ultimo) AS ultimo, SUM(COALESCE(eventos, 0)) AS eventos, SUM(COALESCE(entregas, 0)) AS entregas, MAX(CASE WHEN COALESCE(entregas, 0) > 0 THEN latencia_entrega_max_ms END) AS lat, SUM(CASE WHEN COALESCE(entregas, 0) > 0 THEN 1 ELSE 0 END) AS con_entregas, SUM(CASE WHEN COALESCE(entregas, 0) > 0 AND latencia_entrega_max_ms <= ${MINUTO_MS} THEN 1 ELSE 0 END) AS a_tiempo FROM resumenes INDEXED BY resumenes_minuto WHERE minuto >= ? AND minuto < ? GROUP BY sistema, dato, h ORDER BY h, sistema, dato`, [desde, hasta]);
    const [mins, cerradas, lento] = await Promise.all([
      filas<{ sistema: string; dato: string; minuto: string; refrescos: number; datos: number | null; primero: string; ultimo: string; puntual: number; eventos: number | null; latencia_fuente_max_ms: number | null; entregas: number | null; latencia_entrega_max_ms: number | null }>(db, `SELECT sistema, dato, minuto, refrescos, ${CUENTA_DEL_MINUTO} AS datos, primero, ultimo, puntual, eventos, latencia_fuente_max_ms, entregas, latencia_entrega_max_ms FROM resumenes INDEXED BY resumenes_minuto WHERE minuto >= ? ORDER BY minuto, sistema, dato`, [desdeMin]),
      unaVez(`horas2-${horaActual}`, 3600, () => porHora(desdeHora, iso(horaActual))),
      unaVez("lento2", 60, async () => {
        const [enCurso, cambios, previas] = await Promise.all([
          porHora(iso(horaActual), "9999"),
          filas<CambioDeClase>(db, "SELECT sistema, dato, desde, clase FROM clases WHERE desde >= ? ORDER BY desde, sistema, dato", [desdeHora]),
          filas<CambioDeClase>(db, "SELECT k.sistema, k.dato, k.desde, k.clase FROM clases k WHERE k.desde < ? AND k.desde = (SELECT MAX(k2.desde) FROM clases k2 WHERE k2.sistema = k.sistema AND k2.dato = k.dato AND k2.desde < ?) ORDER BY k.sistema, k.dato", [desdeHora, desdeHora]),
        ]);
        return { enCurso, clases: [...previas, ...cambios] };
      }),
    ]);
    const cuerpo = {
      calculado_en: iso(ahora),
      minutos: { desde: desdeMin, hasta: iso(ahora), resumenes: mins.map((r) => ({ sistema: r.sistema, dato: r.dato, minuto: r.minuto, refrescos: r.refrescos, datos: r.datos ?? 0, primero: r.primero, ultimo: r.ultimo, puntual: r.puntual === 1, eventos: r.eventos, latencia_fuente_max_ms: r.latencia_fuente_max_ms, entregas: r.entregas, latencia_entrega_max_ms: r.latencia_entrega_max_ms })) },
      horas: { desde: desdeHora, hasta: iso(ahora), totales: [...cerradas, ...lento.enCurso].map((r) => ({ sistema: r.sistema, dato: r.dato, hora: `${r.h}:00:00.000Z`, minutos: r.minutos, refrescos: r.refrescos ?? 0, datos: r.datos ?? 0, ultimo: r.ultimo, eventos: r.eventos ?? 0, entregas: r.entregas ?? 0, latencia_entrega_max_ms: r.lat, minutos_con_entregas: r.con_entregas ?? 0, minutos_con_entregas_a_tiempo: r.a_tiempo ?? 0 })) },
      clases: lento.clases,
    };
    const r = new Response(JSON.stringify(cuerpo), { headers: { "content-type": "application/json", "cache-control": `public, max-age=${SERIE_CACHE_S}` } });
    guardar(base, r.clone());
    return r;
  }
}

export class DpmUsuariosLectura extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "dpm_usuarios", summary: "Personas atendidas por fecha y por sistema",
    description: "Reportes de personas distintas por día (America/Mexico_City) con su método de conteo. `desde` y `hasta` en AAAA-MM-DD; por omisión, los últimos 30 días completos. Desde la 0.12.0 cuentan todos los sistemas adheridos que reportaron ese día; `adhesion` dice el estado del sistema al leer y `cuenta` se conserva, siempre verdadera, para quien ya la lee.",
    request: { query: z.object({ desde: z.string().optional(), hasta: z.string().optional() }) },
    responses: { ...ok("Usuarios por día.", z.object({ desde: z.string(), hasta: z.string(), dias: z.array(z.object({ fecha: z.string(), total: z.number().int(), por_sistema: z.array(z.object({ sistema: z.string(), usuarios_distintos: z.number().int(), metodo: z.string(), adhesion: z.enum(ESTADOS), cuenta: z.boolean() })) })), leyenda: z.string() })), ...RESP_422, ...RESP_429 },
  };
  async handle(c: AppContext) {
    const ayer = sumarDias(fechaMx(new Date()), -1);
    const hasta = c.req.query("hasta") ?? ayer, desde = c.req.query("desde") ?? sumarDias(hasta, -29);
    if (!esFechaValida(desde)) throw e422(["query", "desde"], "Fecha inválida (AAAA-MM-DD)", desde);
    if (!esFechaValida(hasta)) throw e422(["query", "hasta"], "Fecha inválida (AAAA-MM-DD)", hasta);
    if (desde > hasta) throw e422(["query", "desde"], "desde no puede ser posterior a hasta", desde);
    if (sumarDias(desde, 366) <= hasta) throw e422(["query", "hasta"], "El rango no puede exceder 366 días", hasta);
    const reportes = await filas<{ sistema: string; fecha: string; usuarios_distintos: number; metodo: string; estado: "declarada" | "verificada" }>(c.env.DB_DPM, "SELECT u.sistema, u.fecha, u.usuarios_distintos, u.metodo, s.estado FROM usuarios_dia u JOIN sistemas s ON s.sistema = u.sistema WHERE u.fecha >= ? AND u.fecha <= ? ORDER BY u.fecha, u.sistema", [desde, hasta]);
    const porFecha = new Map<string, { fecha: string; total: number; por_sistema: { sistema: string; usuarios_distintos: number; metodo: string; adhesion: "declarada" | "verificada"; cuenta: boolean }[] }>();
    for (const r of reportes) {
      const dia = porFecha.get(r.fecha) ?? { fecha: r.fecha, total: 0, por_sistema: [] }; porFecha.set(r.fecha, dia);
      dia.total += r.usuarios_distintos;
      dia.por_sistema.push({ sistema: r.sistema, usuarios_distintos: r.usuarios_distintos, metodo: r.metodo, adhesion: r.estado, cuenta: true });
    }
    return { desde, hasta, dias: [...porFecha.values()], leyenda: "Personas distintas que recibieron al menos un dato de cada sistema ese día. Sumadas por sistema: quien usa dos sistemas adheridos cuenta dos veces." };
  }
}
export class DpmInsignia extends OpenAPIRoute {
  schema = { tags: TAG, operationId: "dpm_insignia", summary: "La insignia viva de un sistema (SVG)", description: "`/dpm/v1/insignia/{sistema}.svg`. Muestra la clase más fina vigente del sistema, desde que el pulso la confirma (0.12.0), o su estado de adhesión si no tiene datos en clase. Cambia sola en el minuto siguiente a cada evaluación.", request: { params: z.object({ archivo: z.string().describe("<sistema>.svg") }), query: z.object({ estilo: z.enum(["completa", "minima"]).optional().describe("`minima`: un punto y «Protocolo DPM», sin fondo, para pies de página sobrios; dice lo mismo que la completa."), tono: z.enum(["claro", "oscuro"]).optional().describe("Solo con `estilo=minima`: `oscuro` para fondos oscuros.") }) }, responses: { "200": { description: "SVG de la insignia.", content: { "image/svg+xml": { schema: z.string() } } }, ...RESP_404, ...RESP_422, ...RESP_429 } };
  async handle(c: AppContext) {
    const archivo = c.req.param("archivo") ?? "";
    if (!archivo.endsWith(".svg")) throw new ErrorHttp(404, "la insignia se sirve como <sistema>.svg");
    const s = await sistemaPorId(c, slugRuta(archivo.slice(0, -4), "sistema"));
    const clase = masFina((await datosDe(c, s.sistema)).map((d) => d.clase));
    const svg = c.req.query("estilo") === "minima" ? svgInsigniaMinima(s.estado, clase, c.req.query("tono") === "oscuro" ? "oscuro" : "claro") : svgInsignia(textoInsignia(s.estado, clase), s.estado, clase);
    return new Response(svg, { headers: { "content-type": "image/svg+xml; charset=utf-8", "cache-control": "public, max-age=60" } });
  }
}

// ------------------------------------------------------------------ reportes de los sistemas (§3-§6)

const Declaracion = z.object({ nombre: z.string().min(1).max(200), fuente: z.string().min(1).max(200), fuente_tipo: z.enum(FUENTE_TIPOS).default("calendario").optional(), reloj_fuente_ms: z.number().int().min(0).nullable().optional(), latencia_fuente_ms: z.number().int().min(0).nullable().optional(), via: z.enum(VIAS).default("consulta").optional(), url_comprobacion: z.string().url().max(500).regex(/^https:\/\//, "la dirección de comprobación debe ser https").nullable().optional(), toma_url: z.string().url().max(500).regex(/^(https|wss):\/\//, "la toma debe ser una dirección https o wss").nullable().optional(), a_demanda: z.boolean().optional(), modo: z.enum(MODOS), ultima_verificacion: z.string().nullable().optional() });
export class DpmDatoDeclarar extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "dpm_dato_declarar", summary: "Declarar o actualizar un dato en el catálogo (llave del sistema)", security: LLAVE,
    description: "§3. `fuente_tipo` `calendario` (por omisión): `reloj_fuente_ms` es la cota, el periodo con el que la fuente publica; `null` deja al dato fuera de clase. `fuente_tipo` `evento`: `latencia_fuente_ms` es la latencia de entrega declarada del evento al sistema, cota cuando la ventana no tiene eventos; el pulso la eleva si observa una mayor y una redeclaración no puede bajarla por debajo de la peor observada en los últimos siete días; `null` deja al dato fuera de clase. `via` `consulta` (por omisión) o `entrega` (protocolo 0.3 §6). `url_comprobacion` (0.4 §8 bis): dirección pública https que responde `{ultimo_refresco, refrescos_ultima_hora}`; sin ella el dato no puede estar en clase. `toma_url` (0.7 §6 bis): la dirección pública (https o wss) donde cualquiera se conecta y recibe el dato; no interviene en la clase. `a_demanda` (0.12 §6, solo vía de consulta): el dato se refresca solo mientras alguien lo consulta (una pantalla abierta); su clase sale de las rachas de consultas y, sin consultas, conserva la de su hora más reciente con una racha medida. `ultima_verificacion` es el reloj de la verificación; sin él, un dato custodiado no cuenta en el caudal. Cada versión queda en el historial del dato.",
    request: { params: z.object({ sistema: z.string(), dato: z.string() }), body: contentJson(Declaracion) },
    responses: { ...ok("Dato declarado.", DatoPublico), ...RESP_401_LLAVE, ...RESP_404, ...RESP_422, ...RESP_429 },
  };
  async handle(c: AppContext) {
    const sistema = slugRuta(c.req.param("sistema"), "sistema"), dato = slugRuta(c.req.param("dato"), "dato");
    await sistemaConLlave(c, sistema);
    const b = validar(Declaracion, await c.req.json().catch(() => ({})));
    const verificacion = b.ultima_verificacion == null ? null : iso(parseInstante(b.ultima_verificacion, ["body", "ultima_verificacion"]));
    const fuenteTipo = b.fuente_tipo ?? "calendario", via = b.via ?? "consulta";
    if (b.a_demanda && via !== "consulta") throw e422(["body", "a_demanda"], "a_demanda solo se admite en la vía de consulta", b.a_demanda);
    const aDemanda = b.a_demanda ? 1 : 0;
    const reloj = fuenteTipo === "calendario" ? (b.reloj_fuente_ms ?? null) : null;
    let latencia = fuenteTipo === "evento" ? (b.latencia_fuente_ms ?? null) : null;
    let nota: string | null = null;
    // 0.4.1: una redeclaración no puede bajar la latencia de la fuente por debajo de la peor observada en los últimos siete días.
    // Si no, un catálogo que se redeclara a diario desharía la elevación que hizo el pulso (§7.5).
    if (fuenteTipo === "evento" && latencia !== null) {
      const hace7d = iso(Date.now() - 7 * 86400_000);
      const peor = (await fila<{ m: number | null }>(c.env.DB_DPM, "SELECT MAX(latencia_fuente_max_ms) AS m FROM resumenes WHERE sistema = ? AND dato = ? AND puntual = 1 AND minuto >= ? AND eventos > 0", [sistema, dato, hace7d]))?.m ?? null;
      if (peor !== null && peor > latencia) { nota = `latencia declarada ${latencia} ms elevada a ${peor} ms: la peor observada en los últimos siete días`; latencia = peor; }
    }
    const ahora = iso(new Date());
    await c.env.DB_DPM.batch([
      c.env.DB_DPM.prepare("INSERT INTO datos (sistema, dato, nombre, fuente, reloj_fuente_ms, fuente_tipo, latencia_fuente_ms, via, url_comprobacion, toma_url, a_demanda, modo, ultima_verificacion, declarado_en) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (sistema, dato) DO UPDATE SET nombre = excluded.nombre, fuente = excluded.fuente, reloj_fuente_ms = excluded.reloj_fuente_ms, fuente_tipo = excluded.fuente_tipo, latencia_fuente_ms = excluded.latencia_fuente_ms, via = excluded.via, url_comprobacion = excluded.url_comprobacion, toma_url = excluded.toma_url, a_demanda = excluded.a_demanda, modo = excluded.modo, ultima_verificacion = excluded.ultima_verificacion").bind(sistema, dato, b.nombre, b.fuente, reloj, fuenteTipo, latencia, via, b.url_comprobacion ?? null, b.toma_url ?? null, aDemanda, b.modo, verificacion, ahora),
      c.env.DB_DPM.prepare("INSERT OR REPLACE INTO datos_historial (sistema, dato, desde, nombre, fuente, reloj_fuente_ms, fuente_tipo, latencia_fuente_ms, via, url_comprobacion, toma_url, a_demanda, modo, ultima_verificacion, nota) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").bind(sistema, dato, ahora, b.nombre, b.fuente, reloj, fuenteTipo, latencia, via, b.url_comprobacion ?? null, b.toma_url ?? null, aDemanda, b.modo, verificacion, nota),
    ]);
    const d = await datoPorId(c, sistema, dato); return datoPublico(d, await ultimaComprobacion(c, d.sistema, d.dato), await ritmoDe(c, d));
  }
}

export class DpmDatoComprobaciones extends OpenAPIRoute {
  schema = { tags: TAG, operationId: "dpm_dato_comprobaciones", summary: "Historial de comprobaciones de cara pública de un dato (§7 bis)", description: "Cada diez minutos el pulso consulta por su cuenta la dirección pública de comprobación del dato y compara con lo reportado: último refresco a ±5 minutos y refrescos de la última hora a ±20 %. Tres resultados seguidos distintos de «coincide» sacan al dato de clase. Un dato sin dirección no puede estar en clase.", request: { params: z.object({ sistema: z.string(), dato: z.string() }), query: z.object({ limit: z.number().int().min(1).max(500).default(50).optional() }) }, responses: { ...ok("Comprobaciones, de la más reciente a la más antigua.", z.object({ sistema: z.string(), dato: z.string(), url_comprobacion: z.string().nullable(), comprobaciones: z.array(z.object({ instante: z.string(), resultado: z.enum(RESULTADOS_COMPROBACION), ultimo_refresco_visto: z.string().nullable(), refrescos_hora_vistos: z.number().int().nullable(), ultimo_reportado: z.string().nullable(), refrescos_hora_reportados: z.number().int().nullable(), detalle: z.string().nullable() })) })), ...RESP_404, ...RESP_422, ...RESP_429 } };
  async handle(c: AppContext) {
    const d = await datoPorId(c, slugRuta(c.req.param("sistema"), "sistema"), slugRuta(c.req.param("dato"), "dato"));
    const limit = Math.min(500, Math.max(1, Number(c.req.query("limit") ?? 50) || 50));
    const comprobaciones = await filas<{ instante: string; resultado: "coincide" | "no-coincide" | "sin-respuesta"; ultimo_refresco_visto: string | null; refrescos_hora_vistos: number | null; ultimo_reportado: string | null; refrescos_hora_reportados: number | null; detalle: string | null }>(c.env.DB_DPM, "SELECT instante, resultado, ultimo_refresco_visto, refrescos_hora_vistos, ultimo_reportado, refrescos_hora_reportados, detalle FROM comprobaciones WHERE sistema = ? AND dato = ? ORDER BY instante DESC LIMIT ?", [d.sistema, d.dato, limit]);
    return { sistema: d.sistema, dato: d.dato, url_comprobacion: d.url_comprobacion ?? null, comprobaciones };
  }
}

const ResumenEntrada = z.object({ dato: z.string().regex(SLUG), minuto: z.string(), refrescos: z.number().int().min(0), primero: z.string(), ultimo: z.string(), intervalo_max_ms: z.number().int().min(0), observaciones: z.number().int().min(0), eventos: z.number().int().min(0).optional(), latencia_fuente_max_ms: z.number().int().min(0).optional(), entregas: z.number().int().min(0).optional(), latencia_entrega_max_ms: z.number().int().min(0).optional() });
const LoteResumenes = z.object({ sistema: z.string().regex(SLUG), resumenes: z.array(ResumenEntrada).min(1).max(MAX_RESUMENES) });
export class DpmResumenes extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "dpm_resumenes", summary: "Reportar resúmenes por minuto (llave del sistema)", security: LLAVE,
    description: "§4. Por cada dato y minuto: refrescos ocurridos, instante del primero y del último, peor intervalo dentro del minuto y observaciones nuevas. Fuentes por evento: `eventos` y `latencia_fuente_max_ms` (obligatoria si hubo eventos). Vía de entrega: `entregas` y `latencia_entrega_max_ms` (obligatoria si hubo entregas); con entregas, `refrescos` puede ser 0 y entonces `primero` y `ultimo` son la primera y la última entrega. 0.8.0: una emisión al aire reporta cada minuto lo que emitió, haya o no quien la reciba: `refrescos` = 0, `entregas` = 0, `eventos` > 0 y `primero` y `ultimo` son el primer y el último evento que salió; esos eventos cuentan para el ritmo y nunca para el caudal. Un minuto sin refrescos, entregas ni eventos no se reporta. Hasta 1,000 resúmenes por envío. Un resumen es puntual si llega dentro de los cinco minutos posteriores al fin de su minuto; solo los puntuales cuentan para la clase. Se aceptan hasta 24 horas tarde para historial y caudal; después, 422. Reenviar la misma clave reemplaza el resumen sin recuperar la puntualidad perdida.",
    request: { body: contentJson(LoteResumenes) },
    responses: { ...ok("Resúmenes recibidos.", z.object({ sistema: z.string(), recibidos: z.number().int(), puntuales: z.number().int(), tardios: z.number().int(), recibido: z.string() })), ...RESP_401_LLAVE, ...RESP_404, ...RESP_422, "413": { description: "Más de 1,000 resúmenes en un envío.", ...contentJson(Detalle) }, ...RESP_429 },
  };
  async handle(c: AppContext) {
    const cuerpo = await cuerpoConLlave(c);
    if (Array.isArray((cuerpo as { resumenes?: unknown })?.resumenes) && ((cuerpo as { resumenes: unknown[] }).resumenes.length > MAX_RESUMENES)) throw new ErrorHttp(413, `Máximo ${MAX_RESUMENES} resúmenes por envío`);
    const b = validar(LoteResumenes, cuerpo);
    const catalogo = new Map((await datosDe(c, b.sistema)).map((d) => [d.dato, d]));
    const ahora = new Date(); const ahoraIso = iso(ahora);
    const vistos = new Set<string>(); const sentencias: D1PreparedStatement[] = []; let puntuales = 0;
    b.resumenes.forEach((r, i) => {
      const loc = ["body", "resumenes", i];
      const def = catalogo.get(r.dato);
      if (!def) throw new ErrorHttp(404, `el dato ${r.dato} no está declarado en el catálogo de ${b.sistema}`);
      const eventos = r.eventos ?? 0, entregas = r.entregas ?? 0;
      if (eventos > 0 && r.latencia_fuente_max_ms === undefined) throw e422([...loc, "latencia_fuente_max_ms"], "con eventos > 0 se exige latencia_fuente_max_ms", null);
      if (entregas > 0 && r.latencia_entrega_max_ms === undefined) throw e422([...loc, "latencia_entrega_max_ms"], "con entregas > 0 se exige latencia_entrega_max_ms", null);
      // 0.8.0 (PROTOCOLO.md §4, «La emisión como fuente»): una emisión está al aire aunque nadie la reciba. Su minuto se reporta
      // con lo que emitió (`eventos`) y cero entregas; sigue sin aceptarse un resumen que no trae nada.
      if (r.refrescos === 0 && entregas === 0 && eventos === 0) throw e422([...loc, "refrescos"], "un resumen sin refrescos debe traer entregas > 0 o, si es una emisión al aire, eventos > 0", r.refrescos);
      if (r.refrescos === 0 && (def.via ?? "consulta") !== "entrega") throw e422([...loc, "refrescos"], "refrescos = 0 solo se admite en un dato por vía de entrega", r.refrescos);
      const minuto = parseInstante(r.minuto, [...loc, "minuto"]);
      if (minuto.getTime() % MINUTO_MS !== 0) throw e422([...loc, "minuto"], "minuto debe estar truncado al minuto (segundos y milisegundos en cero)", r.minuto);
      const fin = minuto.getTime() + MINUTO_MS;
      if (minuto.getTime() > pisoMinuto(ahora).getTime()) throw e422([...loc, "minuto"], "minuto en el futuro", r.minuto);
      if (ahora.getTime() - fin > MAX_ATRASO_MS) throw e422([...loc, "minuto"], "resumen de hace más de 24 horas: ya no se acepta", r.minuto);
      const primero = parseInstante(r.primero, [...loc, "primero"]), ultimo = parseInstante(r.ultimo, [...loc, "ultimo"]);
      if (primero.getTime() < minuto.getTime() || primero.getTime() >= fin) throw e422([...loc, "primero"], "primero debe caer dentro de su minuto", r.primero);
      if (ultimo.getTime() < minuto.getTime() || ultimo.getTime() >= fin) throw e422([...loc, "ultimo"], "ultimo debe caer dentro de su minuto", r.ultimo);
      if (ultimo.getTime() < primero.getTime()) throw e422([...loc, "ultimo"], "ultimo no puede ser anterior a primero", r.ultimo);
      const lapso = ultimo.getTime() - primero.getTime();
      if (r.refrescos === 0) {
        if (r.intervalo_max_ms !== 0) throw e422([...loc, "intervalo_max_ms"], "sin refrescos, intervalo_max_ms debe ser 0", r.intervalo_max_ms);
      } else if (r.refrescos === 1) {
        if (lapso !== 0) throw e422([...loc, "ultimo"], "con un solo refresco, primero y ultimo deben ser iguales", r.ultimo);
        if (r.intervalo_max_ms !== 0) throw e422([...loc, "intervalo_max_ms"], "con un solo refresco, intervalo_max_ms debe ser 0", r.intervalo_max_ms);
      } else {
        if (r.intervalo_max_ms > lapso) throw e422([...loc, "intervalo_max_ms"], "intervalo_max_ms no puede exceder ultimo − primero", r.intervalo_max_ms);
        if (r.intervalo_max_ms * (r.refrescos - 1) < lapso) throw e422([...loc, "intervalo_max_ms"], "intervalo_max_ms no puede ser menor que el intervalo promedio (ultimo − primero) / (refrescos − 1)", r.intervalo_max_ms);
      }
      const clave = `${r.dato}|${minuto.getTime()}`;
      if (vistos.has(clave)) throw e422([...loc, "minuto"], "resumen repetido en el mismo envío", r.minuto);
      vistos.add(clave);
      const puntual = ahora.getTime() <= fin + GRACIA_MS ? 1 : 0; puntuales += puntual;
      // Un reemplazo nunca recupera puntualidad: puntual = MIN(previo, nuevo).
      sentencias.push(c.env.DB_DPM.prepare("INSERT INTO resumenes (sistema, dato, minuto, refrescos, primero, ultimo, intervalo_max_ms, observaciones, eventos, latencia_fuente_max_ms, entregas, latencia_entrega_max_ms, recibido, puntual) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (sistema, dato, minuto) DO UPDATE SET refrescos = excluded.refrescos, primero = excluded.primero, ultimo = excluded.ultimo, intervalo_max_ms = excluded.intervalo_max_ms, observaciones = excluded.observaciones, eventos = excluded.eventos, latencia_fuente_max_ms = excluded.latencia_fuente_max_ms, entregas = excluded.entregas, latencia_entrega_max_ms = excluded.latencia_entrega_max_ms, recibido = excluded.recibido, puntual = MIN(resumenes.puntual, excluded.puntual)")
        .bind(b.sistema, r.dato, iso(minuto), r.refrescos, iso(primero), iso(ultimo), r.intervalo_max_ms, r.observaciones, r.eventos ?? null, r.latencia_fuente_max_ms ?? null, r.entregas ?? null, r.latencia_entrega_max_ms ?? null, ahoraIso, puntual));
    });
    await c.env.DB_DPM.batch(sentencias);
    return { sistema: b.sistema, recibidos: b.resumenes.length, puntuales, tardios: b.resumenes.length - puntuales, recibido: ahoraIso };
  }
}

const Ingesta = z.object({ sistema: z.string().regex(SLUG), dato: z.string().regex(SLUG), inicio: z.string(), fin: z.string(), observaciones: z.number().int().min(0), verificacion: z.object({ metodo: z.string().min(1).max(300), resultado: z.string().min(1).max(300) }).optional() });
export class DpmIngestas extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "dpm_ingestas", summary: "Reportar una ingesta de universo completo (llave del sistema)", security: LLAVE,
    description: "§5. Las cargas de universos no pasan por el resumen por minuto: alimentan el caudal de ingesta, separado del de refresco. Sin `verificacion` la ingesta se guarda pero no cuenta en el caudal. El dato debe ser custodiado.",
    request: { body: contentJson(Ingesta) },
    responses: { "201": { description: "Ingesta registrada.", ...contentJson(z.object({ sistema: z.string(), dato: z.string(), inicio: z.string(), fin: z.string(), observaciones: z.number().int(), cuenta_en_caudal: z.boolean(), recibido: z.string() })) }, ...RESP_401_LLAVE, ...RESP_404, ...RESP_422, ...RESP_429 },
  };
  async handle(c: AppContext) {
    const b = validar(Ingesta, await cuerpoConLlave(c));
    const d = await datoPorId(c, b.sistema, b.dato);
    if (d.modo !== "custodiado") throw e422(["body", "dato"], "solo un dato custodiado puede reportar ingestas", b.dato);
    const inicio = parseInstante(b.inicio, ["body", "inicio"]), fin = parseInstante(b.fin, ["body", "fin"]); const ahora = new Date();
    if (fin.getTime() < inicio.getTime()) throw e422(["body", "fin"], "fin no puede ser anterior a inicio", b.fin);
    if (fin.getTime() > ahora.getTime() + 5_000) throw e422(["body", "fin"], "fin en el futuro", b.fin);
    await c.env.DB_DPM.prepare("INSERT OR REPLACE INTO ingestas (sistema, dato, inicio, fin, observaciones, verificacion_metodo, verificacion_resultado, recibido) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").bind(b.sistema, b.dato, iso(inicio), iso(fin), b.observaciones, b.verificacion?.metodo ?? null, b.verificacion?.resultado ?? null, iso(ahora)).run();
    return c.json({ sistema: b.sistema, dato: b.dato, inicio: iso(inicio), fin: iso(fin), observaciones: b.observaciones, cuenta_en_caudal: !!b.verificacion, recibido: iso(ahora) }, 201);
  }
}

const Usuarios = z.object({ sistema: z.string().regex(SLUG), fecha: z.string(), usuarios_distintos: z.number().int().min(0), metodo: z.string().min(1).max(200), datos: z.array(z.string().regex(SLUG)).max(100).optional() });
export class DpmUsuariosReporte extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "dpm_usuarios_reporte", summary: "Reportar las personas atendidas en un día (llave del sistema)", security: LLAVE,
    description: "§6. Un conteo por sistema y día civil (America/Mexico_City): personas distintas que recibieron al menos un dato del sistema, con el método con que se contaron. Nunca identificadores. `datos` es opcional desde la 0.12.0: los datos del catálogo que esas personas recibieron, si el sistema los distingue. Un segundo reporte de la misma fecha la reemplaza si llega dentro de los siete días siguientes; después se rechaza. No se aceptan fechas futuras ni el día en curso.",
    request: { body: contentJson(Usuarios) },
    responses: { "201": { description: "Reporte registrado.", ...contentJson(z.object({ sistema: z.string(), fecha: z.string(), usuarios_distintos: z.number().int(), metodo: z.string(), datos: z.array(z.string()), recibido: z.string() })) }, ...RESP_401_LLAVE, ...RESP_404, ...RESP_422, ...RESP_429 },
  };
  async handle(c: AppContext) {
    const b = validar(Usuarios, await cuerpoConLlave(c));
    if (!esFechaValida(b.fecha)) throw e422(["body", "fecha"], "Fecha inválida (AAAA-MM-DD)", b.fecha);
    const ahora = new Date(); const hoy = fechaMx(ahora);
    if (b.fecha >= hoy) throw e422(["body", "fecha"], "solo se reportan días completos: la fecha debe ser anterior al día en curso en America/Mexico_City", b.fecha);
    if (sumarDias(b.fecha, MAX_ATRASO_USUARIOS_DIAS) < hoy) throw e422(["body", "fecha"], `reporte de hace más de ${MAX_ATRASO_USUARIOS_DIAS} días: ya no se acepta`, b.fecha);
    const declarados = new Set((await datosDe(c, b.sistema)).map((d) => d.dato));
    const listados = [...new Set(b.datos ?? [])];
    for (const d of listados) if (!declarados.has(d)) throw new ErrorHttp(404, `el dato ${d} no está declarado en el catálogo de ${b.sistema}`);
    await c.env.DB_DPM.prepare("INSERT OR REPLACE INTO usuarios_dia (sistema, fecha, usuarios_distintos, metodo, datos, recibido) VALUES (?, ?, ?, ?, ?, ?)").bind(b.sistema, b.fecha, b.usuarios_distintos, b.metodo, JSON.stringify(listados), iso(ahora)).run();
    return c.json({ sistema: b.sistema, fecha: b.fecha, usuarios_distintos: b.usuarios_distintos, metodo: b.metodo, datos: listados, recibido: iso(ahora) }, 201);
  }
}

// ------------------------------------------------------------------ administración (JWT admin del observatorio)

const Alta = z.object({ sistema: z.string().regex(SLUG), nombre: z.string().min(1).max(200), operador: z.string().min(1).max(200), url: z.string().url().max(300).nullable().optional(), adhesion_declarada: z.string() });
const RespLlave = z.object({ sistema: z.string(), llave: z.string(), aviso: z.string() });
export class DpmSistemaAlta extends OpenAPIRoute {
  schema = { tags: TAG, operationId: "dpm_sistema_alta", summary: "Registrar un sistema adherido y emitir su llave de reporte (admin)", security: SEGURIDAD, description: "Crea el sistema en estado declarada, con la fecha de adhesión de su ficha en el registro, y devuelve la llave de reporte una sola vez: el pulso guarda únicamente su hash.", request: { body: contentJson(Alta) }, responses: { "201": { description: "Sistema registrado; la llave solo se muestra aquí.", ...contentJson(RespLlave) }, ...RESP_401, ...RESP_403, ...RESP_422, "409": { description: "El sistema ya existe.", ...contentJson(Detalle) }, ...RESP_429 } };
  async handle(c: AppContext) {
    await requiereAdmin(c);
    const b = validar(Alta, await c.req.json().catch(() => ({})));
    if (!esFechaValida(b.adhesion_declarada)) throw e422(["body", "adhesion_declarada"], "Fecha inválida (AAAA-MM-DD)", b.adhesion_declarada);
    if (await fila(c.env.DB_DPM, "SELECT 1 FROM sistemas WHERE sistema = ?", [b.sistema])) throw new ErrorHttp(409, `el sistema ${b.sistema} ya existe; para una llave nueva usa /dpm/v1/sistemas/${b.sistema}/llave`);
    const llave = nuevaLlave(b.sistema); const ahora = iso(new Date());
    await c.env.DB_DPM.batch([
      c.env.DB_DPM.prepare("INSERT INTO sistemas (sistema, nombre, operador, url, estado, adhesion_declarada, llave_hash, creado_en) VALUES (?, ?, ?, ?, 'declarada', ?, ?, ?)").bind(b.sistema, b.nombre, b.operador, b.url ?? null, b.adhesion_declarada, await sha256hex(llave), ahora),
      c.env.DB_DPM.prepare("INSERT INTO estados (sistema, desde, estado) VALUES (?, ?, 'declarada')").bind(b.sistema, ahora),
    ]);
    return c.json({ sistema: b.sistema, llave, aviso: "Guárdala ahora: el pulso solo conserva su hash y no puede volver a mostrarla." }, 201);
  }
}
export class DpmSistemaLlave extends OpenAPIRoute {
  schema = { tags: TAG, operationId: "dpm_sistema_llave", summary: "Emitir una llave de reporte nueva para un sistema (admin)", security: SEGURIDAD, description: "Invalida la llave anterior. Úsalo para un sistema sembrado sin llave o para rotarla.", request: { params: z.object({ sistema: z.string() }) }, responses: { "201": { description: "Llave nueva; solo se muestra aquí.", ...contentJson(RespLlave) }, ...RESP_401, ...RESP_403, ...RESP_404, ...RESP_422, ...RESP_429 } };
  async handle(c: AppContext) {
    await requiereAdmin(c);
    const s = await sistemaPorId(c, slugRuta(c.req.param("sistema"), "sistema"));
    const llave = nuevaLlave(s.sistema);
    await c.env.DB_DPM.prepare("UPDATE sistemas SET llave_hash = ? WHERE sistema = ?").bind(await sha256hex(llave), s.sistema).run();
    return c.json({ sistema: s.sistema, llave, aviso: "Guárdala ahora: el pulso solo conserva su hash y no puede volver a mostrarla." }, 201);
  }
}
export class DpmEvaluar extends OpenAPIRoute {
  schema = { tags: TAG, operationId: "dpm_evaluar", summary: "Correr ahora la evaluación de clases y estados (admin)", security: SEGURIDAD, description: "La misma evaluación que corre el disparador programado cada minuto (clases al cierre de T = ahora − 5 min) y cada hora (estados). Sirve para operar y para verificar; no cambia las reglas.", responses: { ...ok("Resultado de la evaluación.", z.object({ comprobacion: z.object({ comprobados: z.number().int(), coinciden: z.number().int() }), clases: z.object({ instante_evaluado: z.string(), evaluados: z.number().int(), cambios: z.number().int() }), estados: z.object({ sistemas: z.number().int(), cambios: z.number().int() }) })), ...RESP_401, ...RESP_403, ...RESP_429 } };
  async handle(c: AppContext) {
    await requiereAdmin(c);
    const ahora = new Date();
    return { comprobacion: await comprobarCaraPublica(c.env, ahora), clases: await evaluarClases(c.env, ahora), estados: await evaluarEstados(c.env, ahora) };
  }
}
export class DpmAvisoDePrueba extends OpenAPIRoute {
  schema = { tags: TAG, operationId: "dpm_aviso_de_prueba", summary: "Mandar un aviso de prueba por correo (admin)", security: SEGURIDAD, description: "Cuando la cara pública de un dato falla tres comprobaciones seguidas, el pulso le escribe a quien lo opera. Esta ruta manda ese mismo correo marcado como prueba, para comprobar que llega sin esperar a una falla. Responde qué pasó con el envío: `enviado`, `sin destino` (falta el enlace de correo o la dirección) o por qué no salió.", responses: { ...ok("Qué pasó con el envío.", z.object({ aviso: z.string() })), ...RESP_401, ...RESP_403, ...RESP_429 } };
  async handle(c: AppContext) {
    await requiereAdmin(c);
    return { aviso: await avisarFallas(c.env, [{ sistema: "sistema-de-prueba", dato: "dato-de-prueba", nombre: "Dato de prueba", clase: "DPM", desde: iso(Date.now()), resultado: "no-coincide", detalle: "último: visto ahora vs reportado hace una hora (prueba)" }], true) };
  }
}
export { cicloPulso };

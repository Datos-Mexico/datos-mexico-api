// El molde de las fuentes en vivo de Datos México.
//
// Una fuente en vivo es un dato que el observatorio va a buscar a quien lo produce, guarda en custodia y reporta al pulso del
// Protocolo DPM como cualquier otro sistema: con llave y por HTTP. Clima y sismos repiten cada uno por su cuenta las mismas
// piezas. Aquí viven una sola vez, para las fuentes que lleguen:
//   1. La ficha: qué dato es, quién lo produce, en qué escalón de la jerarquía de fuentes cae, bajo qué condiciones se usa y
//      sus tres relojes (PROTOCOLO.md §3).
//   2. El ciclo de un minuto: en qué instantes toca refrescar, la lectura (que puede fallar), el registro de cada intento, el
//      resumen por minuto y su reporte al pulso (PROTOCOLO.md §4).
//   3. La cara pública que el pulso consulta para comprobar lo reportado (§8 bis).
// Una fuente nueva aporta su ficha y su lector; lo demás no se vuelve a escribir.
//
// Tres reglas que el molde hace cumplir y que antes dependían de cada fuente:
//   - Solo se reporta lo que ocurrió. Un intento fallido queda en el registro y no cuenta como refresco, ni en el reporte ni
//     en la cara pública.
//   - Un refresco pertenece al minuto en que terminó. Si la lectura no termina dentro de su minuto, no se reporta.
//   - La cadencia cabe en el cupo que la fuente concede (`pedidosPorDia`, `cabeEnElCupo`).
//
// Y una cosa que el molde hace por la fuente: repartir parejas las lecturas de un minuto aunque el disparador llegue tarde
// (`instantesDelCiclo`). En producción llega unos 16 segundos después del segundo cero.
import type { Env } from "../index";
import { fila } from "../lib/db";

export const SISTEMA = "datos-mexico";
export const PULSO = "https://api.datosmexico.org/dpm/v1";
export const API_PUBLICA = "https://api.datosmexico.org";
export const MINUTO_MS = 60_000;
const DIA_MS = 86_400_000;
const PLAZO_LECTURA_MS = 10_000;   // una lectura que tarda más se da por fallida, salvo que la ficha de la fuente pida otro plazo
const MARGEN_FIN_MS = 1_000;       // no se empieza una lectura a menos de un segundo del fin del minuto
const RESERVA_FIN_MS = 6_000;      // al repartir las lecturas de un minuto, la última empieza al menos seis segundos antes del fin
const CUSTODIA_REGISTRO_DIAS = 30; // el registro de intentos se conserva 30 días

const iso = (d: Date | number) => new Date(d).toISOString();
const pisoMinuto = (ms: number) => Math.floor(ms / MINUTO_MS) * MINUTO_MS;

/** La jerarquía de fuentes del observatorio: siempre la mejor alcanzable, diciendo en cuál cae. */
export const ESCALONES = {
  1: "primera mano: el observatorio lo mide o lo deriva por su cuenta",
  2: "publicación oficial: lo publica la autoridad que lo produce",
  3: "tercero: lo publica alguien distinto de quien lo produce",
} as const;
export type Escalon = keyof typeof ESCALONES;

export type Ficha = {
  /** Identificador del dato en el pulso: `datos-mexico/<dato>`. */
  dato: string;
  nombre: string;
  /** Quién produce el dato, con su nombre completo. */
  fuente: string;
  fuente_url: string;
  escalon: Escalon;
  /** Por qué cae en ese escalón y por qué no en uno más alto. */
  escalon_motivo: string;
  /** Condiciones de uso tal como las publica la fuente, y dónde. */
  licencia: string;
  licencia_url: string;
  atribucion: string;
  /** Reloj de la fuente (§3.1). `calendario`: cada cuánto publica (`reloj_fuente_ms`). `evento`: latencia de entrega declarada
   *  (`latencia_fuente_ms`). `null` es «no se sabe» y deja al dato fuera de clase. */
  fuente_tipo: "calendario" | "evento";
  reloj_fuente_ms: number | null;
  latencia_fuente_ms: number | null;
  /** Reloj del refresco (§3.2): cada cuánto vuelve el observatorio por el dato. */
  cadencia_ms: number;
  /** Pedidos al día que la fuente concede; `null` si no declara cupo. */
  cupo_diario: number | null;
  /** Minuto de cada hora (0 a 59) en que se redeclara el dato en el catálogo del pulso, con su última verificación (§3.3). */
  declara_minuto: number;
  /** Ruta pública de la comprobación, bajo api.datosmexico.org. */
  ruta_comprobacion: string;
  /** La toma del dato (protocolo 0.7 §6 bis): la ruta pública, bajo api.datosmexico.org, donde cualquiera lo recibe. */
  ruta_toma?: string;
  /** Plazo de una lectura, en milisegundos, si la fuente tarda más de los 10 segundos de siempre en responder (un reporte
   *  grande, un servidor lento). La lectura sigue teniendo que terminar dentro de su minuto. */
  plazo_ms?: number;
};

export type Lectura = {
  /** Cuántos elementos traía la respuesta. */
  items: number;
  /** Cuántos no estaban ya en custodia: las observaciones nuevas del refresco. */
  nuevos: number;
  /** Fuentes por evento: cuántos eventos llegaron en esta lectura y la peor latencia entre el evento y su llegada. */
  evento?: { n: number; latencia_max_ms: number };
  detalle?: string;
};
export type Contexto = { fetch: typeof fetch; signal: AbortSignal };
/** Va por el dato, lo guarda y dice qué encontró. Si no lo consigue, lanza. */
export type Lector = (env: Env, instante: Date, ctx: Contexto) => Promise<Lectura>;

export type Fuente = {
  ficha: Ficha;
  lector: Lector;
  /** Devuelve el motivo si la fuente no debe consultarse (por ejemplo, falta su llave); `null` si está activa. */
  inactiva?: (env: Env) => string | null;
};

/** Los instantes de un minuto en que toca refrescar: los múltiplos de la cadencia contados desde la época Unix.
 *  Con 20 s son tres por minuto; con 90 s, dos de cada tres minutos; con 5 min, uno cada cinco minutos. */
export function instantesDelMinuto(cadenciaMs: number, minutoMs: number): number[] {
  if (!Number.isInteger(cadenciaMs) || cadenciaMs < 1_000) throw new RangeError("la cadencia debe ser un número entero de al menos 1,000 ms");
  const out: number[] = [];
  for (let t = Math.ceil(minutoMs / cadenciaMs) * cadenciaMs; t < minutoMs + MINUTO_MS; t += cadenciaMs) out.push(t);
  return out;
}

/** Los instantes en que lee un ciclo que arranca en `arranqueMs`.
 *
 *  El disparador de cada minuto no llega en el segundo cero: en producción llega unos 16 segundos tarde (medido el 7 de
 *  diciembre de 2026). Con las lecturas fijas en los múltiplos de la cadencia, una fuente de 20 segundos leía en los segundos
 *  16, 20 y 40: dos lecturas pegadas y un hueco de 36 segundos hasta la primera del minuto siguiente; si fallaba la del
 *  segundo 40, el hueco era de 56.
 *
 *  Por eso, cuando la cadencia cabe un número entero de veces en el minuto, las lecturas de ese minuto se reparten desde el
 *  arranque: las mismas, a la distancia de la cadencia, y más juntas solo lo necesario para que la última empiece al menos
 *  seis segundos antes del fin del minuto. Con el disparador a los 16 segundos quedan en 16, 35 y 54: huecos de 19, 19 y 22.
 *  Si el arranque llega tan tarde que tendrían que quedar a menos de media cadencia, se hacen menos lecturas.
 *
 *  Las cadencias de un minuto o más, y las que no caben justas en el minuto, siguen en los múltiplos de siempre. */
export function instantesDelCiclo(cadenciaMs: number, minutoMs: number, arranqueMs: number): number[] {
  const fijos = instantesDelMinuto(cadenciaMs, minutoMs);
  if (fijos.length < 2 || MINUTO_MS % cadenciaMs !== 0) return fijos;
  const inicio = Math.min(Math.max(arranqueMs, minutoMs), minutoMs + MINUTO_MS);
  const disponible = minutoMs + MINUTO_MS - RESERVA_FIN_MS - inicio;
  let n = fijos.length;
  if (disponible / (n - 1) < cadenciaMs / 2) n = Math.max(1, Math.floor(disponible / (cadenciaMs / 2)) + 1);
  const paso = n > 1 ? Math.min(cadenciaMs, disponible / (n - 1)) : 0;
  return Array.from({ length: n }, (_, i) => Math.round(inicio + i * paso));
}

/** Pedidos que una cadencia hace en el peor día. */
export const pedidosPorDia = (cadenciaMs: number) => Math.ceil(DIA_MS / cadenciaMs);
export const cabeEnElCupo = (f: Pick<Ficha, "cadencia_ms" | "cupo_diario">) => f.cupo_diario === null || pedidosPorDia(f.cadencia_ms) <= f.cupo_diario;

export type Refresco = { instante: number; lectura: Lectura };
export type Resumen = { dato: string; minuto: string; refrescos: number; primero: string; ultimo: string; intervalo_max_ms: number; observaciones: number; eventos?: number; latencia_fuente_max_ms?: number };

/** El resumen por minuto que pide el pulso (§4), con los refrescos que cayeron dentro de ese minuto. Sin refrescos no hay resumen. */
export function resumenDelMinuto(dato: string, minutoMs: number, refrescos: Refresco[]): Resumen | null {
  const dentro = refrescos.filter((r) => r.instante >= minutoMs && r.instante < minutoMs + MINUTO_MS).sort((a, b) => a.instante - b.instante);
  if (dentro.length === 0) return null;
  let intervalo = 0;
  for (let i = 1; i < dentro.length; i++) intervalo = Math.max(intervalo, dentro[i].instante - dentro[i - 1].instante);
  const eventos = dentro.reduce((n, r) => n + (r.lectura.evento?.n ?? 0), 0);
  const latencia = Math.max(0, ...dentro.filter((r) => (r.lectura.evento?.n ?? 0) > 0).map((r) => r.lectura.evento!.latencia_max_ms));
  return {
    dato, minuto: iso(minutoMs), refrescos: dentro.length, primero: iso(dentro[0].instante), ultimo: iso(dentro[dentro.length - 1].instante), intervalo_max_ms: intervalo,
    observaciones: dentro.reduce((n, r) => n + r.lectura.nuevos, 0),
    ...(eventos > 0 ? { eventos, latencia_fuente_max_ms: Math.round(latencia) } : {}),
  };
}

/** Lo que el dato declara en el catálogo del pulso (§3 y `PUT /dpm/v1/datos/{sistema}/{dato}`). */
export function declaracion(ficha: Ficha, ultimaVerificacion: string | null, apiPublica: string = API_PUBLICA) {
  return {
    nombre: ficha.nombre, fuente: ficha.fuente, fuente_tipo: ficha.fuente_tipo,
    ...(ficha.fuente_tipo === "calendario" ? { reloj_fuente_ms: ficha.reloj_fuente_ms } : { latencia_fuente_ms: ficha.latencia_fuente_ms }),
    via: "consulta" as const, url_comprobacion: `${apiPublica}${ficha.ruta_comprobacion}`, ...(ficha.ruta_toma ? { toma_url: `${apiPublica}${ficha.ruta_toma}` } : {}), modo: "custodiado" as const, ultima_verificacion: ultimaVerificacion,
  };
}

async function anotar(env: Env, dato: string, instanteMs: number, ok: boolean, items: number, nuevos: number, detalle: string): Promise<void> {
  await env.DB_PLATAFORMA.prepare("INSERT OR REPLACE INTO fuentes_lecturas (dato, leido_en, ok, items, nuevos, detalle) VALUES (?, ?, ?, ?, ?, ?)").bind(dato, iso(instanteMs), ok ? 1 : 0, items, nuevos, detalle.slice(0, 300)).run();
}

/** Instante de la última lectura correcta: el reloj de la verificación del dato (§3.3). */
export async function ultimaVerificacion(env: Env, dato: string): Promise<string | null> {
  return (await fila<{ t: string | null }>(env.DB_PLATAFORMA, "SELECT MAX(leido_en) AS t FROM fuentes_lecturas WHERE dato = ? AND ok = 1", [dato]))?.t ?? null;
}

/** La cara pública para la comprobación del pulso (§8 bis). Cuenta solo los refrescos que ocurrieron: los mismos que se reportan. */
export async function comprobacion(env: Env, dato: string, ahora: Date = new Date()): Promise<{ ultimo_refresco: string | null; refrescos_ultima_hora: number }> {
  const n = (await fila<{ n: number }>(env.DB_PLATAFORMA, "SELECT COUNT(*) AS n FROM fuentes_lecturas WHERE dato = ? AND ok = 1 AND leido_en >= ?", [dato, iso(ahora.getTime() - 60 * MINUTO_MS)]))?.n ?? 0;
  return { ultimo_refresco: await ultimaVerificacion(env, dato), refrescos_ultima_hora: n };
}

export type Opciones = { fetchImpl?: typeof fetch; reloj?: () => number; esperar?: (ms: number) => Promise<void>; plazoMs?: number };
export type ResultadoCiclo = { dato: string; minuto: string; intentos: number; refrescos: number; observaciones: number; fallas: string[]; pulso: string };

/** El ciclo de una fuente en un minuto: reparte sus lecturas desde que arranca, espera cada una, lee, anota el intento y reporta al pulso el resumen de
 *  los refrescos que ocurrieron. Nunca lanza: una fuente caída no detiene a las demás. */
export async function cicloDelMinuto(env: Env, fuente: Fuente, ahora: Date, o: Opciones = {}): Promise<ResultadoCiclo> {
  const { ficha, lector } = fuente;
  // El `fetch` global no se entrega tal cual: el lector lo llama como `ctx.fetch(…)`, y en Workers eso lo invoca con otro `this`
  // y falla («Illegal invocation»). Envuelto en una función, da igual cómo lo llamen.
  const fetchImpl: typeof fetch = o.fetchImpl ?? ((entrada, init) => fetch(entrada, init));
  const reloj = o.reloj ?? Date.now, esperar = o.esperar ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const minuto = pisoMinuto(ahora.getTime()), fin = minuto + MINUTO_MS;
  const res: ResultadoCiclo = { dato: ficha.dato, minuto: iso(minuto), intentos: 0, refrescos: 0, observaciones: 0, fallas: [], pulso: "" };
  const motivo = fuente.inactiva?.(env) ?? null;
  if (motivo) { res.pulso = `inactiva: ${motivo}`; return res; }

  const hechos: Refresco[] = [];
  for (const t of instantesDelCiclo(ficha.cadencia_ms, minuto, reloj())) {
    const falta = t - reloj();
    if (falta > 0) await esperar(falta);
    res.intentos++;
    try {
      const plazo = Math.min(o.plazoMs ?? ficha.plazo_ms ?? PLAZO_LECTURA_MS, fin - MARGEN_FIN_MS - reloj());
      if (plazo <= 0) throw new Error("el minuto terminó antes de poder leer");
      const lectura = await conPlazo((signal) => lector(env, new Date(reloj()), { fetch: fetchImpl, signal }), plazo);
      const en = reloj();
      if (en >= fin) throw new Error("la lectura terminó fuera de su minuto");
      await anotar(env, ficha.dato, en, true, lectura.items, lectura.nuevos, lectura.detalle ?? `${lectura.items} leídos, ${lectura.nuevos} nuevos`);
      hechos.push({ instante: en, lectura });
    } catch (e) {
      const msg = String(e instanceof Error ? e.message : e).slice(0, 200);
      res.fallas.push(msg);
      try { await anotar(env, ficha.dato, reloj(), false, 0, 0, `error: ${msg}`); } catch { /* sin tabla o sin base: el intento ya consta en el resultado */ }
    }
  }
  const resumen = resumenDelMinuto(ficha.dato, minuto, hechos);
  res.refrescos = resumen?.refrescos ?? 0; res.observaciones = resumen?.observaciones ?? 0;
  res.pulso = await reportar(env, ficha, minuto, resumen, fetchImpl);
  return res;
}

/** Corre la lectura con un plazo: al vencer, avisa por la señal y deja de esperar. */
async function conPlazo<T>(tarea: (signal: AbortSignal) => Promise<T>, plazoMs: number): Promise<T> {
  const control = new AbortController();
  let reloj: ReturnType<typeof setTimeout> | null = null;
  const vencido = new Promise<never>((_, rechazar) => { reloj = setTimeout(() => { control.abort(); rechazar(new Error(`la lectura pasó de ${plazoMs} ms`)); }, plazoMs); });
  try { return await Promise.race([tarea(control.signal), vencido]); } finally { clearTimeout(reloj); }
}

/** Reporta al pulso con la llave del sistema. Si el pulso no conoce el dato (404), lo declara y reintenta una vez. Una vez por
 *  hora redeclara el dato con su última verificación y recorta el registro de intentos. */
async function reportar(env: Env, ficha: Ficha, minutoMs: number, resumen: Resumen | null, fetchImpl: typeof fetch): Promise<string> {
  if (!env.DPM_LLAVE_DATOS_MEXICO) return "sin llave: no se reporta";
  const base = env.DPM_PULSO_URL ?? PULSO;
  const cab = { "content-type": "application/json", authorization: `Bearer ${env.DPM_LLAVE_DATOS_MEXICO}` };
  const declarar = async () => {
    const cuerpo = JSON.stringify(declaracion(ficha, await ultimaVerificacion(env, ficha.dato), env.API_URL_PUBLICA ?? API_PUBLICA));
    return (await fetchImpl(`${base}/datos/${SISTEMA}/${ficha.dato}`, { method: "PUT", headers: cab, body: cuerpo })).status;
  };
  try {
    const tocaDeclarar = new Date(minutoMs).getUTCMinutes() === ficha.declara_minuto;
    if (tocaDeclarar) {
      await declarar();
      await env.DB_PLATAFORMA.prepare("DELETE FROM fuentes_lecturas WHERE dato = ? AND leido_en < ?").bind(ficha.dato, iso(minutoMs - CUSTODIA_REGISTRO_DIAS * DIA_MS)).run();
    }
    if (!resumen) return tocaDeclarar ? "declarado; sin refrescos que reportar" : "sin refrescos que reportar";
    const envio = { method: "POST", headers: cab, body: JSON.stringify({ sistema: SISTEMA, resumenes: [resumen] }) };
    let r = await fetchImpl(`${base}/resumenes`, envio);
    if (r.status === 404) { await declarar(); r = await fetchImpl(`${base}/resumenes`, envio); }
    return `${r.status}`;
  } catch (e) {
    return `error: ${String(e instanceof Error ? e.message : e).slice(0, 200)}`;
  }
}

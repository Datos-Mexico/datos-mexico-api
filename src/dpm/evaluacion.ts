// Pulso del Protocolo DPM: cálculo de la clase de cada dato (PULSO.md §7) y del estado de adhesión (§8).
// Corre una vez por minuto desde el disparador programado del worker y a demanda desde /dpm/v1/admin/evaluar.
import type { Env } from "../index";
import { fila, filas } from "../lib/db";
import { type Falla, avisarFallas } from "./avisos";
import { type Clase, type Motivo, MINUTO_MS, COMPROBACION_CADA_MIN, COMPROBACION_FALLAS, COMPROBACION_PLAZO_MS, COMPROBACION_TOLERANCIA_MS, DIAS_PARA_VERIFICADA, GRACIA_MS, VENTANA_MS, clasePorIntervalo, fechaMx, iso, menosFina, pisoMinuto, rangoUtcDeFechaMx, sumarDias } from "./comun";

type DatoFila = { sistema: string; dato: string; reloj_fuente_ms: number | null; fuente_tipo: "calendario" | "evento"; latencia_fuente_ms: number | null; via: "consulta" | "entrega"; url_comprobacion: string | null; nombre: string; fuente: string; modo: string; ultima_verificacion: string | null; clase: Clase; a_demanda: number | null };
type Resumen = { minuto: string; refrescos: number; primero: string; ultimo: string; intervalo_max_ms: number; eventos: number | null; latencia_fuente_max_ms: number | null; entregas: number | null; latencia_entrega_max_ms: number | null };

/**
 * 0.12.0, vía de consulta a demanda (PROTOCOLO.md §6): el peor intervalo entre dos consultas seguidas de una misma racha.
 * Una racha termina cuando pasa un minuto entero sin consultas: ese hueco no es un dato viejo, es que nadie lo estaba
 * mirando. Cuentan los intervalos dentro de un minuto (si tuvo dos consultas o más) y los que cruzan a su minuto vecino.
 * Una consulta suelta, sin otra en su minuto ni en el vecino, no mide nada: `null` si la hora no tuvo ningún intervalo.
 */
export function peorIntervaloDeRacha(cubetas: { minuto: string; refrescos: number; primero: string; ultimo: string; intervalo_max_ms: number }[]): number | null {
  let W: number | null = null, prev: (typeof cubetas)[number] | null = null;
  for (const b of cubetas) {
    if (b.refrescos >= 2) W = Math.max(W ?? 0, b.intervalo_max_ms);
    if (prev && Date.parse(b.minuto) - Date.parse(prev.minuto) === MINUTO_MS) W = Math.max(W ?? 0, Date.parse(b.primero) - Date.parse(prev.ultimo));
    prev = b;
  }
  return W;
}
/** El minuto más reciente, anterior a `antes`, en que un dato a demanda tuvo un intervalo medido: dos consultas o más, o una consulta en el minuto vecino. */
const ULTIMA_RACHA_MEDIDA = "SELECT r.minuto FROM resumenes r WHERE r.sistema = ? AND r.dato = ? AND r.puntual = 1 AND r.minuto < ? AND (r.refrescos >= 2 OR EXISTS (SELECT 1 FROM resumenes p WHERE p.sistema = r.sistema AND p.dato = r.dato AND p.puntual = 1 AND p.minuto = strftime('%Y-%m-%dT%H:%M:%fZ', r.minuto, '-1 minute'))) ORDER BY r.minuto DESC LIMIT 1";

/**
 * Evalúa la clase de todos los datos al cierre del minuto T = piso(ahora) − 5 min.
 * El desfase de cinco minutos es la gracia de puntualidad del §4: al evaluar T ya llegó todo lo que puede contar como puntual
 * para los minutos anteriores a T, y lo que llegue después es tardío y no reescribe la clase (§1.3).
 */
export async function evaluarClases(env: Env, ahora: Date): Promise<{ instante_evaluado: string; evaluados: number; cambios: number }> {
  const T = new Date(pisoMinuto(ahora).getTime() - GRACIA_MS);
  const S = new Date(T.getTime() - VENTANA_MS);
  const tIso = iso(T), sIso = iso(S), ahoraIso = iso(ahora);
  const datos = await filas<DatoFila>(env.DB_DPM, "SELECT sistema, dato, reloj_fuente_ms, fuente_tipo, latencia_fuente_ms, via, url_comprobacion, nombre, fuente, modo, ultima_verificacion, clase, a_demanda FROM datos ORDER BY sistema, dato");
  const sentencias: D1PreparedStatement[] = [];
  let cambios = 0;
  const COLS = "minuto, refrescos, primero, ultimo, intervalo_max_ms, eventos, latencia_fuente_max_ms, entregas, latencia_entrega_max_ms";
  for (const d of datos) {
    const cubetas = await filas<Resumen>(env.DB_DPM, `SELECT ${COLS} FROM resumenes WHERE sistema = ? AND dato = ? AND puntual = 1 AND minuto >= ? AND minuto < ? ORDER BY minuto`, [d.sistema, d.dato, sIso, tIso]);
    let nueva: Clase; let w: number | null = null;
    let ventanaHasta: string | null = null; // 0.5.0/0.6.0: fin de la hora medida cuando no es la vigente (vía de entrega)
    let medidas = cubetas;
    // 0.12.0: lo que se dice de todo dato, tenga clase o no. `cadencia`: cada cuánto vuelve el sistema por él, o cuánto tarda
    // en entregarlo. `cota`: el reloj de su fuente con que se evaluó. `motivo`: por qué no está en clase.
    let cadencia: number | null = null, cota: number | null = null, motivo: Motivo | null = null;
    // §7.4 clase por reloj, según la vía.
    if (d.via === "entrega") {
      // Vía de entrega: W es la peor latencia de extremo a extremo de las entregas de la ventana.
      let conEntregas = cubetas.filter((b) => (b.entregas ?? 0) > 0 && b.latencia_entrega_max_ms !== null);
      if (conEntregas.length === 0) {
        // 0.6.0: sin nadie a quien entregar no hay nada que envejezca. Se toma la hora más reciente que sí tuvo entregas, sin límite
        // de antigüedad, y la ficha dice cuál. La clase se sostiene mientras el sistema siga vivo: la regla de §7 bis (tres
        // comprobaciones seguidas fallidas sacan de clase) aplica igual. Sin ninguna entrega en toda su historia, sin ventana.
        const ultima = await fila<{ minuto: string }>(env.DB_DPM, "SELECT minuto FROM resumenes WHERE sistema = ? AND dato = ? AND puntual = 1 AND entregas > 0 AND latencia_entrega_max_ms IS NOT NULL AND minuto < ? ORDER BY minuto DESC LIMIT 1", [d.sistema, d.dato, sIso]);
        if (ultima) {
          const hasta = new Date(Date.parse(ultima.minuto) + 60_000), desde = new Date(hasta.getTime() - VENTANA_MS);
          medidas = await filas<Resumen>(env.DB_DPM, `SELECT ${COLS} FROM resumenes WHERE sistema = ? AND dato = ? AND puntual = 1 AND minuto >= ? AND minuto < ? ORDER BY minuto`, [d.sistema, d.dato, iso(desde), iso(hasta)]);
          conEntregas = medidas.filter((b) => (b.entregas ?? 0) > 0 && b.latencia_entrega_max_ms !== null);
          ventanaHasta = iso(hasta);
        }
      }
      if (conEntregas.length === 0) nueva = "sin-ventana";
      else { w = Math.max(...conEntregas.map((b) => b.latencia_entrega_max_ms as number)); nueva = clasePorIntervalo(w); cadencia = w; }
    } else if (d.a_demanda) {
      // 0.12.0, consulta a demanda: el dato se refresca mientras alguien lo consulta. Su clase sale de las rachas de consultas
      // y, como en la entrega, sin consultas en la hora vigente conserva la de su hora más reciente con una racha medida:
      // sin nadie mirando no hay nada que envejezca. La sostiene la comprobación de cara pública (§7 bis).
      let W = peorIntervaloDeRacha(cubetas);
      if (W === null) {
        const ultima = await fila<{ minuto: string }>(env.DB_DPM, ULTIMA_RACHA_MEDIDA, [d.sistema, d.dato, sIso]);
        if (ultima) {
          const hasta = new Date(Date.parse(ultima.minuto) + MINUTO_MS), desde = new Date(hasta.getTime() - VENTANA_MS);
          medidas = await filas<Resumen>(env.DB_DPM, `SELECT ${COLS} FROM resumenes WHERE sistema = ? AND dato = ? AND puntual = 1 AND minuto >= ? AND minuto < ? ORDER BY minuto`, [d.sistema, d.dato, iso(desde), iso(hasta)]);
          W = peorIntervaloDeRacha(medidas);
          ventanaHasta = iso(hasta);
        }
      }
      if (W === null) nueva = "sin-ventana";
      else { w = W; nueva = clasePorIntervalo(W); cadencia = W; }
    } else {
      // §7.2 cobertura: hace falta un resumen puntual anterior al inicio de la ventana.
      const anterior = await fila<Resumen>(env.DB_DPM, `SELECT ${COLS} FROM resumenes WHERE sistema = ? AND dato = ? AND puntual = 1 AND minuto < ? ORDER BY minuto DESC LIMIT 1`, [d.sistema, d.dato, sIso]);
      if (!anterior) nueva = "sin-ventana";
      else {
        // §7.3 peor intervalo: dentro de cada cubeta, entre cubetas consecutivas (incluida la anterior a la ventana) y hasta T.
        let prev = Date.parse(anterior.ultimo); let W = 0;
        for (const b of cubetas) {
          W = Math.max(W, Date.parse(b.primero) - prev, b.intervalo_max_ms);
          prev = Date.parse(b.ultimo);
        }
        W = Math.max(W, T.getTime() - prev);
        w = W; nueva = clasePorIntervalo(W); cadencia = W;
        // Un dato que no volvió en toda la hora (el que va por día, por ejemplo): su cadencia no es lo que lleva sin volver,
        // sino el mayor entre eso y lo que tardó la vez anterior.
        if (cubetas.length === 0) {
          const penultimo = await fila<{ ultimo: string }>(env.DB_DPM, "SELECT ultimo FROM resumenes WHERE sistema = ? AND dato = ? AND puntual = 1 AND minuto < ? ORDER BY minuto DESC LIMIT 1", [d.sistema, d.dato, anterior.minuto]);
          if (penultimo) cadencia = Math.max(W, Date.parse(anterior.primero) - Date.parse(penultimo.ultimo));
        }
      }
    }
    if (nueva === "fuera-de-clase") motivo = "refresco";
    // §7.5 cota de la fuente, según el tipo de fuente.
    if (nueva !== "sin-ventana") {
      if (d.fuente_tipo === "evento") {
        const observada = medidas.filter((b) => (b.eventos ?? 0) > 0 && b.latencia_fuente_max_ms !== null).map((b) => b.latencia_fuente_max_ms as number);
        const peorObservada = observada.length ? Math.max(...observada) : null;
        if (d.latencia_fuente_ms === null) { nueva = "fuera-de-clase"; motivo ??= "sin-cota"; }
        else {
          if (peorObservada !== null && peorObservada > d.latencia_fuente_ms) {
            // La realidad supera lo declarado: el pulso eleva la latencia declarada y lo deja en el historial del catálogo.
            sentencias.push(env.DB_DPM.prepare("UPDATE datos SET latencia_fuente_ms = ? WHERE sistema = ? AND dato = ?").bind(peorObservada, d.sistema, d.dato));
            sentencias.push(env.DB_DPM.prepare("INSERT OR REPLACE INTO datos_historial (sistema, dato, desde, nombre, fuente, reloj_fuente_ms, fuente_tipo, latencia_fuente_ms, via, modo, ultima_verificacion, nota) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").bind(d.sistema, d.dato, tIso, d.nombre, d.fuente, d.reloj_fuente_ms, d.fuente_tipo, peorObservada, d.via, d.modo, d.ultima_verificacion, `latencia de la fuente elevada por el pulso de ${d.latencia_fuente_ms} a ${peorObservada} ms (observada en la ventana)`));
            d.latencia_fuente_ms = peorObservada;
          }
          cota = peorObservada ?? d.latencia_fuente_ms;
          if (clasePorIntervalo(cota) === "fuera-de-clase") motivo ??= "fuente";
          nueva = menosFina(nueva, clasePorIntervalo(cota));
        }
      } else {
        cota = d.reloj_fuente_ms;
        if (clasePorIntervalo(cota) === "fuera-de-clase") motivo ??= cota === null ? "sin-cota" : "fuente";
        nueva = menosFina(nueva, clasePorIntervalo(cota));
      }
    }
    // §7 bis (0.4): sin dirección de comprobación no hay clase; tres comprobaciones seguidas fallidas tampoco.
    if (nueva !== "sin-ventana" && nueva !== "fuera-de-clase") {
      if (!d.url_comprobacion) { nueva = "fuera-de-clase"; motivo = "sin-comprobacion"; }
      else {
        const ultimas = await filas<{ resultado: string }>(env.DB_DPM, "SELECT resultado FROM comprobaciones WHERE sistema = ? AND dato = ? ORDER BY instante DESC LIMIT ?", [d.sistema, d.dato, COMPROBACION_FALLAS]);
        if (ultimas.length >= COMPROBACION_FALLAS && ultimas.every((u) => u.resultado !== "coincide")) { nueva = "fuera-de-clase"; motivo = "comprobacion"; }
      }
    }
    if (nueva !== d.clase) {
      cambios++;
      sentencias.push(env.DB_DPM.prepare("INSERT OR REPLACE INTO clases (sistema, dato, desde, clase, w_ms, ventana_hasta) VALUES (?, ?, ?, ?, ?, ?)").bind(d.sistema, d.dato, tIso, nueva, w, ventanaHasta));
      sentencias.push(env.DB_DPM.prepare("UPDATE datos SET clase = ?, clase_desde = ?, w_ms = ?, ventana_hasta = ?, instante_evaluado = ?, evaluado_en = ?, motivo = ?, cota_ms = ?, cadencia_ms = ? WHERE sistema = ? AND dato = ?").bind(nueva, tIso, w, ventanaHasta, tIso, ahoraIso, motivo, cota, cadencia, d.sistema, d.dato));
    } else {
      sentencias.push(env.DB_DPM.prepare("UPDATE datos SET w_ms = ?, ventana_hasta = ?, instante_evaluado = ?, evaluado_en = ?, motivo = ?, cota_ms = ?, cadencia_ms = ? WHERE sistema = ? AND dato = ?").bind(w, ventanaHasta, tIso, ahoraIso, motivo, cota, cadencia, d.sistema, d.dato));
    }
  }
  if (sentencias.length) await env.DB_DPM.batch(sentencias);
  return { instante_evaluado: tIso, evaluados: datos.length, cambios };
}

/**
 * §8 estado de adhesión: pasa a verificada con al menos un resumen puntual en cada uno de los últimos siete días civiles
 * completos (America/Mexico_City); vuelve a declarada tras siete días completos sin ninguno. Entre ambos extremos no cambia.
 */
export async function evaluarEstados(env: Env, ahora: Date): Promise<{ sistemas: number; cambios: number }> {
  const hoy = fechaMx(ahora);
  const desde = rangoUtcDeFechaMx(sumarDias(hoy, -DIAS_PARA_VERIFICADA)).inicio;
  const hasta = rangoUtcDeFechaMx(sumarDias(hoy, -1)).fin;
  const sistemas = await filas<{ sistema: string; estado: "declarada" | "verificada" }>(env.DB_DPM, "SELECT sistema, estado FROM sistemas");
  const sentencias: D1PreparedStatement[] = []; let cambios = 0;
  for (const s of sistemas) {
    const horas = await filas<{ h: string }>(env.DB_DPM, "SELECT DISTINCT substr(minuto, 1, 13) AS h FROM resumenes WHERE sistema = ? AND puntual = 1 AND minuto >= ? AND minuto < ?", [s.sistema, iso(desde), iso(hasta)]);
    const dias = new Set(horas.map((r) => fechaMx(Date.parse(r.h + ":00:00.000Z")))).size;
    let nuevo: "declarada" | "verificada" | null = null;
    if (s.estado === "declarada" && dias >= DIAS_PARA_VERIFICADA) nuevo = "verificada";
    if (s.estado === "verificada" && dias === 0) nuevo = "declarada";
    if (nuevo) {
      cambios++;
      sentencias.push(env.DB_DPM.prepare("UPDATE sistemas SET estado = ? WHERE sistema = ?").bind(nuevo, s.sistema));
      sentencias.push(env.DB_DPM.prepare("INSERT OR REPLACE INTO estados (sistema, desde, estado) VALUES (?, ?, ?)").bind(s.sistema, iso(ahora), nuevo));
    }
  }
  if (sentencias.length) await env.DB_DPM.batch(sentencias);
  return { sistemas: sistemas.length, cambios };
}

type Vista = { ultimo_refresco?: unknown; refrescos_ultima_hora?: unknown };
/**
 * §7 bis comprobación de cara pública: cada diez minutos el pulso consulta por su cuenta la dirección pública de cada dato,
 * guarda lo que vio y lo compara con lo reportado (último refresco a ±5 min; refrescos de la última hora a ±20 %, con margen
 * absoluto de dos). Vía de entrega: última entrega y entregas de la hora.
 */
export async function comprobarCaraPublica(env: Env, ahora: Date, fetchImpl: typeof fetch = fetch): Promise<{ comprobados: number; coinciden: number }> {
  const datos = await filas<{ sistema: string; dato: string; via: "consulta" | "entrega"; url_comprobacion: string }>(env.DB_DPM, "SELECT sistema, dato, via, url_comprobacion FROM datos WHERE url_comprobacion IS NOT NULL");
  const hace1h = iso(ahora.getTime() - 60 * 60_000); const ahoraIso = iso(ahora);
  const sentencias: D1PreparedStatement[] = []; let coinciden = 0;
  for (const d of datos) {
    const col = d.via === "entrega" ? "entregas" : "refrescos";
    const rep = await fila<{ ultimo: string | null; n: number | null }>(env.DB_DPM, `SELECT MAX(ultimo) AS ultimo, SUM(COALESCE(${col}, 0)) AS n FROM resumenes WHERE sistema = ? AND dato = ? AND minuto >= ?`, [d.sistema, d.dato, hace1h]);
    const ultimoRep = (await fila<{ u: string | null }>(env.DB_DPM, "SELECT MAX(ultimo) AS u FROM resumenes WHERE sistema = ? AND dato = ?", [d.sistema, d.dato]))?.u ?? null;
    const nRep = rep?.n ?? 0;
    let resultado: "coincide" | "no-coincide" | "sin-respuesta" = "sin-respuesta"; let detalle = ""; let visto: string | null = null; let nVisto: number | null = null;
    try {
      const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), COMPROBACION_PLAZO_MS);
      const r = await fetchImpl(d.url_comprobacion, { signal: ctl.signal, headers: { accept: "application/json", "user-agent": "pulso-dpm/0.4 (+https://datosmexico.org/dpm)" } }).finally(() => clearTimeout(t));
      if (!r.ok) detalle = `HTTP ${r.status}`;
      else {
        const j = (await r.json()) as Vista;
        const u = typeof j.ultimo_refresco === "string" && Number.isFinite(Date.parse(j.ultimo_refresco)) ? j.ultimo_refresco : null;
        const n = typeof j.refrescos_ultima_hora === "number" && Number.isFinite(j.refrescos_ultima_hora) ? Math.round(j.refrescos_ultima_hora) : null;
        const sinRefrescosPublicados = j.ultimo_refresco === null && n === 0;
        if (n === null || (u === null && !sinRefrescosPublicados)) detalle = "respuesta sin ultimo_refresco o refrescos_ultima_hora válidos";
        else if (u === null) {
          // La cara pública dice que nunca ha habido refrescos: coincide si el sistema tampoco reportó ninguno.
          nVisto = 0;
          // La cara pública puede olvidar refrescos viejos (su retención); lo que debe coincidir es la última hora.
          if (nRep === 0) { resultado = "coincide"; detalle = ultimoRep === null ? "sin refrescos en la cara pública ni en lo reportado" : `sin refrescos en la última hora en ambos lados (el último reportado, ${ultimoRep}, ya salió de la retención de la cara pública)`; }
          else { resultado = "no-coincide"; detalle = `la cara pública no registra refrescos pero el sistema reportó ${nRep} en la última hora (último ${ultimoRep})`; }
        } else {
          visto = iso(Date.parse(u)); nVisto = n;
          if (ultimoRep === null) { resultado = "no-coincide"; detalle = "el sistema no ha reportado ningún refresco"; }
          else {
            const dMs = Math.abs(Date.parse(visto) - Date.parse(ultimoRep));
            const margen = Math.max(2, Math.ceil(0.2 * Math.max(nVisto, nRep)));
            const okUltimo = dMs <= COMPROBACION_TOLERANCIA_MS, okN = Math.abs(nVisto - nRep) <= margen;
            resultado = okUltimo && okN ? "coincide" : "no-coincide";
            detalle = `último: visto ${visto} vs reportado ${ultimoRep} (${Math.round(dMs / 1000)} s); última hora: vistos ${nVisto} vs reportados ${nRep} (margen ${margen})`;
          }
        }
      }
    } catch (e) { detalle = String(e).slice(0, 160); }
    if (resultado === "coincide") coinciden++;
    sentencias.push(env.DB_DPM.prepare("INSERT OR REPLACE INTO comprobaciones (sistema, dato, instante, resultado, ultimo_refresco_visto, refrescos_hora_vistos, ultimo_reportado, refrescos_hora_reportados, detalle) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").bind(d.sistema, d.dato, ahoraIso, resultado, visto, nVisto, ultimoRep, nRep, detalle));
  }
  // Historial acotado: 90 días.
  sentencias.push(env.DB_DPM.prepare("DELETE FROM comprobaciones WHERE instante < ?").bind(iso(ahora.getTime() - 90 * 86400_000)));
  if (sentencias.length) await env.DB_DPM.batch(sentencias);
  return { comprobados: datos.length, coinciden };
}

/**
 * Los datos cuya cara pública acaba de fallar por tercera vez seguida en la comprobación de `instante`: ni a la segunda ni a
 * la cuarta. Es el momento en que la regla del §7 bis le quita la clase a un dato que la tenía, y sale una vez por racha.
 * Vale para cualquier dato con dirección de comprobación, esté o no en clase: un dato por consulta suele perder la clase por
 * su reloj antes de la tercera comprobación, y la falla es la misma (su cara pública dice una cosa y el pulso recibe otra).
 */
export async function rachasQueEmpiezan(env: Env, instante: string): Promise<Falla[]> {
  const malas = await filas<{ sistema: string; dato: string; nombre: string; clase: Clase; resultado: string; detalle: string | null }>(env.DB_DPM, "SELECT c.sistema, c.dato, d.nombre, d.clase, c.resultado, c.detalle FROM comprobaciones c JOIN datos d ON d.sistema = c.sistema AND d.dato = c.dato WHERE c.instante = ? AND c.resultado != 'coincide' ORDER BY c.sistema, c.dato", [instante]);
  const fallas: Falla[] = [];
  for (const m of malas) {
    const ultimas = await filas<{ resultado: string }>(env.DB_DPM, "SELECT resultado FROM comprobaciones WHERE sistema = ? AND dato = ? ORDER BY instante DESC LIMIT ?", [m.sistema, m.dato, COMPROBACION_FALLAS + 1]);
    const racha = ultimas.slice(0, COMPROBACION_FALLAS), anterior = ultimas[COMPROBACION_FALLAS];
    if (racha.length === COMPROBACION_FALLAS && racha.every((u) => u.resultado !== "coincide") && (!anterior || anterior.resultado === "coincide")) fallas.push({ sistema: m.sistema, dato: m.dato, nombre: m.nombre, clase: m.clase, desde: instante, resultado: m.resultado, detalle: m.detalle });
  }
  return fallas;
}

/** Ciclo del disparador programado: comprobación cada diez minutos (antes de las clases), clases cada minuto, estados una vez por hora (minuto 5). */
export async function cicloPulso(env: Env, ahora: Date) {
  const comprobacion = ahora.getUTCMinutes() % COMPROBACION_CADA_MIN === 0 ? await comprobarCaraPublica(env, ahora).catch((e) => ({ error: String(e).slice(0, 160) })) : null;
  // Aviso por correo, una vez por racha, a quien opera el pulso (src/dpm/avisos.ts). Si falla el aviso, el ciclo sigue.
  const aviso = comprobacion && !("error" in comprobacion) && comprobacion.coinciden < comprobacion.comprobados ? await rachasQueEmpiezan(env, iso(ahora)).then((f) => (f.length ? avisarFallas(env, f) : null)).catch((e) => `no salió: ${String(e).slice(0, 120)}`) : null;
  const clases = await evaluarClases(env, ahora);
  const estados = ahora.getUTCMinutes() === 5 ? await evaluarEstados(env, ahora) : null;
  return { comprobacion, aviso, clases, estados };
}

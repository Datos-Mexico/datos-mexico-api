// Reporte al pulso del Protocolo DPM de `aeronaves-entrega`, como cualquier otro sistema: con llave y por HTTP.
//
// Es un dato por vía de entrega (PROTOCOLO.md §6): su reloj no es cada cuánto se lee, sino qué tan viejo llegó a ser lo que
// cada persona tuvo en pantalla. La fuente es por evento: el evento es la posición que transmite cada aeronave, y su latencia
// es la edad de la posición viva más vieja de cada lectura cuando el observatorio terminó de leerla. Se declaran 23 segundos:
// los 15 que puede tener una posición viva más los 8 del plazo de una lectura. Si la realidad los supera, el pulso los sube.
import type { Env } from "../index";
import { PULSO, SISTEMA, API_PUBLICA } from "../fuentes/molde";
import { DATO, cifrasAeronaves, marcarAeronavesReportadas, pendientesAeronaves } from "./envivo";

export const LATENCIA_FUENTE_MS = 23_000;
const DECLARA_MINUTO = 27;
const iso = (d: Date | number) => new Date(d).toISOString();
const minutoIso = (d: Date) => iso(Math.floor(d.getTime() / 60_000) * 60_000);

/** ¿Puede leerse la fuente? Sin llave de adsb.lol no se lee ni se entrega nada. */
export const aeronavesApagadas = (env: Env) => !(env.ADSB_LOL_LLAVE || env.ADSB_LOL_SIN_LLAVE === "1");

/** Lo que se le declara al pulso. Con la fuente apagada, la propia declaración lo dice: quien lea el pulso no tiene que ir a
 *  otro lado para saber que este dato no opera. */
export function declaracionAeronaves(ultimaVerificacion: string | null, apiPublica: string = API_PUBLICA, apagada = false) {
  return {
    nombre: apagada ? "Aeronaves en vivo sobre el centro de México, entregadas a quien las mira (apagado)" : "Aeronaves en vivo sobre el centro de México, entregadas a quien las mira",
    fuente: apagada
      ? "adsb.lol, red de receptores ADS-B de voluntarios (ODbL 1.0). Apagado: la fuente pide una llave que el observatorio no tiene; no se lee ni se entrega nada"
      : "adsb.lol, red de receptores ADS-B de voluntarios (ODbL 1.0): el evento es la posición que transmite cada aeronave",
    fuente_tipo: "evento" as const, latencia_fuente_ms: LATENCIA_FUENTE_MS, via: "entrega" as const,
    url_comprobacion: `${apiPublica}/api/v1/aeronaves/comprobacion/entrega`, modo: "custodiado" as const, ultima_verificacion: ultimaVerificacion,
  };
}

export async function reportarAeronavesEntrega(env: Env, ahora: Date, fetchImpl: typeof fetch = (u, i) => fetch(u, i)): Promise<string> {
  if (!env.DPM_LLAVE_DATOS_MEXICO) return "nada que reportar";
  const base = env.DPM_PULSO_URL ?? PULSO;
  const cab = { "content-type": "application/json", authorization: `Bearer ${env.DPM_LLAVE_DATOS_MEXICO}` };
  const declarar = async () => {
    const ultima = (await cifrasAeronaves(env)).ultima?.leido_en ?? null;
    return fetchImpl(`${base}/datos/${SISTEMA}/${DATO}`, { method: "PUT", headers: cab, body: JSON.stringify(declaracionAeronaves(ultima, env.API_URL_PUBLICA ?? API_PUBLICA, aeronavesApagadas(env))) });
  };
  const pend = await pendientesAeronaves(env, minutoIso(ahora));
  if (ahora.getUTCMinutes() === DECLARA_MINUTO) await declarar().catch(() => null);
  if (!pend.length) return "nada que reportar";
  const resumenes = pend.map((p) => ({
    dato: DATO, minuto: p.minuto, refrescos: 0, primero: iso(p.primero_ms), ultimo: iso(p.ultimo_ms), intervalo_max_ms: 0, observaciones: 0,
    entregas: p.entregas, latencia_entrega_max_ms: p.latencia_max_ms,
    ...(p.eventos > 0 ? { eventos: p.eventos, latencia_fuente_max_ms: p.latencia_fuente_max_ms } : {}),
  }));
  const envio = { method: "POST", headers: cab, body: JSON.stringify({ sistema: SISTEMA, resumenes }) };
  let r = await fetchImpl(`${base}/resumenes`, envio);
  if (r.status === 404) { await declarar(); r = await fetchImpl(`${base}/resumenes`, envio); }
  if (r.ok) await marcarAeronavesReportadas(env, pend.map((p) => p.minuto));
  return `${r.status} (${resumenes.length} resúmenes)`;
}

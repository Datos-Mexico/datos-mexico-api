// Reporte al pulso del Protocolo DPM de `vuelos-asur-entrega`: los despegues y aterrizajes que los tableros de los nueve
// aeropuertos de ASUR anuncian, entregados a quien mira. Vía de entrega; fuente por evento.
//
// La latencia de la fuente es cuánto después de la hora que el tablero le pone a un despegue o a un aterrizaje lo vio el
// observatorio. Medido el 8 de diciembre de 2026 (Cancún y Mérida, una lectura cada 30 segundos): el tablero cambia el estatus
// al momento, a veces unos segundos antes de la hora que él mismo anota. Se declaran 45 segundos: los 30 entre dos lecturas
// más lo que tarda una. Si la realidad los supera, el pulso los sube, y si pasa del minuto el dato sale de clase.
import type { Env } from "../index";
import { PULSO, SISTEMA, API_PUBLICA } from "../fuentes/molde";
import { DATO, cifrasVuelos, marcarVuelosReportados, pendientesVuelos } from "./envivo";

export const LATENCIA_FUENTE_MS = 45_000;
const DECLARA_MINUTO = 33;
const iso = (d: Date | number) => new Date(d).toISOString();
const minutoIso = (d: Date) => iso(Math.floor(d.getTime() / 60_000) * 60_000);

export function declaracionVuelos(ultimaVerificacion: string | null, apiPublica: string = API_PUBLICA) {
  return {
    nombre: "Despegues y aterrizajes en los nueve aeropuertos de ASUR, entregados a quien los mira",
    fuente: "Tableros públicos de vuelos de ASUR (Cancún, Cozumel, Mérida, Oaxaca, Veracruz, Villahermosa, Huatulco, Tapachula, Minatitlán): el evento es la hora que el tablero le pone a cada vuelo",
    fuente_tipo: "evento" as const, latencia_fuente_ms: LATENCIA_FUENTE_MS, via: "entrega" as const,
    url_comprobacion: `${apiPublica}/api/v1/vuelos/comprobacion/entrega`, modo: "custodiado" as const, ultima_verificacion: ultimaVerificacion,
  };
}

export async function reportarVuelosEntrega(env: Env, ahora: Date, fetchImpl: typeof fetch = (u, i) => fetch(u, i)): Promise<string> {
  if (!env.DPM_LLAVE_DATOS_MEXICO) return "nada que reportar";
  const base = env.DPM_PULSO_URL ?? PULSO;
  const cab = { "content-type": "application/json", authorization: `Bearer ${env.DPM_LLAVE_DATOS_MEXICO}` };
  const declarar = async () => fetchImpl(`${base}/datos/${SISTEMA}/${DATO}`, { method: "PUT", headers: cab, body: JSON.stringify(declaracionVuelos((await cifrasVuelos(env)).ultimo_refresco, env.API_URL_PUBLICA ?? API_PUBLICA)) });
  const pend = await pendientesVuelos(env, minutoIso(ahora));
  if (ahora.getUTCMinutes() === DECLARA_MINUTO && pend.length) await declarar().catch(() => null);
  if (!pend.length) return "nada que reportar";
  const resumenes = pend.map((p) => ({
    dato: DATO, minuto: p.minuto, refrescos: 0, primero: iso(p.primero_ms), ultimo: iso(p.ultimo_ms), intervalo_max_ms: 0, observaciones: 0,
    entregas: p.entregas, latencia_entrega_max_ms: p.latencia_max_ms, ...(p.eventos > 0 ? { eventos: p.eventos, latencia_fuente_max_ms: p.latencia_fuente_max_ms } : {}),
  }));
  const envio = { method: "POST", headers: cab, body: JSON.stringify({ sistema: SISTEMA, resumenes }) };
  let r = await fetchImpl(`${base}/resumenes`, envio);
  if (r.status === 404) { await declarar(); r = await fetchImpl(`${base}/resumenes`, envio); }
  if (r.ok) await marcarVuelosReportados(env, pend.map((p) => p.minuto));
  return `${r.status} (${resumenes.length} resúmenes)`;
}

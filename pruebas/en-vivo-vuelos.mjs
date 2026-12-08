// Una lectura de verdad del tablero de vuelos del AICM, fuera de las pruebas: todas las páginas de salidas y de llegadas
// (unas seis por la mañana, 85 KB cada una, de dos en dos), una vez, con una base en memoria. No toca producción ni reporta
// al pulso. Con `--dos` espera cinco minutos y lee otra vez, para ver qué cambió.
//   node --experimental-transform-types --disable-warning=ExperimentalWarning --import ./pruebas/registro.mjs pruebas/en-vivo-vuelos.mjs
import { readFileSync } from "node:fs";
import { d1 } from "./d1.mjs";
import { TABLERO_URL, VUELOS_AICM, leerVuelos } from "../src/vuelos/fuente.ts";

const sql = (ruta) => readFileSync(new URL(`../src/${ruta}`, import.meta.url), "utf8");
const env = { DB_PLATAFORMA: d1(sql("vuelos/schema.sql")) };
const todas = async (q, ...p) => (await env.DB_PLATAFORMA.prepare(q).bind(...p).all()).results;
const hora = (iso) => new Date(Date.parse(iso) - 6 * 3_600_000).toISOString().slice(11, 16);

async function lectura() {
  const pedidos = []; let abiertos = 0, aLaVez = 0;
  const contado = async (url, init = {}) => {
    const t = Date.now(); abiertos++; aLaVez = Math.max(aLaVez, abiertos);
    try { const r = await fetch(url, init); pedidos.push(`${new URL(url).search.replace("&busca&ciudad&air&in0=n", "")} → ${r.status} en ${Date.now() - t} ms`); return r; } finally { abiertos--; }
  };
  const t = Date.now();
  const r = await leerVuelos(env, new Date(t), { fetch: contado, signal: AbortSignal.timeout(VUELOS_AICM.ficha.plazo_ms) });
  console.log(`${new Date(t).toISOString().slice(11, 19)} UTC · ${r.detalle} · tardó ${Date.now() - t} ms · a la vez, como mucho ${aLaVez}`);
  for (const p of pedidos) console.log(`   ${p}`);
  return new Date(t).toISOString();
}

console.log(TABLERO_URL);
const uno = await lectura();
for (const sentido of ["salida", "llegada"]) {
  const vuelos = await todas("SELECT vuelo, aerolinea, programado, ciudad, terminal, sala, estatus FROM vuelos_aicm WHERE sentido = ? ORDER BY programado, vuelo", sentido);
  const cuenta = {}; for (const v of vuelos) cuenta[v.estatus ?? "(sin estatus)"] = (cuenta[v.estatus ?? "(sin estatus)"] ?? 0) + 1;
  console.log(`${sentido}s: ${vuelos.length}, de las ${vuelos.length ? hora(vuelos[0].programado) : "—"} a las ${vuelos.length ? hora(vuelos.at(-1).programado) : "—"} · ${Object.entries(cuenta).map(([e, n]) => `${e} ${n}`).join(" · ")} · aerolíneas: ${[...new Set(vuelos.map((v) => v.aerolinea))].join(" ")}`);
  for (const v of [...vuelos.slice(0, 2), ...vuelos.slice(-2)]) console.log(`   ${hora(v.programado)} ${v.vuelo.padEnd(7)} ${String(v.aerolinea).padEnd(4)} ${v.ciudad.padEnd(22)} ${v.terminal ?? "—"} sala ${String(v.sala ?? "—").padEnd(4)} ${v.estatus ?? "—"}`);
}
if (process.argv.includes("--dos")) {
  console.log("en cinco minutos, la segunda lectura…");
  await new Promise((r) => setTimeout(r, 300_000));
  const dos = await lectura();
  const cambios = await todas("SELECT c.sentido, c.vuelo, c.programado, c.campo, c.antes, c.despues FROM vuelos_aicm_cambios c WHERE c.visto_en = ? ORDER BY c.sentido DESC, c.programado", dos);
  for (const c of cambios) console.log(`   ${c.sentido.padEnd(7)} ${hora(c.programado)} ${c.vuelo.padEnd(7)} ${c.antes === null ? `entra al tablero: ${c.despues}` : `${c.campo}: ${c.antes} → ${c.despues}`}`);
  const ausentes = await todas("SELECT sentido, vuelo, programado, estatus FROM vuelos_aicm WHERE ausente_desde = ? ORDER BY programado", dos);
  console.log(`dejaron de venir (se confirma en la siguiente lectura): ${ausentes.map((v) => `${hora(v.programado)} ${v.vuelo} ${v.estatus}`).join(" · ") || "ninguno"}`);
  console.log(`entre ${uno.slice(11, 19)} y ${dos.slice(11, 19)} UTC`);
}

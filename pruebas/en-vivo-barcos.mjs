// Una lectura de verdad de los reportes del puerto de Veracruz, fuera de las pruebas: baja la lista de atracados (25 KB), el
// histórico (2.4 MB) y los programados (300 KB), una vez cada uno, con una base en memoria. No toca producción ni reporta al
// pulso.
//   node --experimental-transform-types --disable-warning=ExperimentalWarning --import ./pruebas/registro.mjs pruebas/en-vivo-barcos.mjs
import { readFileSync } from "node:fs";
import { d1 } from "./d1.mjs";
import { BASE, BARCOS_VERACRUZ, categoria, leerBarcos } from "../src/barcos/fuente.ts";
import { MUELLES } from "../src/barcos/muelles.ts";

const sql = (ruta) => readFileSync(new URL(`../src/${ruta}`, import.meta.url), "utf8");
const env = { DB_PLATAFORMA: d1(sql("barcos/schema.sql")) };
const pedidos = [];
const contado = async (url, init = {}) => { const t = Date.now(); const r = await fetch(url, init); pedidos.push(`${String(url).split("/").at(-1)} → ${r.status} en ${Date.now() - t} ms`); return r; };
const todas = async (q) => (await env.DB_PLATAFORMA.prepare(q).all()).results;

console.log(BASE);
const t = Date.now();
const r = await leerBarcos(env, new Date(t), { fetch: contado, signal: AbortSignal.timeout(BARCOS_VERACRUZ.ficha.plazo_ms) });
console.log(`${new Date(t).toISOString().slice(11, 23)} · ${r.detalle} · tardó ${Date.now() - t} ms · ${pedidos.join(" · ")}`);
const lectura = (await todas("SELECT * FROM barcos_lecturas"))[0];
console.log(`el reporte del puerto dice ${lectura.reporte_en}; el observatorio leyó ${lectura.leido_en}`);
const lista = await todas("SELECT a.buque, a.muelle, a.carga, a.maniobrista, a.atraque, b.eslora_m, b.manga_m, e.desatraque FROM barcos_atracados a LEFT JOIN barcos_buques b ON b.buque = a.buque LEFT JOIN barcos_escalas e ON e.viaje = a.viaje AND e.muelle = a.muelle AND e.atraque = a.atraque ORDER BY a.atraque DESC");
for (const a of lista) console.log(`  ${a.buque.padEnd(22)} ${a.muelle.padEnd(22)} ${categoria(a.carga, a.muelle, a.maniobrista).padEnd(16)} ${a.eslora_m ?? "—"} × ${a.manga_m ?? "—"} m · atracó ${a.atraque?.slice(0, 16) ?? "—"}${a.desatraque ? ` · el histórico ya le anota salida: ${a.desatraque.slice(0, 16)}` : ""}${a.muelle in MUELLES ? "" : " · MUELLE SIN UBICAR"}`);
const cuenta = async (q) => (await todas(q))[0].n;
console.log(`escalas ${await cuenta("SELECT COUNT(*) AS n FROM barcos_escalas")} (sin salida ${await cuenta("SELECT COUNT(*) AS n FROM barcos_escalas WHERE desatraque IS NULL")}) · movimientos ${await cuenta("SELECT COUNT(*) AS n FROM barcos_movimientos")} · programados ${await cuenta("SELECT COUNT(*) AS n FROM barcos_programados")} · buques con medidas ${await cuenta("SELECT COUNT(*) AS n FROM barcos_buques WHERE eslora_m IS NOT NULL")} (con manga ${await cuenta("SELECT COUNT(*) AS n FROM barcos_buques WHERE manga_m IS NOT NULL")})`);
const ultimo = (await env.DB_PLATAFORMA.prepare("SELECT tipo, cuando, buque, muelle FROM barcos_movimientos WHERE cuando <= ? ORDER BY cuando DESC LIMIT 4").bind(new Date().toISOString()).all()).results;
console.log("últimos movimientos que registra el puerto: " + ultimo.map((m) => `${m.cuando.slice(5, 16)} ${m.tipo} ${m.buque}`).join(" · "));
const muelles = await todas("SELECT DISTINCT muelle FROM barcos_escalas");
console.log(`muelles del histórico sin ubicar: ${muelles.map((m) => m.muelle).filter((m) => !(m in MUELLES)).join(", ") || "ninguno"}`);

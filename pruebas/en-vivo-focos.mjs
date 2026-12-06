// Una lectura de verdad de la fuente de focos de calor, fuera de las pruebas: pregunta a NASA FIRMS por sus tres archivos,
// los baja (son unos 300 KB entre los tres) y los pasa por el lector con una base en memoria. Después pregunta otra vez, para
// ver que sin cambios no baja nada. No toca producción ni reporta al pulso.
//   node --experimental-transform-types --disable-warning=ExperimentalWarning --import ./pruebas/registro.mjs pruebas/en-vivo-focos.mjs
import { readFileSync } from "node:fs";
import { d1 } from "./d1.mjs";
import { leerFocos, FIRMS_BASE } from "../src/focos/fuente.ts";
import { ENTIDADES } from "../src/focos/entidades-nombres.ts";

const sql = (ruta) => readFileSync(new URL(`../src/${ruta}`, import.meta.url), "utf8");
const env = { DB_PLATAFORMA: d1(sql("focos/schema.sql")) };
const pedidos = [];
const contado = async (url, init = {}) => { const t = Date.now(); const r = await fetch(url, init); pedidos.push(`${init.method ?? "GET"} ${String(url).split("/").at(-1)} → ${r.status} en ${Date.now() - t} ms`); return r; };
const ctx = () => ({ fetch: contado, signal: AbortSignal.timeout(10_000) });
const todas = async (q) => (await env.DB_PLATAFORMA.prepare(q).all()).results;

const t0 = Date.now();
const uno = await leerFocos(env, new Date(t0), ctx());
const tardo = Date.now() - t0;
console.log(new Date(t0).toISOString(), "·", FIRMS_BASE);
console.log(`primera lectura: ${uno.detalle} · tardó ${tardo} ms`);
for (const p of pedidos) console.log("  ", p);
for (const a of await todas("SELECT * FROM focos_archivos ORDER BY archivo")) console.log(`  ${a.archivo}: modificado ${a.modificado} · ${a.filas} filas · ${a.en_mexico} en México · ${a.fuera} fuera · ${a.ilegibles} ilegibles · pasos de ${a.adquirido_min?.slice(5, 16)} a ${a.adquirido_max?.slice(5, 16)}`);
const nombre = new Map(ENTIDADES);
const porEntidad = await todas("SELECT entidad, COUNT(*) AS n FROM focos_calor GROUP BY entidad ORDER BY n DESC");
console.log(`focos guardados: ${porEntidad.reduce((s, e) => s + e.n, 0)} en ${porEntidad.length} entidades · asignados por cercanía a un borde: ${(await todas("SELECT COUNT(*) AS n FROM focos_calor WHERE borde = 1"))[0].n}`);
console.log("  " + porEntidad.slice(0, 8).map((e) => `${nombre.get(e.entidad)} ${e.n}`).join(" · "));
console.log("  por satélite: " + (await todas("SELECT satelite, COUNT(*) AS n FROM focos_calor GROUP BY satelite ORDER BY satelite")).map((s) => `${s.satelite} ${s.n}`).join(" · "));
const ultimo = (await todas("SELECT MAX(adquirido_en) AS t FROM focos_calor"))[0].t;
console.log(`paso más reciente con focos en México: ${ultimo} (hace ${Math.round((t0 - Date.parse(ultimo)) / 60_000)} min)`);

pedidos.length = 0;
const t1 = Date.now();
const dos = await leerFocos(env, new Date(t1), ctx());
console.log(`segunda lectura: ${dos.detalle} · ${dos.items} focos en México en los archivos · tardó ${Date.now() - t1} ms`);
for (const p of pedidos) console.log("  ", p);

// Una lectura de verdad de la fuente de aeronaves, fuera de las pruebas: hace UN pedido real a adsb.lol (sin llave, del cupo
// de 500 al día por dirección IP) y lo pasa por el lector con una base en memoria. No toca producción ni reporta al pulso.
//   node --experimental-transform-types --disable-warning=ExperimentalWarning --import ./pruebas/registro.mjs pruebas/en-vivo-aeronaves.mjs
import { readFileSync } from "node:fs";
import { d1 } from "./d1.mjs";
import { leerAeronaves, ADSB_LOL_URL } from "../src/aeronaves/fuente.ts";

const sql = (ruta) => readFileSync(new URL(`../src/${ruta}`, import.meta.url), "utf8");
const env = { DB_PLATAFORMA: d1(sql("aeronaves/schema.sql")) };
const t0 = Date.now();
const lectura = await leerAeronaves(env, new Date(t0), { fetch, signal: AbortSignal.timeout(10_000) });
const tardo = Date.now() - t0;
const l = await env.DB_PLATAFORMA.prepare("SELECT * FROM aeronaves_lecturas").first();
const filas = (await env.DB_PLATAFORMA.prepare("SELECT * FROM aeronaves_posiciones").all()).results;
const edades = filas.map((f) => (Date.parse(l.generado_en) - Date.parse(f.posicion_en)) / 1000).sort((a, b) => a - b);
const cuenta = (campo) => filas.filter((f) => f[campo] !== null).length;
console.log(new Date(t0).toISOString(), "·", ADSB_LOL_URL);
console.log(`lectura: ${lectura.detalle} · tardó ${tardo} ms`);
console.log(`la fuente generó la respuesta ${Date.parse(l.generado_en) - t0} ms después de empezar el pedido`);
console.log(`posiciones guardadas: ${filas.length} · con indicativo ${cuenta("vuelo")} · con tipo ${cuenta("tipo")} · con altitud ${cuenta("alt_ft")} · en tierra ${filas.filter((f) => f.en_tierra).length}`);
console.log(`antigüedad de las posiciones (s): mediana ${edades[Math.floor(edades.length / 2)]}, p90 ${edades[Math.floor(0.9 * (edades.length - 1))]}, máxima ${edades.at(-1)}`);
console.log(`latitud de ${Math.min(...filas.map((f) => f.lat)).toFixed(2)} a ${Math.max(...filas.map((f) => f.lat)).toFixed(2)} · longitud de ${Math.min(...filas.map((f) => f.lon)).toFixed(2)} a ${Math.max(...filas.map((f) => f.lon)).toFixed(2)}`);
console.log("columnas guardadas:", Object.keys(filas[0] ?? {}).join(", "));

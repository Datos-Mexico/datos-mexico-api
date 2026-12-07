// Tres lecturas de verdad de la fuente de ECOBICI, fuera de las pruebas y separadas 20 segundos como en producción: baja el
// estado de las estaciones (unos 170 KB cada vez) y, la primera vez, su ficha (unos 230 KB), con una base en memoria.
// No toca producción ni reporta al pulso.
//   node --experimental-transform-types --disable-warning=ExperimentalWarning --import ./pruebas/registro.mjs pruebas/en-vivo-ecobici.mjs
import { readFileSync } from "node:fs";
import { d1 } from "./d1.mjs";
import { leerEcobici, GBFS_BASE } from "../src/ecobici/fuente.ts";
import { MUNICIPIOS } from "../src/focos/municipios-nombres.ts";

const sql = (ruta) => readFileSync(new URL(`../src/${ruta}`, import.meta.url), "utf8");
const env = { DB_PLATAFORMA: d1(sql("ecobici/schema.sql")) };
const pedidos = [];
const contado = async (url, init = {}) => { const t = Date.now(); const r = await fetch(url, init); pedidos.push(`${String(url).split("/").at(-1)} → ${r.status} en ${Date.now() - t} ms`); return r; };
const todas = async (q) => (await env.DB_PLATAFORMA.prepare(q).all()).results;
const espera = (ms) => new Promise((r) => setTimeout(r, ms));

console.log(GBFS_BASE);
// La ficha se lee en la primera lectura de un minuto: se espera al siguiente múltiplo de 20 segundos que caiga en su inicio.
await espera(60_000 - (Date.now() % 60_000) + 300);
for (let n = 1; n <= 3; n++) {
  const t = Date.now(); pedidos.length = 0;
  const r = await leerEcobici(env, new Date(t), { fetch: contado, signal: AbortSignal.timeout(10_000) });
  console.log(`${new Date(t).toISOString().slice(11, 23)} lectura ${n}: ${r.detalle} · tardó ${Date.now() - t} ms · ${pedidos.join(" · ")}`);
  if (n < 3) await espera(20_000 - (Date.now() - t));
}
const nombre = new Map(MUNICIPIOS);
const t = (await todas("SELECT SUM(e.bicis) AS bicis, SUM(e.descompuestas) AS descompuestas, SUM(e.anclajes) AS anclajes, SUM(e.anclajes_descompuestos) AS ad, SUM(s.capacidad) AS capacidad, SUM(e.renta) AS rentando, COUNT(*) AS n, SUM(s.capacidad = e.bicis + e.descompuestas + e.anclajes + e.anclajes_descompuestos) AS cuadran FROM ecobici_estado e JOIN ecobici_estaciones s USING (estacion)"))[0];
console.log(`estaciones ${t.n} (rentando ${t.rentando}) · capacidad ${t.capacidad} · bicicletas disponibles ${t.bicis} · ancladas no disponibles ${t.descompuestas} · anclajes libres ${t.anclajes} · anclajes fuera de servicio ${t.ad}`);
console.log(`estaciones cuya capacidad es la suma de bicicletas y anclajes: ${t.cuadran} de ${t.n}`);
console.log("por alcaldía: " + (await todas("SELECT s.alcaldia, COUNT(*) AS n, SUM(e.bicis) AS bicis, SUM(s.alcaldia_borde) AS borde FROM ecobici_estado e JOIN ecobici_estaciones s USING (estacion) GROUP BY s.alcaldia ORDER BY n DESC")).map((a) => `${nombre.get(a.alcaldia) ?? a.alcaldia} ${a.n} estaciones y ${a.bicis} bicicletas`).join(" · "));
console.log("cambios guardados: " + (await todas("SELECT inicial, COUNT(*) AS n FROM ecobici_cambios GROUP BY inicial ORDER BY inicial DESC")).map((c) => `${c.n} ${c.inicial ? "estados iniciales" : "cambios observados"}`).join(" · "));
for (const l of await todas("SELECT leido_en, actualizado_en, edad_s, cambios FROM ecobici_lecturas ORDER BY leido_en")) console.log(`  leído ${l.leido_en.slice(11, 19)} · la fuente dice ${l.actualizado_en.slice(11, 19)} · ${l.edad_s} s antes · ${l.cambios} cambios`);

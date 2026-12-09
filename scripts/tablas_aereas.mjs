// Arma `src/aeronaves/tablas.ts`: quién es cada aerolínea, dónde está cada aeropuerto, qué modelo es cada tipo de aeronave y
// qué ruta suele volar cada indicativo de llamada. Con eso, a una aeronave que transmite «VOI1047» se le puede decir «Volaris,
// Cancún → Guadalajara, Airbus A321neo» sin pedirle nada a nadie mientras vuela.
//
// La fuente es `vradarserver/standing-data`: los volcados de la base que mantienen los usuarios de Virtual Radar Server, bajo
// CC0 1.0 (dominio público). Escalón 3 de la jerarquía de fuentes: la ruta la captura un voluntario, no la aerolínea, y puede
// estar vieja. Por eso la API la llama «ruta habitual» y no «ruta».
//
// Solo entran las rutas que tocan un aeropuerto de México: lo demás no cabe en el Worker ni hace falta.
//
// Uso:  git clone --depth 1 https://github.com/vradarserver/standing-data.git /ruta/al/clon
//       node scripts/tablas_aereas.mjs /ruta/al/clon
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const clon = process.argv[2];
if (!clon) { console.error("uso: node scripts/tablas_aereas.mjs /ruta/al/clon/de/standing-data"); process.exit(1); }
const salida = new URL("../src/aeronaves/tablas.ts", import.meta.url);

/** Un CSV sencillo, con comillas dobles donde hay comas. */
function csv(texto) {
  const filas = [];
  let campo = "", fila = [], entre = false;
  const t = texto.replace(/^﻿/, "");
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (entre) { if (ch === '"') { if (t[i + 1] === '"') { campo += '"'; i++; } else entre = false; } else campo += ch; }
    else if (ch === '"') entre = true;
    else if (ch === ",") { fila.push(campo); campo = ""; }
    else if (ch === "\n") { fila.push(campo); filas.push(fila); fila = []; campo = ""; }
    else if (ch !== "\r") campo += ch;
  }
  if (campo || fila.length) { fila.push(campo); filas.push(fila); }
  const [cab, ...resto] = filas;
  return resto.filter((f) => f.length === cab.length).map((f) => Object.fromEntries(cab.map((c, i) => [c, f[i]])));
}
function* archivos(dir) {
  for (const n of readdirSync(dir).sort()) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) yield* archivos(p); else if (n.endsWith(".csv")) yield p;
  }
}
const leer = (dir) => [...archivos(join(clon, dir))].flatMap((p) => csv(readFileSync(p, "utf8")));
const git = (...a) => execFileSync("git", ["-C", clon, ...a], { encoding: "utf8" }).trim();

const aeropuertosTodos = new Map(leer("airports/schema-01").filter((a) => a.ICAO && a.Latitude && a.Longitude).map((a) => [a.ICAO, a]));
const deMexico = (icao) => aeropuertosTodos.get(icao)?.CountryISO2 === "MX";

const rutas = {}, usados = new Set(), aerolineasConRuta = new Set();
for (const r of leer("routes/schema-01")) {
  const escalas = r.AirportCodes.split("-");
  if (escalas.length < 2 || !escalas.every((e) => aeropuertosTodos.has(e)) || !escalas.some(deMexico)) continue;
  rutas[r.Callsign] = r.AirportCodes;
  for (const e of escalas) usados.add(e);
  aerolineasConRuta.add(r.Callsign.slice(0, 3));
}

const r5 = (v) => Math.round(Number(v) * 1e4) / 1e4;
const aeropuertos = Object.fromEntries([...usados].sort().map((icao) => { const a = aeropuertosTodos.get(icao); return [icao, [a.IATA || null, a.Name, a.Location || null, a.CountryISO2 || null, r5(a.Latitude), r5(a.Longitude), Math.round(Number(a.AltitudeFeet)) || 0]]; }));
// De las aerolíneas, todas las que tienen código OACI de tres letras: el indicativo de un vuelo que solo cruza México también
// empieza con el código de su aerolínea.
const aerolineas = Object.fromEntries(leer("airlines/schema-01").filter((a) => /^[A-Z]{3}$/.test(a.ICAO) && a.Name).sort((a, b) => a.ICAO.localeCompare(b.ICAO)).map((a) => [a.ICAO, [a.Name, a.IATA || null]]));
// De cada tipo, su modelo vigente. Un mismo código cubre también las versiones ejecutivas («787-9 BBJ», «A-320 Prestige»):
// se prefiere la de línea, y si no hay otra, la primera.
const tipos = {}, EJECUTIVA = /BBJ|ACJ|Prestige|Elite|Corporate/i;
for (const m of leer("model-type/schema-01")) {
  if (m.IsActive !== "1" || !m.ICAO) continue;
  const nombre = `${m.Manufacturer} ${m.Model}`.trim();
  if (!tipos[m.ICAO] || (EJECUTIVA.test(tipos[m.ICAO]) && !EJECUTIVA.test(nombre))) tipos[m.ICAO] = nombre;
}

const tablas = {
  fuente: { nombre: "vradarserver/standing-data", url: "https://github.com/vradarserver/standing-data", licencia: "CC0 1.0", version: git("rev-parse", "HEAD"), fecha: git("log", "-1", "--format=%cI") },
  aerolineas, aeropuertos, tipos, rutas: Object.fromEntries(Object.entries(rutas).sort(([a], [b]) => a.localeCompare(b))),
};
// Un módulo con el JSON dentro de una cadena: lo lee igual el empaquetador del Worker que Node en las pruebas, y el compilador
// no tiene que revisar medio millón de caracteres de literal.
writeFileSync(salida, `// Generado por scripts/tablas_aereas.mjs a partir de ${tablas.fuente.nombre} (${tablas.fuente.licencia}), versión ${tablas.fuente.version.slice(0, 10)} del ${tablas.fuente.fecha.slice(0, 10)}. No se edita a mano.\nexport default JSON.parse(${JSON.stringify(JSON.stringify(tablas))}) as unknown;\n`);
const kb = (o) => Math.round(JSON.stringify(o).length / 1024);
console.log(`aerolíneas ${Object.keys(aerolineas).length} (${kb(aerolineas)} KB) · aeropuertos ${Object.keys(aeropuertos).length} (${kb(aeropuertos)} KB) · tipos ${Object.keys(tipos).length} (${kb(tipos)} KB) · rutas que tocan México ${Object.keys(rutas).length} (${kb(rutas)} KB), de ${aerolineasConRuta.size} aerolíneas`);
console.log(`versión ${tablas.fuente.version.slice(0, 10)} del ${tablas.fuente.fecha} → ${salida.pathname} (${kb(tablas)} KB)`);

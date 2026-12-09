// Por dónde vuelan de verdad los vuelos de cada ruta, aprendido del archivo público de adsb.lol (ODbL 1.0).
//
// El tablero nacional dibuja cada vuelo sobre el camino más corto entre sus dos aeropuertos. Este guion mira los vuelos que la
// red de receptores oyó un día, reconoce en cada uno de qué aeropuerto salió y a cuál llegó, y anota cuánto se apartó de la
// línea recta en cada parte del camino y cuánto duró en el aire. Con varios días juntos sale el camino usual de cada ruta
// (`src/vuelos/camino.ts` dice cómo se guarda), que el mapa usa en lugar de la línea recta.
//
// Qué no sale de aquí: ninguna matrícula, dirección ICAO ni indicativo. Solo, por ruta, medianas de muchos vuelos. Las
// aeronaves que la fuente marca como militares o con petición de privacidad no entran.
//
// Uso (Node 24; no instala nada):
//   node --experimental-transform-types --disable-warning=ExperimentalWarning --import ./pruebas/registro.mjs scripts/rutas_reales.mjs dia AAAA-MM-DD --partes carpeta --salida archivo.json
//   node … scripts/rutas_reales.mjs modulo dia1.json dia2.json …      (junta los días y escribe src/vuelos/caminos.ts)
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import zlib from "node:zlib";
import { CAJA, ES_AEROLINEA, OMITIR, archivosDelTar } from "./aeronaves_dia.mjs";
import { TABLAS_AEREAS, aeropuerto, distanciaKm } from "../src/aeronaves/vista.ts";
import { TRAMOS, acopioVacio, perfilDe, proyectar, sumarVuelo } from "../src/vuelos/camino.ts";

const PUERTOS = Object.keys(TABLAS_AEREAS.aeropuertos).map((i) => aeropuerto(i));
const limpio = (s) => String(s ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
const CORTE_S = 600;        // dos puntos separados por más de diez minutos no son el mismo tramo de vuelo
const CERCA_KM = 40;        // un vuelo que se empieza a oír a menos de esto de un aeropuerto, y bajo, salió de ahí
const BAJO_FT = 7_000;      // «bajo»: a menos de esto sobre la pista
const PISTA_KM = 25, PISTA_FT = 3_500; // para dar por oído el despegue o el aterrizaje mismo, y medir cuánto duró el vuelo

/** El aeropuerto más cercano a un punto, si queda a menos de `maxKm`. */
export function cercano(lat, lon, maxKm = CERCA_KM) {
  let mejor = null, d = maxKm;
  for (const p of PUERTOS) { if (Math.abs(p.lat - lat) > 0.6 || Math.abs(p.lon - lon) > 0.7) continue; const k = distanciaKm(p, { lat, lon }); if (k < d) { d = k; mejor = p; } }
  return mejor ? { ...mejor, km: d } : null;
}

/** Parte la traza de una aeronave en tramos de vuelo: seguidos en el aire, sin huecos de más de diez minutos. De cada uno, sus
 *  puntos y el indicativo de aerolínea que más transmitió. */
export function tramosDeVuelo(traza) {
  const pts = traza?.trace, base = Number(traza?.timestamp) || 0, out = [];
  if (!Array.isArray(pts)) return out;
  let seg = [], vuelos = new Map(), actual = null;
  const cerrar = () => {
    if (seg.length >= 8 && seg[seg.length - 1].t - seg[0].t >= 360) out.push({ pts: seg, vuelo: [...vuelos.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null });
    seg = []; vuelos = new Map();
  };
  for (const p of pts) {
    const lat = p?.[1], lon = p?.[2], alt = p?.[3];
    if (p?.[8] && typeof p[8] === "object" && p[8].flight !== undefined) { const v = limpio(p[8].flight); actual = ES_AEROLINEA.test(v) ? v : null; }
    if (typeof lat !== "number" || typeof lon !== "number") continue;
    const t = base + p[0];
    if (typeof alt !== "number") { cerrar(); continue; } // en tierra, o sin altitud: se acabó el tramo
    if (seg.length && t - seg[seg.length - 1].t > CORTE_S) cerrar();
    seg.push({ t, lat, lon, alt, gs: typeof p[4] === "number" ? p[4] : null });
    if (actual) vuelos.set(actual, (vuelos.get(actual) ?? 0) + 1);
  }
  cerrar();
  return out;
}

/** De qué aeropuerto a cuál va un tramo de vuelo. Si se oyó salir o llegar, eso manda; el extremo que no se oyó sale de la
 *  ruta habitual de su indicativo. Devuelve `null` si no se puede saber. */
export function rutaDe(seg) {
  const a0 = seg.pts[0], z = seg.pts[seg.pts.length - 1];
  const A = cercano(a0.lat, a0.lon), B = cercano(z.lat, z.lon);
  const salio = A && a0.alt <= A.elev_ft + BAJO_FT ? A : null, llego = B && z.alt <= B.elev_ft + BAJO_FT ? B : null;
  let origen = salio, destino = llego;
  const escalas = seg.vuelo ? TABLAS_AEREAS.rutas[seg.vuelo]?.split("-") : null;
  if (!(origen && destino) && escalas) {
    if (origen) { const i = escalas.indexOf(origen.icao); destino = i >= 0 && i + 1 < escalas.length ? aeropuerto(escalas[i + 1]) : null; }
    else if (destino) { const i = escalas.lastIndexOf(destino.icao); origen = i > 0 ? aeropuerto(escalas[i - 1]) : null; }
    else {
      // No se oyó ni salir ni llegar: el par de escalas al que menos rodeo le pide el punto de en medio.
      const m = seg.pts[seg.pts.length >> 1]; let menor = Infinity;
      for (let i = 0; i + 1 < escalas.length; i++) {
        const a = aeropuerto(escalas[i]), b = aeropuerto(escalas[i + 1]);
        if (!a || !b) continue;
        const rodeo = distanciaKm(a, m) + distanciaKm(m, b) - distanciaKm(a, b);
        if (rodeo < menor) { menor = rodeo; origen = a; destino = b; }
      }
    }
  }
  if (!origen || !destino || origen.icao === destino.icao || distanciaKm(origen, destino) < 80) return null;
  // De pista a pista: solo si se oyó el despegue y el aterrizaje mismos.
  const completo = salio && llego && A.km <= PISTA_KM && a0.alt <= A.elev_ft + PISTA_FT && B.km <= PISTA_KM && z.alt <= B.elev_ft + PISTA_FT;
  return { origen, destino, dura_min: completo ? (z.t - a0.t) / 60 + 1.5 : null, visto: { salida: !!salio, llegada: !!llego } };
}

/** Suma al acopio del día los tramos de vuelo de una traza. */
export function sumarTraza(d, traza) {
  d.trazas++;
  const pts = traza?.trace;
  if (!Array.isArray(pts) || (Number(traza.dbFlags) || 0) & OMITIR) return;
  const { sur, norte, oeste, este } = CAJA;
  if (!pts.some((p) => typeof p?.[1] === "number" && p[1] >= sur && p[1] <= norte && p[2] >= oeste && p[2] <= este)) return;
  for (const seg of tramosDeVuelo(traza)) {
    if (!seg.vuelo) continue; // solo vuelos de aerolínea
    const r = rutaDe(seg);
    if (!r || (r.origen.pais !== "MX" && r.destino.pais !== "MX")) continue;
    const puntos = []; let tPrev = -1e9;
    for (const p of seg.pts) { if (p.t - tPrev < 20) continue; tPrev = p.t; const q = proyectar(r.origen, r.destino, p); if (q.f > -0.05 && q.f < 1.05) puntos.push(q); }
    // Tiene que ir hacia donde dice su ruta, y no a cientos de kilómetros de ella: si no, la ruta de la tabla no es la de hoy.
    if (puntos.length < 6 || puntos[puntos.length - 1].f <= puntos[0].f || puntos.filter((q) => Math.abs(q.desvio_km) > 350).length > puntos.length / 3) { d.descartados++; continue; }
    const clave = `${r.origen.icao}-${r.destino.icao}`;
    if (!d.rutas[clave]) d.rutas[clave] = acopioVacio();
    // A qué velocidad sobre el suelo iba en crucero (a más de 25,000 pies), en km/h.
    const crucero = seg.pts.filter((p) => p.alt > 25_000 && p.gs !== null && p.gs > 250 && p.gs < 700).map((p) => p.gs * 1.852).sort((a, b) => a - b);
    sumarVuelo(d.rutas[clave], puntos, r.dura_min, crucero.length >= 10 ? crucero[crucero.length >> 1] : null);
    d.tramos++; if (r.dura_min !== null) d.completos++;
  }
}

if (import.meta.main) {
  const [modo, ...resto] = process.argv.slice(2), opcion = (n) => { const i = resto.indexOf(n); return i >= 0 ? resto[i + 1] : null; };
  if (modo === "dia" && /^\d{4}-\d{2}-\d{2}$/.test(resto[0] ?? "") && opcion("--partes") && opcion("--salida")) {
    const partes = readdirSync(opcion("--partes")).filter((n) => /\.tar\.[a-z]{2}$/.test(n)).sort().map((n) => join(opcion("--partes"), n));
    const d = { fecha: resto[0], trazas: 0, tramos: 0, completos: 0, descartados: 0, rutas: {} }, t0 = Date.now();
    try {
      for await (const { datos } of archivosDelTar(partes, (n) => n.includes("/traces/") && n.includes("trace_full_"))) {
        let traza = null;
        try { traza = JSON.parse(datos[0] === 0x1f && datos[1] === 0x8b ? zlib.gunzipSync(datos) : datos); } catch { /* ilegible */ }
        sumarTraza(d, traza);
        if (d.trazas % 10000 === 0) console.log(`  ${d.trazas} trazas · ${d.tramos} tramos de vuelo en ${Object.keys(d.rutas).length} rutas · ${Math.round((Date.now() - t0) / 1000)} s`);
      }
    } catch (e) {
      // Un archivo a medio bajar sirve hasta donde llega: las trazas van repartidas por aeronave, y lo leído es una muestra.
      if (!resto.includes("--parcial") || !/se corta/.test(String(e?.message))) throw e;
      d.parcial = true; console.log(`  el archivo se corta: se usa lo leído (${d.trazas} trazas)`);
    }
    writeFileSync(opcion("--salida"), JSON.stringify(d));
    console.log(`${d.fecha}: ${d.trazas} trazas · ${d.tramos} tramos de vuelo (${d.completos} de pista a pista, ${d.descartados} descartados) en ${Object.keys(d.rutas).length} rutas → ${opcion("--salida")}`);
  } else if (modo === "modulo" && resto.length) {
    const dias = resto.map((f) => JSON.parse(readFileSync(f, "utf8"))), juntos = {};
    for (const d of dias) for (const [clave, ac] of Object.entries(d.rutas)) {
      const j = (juntos[clave] ??= acopioVacio());
      j.n += ac.n; j.duras.push(...ac.duras); j.vels.push(...(ac.vels ?? [])); ac.porTramo.forEach((xs, i) => j.porTramo[i].push(...xs));
    }
    // Un tramo del camino cuenta si pasaron por él al menos dos vuelos; una duración, si se midió en al menos dos.
    const rutas = {};
    for (const [clave, ac] of Object.entries(juntos)) {
      const firme = { ...ac, porTramo: ac.porTramo.map((xs) => (xs.length >= 2 ? xs : [])), duras: ac.duras.length >= 2 ? ac.duras : [], vels: ac.vels.length >= 2 ? ac.vels : [] }, p = perfilDe(firme);
      if (p.desvio.some((v) => v !== 0) || p.dura_min !== null || p.vel_kmh !== null) rutas[clave] = p;
    }
    const modelo = { fuente: "adsb.lol, archivo diario (ODbL 1.0)", dias: dias.map((d) => d.fecha).sort(), tramos: TRAMOS, vuelos: dias.reduce((n, d) => n + d.tramos, 0), rutas: Object.fromEntries(Object.entries(rutas).sort(([a], [b]) => a.localeCompare(b))) };
    const salida = new URL("../src/vuelos/caminos.ts", import.meta.url);
    writeFileSync(salida, `// Generado por scripts/rutas_reales.mjs con el archivo diario de adsb.lol (ODbL 1.0) de ${modelo.dias.join(", ")}. No se edita a mano.\nexport default JSON.parse(${JSON.stringify(JSON.stringify(modelo))}) as unknown;\n`);
    const conDura = Object.values(rutas).filter((p) => p.dura_min !== null).length, conVel = Object.values(rutas).filter((p) => p.vel_kmh !== null).length;
    console.log(`${modelo.dias.length} día(s), ${modelo.vuelos} tramos de vuelo → ${Object.keys(rutas).length} rutas con camino aprendido (${conDura} con duración de pista a pista, ${conVel} con velocidad de crucero) · ${Math.round(JSON.stringify(modelo).length / 1024)} KB`);
  } else { console.error("uso: rutas_reales.mjs dia AAAA-MM-DD --partes carpeta --salida archivo.json | rutas_reales.mjs modulo dia1.json …"); process.exit(2); }
}

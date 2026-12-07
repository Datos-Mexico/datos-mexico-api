// El cielo de un día sobre México, a partir del archivo público de adsb.lol.
//
// adsb.lol publica cada día, sin llave y bajo ODbL 1.0, todo lo que su red de receptores oyó en el mundo: un «release» por día
// en github.com/adsblol/globe_history_AAAA con una traza por aeronave (formato de readsb). Este guion baja el día, se queda
// con lo que pasó sobre México y deja tres archivos:
//   resumen.json     cuántas aeronaves hubo, cuántas a la vez en cada minuto, por entidad, por altura
//   corredores.png   los recorridos de todo el día en una imagen transparente, en la proyección del mapa
//   instante.json    las aeronaves del minuto con más tráfico, con su rumbo y su estela
//
// Qué no sale de aquí. Ninguna matrícula ni dirección ICAO. El indicativo de llamada solo si es de aerolínea (tres letras y
// número): el de una aeronave privada suele ser su matrícula. Las aeronaves que la fuente marca como militares o con petición
// de privacidad (PIA, LADD) no entran en nada; se cuentan.
//
// Qué se cuenta y qué se dibuja. Se cuenta lo que pasó sobre las 32 entidades, con los contornos del Marco Geoestadístico 2025
// del INEGI (src/focos/territorio.ts). Se dibuja eso y el mar que rodea al país; al norte el dibujo se corta en una frontera
// aproximada, que solo decide qué se pinta.
//
// Uso (Node 24; no instala nada):
//   node --experimental-transform-types --disable-warning=ExperimentalWarning --import ./pruebas/registro.mjs scripts/aeronaves_dia.mjs AAAA-MM-DD [--partes carpeta] [--salida carpeta]
// Sin --partes baja el archivo del día (unos 3 GB) a una carpeta temporal y comprueba su huella SHA-256 contra la que publica GitHub.
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import zlib from "node:zlib";

export const CAJA = { sur: 13.5, norte: 33.5, oeste: -119, este: -86 };
export const OMITIR = 1 | 4 | 8;                 // dbFlags de la fuente: 1 militar, 4 PIA, 8 LADD
export const ES_AEROLINEA = /^[A-Z]{3}\d/;       // indicativo de aerolínea: designador OACI de tres letras y número de vuelo
const COLA_MIN = 8;                              // minutos de estela de cada aeronave en el instante
const CORTE_TRAMO_S = 240;                       // dos puntos separados por más de cuatro minutos no se unen con una línea
const PASO_DIBUJO_S = 20;                        // un punto de dibujo cada 20 segundos de vuelo
// La frontera norte del dibujo, de oeste a este (longitud, latitud). Es aproximada: decide qué se pinta, no qué se cuenta.
const FRONTERA = [[-125, 32.53], [-117.12, 32.53], [-114.72, 32.72], [-111.07, 31.33], [-108.21, 31.33], [-108.2, 31.78], [-106.53, 31.78], [-104.37, 29.56], [-103.15, 28.97], [-102.39, 29.78], [-101.56, 29.81], [-100.93, 29.33], [-100.51, 28.71], [-99.51, 27.5], [-99.02, 26.4], [-98.3, 26.06], [-97.5, 25.88], [-97.15, 25.96], [-97.1, 26.0], [-80, 26.0]];
const limiteNorte = (lon) => { for (let i = 1; i < FRONTERA.length; i++) { const [x0, y0] = FRONTERA[i - 1], [x1, y1] = FRONTERA[i]; if (lon <= x1) return y0 + ((y1 - y0) * (lon - x0)) / (x1 - x0); } return 26; };
/** Fuera de México: ¿es el mar que lo rodea (se dibuja) o es otro país (no)? */
export const enElMar = (lon, lat) => lat <= limiteNorte(lon) && !(lon > -92.2 && lat < 17.8);
export const franja = (alt) => (alt < 10000 ? 0 : alt < 20000 ? 1 : alt < 30000 ? 2 : 3);
const limpio = (s) => String(s ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");

// ---------- El archivo: un tar partido en trozos, con una traza comprimida por aeronave ----------

/** Lee de varios archivos como si fueran uno, de a tantos bytes. */
class Lector {
  constructor(rutas) { this.it = (async function* () { for (const r of rutas) for await (const c of createReadStream(r, { highWaterMark: 4 << 20 })) yield c; })(); this.cola = []; this.n = 0; }
  async leer(n, descartar = false) {
    while (this.n < n) { const { value, done } = await this.it.next(); if (done) break; this.cola.push(value); this.n += value.length; }
    if (this.n < n) return null;
    const todo = this.cola.length === 1 ? this.cola[0] : Buffer.concat(this.cola), resto = todo.subarray(n);
    this.cola = resto.length ? [resto] : []; this.n = resto.length;
    return descartar ? true : todo.subarray(0, n);
  }
}
const octal = (b) => parseInt(b.toString("latin1").replace(/\0.*$/, "").trim() || "0", 8);
const cadena = (b) => b.toString("utf8").replace(/\0.*$/, "");

/** Recorre los archivos de un tar (ustar, con nombres largos de GNU o pax) y entrega los que `quiero(nombre)` acepte. */
export async function* archivosDelTar(rutas, quiero) {
  const l = new Lector(rutas); let largo = null;
  for (;;) {
    const cab = await l.leer(512);
    if (!cab || cab.every((x) => x === 0)) return;
    const tamano = octal(cab.subarray(124, 136)), tipo = String.fromCharCode(cab[156] || 48), relleno = (512 - (tamano % 512)) % 512;
    const prefijo = cadena(cab.subarray(345, 500)), nombre = largo ?? (prefijo ? `${prefijo}/` : "") + cadena(cab.subarray(0, 100));
    if (tipo === "L" || tipo === "x") {
      const datos = await l.leer(tamano); await l.leer(relleno, true);
      if (!datos) throw new Error("el archivo se corta a media cabecera");
      largo = tipo === "L" ? cadena(datos) : (/(?:^|\n)\d+ path=([^\n]*)\n/.exec(datos.toString("utf8"))?.[1] ?? null);
      continue;
    }
    largo = null;
    if ((tipo === "0" || tipo === "\0") && quiero(nombre)) {
      const datos = await l.leer(tamano);
      if (!datos) throw new Error(`el archivo se corta en ${nombre}`);
      await l.leer(relleno, true);
      yield { nombre, datos };
    } else if (!(await l.leer(tamano + relleno, true)) && tamano + relleno > 0) throw new Error(`el archivo se corta en ${nombre}`);
  }
}

// ---------- La imagen de los corredores ----------

const my = (lat) => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
/** Un lienzo en la proyección del mapa (Mercator) donde cada línea suma luz, con una capa por franja de altura. */
export function lienzo(ppg = 48, caja = CAJA) {
  const escala = (ppg * 180) / Math.PI, ancho = Math.round((caja.este - caja.oeste) * ppg), alto = Math.ceil((my(caja.norte) - my(caja.sur)) * escala);
  const capas = [0, 1, 2, 3].map(() => new Float32Array(ancho * alto));
  const X = (lon) => (lon - caja.oeste) * ppg, Y = (lat) => (my(caja.norte) - my(lat)) * escala;
  const suma = (b, x, y, v) => { if (x >= 0 && x < ancho && y >= 0 && y < alto) b[y * ancho + x] += v; };
  /** Línea con bordes suaves (Xiaolin Wu): cada pixel recibe la parte de la línea que le toca. */
  const linea = (f, lon0, lat0, lon1, lat1) => {
    const b = capas[f]; let x0 = X(lon0), y0 = Y(lat0), x1 = X(lon1), y1 = Y(lat1);
    const inclinada = Math.abs(y1 - y0) > Math.abs(x1 - x0);
    if (inclinada) { [x0, y0] = [y0, x0]; [x1, y1] = [y1, x1]; }
    if (x0 > x1) { [x0, x1] = [x1, x0]; [y0, y1] = [y1, y0]; }
    const dx = x1 - x0, g = dx === 0 ? 0 : (y1 - y0) / dx;
    let y = y0 + g * (Math.round(x0) - x0);
    for (let x = Math.round(x0); x <= Math.round(x1); x++, y += g) {
      const yi = Math.floor(y), p = y - yi;
      if (inclinada) { suma(b, yi, x, 1 - p); suma(b, yi + 1, x, p); } else { suma(b, x, yi, 1 - p); suma(b, x, yi + 1, p); }
    }
  };
  return { ancho, alto, capas, linea, ppg, esquinas: [[caja.oeste, caja.norte], [caja.este, caja.norte], [caja.este, caja.sur], [caja.oeste, caja.sur]] };
}

function desenfocar(src, ancho, alto, radio) {
  const tmp = new Float32Array(src.length), out = new Float32Array(src.length), n = 2 * radio + 1;
  for (let y = 0; y < alto; y++) { let s = 0; const f = y * ancho; for (let x = -radio; x <= radio; x++) s += src[f + Math.min(ancho - 1, Math.max(0, x))]; for (let x = 0; x < ancho; x++) { tmp[f + x] = s / n; s += src[f + Math.min(ancho - 1, x + radio + 1)] - src[f + Math.max(0, x - radio)]; } }
  for (let x = 0; x < ancho; x++) { let s = 0; for (let y = -radio; y <= radio; y++) s += tmp[Math.min(alto - 1, Math.max(0, y)) * ancho + x]; for (let y = 0; y < alto; y++) { out[y * ancho + x] = s / n; s += tmp[Math.min(alto - 1, y + radio + 1) * ancho + x] - tmp[Math.max(0, y - radio) * ancho + x]; } }
  return out;
}
// De baja a alta: dorado, menta, celeste, azul. Las bajas pesan más: son las que llegan a los aeropuertos.
const COLOR = [[255, 211, 138], [169, 240, 224], [127, 212, 255], [106, 168, 255]], PESO = [1.7, 1.25, 1.0, 0.8];

/** Convierte el lienzo en un PNG transparente: la luz acumulada se vuelve opacidad, y donde se cruzan muchas líneas tira a blanco. */
export function png({ ancho, alto, capas, ppg }) {
  const radio = Math.max(1, Math.round(ppg / 32)), halos = capas.map((c) => desenfocar(desenfocar(c, ancho, alto, radio), ancho, alto, radio));
  const px = Buffer.alloc(alto * (1 + ancho * 4)); let pintados = 0;
  for (let y = 0; y < alto; y++) {
    const fila = y * (1 + ancho * 4);
    for (let x = 0; x < ancho; x++) {
      const i = y * ancho + x; let I = 0, r = 0, g = 0, b = 0;
      for (let k = 0; k < 4; k++) { const v = (capas[k][i] + 0.9 * halos[k][i]) * PESO[k]; if (v > 0) { I += v; r += v * COLOR[k][0]; g += v * COLOR[k][1]; b += v * COLOR[k][2]; } }
      if (I <= 0.004) continue;
      const a = 1 - Math.exp(-I * 0.2), blanco = Math.min(0.75, Math.max(0, (a - 0.55) / 0.45) * 0.75), o = fila + 1 + x * 4;
      px[o] = Math.round((r / I) * (1 - blanco) + 255 * blanco); px[o + 1] = Math.round((g / I) * (1 - blanco) + 255 * blanco); px[o + 2] = Math.round((b / I) * (1 - blanco) + 255 * blanco); px[o + 3] = Math.round(255 * a); pintados++;
    }
  }
  const trozo = (tipo, datos) => { const cab = Buffer.alloc(8); cab.writeUInt32BE(datos.length, 0); cab.write(tipo, 4, "latin1"); const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(Buffer.concat([cab.subarray(4), datos])) >>> 0, 0); return Buffer.concat([cab, datos, crc]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(ancho, 0); ihdr.writeUInt32BE(alto, 4); ihdr[8] = 8; ihdr[9] = 6;
  return { bytes: Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), trozo("IHDR", ihdr), trozo("IDAT", zlib.deflateSync(px, { level: 9 })), trozo("IEND", Buffer.alloc(0))]), pintados };
}

// ---------- El día ----------

/** Empieza la cuenta de un día. `T` es el territorio (src/focos/territorio.ts). */
export function dia(fecha, T, ppg = 48) {
  const inicio = Date.parse(`${fecha}T00:00:00Z`) / 1000;
  if (!Number.isFinite(inicio)) throw new Error(`fecha inválida: ${fecha}`);
  return {
    fecha, inicio, T, lienzo: lienzo(ppg), porMinuto: new Int32Array(1440), entAeronaves: new Map(), entMinutos: new Map(),
    altura: { en_tierra: 0, bajo_10_mil_ft: 0, de_10_a_30_mil_ft: 0, sobre_30_mil_ft: 0, sin_altitud: 0 }, origen: {}, pistas: [],
    trazas: 0, ilegibles: 0, enLaCaja: 0, sobreMexico: 0, omitidas: 0, puntos: 0,
    indicativos: { de_aerolinea: 0, igual_a_la_matricula: 0, otro: 0, sin_indicativo: 0 },
  };
}

/** Suma una traza (el JSON de una aeronave, ya descomprimido) a la cuenta del día. */
export function sumarTraza(d, traza) {
  d.trazas++;
  const pts = traza?.trace;
  if (!traza || !Array.isArray(pts)) { d.ilegibles++; return; }
  const base = Number(traza.timestamp) || 0, { T } = d, { sur, norte, oeste, este } = CAJA;
  const matricula = limpio(traza.r), vuelos = new Set(); let categoria = null, esMatricula = false;
  // Primera pasada: ¿tocó la caja? Y de paso, sus indicativos, que no vienen en todos los puntos.
  let dentro = false;
  for (const p of pts) {
    const extra = p?.[8];
    if (extra && typeof extra === "object") { categoria ??= extra.category ?? null; const v = limpio(extra.flight); if (v) { vuelos.add(v); if (matricula && v === matricula) esMatricula = true; } }
    if (!dentro && typeof p?.[1] === "number" && p[1] >= sur && p[1] <= norte && p[2] >= oeste && p[2] <= este) dentro = true;
  }
  if (!dentro) return;
  d.enLaCaja++;
  if ((Number(traza.dbFlags) || 0) & OMITIR) { d.omitidas++; return; }
  const aerolinea = [...vuelos].find((v) => ES_AEROLINEA.test(v)) ?? null;
  const pista = { vuelo: aerolinea, tipo: typeof traza.t === "string" ? traza.t : null, minutos: new Map() };
  let minutoPrevio = -1, deMexico = false, zona = 0, tZona = -1e9, f = -1, tDibujo = -1e9, tUltimo = -1e9, lonPrev = 0, latPrev = 0, abierto = false;
  for (const p of pts) {
    const lat = p?.[1], lon = p?.[2];
    if (typeof lat !== "number" || typeof lon !== "number" || lat < sur || lat > norte || lon < oeste || lon > este) { abierto = false; continue; }
    const t = base + p[0], alt = p[3];
    d.puntos++;
    // En qué zona va (2 sobre México, 1 sobre el mar que lo rodea, 0 sobre otro país): se pregunta cada 15 segundos de vuelo.
    if (t - tZona >= 15) { zona = T.entidadDe(lon, lat) ? 2 : enElMar(lon, lat) ? 1 : 0; tZona = t; }
    const m = Math.floor((t - d.inicio) / 60);
    if (m !== minutoPrevio && m >= 0 && m < 1440) {
      minutoPrevio = m;
      // La cuenta de cada minuto no usa la zona recordada: pregunta por la entidad con el punto de ese minuto.
      const e = T.entidadDe(lon, lat);
      zona = e ? 2 : enElMar(lon, lat) ? 1 : 0; tZona = t;
      if (e) {
        deMexico = true; d.porMinuto[m]++;
        if (!d.entAeronaves.has(e.clave)) d.entAeronaves.set(e.clave, 0);
        pista.entidades ??= new Set(); if (!pista.entidades.has(e.clave)) { pista.entidades.add(e.clave); d.entAeronaves.set(e.clave, d.entAeronaves.get(e.clave) + 1); }
        d.entMinutos.set(e.clave, (d.entMinutos.get(e.clave) ?? 0) + 1);
        d.altura[alt === "ground" ? "en_tierra" : typeof alt !== "number" ? "sin_altitud" : alt < 10000 ? "bajo_10_mil_ft" : alt < 30000 ? "de_10_a_30_mil_ft" : "sobre_30_mil_ft"]++;
        const o = typeof p[9] === "string" ? p[9] : "sin dato"; d.origen[o] = (d.origen[o] ?? 0) + 1;
      }
      if (zona > 0 && alt !== "ground" && typeof alt === "number") pista.minutos.set(m, [+lon.toFixed(4), +lat.toFixed(4), alt, typeof p[5] === "number" ? Math.round(p[5]) : null, e ? 1 : 0]);
    }
    // El dibujo: solo en vuelo, sobre México o su mar, y sin unir puntos separados por más de cuatro minutos.
    if (zona === 0 || alt === "ground" || typeof alt !== "number") { abierto = false; continue; }
    const fa = franja(alt);
    if (!abierto || t - tUltimo > CORTE_TRAMO_S) { abierto = true; f = fa; lonPrev = lon; latPrev = lat; tDibujo = t; }
    else if (fa !== f || t - tDibujo >= PASO_DIBUJO_S) { d.lienzo.linea(f, lonPrev, latPrev, lon, lat); f = fa; lonPrev = lon; latPrev = lat; tDibujo = t; }
    tUltimo = t;
  }
  if (!deMexico && pista.minutos.size === 0) return;
  if (deMexico) {
    d.sobreMexico++;
    if (esMatricula) d.indicativos.igual_a_la_matricula++; else if (aerolinea) d.indicativos.de_aerolinea++; else if (vuelos.size === 0) d.indicativos.sin_indicativo++; else d.indicativos.otro++;
  }
  delete pista.entidades;
  d.pistas.push(pista);
}

const mediana = (xs) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); return s[s.length >> 1]; };

/** Cierra el día: devuelve el resumen, el PNG de los corredores y el instante de más tráfico. */
export function cerrar(d, procedencia = {}) {
  const pm = [...d.porMinuto], maximo = Math.max(...pm), minutoMax = pm.indexOf(maximo);
  const nombre = new Map(d.T.entidades.map((e) => [e.clave, e.nombre]));
  const imagen = png(d.lienzo);
  const iso = (m) => new Date((d.inicio + m * 60) * 1000).toISOString();
  const aeronaves = [];
  for (const p of d.pistas) {
    const ahora = p.minutos.get(minutoMax);
    if (!ahora) continue;
    const estela = [];
    for (let m = minutoMax - COLA_MIN; m <= minutoMax; m++) { const q = p.minutos.get(m); if (q) estela.push([q[0], q[1]]); }
    aeronaves.push({ lon: ahora[0], lat: ahora[1], alt_ft: ahora[2], rumbo: ahora[3], sobre_mexico: ahora[4] === 1, vuelo: p.vuelo, tipo: p.tipo, estela });
  }
  const resumen = {
    fecha: d.fecha, desde: iso(0), hasta: iso(1440),
    procedencia: {
      fuente: "adsb.lol, red de receptores ADS-B de voluntarios: archivo diario", fuente_url: "https://www.adsb.lol/docs/open-data/historical/",
      licencia: "Open Database License (ODbL) 1.0", atribucion: "Contiene información de adsb.lol, disponible bajo la Open Database License (ODbL) 1.0", ...procedencia,
    },
    aviso: "Es lo que algún receptor de la red alcanzó a oír, no el tráfico completo: donde no hay receptores no hay aeronaves. Se cuentan las aeronaves sobre las 32 entidades (Marco Geoestadístico 2025 del INEGI). No se publican matrículas ni direcciones ICAO; el indicativo, solo si es de aerolínea. Las aeronaves que la fuente marca como militares o con petición de privacidad no entran y se cuentan en `omitidas`.",
    aeronaves: { trazas_en_el_archivo: d.trazas, en_la_caja: d.enLaCaja, sobre_mexico: d.sobreMexico, omitidas: d.omitidas, ilegibles: d.ilegibles },
    a_la_vez: { mediana: mediana(pm), maximo, minuto_del_maximo: iso(minutoMax) },
    por_minuto: pm,
    por_hora: Array.from({ length: 24 }, (_, h) => { const xs = pm.slice(h * 60, h * 60 + 60); return { hora_utc: h, mediana: mediana(xs), maximo: Math.max(...xs) }; }),
    por_entidad: [...d.entAeronaves.entries()].map(([clave, n]) => ({ entidad: clave, nombre: nombre.get(clave) ?? clave, aeronaves: n, minutos: d.entMinutos.get(clave) ?? 0 })).sort((a, b) => b.minutos - a.minutos),
    entidades_sin_ninguna: d.T.entidades.filter((e) => !d.entAeronaves.has(e.clave)).map((e) => ({ entidad: e.clave, nombre: e.nombre })),
    minutos_por_altura: d.altura, minutos_por_origen: d.origen, indicativos: d.indicativos,
    corredores: { archivo: "corredores.png", ancho: d.lienzo.ancho, alto: d.lienzo.alto, esquinas: d.lienzo.esquinas, bytes: imagen.bytes.length, franjas_ft: ["menos de 10,000", "10,000 a 20,000", "20,000 a 30,000", "30,000 o más"] },
    instante: { archivo: "instante.json", minuto: iso(minutoMax), aeronaves: aeronaves.length, sobre_mexico: aeronaves.filter((a) => a.sobre_mexico).length },
  };
  return { resumen, corredores: imagen.bytes, instante: { fecha: d.fecha, minuto: iso(minutoMax), estela_min: COLA_MIN, aeronaves } };
}

/** Procesa las partes de un día ya bajadas. */
export async function procesar(fecha, partes, T, { ppg = 48, procedencia = {}, avance = () => {} } = {}) {
  const d = dia(fecha, T, ppg);
  for await (const { nombre, datos } of archivosDelTar(partes, (n) => n.includes("/traces/") && n.includes("trace_full_"))) {
    let traza = null;
    try { traza = JSON.parse(datos[0] === 0x1f && datos[1] === 0x8b ? zlib.gunzipSync(datos) : datos); } catch { /* cuenta como ilegible */ }
    sumarTraza(d, traza);
    if (d.trazas % 5000 === 0) avance(d, nombre);
  }
  if (d.trazas === 0) throw new Error("el archivo no trae ninguna traza");
  return cerrar(d, procedencia);
}

// ---------- Bajar el día ----------

/** Busca el «release» del día en GitHub: el de producción y, si falta, el de respaldo que la propia fuente recomienda. */
export async function buscarRelease(fecha, fetchImpl = fetch) {
  const [a, m, dd] = fecha.split("-");
  for (const instancia of ["prod-0", "staging-0"]) {
    const etiqueta = `v${a}.${m}.${dd}-planes-readsb-${instancia}`;
    const r = await fetchImpl(`https://api.github.com/repos/adsblol/globe_history_${a}/releases/tags/${etiqueta}`, { headers: { accept: "application/vnd.github+json", "user-agent": "observatorio datosmexico.org (aeronaves; archivo diario)" } });
    if (r.status === 404) continue;
    if (!r.ok) throw new Error(`GitHub respondió ${r.status} al buscar ${etiqueta}`);
    const rel = await r.json(), partes = (rel.assets ?? []).filter((x) => /\.tar\.[a-z]{2}$/.test(x.name)).sort((x, y) => x.name.localeCompare(y.name));
    if (partes.length) return { etiqueta, publicado_en: rel.published_at, partes: partes.map((x) => ({ nombre: x.name, bytes: x.size, sha256: String(x.digest ?? "").replace(/^sha256:/, "") || null, url: x.browser_download_url })) };
  }
  throw new Error(`adsb.lol todavía no publica el archivo del ${fecha}`);
}

async function bajar(release, carpeta) {
  mkdirSync(carpeta, { recursive: true });
  const rutas = [];
  for (const p of release.partes) {
    const ruta = join(carpeta, p.nombre), r = await fetch(p.url, { headers: { "user-agent": "observatorio datosmexico.org (aeronaves; archivo diario)" } });
    if (!r.ok || !r.body) throw new Error(`GitHub respondió ${r.status} al bajar ${p.nombre}`);
    const huella = createHash("sha256");
    await pipeline(Readable.fromWeb(r.body), async function* (trozos) { for await (const c of trozos) { huella.update(c); yield c; } }, createWriteStream(ruta));
    const hex = huella.digest("hex");
    if (p.sha256 && hex !== p.sha256) throw new Error(`la huella de ${p.nombre} no coincide con la que publica GitHub`);
    console.log(`  ${p.nombre}: ${(p.bytes / 1e9).toFixed(2)} GB, huella ${p.sha256 ? "comprobada" : "sin publicar"}`);
    rutas.push(ruta);
  }
  return rutas;
}

if (import.meta.main) {
  const [fecha, ...resto] = process.argv.slice(2), opcion = (n) => { const i = resto.indexOf(n); return i >= 0 ? resto[i + 1] : null; };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha ?? "")) { console.error("uso: aeronaves_dia.mjs AAAA-MM-DD [--partes carpeta] [--salida carpeta]"); process.exit(2); }
  const { territorio } = await import("../src/focos/territorio.ts");
  const t0 = Date.now(), salida = opcion("--salida") ?? join("salida", "aeronaves", fecha);
  let partes, procedencia = {};
  if (opcion("--partes")) partes = readdirSync(opcion("--partes")).filter((n) => /\.tar\.[a-z]{2}$/.test(n)).sort().map((n) => join(opcion("--partes"), n));
  else {
    const release = await buscarRelease(fecha);
    console.log(`${release.etiqueta}, publicado ${release.publicado_en}`);
    partes = await bajar(release, join(tmpdir(), `aeronaves-${fecha}`));
    procedencia = { archivo: release.etiqueta, archivo_publicado_en: release.publicado_en, archivo_sha256: Object.fromEntries(release.partes.map((p) => [p.nombre, p.sha256])) };
  }
  if (!partes.length) { console.error("no hay partes .tar.aa, .tar.ab… que leer"); process.exit(2); }
  const { resumen, corredores, instante } = await procesar(fecha, partes, await territorio(), { procedencia, avance: (d) => console.log(`  ${d.trazas} trazas · ${d.sobreMexico} sobre México · ${Math.round((Date.now() - t0) / 1000)} s`) });
  mkdirSync(salida, { recursive: true });
  writeFileSync(join(salida, "resumen.json"), JSON.stringify(resumen));
  writeFileSync(join(salida, "corredores.png"), corredores);
  writeFileSync(join(salida, "instante.json"), JSON.stringify(instante));
  const r = resumen;
  console.log(`${fecha}: ${r.aeronaves.trazas_en_el_archivo} trazas · ${r.aeronaves.en_la_caja} en la caja · ${r.aeronaves.sobre_mexico} sobre México · ${r.aeronaves.omitidas} omitidas`);
  console.log(`a la vez: mediana ${r.a_la_vez.mediana}, máximo ${r.a_la_vez.maximo} a las ${r.a_la_vez.minuto_del_maximo} · entidades sin ninguna: ${r.entidades_sin_ninguna.map((e) => e.nombre).join(", ") || "ninguna"}`);
  console.log(`indicativos: ${JSON.stringify(r.indicativos)}`);
  console.log(`corredores.png ${r.corredores.ancho} × ${r.corredores.alto}, ${Math.round(r.corredores.bytes / 1024)} KB · instante: ${r.instante.aeronaves} aeronaves (${r.instante.sobre_mexico} sobre México) · resumen ${Math.round(JSON.stringify(resumen).length / 1024)} KB · ${Math.round((Date.now() - t0) / 1000)} s`);
  console.log(`archivos en ${salida}`);
}

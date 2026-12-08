// Barcos en el mar frente a Veracruz, vistos por el radar del satélite Sentinel-1 (Copernicus).
//
// El puerto dice qué buques tiene atracados, pero no dónde están los que esperan mar adentro. El radar sí los ve: un barco es
// un objeto de metal sobre el agua y devuelve mucha más señal que el mar que lo rodea, de día o de noche y con nubes. Sentinel-1
// pasa sobre Veracruz cada tres días (dos órbitas, cada una cada seis) y sus imágenes son públicas. Este guion toma la pasada
// más reciente, encuentra los barcos y deja dos archivos:
//   resumen.json   dónde está cada barco, a cuántos km del puerto y cuánto mide, y con qué pasadas se comparó
//   radar.webp     la imagen del radar en la proyección del mapa: el mar en azul, la tierra en gris
//
// Cómo decide qué es un barco. 1) Lee la banda VH (la que mejor separa metal de agua) a 80 m por pixel. 2) Separa el mar: lo
// oscuro que está unido al mar abierto, apartado 1.3 km de la costa. 3) Marca todo punto mucho más brillante que el mar que lo
// rodea (más de seis desviaciones sobre la media en una ventana de 3.3 km) y al menos cuatro veces más brillante: lo que
// sobresale menos suele ser un arrecife donde rompe la ola. 4) Descarta lo que está en el mismo lugar en las tres últimas
// pasadas de la misma órbita: un barco se mueve; un islote, un arrecife o una plataforma, no. 5) Mide cada barco en la imagen
// completa (10 m por pixel).
//
// Qué no dice. Ni qué barco es ni qué lleva: el radar ve un objeto, no un nombre. Un barco chico (menos de unos 50 m) puede no
// verse. El largo es una estimación a partir de la mancha y puede fallar por decenas de metros. Puede haber ecos falsos.
//
// De dónde lee. Las imágenes (producto GRD) las sirve sin llave el Planetary Computer de Microsoft, con un permiso de lectura
// anónimo que se pide en cada corrida. Son datos de Copernicus: gratuitos, completos y abiertos; hay que dar crédito.
// El servicio limita cuántos permisos da a cada dirección y las máquinas de GitHub comparten las suyas: si pide esperar, se
// espera; si no hay permiso, la corrida termina diciendo qué contestó y la siguiente lo vuelve a intentar.
//
// Uso (Node 24; no instala nada):
//   node scripts/barcos_radar.mjs [--salida carpeta] [--indice indice.json] [--hasta AAAA-MM-DDTHH:MM:SSZ]
// Con --indice no hace nada si la pasada más reciente ya está publicada. Para la imagen usa `cwebp` o, si no está, `ffmpeg`.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import https from "node:https";
import { join } from "node:path";
import zlib from "node:zlib";

export const PUERTO = [-96.1208, 19.2024];                 // la boca de la bahía vieja de Veracruz
export const ZONA = [-96.15, 19.15, -95.85, 19.4];         // una pasada sirve si cubre el puerto y su fondeadero
export const MAPA = { oeste: -97.15, este: -94.72, sur: 18.28, norte: 20.47 };   // lo que cubre la imagen que se publica
export const METODO = { nivel: 3, bloque: 8, umbral_mar: 62, costa_bloques: 2, ventana: 20, guarda: 3, k_sigma: 6, k_veces: 2.2, contraste: 4, fijo_km: 0.25 };
const STAC = "https://planetarycomputer.microsoft.com/api/stac/v1/search", PERMISO = "https://planetarycomputer.microsoft.com/api/sas/v1/token/sentinel-1-grd";
const UA = "observatorio datosmexico.org (barcos; radar Sentinel-1)";
const rad = (g) => (g * Math.PI) / 180;
export const km = (a, b) => Math.hypot((b[0] - a[0]) * 111.32 * Math.cos(rad((a[1] + b[1]) / 2)), (b[1] - a[1]) * 110.574);
/** El identificador de una pasada: el instante en que empieza, como lo escribe el nombre del producto. */
export const pasadaDe = (id) => /_(\d{8}T\d{6})_/.exec(id)?.[1] ?? null;

// ---------------------------------------------------------------------------------------------------------------------------
// Un lector mínimo de GeoTIFF en la nube: pide solo los pedazos que hacen falta. Entiende TIFF clásico y BigTIFF, mosaicos sin
// comprimir, con Deflate o con Zstandard, el predictor horizontal y los puntos de control con que el producto dice dónde cae
// cada pixel.

/** El permiso de lectura del almacén. Sin él el almacén rechaza todo (409) y no dice por qué: por eso se comprueba aquí.
 *  Si el servicio pide esperar (429) o falla por su lado (5xx), se espera lo que pida, o cada vez más, y se vuelve a pedir,
 *  como hace su cliente oficial; si pide más de dos minutos o lo niega, no se insiste. El error dice qué contestó. */
export async function pedirPermiso({ intentos = 8, espera = (ms) => new Promise((ok) => setTimeout(ok, ms)), avance = () => {}, pedir = (url, init) => fetch(url, init) } = {}) {
  let dicho = "sin respuesta";
  for (let i = 0; i < intentos; i++) {
    let pausa = 2000 * 2 ** i;
    try {
      const r = await pedir(PERMISO, { headers: { "user-agent": UA, accept: "application/json" } }), texto = await r.text();
      let cuerpo = null; try { cuerpo = JSON.parse(texto); } catch { /* no es JSON */ }
      if (r.ok && typeof cuerpo?.token === "string" && /(^|&)sig=/.test(cuerpo.token)) return cuerpo.token;
      // Lo que contestó, sin copiar nunca un permiso.
      dicho = r.ok ? `HTTP ${r.status} sin permiso${cuerpo && typeof cuerpo === "object" ? `: trae ${Object.keys(cuerpo).join(", ") || "nada"}` : ""}` : `HTTP ${r.status}: ${texto.replace(/\s+/g, " ").trim().slice(0, 200)}`;
      if (r.status !== 429 && r.status < 500) break;
      const pide = Number(r.headers.get("retry-after"));
      if (pide > 120) { dicho += ` (pide esperar ${pide} s)`; break; }
      if (pide > 0) pausa = pide * 1000;
    } catch (e) { dicho = String(e?.cause?.code ?? e?.message ?? e).slice(0, 200); }
    if (i < intentos - 1) { avance(`el permiso de lectura no llegó (${dicho}); se vuelve a pedir en ${Math.round(Math.min(pausa, 60_000) / 1000)} s`); await espera(Math.min(pausa, 60_000)); }
  }
  throw new Error(`el servicio no dio permiso para leer las imágenes del radar (${dicho})`);
}

/** Un pedazo de un archivo remoto. Si el nombre del almacén no resuelve (pasa en redes sin IPv4), `ALMACEN_IP` da su dirección
 *  a mano: la conexión sigue cifrada y comprobada contra el nombre de siempre. */
export async function pedazo(url, desde, largo) {
  const cabeceras = { range: `bytes=${desde}-${desde + largo - 1}`, "user-agent": UA };
  for (let intento = 0; ; intento++) {
    try { const r = await fetch(url, { headers: cabeceras }); if (r.status !== 206 && r.status !== 200) throw new Error(`el archivo respondió ${r.status}${r.headers.get("x-ms-error-code") ? ` (${r.headers.get("x-ms-error-code")})` : ""}`); return Buffer.from(await r.arrayBuffer()); }
    catch (e) {
      if (process.env.ALMACEN_IP && /fetch failed/.test(String(e))) return porDireccion(url, cabeceras, process.env.ALMACEN_IP);
      if (intento >= 2) throw e; await new Promise((ok) => setTimeout(ok, 1500 * (intento + 1)));
    }
  }
}
function porDireccion(url, cabeceras, ip) {
  return new Promise((ok, mal) => {
    const u = new URL(url), r = https.request({ host: u.hostname, servername: u.hostname, path: u.pathname + u.search, headers: cabeceras, lookup: (_n, o, cb) => setImmediate(() => (o?.all ? cb(null, [{ address: ip, family: 4 }]) : cb(null, ip, 4))) }, (res) => {
      const partes = []; res.on("data", (d) => partes.push(d)); res.on("end", () => (res.statusCode === 206 || res.statusCode === 200 ? ok(Buffer.concat(partes)) : mal(new Error(`el archivo respondió ${res.statusCode}`))));
    });
    r.on("error", mal); r.setTimeout(60_000, () => r.destroy(new Error("sin respuesta en 60 s"))); r.end();
  });
}

const TAM = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 16: 8, 17: 8, 18: 8 };
/** Abre un TIFF: sus tamaños (el completo y los reducidos), dónde está cada mosaico y sus puntos de control. `leer(desde, largo)`
 *  entrega bytes del archivo; por omisión los pide a `url`. */
export async function abrir(url, leer = (desde, largo) => pedazo(url, desde, largo)) {
  const cabeza = await leer(0, 262_144);
  if (cabeza.toString("latin1", 0, 2) !== "II") throw new Error("solo se lee TIFF de orden II");
  const grande = cabeza.readUInt16LE(2) === 43;
  const lee = async (desde, largo) => (desde + largo <= cabeza.length ? cabeza.subarray(desde, desde + largo) : leer(desde, largo));
  const valor = (b, tipo, i) => (tipo === 3 ? b.readUInt16LE(i * 2) : tipo === 4 ? b.readUInt32LE(i * 4) : tipo === 16 ? Number(b.readBigUInt64LE(i * 8)) : tipo === 12 ? b.readDoubleLE(i * 8) : tipo === 1 || tipo === 2 ? b[i] : NaN);
  let sig = grande ? Number(cabeza.readBigUInt64LE(8)) : cabeza.readUInt32LE(4);
  const niveles = [];
  while (sig) {
    const n = grande ? Number((await lee(sig, 8)).readBigUInt64LE(0)) : (await lee(sig, 2)).readUInt16LE(0);
    const tam = grande ? 20 : 12, dir = await lee(sig + (grande ? 8 : 2), n * tam + (grande ? 8 : 4)), t = {};
    for (let k = 0; k < n; k++) {
      const e = dir.subarray(k * tam, (k + 1) * tam), etiqueta = e.readUInt16LE(0), tipo = e.readUInt16LE(2), cuenta = grande ? Number(e.readBigUInt64LE(4)) : e.readUInt32LE(4), bytes = cuenta * (TAM[tipo] ?? 1), campo = e.subarray(grande ? 12 : 8);
      if (![256, 257, 258, 259, 317, 322, 323, 324, 325, 33922].includes(etiqueta)) continue;
      const b = bytes <= (grande ? 8 : 4) ? campo : await lee(grande ? Number(campo.readBigUInt64LE(0)) : campo.readUInt32LE(0), bytes);
      t[etiqueta] = Array.from({ length: cuenta }, (_, i) => valor(b, tipo, i));
    }
    if (!t[322] || !t[324]) throw new Error("el TIFF no viene en mosaicos");
    niveles.push({ ancho: t[256][0], alto: t[257][0], bits: t[258]?.[0], compresion: t[259]?.[0] ?? 1, predictor: t[317]?.[0] ?? 1, mosaicoAncho: t[322][0], mosaicoAlto: t[323][0], desde: t[324], largos: t[325], gcp: t[33922] ?? null });
    sig = grande ? Number(dir.readBigUInt64LE(n * tam)) : dir.readUInt32LE(n * tam);
  }
  if (niveles[0].bits !== 16) throw new Error(`se esperaban 16 bits por pixel y hay ${niveles[0].bits}`);
  const g = niveles[0].gcp;
  return { url, leer, niveles: niveles.map(({ gcp, ...n }) => n), gcp: g ? Array.from({ length: g.length / 6 }, (_, i) => ({ col: g[i * 6], fila: g[i * 6 + 1], lon: g[i * 6 + 3], lat: g[i * 6 + 4] })) : null };
}
/** Un mosaico ya descomprimido: Uint16Array de mosaicoAncho × mosaicoAlto, o `null` si el archivo no lo trae. */
export async function mosaico(tiff, nivel, i) {
  const nv = tiff.niveles[nivel]; if (!nv.largos[i]) return null;
  let b = await tiff.leer(nv.desde[i], nv.largos[i]);
  if (nv.compresion === 8 || nv.compresion === 32946) b = zlib.inflateSync(b); else if (nv.compresion === 50000) b = zlib.zstdDecompressSync(b); else if (nv.compresion !== 1) throw new Error(`compresión ${nv.compresion} sin lector`);
  const px = new Uint16Array(b.buffer.slice(b.byteOffset, b.byteOffset + (b.length & ~1))), w = nv.mosaicoAncho;
  if (nv.predictor === 2) for (let f = 0; f < px.length / w; f++) for (let c = 1; c < w; c++) px[f * w + c] = (px[f * w + c] + px[f * w + c - 1]) & 0xffff;
  return px;
}
/** Un nivel entero, armado mosaico por mosaico (seis a la vez). */
export async function nivelCompleto(tiff, nivel) {
  const nv = tiff.niveles[nivel], tw = nv.mosaicoAncho, th = nv.mosaicoAlto, nx = Math.ceil(nv.ancho / tw), ny = Math.ceil(nv.alto / th), px = new Uint16Array(nv.ancho * nv.alto);
  const pendientes = Array.from({ length: nx * ny }, (_, i) => i);
  await Promise.all(Array.from({ length: 6 }, async () => { for (let i; (i = pendientes.shift()) !== undefined; ) { const m = await mosaico(tiff, nivel, i); if (!m) continue; const x0 = (i % nx) * tw, y0 = Math.floor(i / nx) * th, w = Math.min(tw, nv.ancho - x0), h = Math.min(th, nv.alto - y0); for (let f = 0; f < h; f++) px.set(m.subarray(f * tw, f * tw + w), (y0 + f) * nv.ancho + x0); } }));
  return { ancho: nv.ancho, alto: nv.alto, px };
}
/** Un PNG de 8 bits (gris, RGB o RGBA). */
export function png(ancho, alto, datos, canales = 1) {
  const fila = ancho * canales, crudo = Buffer.alloc((fila + 1) * alto); for (let y = 0; y < alto; y++) Buffer.from(datos.buffer, datos.byteOffset + y * fila, fila).copy(crudo, y * (fila + 1) + 1);
  const trozo = (tipo, d) => { const b = Buffer.alloc(12 + d.length); b.writeUInt32BE(d.length, 0); b.write(tipo, 4, "latin1"); d.copy(b, 8); b.writeUInt32BE(zlib.crc32(b.subarray(4, 8 + d.length)) >>> 0, 8 + d.length); return b; };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(ancho, 0); ihdr.writeUInt32BE(alto, 4); ihdr[8] = 8; ihdr[9] = canales === 4 ? 6 : canales === 3 ? 2 : 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), trozo("IHDR", ihdr), trozo("IDAT", zlib.deflateSync(crudo, { level: 6 })), trozo("IEND", Buffer.alloc(0))]);
}

// ---------------------------------------------------------------------------------------------------------------------------
// Dónde cae cada pixel. Los puntos de control del producto forman una rejilla; entre ellos se interpola.
export function geografia(gcp, ancho, alto) {
  const cols = [...new Set(gcp.map((g) => g.col))].sort((a, b) => a - b), filas = [...new Set(gcp.map((g) => g.fila))].sort((a, b) => a - b), en = new Map(gcp.map((g) => [`${g.col}|${g.fila}`, g]));
  if (cols.length < 2 || filas.length < 2 || en.size !== cols.length * filas.length) throw new Error("los puntos de control no forman una rejilla");
  const celda = (lista, v) => { let i = lista.findIndex((x) => x > v) - 1; if (i < 0) i = v < lista[0] ? 0 : lista.length - 2; return Math.min(i, lista.length - 2); };
  const aLonLat = (c, f) => {
    const i = celda(cols, c), j = celda(filas, f), u = (c - cols[i]) / (cols[i + 1] - cols[i]), v = (f - filas[j]) / (filas[j + 1] - filas[j]);
    const a = en.get(`${cols[i]}|${filas[j]}`), b = en.get(`${cols[i + 1]}|${filas[j]}`), d = en.get(`${cols[i]}|${filas[j + 1]}`), e = en.get(`${cols[i + 1]}|${filas[j + 1]}`);
    const mezcla = (k) => a[k] * (1 - u) * (1 - v) + b[k] * u * (1 - v) + d[k] * (1 - u) * v + e[k] * u * v;
    return [mezcla("lon"), mezcla("lat")];
  };
  /** De coordenadas a pixel: se corrige paso a paso con el modelo de ida. */
  const aPixel = (lon, lat) => {
    let c = ancho / 2, f = alto / 2;
    for (let k = 0; k < 14; k++) {
      const [x0, y0] = aLonLat(c, f), [x1, y1] = aLonLat(c + 50, f), [x2, y2] = aLonLat(c, f + 50);
      const a11 = (x1 - x0) / 50, a12 = (x2 - x0) / 50, a21 = (y1 - y0) / 50, a22 = (y2 - y0) / 50, det = a11 * a22 - a12 * a21, ex = lon - x0, ey = lat - y0;
      const dc = (a22 * ex - a12 * ey) / det, df = (-a21 * ex + a11 * ey) / det; c += dc; f += df; if (Math.abs(dc) + Math.abs(df) < 0.01) break;
    }
    return [c, f];
  };
  return { aLonLat, aPixel };
}

// ---------------------------------------------------------------------------------------------------------------------------
// El mar y los puntos brillantes. `px` es la banda VH a 80 m por pixel (0 donde el radar no vio).
export function detectar(px, W, H, M = METODO) {
  // El mar: bloques oscuros unidos al mar abierto. Los lagos y las lagunas quedan fuera.
  const B = M.bloque, bw = Math.ceil(W / B), bh = Math.ceil(H / B), media = new Float32Array(bw * bh), vacio = new Uint8Array(bw * bh);
  for (let by = 0; by < bh; by++) for (let bx = 0; bx < bw; bx++) { let s = 0, n = 0, ceros = 0; for (let y = by * B; y < Math.min(H, by * B + B); y++) for (let x = bx * B; x < Math.min(W, bx * B + B); x++) { const v = px[y * W + x]; if (v === 0) ceros++; else { s += v; n++; } } media[by * bw + bx] = n ? s / n : 0; vacio[by * bw + bx] = ceros > n ? 1 : 0; }
  const vecinos = [[1, 0], [-1, 0], [0, 1], [0, -1]], oscuro = (i) => !vacio[i] && media[i] < M.umbral_mar, marca = new Int32Array(bw * bh).fill(-1), tamanos = [];
  for (let i = 0; i < bw * bh; i++) { if (marca[i] !== -1 || !oscuro(i)) continue; const pila = [i]; marca[i] = tamanos.length; let n = 0; while (pila.length) { const j = pila.pop(); n++; const x = j % bw, y = (j / bw) | 0; for (const [dx, dy] of vecinos) { const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= bw || yy >= bh) continue; const k = yy * bw + xx; if (marca[k] === -1 && oscuro(k)) { marca[k] = tamanos.length; pila.push(k); } } } tamanos.push(n); }
  const abierto = tamanos.length ? tamanos.indexOf(Math.max(...tamanos)) : -2, mar = new Uint8Array(bw * bh); for (let i = 0; i < bw * bh; i++) mar[i] = marca[i] === abierto ? 1 : 0;
  // Un grupo chico de bloques brillantes rodeado de mar (un barco grande, un islote) no es costa: cuenta como mar.
  const visto = new Uint8Array(bw * bh);
  for (let i = 0; i < bw * bh; i++) { if (visto[i] || mar[i] || vacio[i]) continue; const grupo = [], pila = [i]; visto[i] = 1; let orilla = false; while (pila.length) { const j = pila.pop(); grupo.push(j); const x = j % bw, y = (j / bw) | 0; if (x === 0 || y === 0 || x === bw - 1 || y === bh - 1) orilla = true; for (const [dx, dy] of vecinos) { const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= bw || yy >= bh) continue; const k = yy * bw + xx; if (vacio[k]) orilla = true; else if (!visto[k] && !mar[k]) { visto[k] = 1; pila.push(k); } } } if (!orilla && grupo.length <= 6) for (const j of grupo) mar[j] = 1; }
  // La costa se aparta: ahí rompen las olas y brillan los muelles.
  const C = M.costa_bloques, lejos = new Uint8Array(bw * bh);
  for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) { let ok = mar[y * bw + x]; for (let dy = -C; ok && dy <= C; dy++) for (let dx = -C; ok && dx <= C; dx++) { const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= bw || yy >= bh || !mar[yy * bw + xx]) ok = 0; } lejos[y * bw + x] = ok; }
  const esMar = (x, y) => lejos[((y / B) | 0) * bw + ((x / B) | 0)] === 1, esBloqueMar = (x, y) => mar[((y / B) | 0) * bw + ((x / B) | 0)] === 1;

  // Un pixel mucho más brillante que el mar que lo rodea, sin contar su propio centro. Sumas acumuladas para no recorrer la
  // ventana en cada pixel.
  const S = new Float64Array((W + 1) * (H + 1)), S2 = new Float64Array((W + 1) * (H + 1)), N = new Int32Array((W + 1) * (H + 1));
  for (let y = 0; y < H; y++) { let s = 0, s2 = 0, n = 0; for (let x = 0; x < W; x++) { const v = px[y * W + x]; if (v > 0 && esMar(x, y)) { s += v; s2 += v * v; n++; } const i = (y + 1) * (W + 1) + x + 1, a = y * (W + 1) + x + 1; S[i] = S[a] + s; S2[i] = S2[a] + s2; N[i] = N[a] + n; } }
  const caja = (A, x0, y0, x1, y1) => A[(y1 + 1) * (W + 1) + x1 + 1] - A[y0 * (W + 1) + x1 + 1] - A[(y1 + 1) * (W + 1) + x0] + A[y0 * (W + 1) + x0];
  const R = M.ventana, G = M.guarda, brillante = new Uint8Array(W * H), fondo = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const v = px[y * W + x]; if (v === 0 || !esMar(x, y)) continue;
    const x0 = Math.max(0, x - R), x1 = Math.min(W - 1, x + R), y0 = Math.max(0, y - R), y1 = Math.min(H - 1, y + R), gx0 = Math.max(0, x - G), gx1 = Math.min(W - 1, x + G), gy0 = Math.max(0, y - G), gy1 = Math.min(H - 1, y + G);
    const n = caja(N, x0, y0, x1, y1) - caja(N, gx0, gy0, gx1, gy1); if (n < 200) continue;
    const s = caja(S, x0, y0, x1, y1) - caja(S, gx0, gy0, gx1, gy1), s2 = caja(S2, x0, y0, x1, y1) - caja(S2, gx0, gy0, gx1, gy1), mu = s / n, sigma = Math.sqrt(Math.max(1e-6, s2 / n - mu * mu));
    fondo[y * W + x] = mu; if (v > mu + M.k_sigma * sigma && v > M.k_veces * mu) brillante[y * W + x] = 1;
  }
  // Los pixeles brillantes vecinos son una sola detección.
  const usado = new Uint8Array(W * H), det = [];
  for (let i = 0; i < W * H; i++) {
    if (!brillante[i] || usado[i]) continue; const pila = [i]; usado[i] = 1; let n = 0, sx = 0, sy = 0, sw = 0, pico = 0;
    while (pila.length) { const j = pila.pop(), x = j % W, y = (j / W) | 0, w = px[j] - fondo[j]; n++; sx += x * w; sy += y * w; sw += w; pico = Math.max(pico, px[j]); for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue; const k = yy * W + xx; if (brillante[k] && !usado[k]) { usado[k] = 1; pila.push(k); } } }
    const cx = sx / sw, cy = sy / sw, f0 = fondo[Math.round(cy) * W + Math.round(cx)] || 1;
    if (pico >= M.contraste * f0) det.push({ x: cx, y: cy, pixeles: n, pico, fondo: Math.round(f0), contraste: Math.round((pico / f0) * 10) / 10 });
  }
  return { det, esMar, esBloqueMar };
}

/** Marca como fijo lo que aparece a menos de `fijo_km` en todas las pasadas (hacen falta al menos tres). Cada pasada trae sus
 *  detecciones con `lon` y `lat`. */
export function separarFijos(pasadas, fijoKm = METODO.fijo_km) {
  for (const p of pasadas) for (const d of p.det) d.fijo = pasadas.length >= 3 && pasadas.every((o) => o === p || o.det.some((x) => km([d.lon, d.lat], [x.lon, x.lat]) <= fijoKm));
  return pasadas;
}

/** Cuánto mide un barco en un recorte de n × n pixeles de 10 m, con el barco cerca del centro. El largo sale de cómo se
 *  reparte el brillo a lo largo de su eje (una barra uniforme de largo L tiene varianza L²/12), no del borde de la mancha, que
 *  el radar agranda con sus destellos; se descuentan los 20 m que el radar no alcanza a separar. */
export function medir(out, n, metros = 10) {
  const R = (n - 1) >> 1, orilla = []; for (let k = 0; k < n; k++) orilla.push(out[k], out[(n - 1) * n + k], out[k * n], out[k * n + n - 1]); orilla.sort((a, b) => a - b);
  const bg = orilla[orilla.length >> 1], sigma = 1.4826 * orilla.map((v) => Math.abs(v - bg)).sort((a, b) => a - b)[orilla.length >> 1] || 1;
  let pk = 0, pi = R * n + R; for (let y = Math.max(0, R - 20); y <= Math.min(n - 1, R + 20); y++) for (let x = Math.max(0, R - 20); x <= Math.min(n - 1, R + 20); x++) if (out[y * n + x] > pk) { pk = out[y * n + x]; pi = y * n + x; }
  const corte = bg + Math.max(6 * sigma, 0.2 * (pk - bg)), visto = new Uint8Array(n * n), pila = [pi], pts = []; visto[pi] = 1;
  while (pila.length) { const j = pila.pop(), x = j % n, y = (j / n) | 0; pts.push([x, y, out[j] - bg]); for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= n || yy >= n) continue; const k = yy * n + xx; if (!visto[k] && out[k] > corte) { visto[k] = 1; pila.push(k); } } }
  let sw = 0, mx = 0, my = 0; for (const [x, y, w] of pts) { sw += w; mx += x * w; my += y * w; } mx /= sw; my /= sw;
  let sxx = 0, syy = 0, sxy = 0; for (const [x, y, w] of pts) { sxx += w * (x - mx) ** 2; syy += w * (y - my) ** 2; sxy += w * (x - mx) * (y - my); }
  const ang = 0.5 * Math.atan2(2 * sxy, sxx - syy), ux = Math.cos(ang), uy = Math.sin(ang); let va = 0, vb = 0;
  for (const [x, y, w] of pts) { const a = (x - mx) * ux + (y - my) * uy, b = -(x - mx) * uy + (y - my) * ux; va += w * a * a; vb += w * b * b; } va /= sw; vb /= sw;
  const res = (20 / 2.355 / metros) ** 2;
  return { largo_m: Math.round(Math.sqrt(12 * Math.max(0.5, va - res)) * metros / 10) * 10, ancho_m: Math.round(Math.sqrt(12 * Math.max(0.2, vb - res)) * metros / 5) * 5, cx: mx, cy: my, pico: pk, fondo: bg };
}

/** La imagen para el mapa, en proyección de Mercator: el mar en azul, la tierra en gris, lo muy brillante en blanco; fuera
 *  de la pasada, transparente. `aPixel(lon, lat)` da la posición en la imagen a 80 m. */
export function imagenMapa(px, W, H, esBloqueMar, aPixel, caja = MAPA, ow = 2400) {
  // El mar se empareja columna por columna: el radar lo ve más brillante de un lado que del otro, y en tres franjas.
  const plano = new Float32Array(W * H);
  for (let x = 0; x < W; x++) { const v = []; for (let y = 0; y < H; y += 3) if (px[y * W + x] > 0 && esBloqueMar(x, y)) v.push(px[y * W + x]); v.sort((a, b) => a - b); const f = v.length >= 60 ? 32 / v[v.length >> 1] : 1; for (let y = 0; y < H; y++) plano[y * W + x] = px[y * W + x] * (esBloqueMar(x, y) ? f : 1); }
  const my = (lat) => Math.log(Math.tan(Math.PI / 4 + rad(lat) / 2)), oh = Math.round((ow * (my(caja.norte) - my(caja.sur))) / rad(caja.este - caja.oeste));
  const paso = 40, gw = Math.ceil(ow / paso) + 1, gh = Math.ceil(oh / paso) + 1, gc = new Float32Array(gw * gh), gf = new Float32Array(gw * gh);
  const latDe = (j) => (2 * Math.atan(Math.exp(my(caja.norte) - (j / oh) * (my(caja.norte) - my(caja.sur)))) - Math.PI / 2) * (180 / Math.PI);
  for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) { const [c, f] = aPixel(caja.oeste + ((i * paso) / ow) * (caja.este - caja.oeste), latDe(j * paso)); gc[j * gw + i] = c; gf[j * gw + i] = f; }
  const RAMPA = [[18, [2, 9, 18]], [32, [4, 25, 46]], [46, [9, 50, 86]], [64, [20, 26, 34]], [110, [50, 58, 68]], [190, [108, 120, 134]], [320, [226, 238, 250]], [520, [255, 255, 255]]].map(([v, c]) => [Math.log(v), c]);
  const color = (v) => { const l = Math.log(Math.max(1, v)); if (l <= RAMPA[0][0]) return RAMPA[0][1]; for (let k = 1; k < RAMPA.length; k++) if (l <= RAMPA[k][0]) { const t = (l - RAMPA[k - 1][0]) / (RAMPA[k][0] - RAMPA[k - 1][0]), a = RAMPA[k - 1][1], b = RAMPA[k][1]; return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; } return RAMPA.at(-1)[1]; };
  const rgba = new Uint8Array(ow * oh * 4);
  for (let y = 0; y < oh; y++) { const j = Math.floor(y / paso), v = y / paso - j; for (let x = 0; x < ow; x++) {
    const i = Math.floor(x / paso), u = x / paso - i, a = j * gw + i, mezcla = (g) => g[a] * (1 - u) * (1 - v) + g[a + 1] * u * (1 - v) + g[a + gw] * (1 - u) * v + g[a + gw + 1] * u * v;
    const c = mezcla(gc), f = mezcla(gf); if (c < 0 || f < 0 || c >= W - 1 || f >= H - 1) continue; const c0 = Math.floor(c), f0 = Math.floor(f), tc = c - c0, tf = f - f0, k = f0 * W + c0, p00 = plano[k], p10 = plano[k + 1], p01 = plano[k + W], p11 = plano[k + W + 1]; if (!p00 || !p10 || !p01 || !p11) continue;
    const [r, g, b] = color(p00 * (1 - tc) * (1 - tf) + p10 * tc * (1 - tf) + p01 * (1 - tc) * tf + p11 * tc * tf), o = (y * ow + x) * 4; rgba[o] = r; rgba[o + 1] = g; rgba[o + 2] = b; rgba[o + 3] = 255; } }
  return { ancho: ow, alto: oh, rgba, esquinas: [[caja.oeste, caja.norte], [caja.este, caja.norte], [caja.este, caja.sur], [caja.oeste, caja.sur]] };
}

// ---------------------------------------------------------------------------------------------------------------------------
// Lo que sale a la red: buscar las pasadas, leerlas y armar lo que se publica.

/** Las pasadas de los últimos 26 días que cubren el puerto, de la más reciente a la más antigua. */
export async function buscarPasadas(hasta = new Date(), fetchImpl = fetch) {
  const desde = new Date(hasta.getTime() - 26 * 86_400_000);
  const r = await fetchImpl(STAC, { method: "POST", headers: { "user-agent": UA, "content-type": "application/json" }, body: JSON.stringify({ collections: ["sentinel-1-grd"], bbox: ZONA, datetime: `${desde.toISOString()}/${hasta.toISOString()}`, limit: 60 }) });
  if (!r.ok) throw new Error(`el catálogo de imágenes respondió ${r.status}`);
  return (await r.json()).features.filter((f) => f.assets?.vh?.href && pasadaDe(f.id)).sort((a, b) => b.properties.datetime.localeCompare(a.properties.datetime));
}

/** Una pasada leída y detectada: sus detecciones ya con longitud, latitud y km al puerto. */
async function leerPasada(item, permiso) {
  const t = await abrir(`${item.assets.vh.href}?${permiso}`), nv = t.niveles[METODO.nivel];
  if (!t.gcp) throw new Error(`la pasada ${item.id} no trae puntos de control`);
  const { px } = await nivelCompleto(t, METODO.nivel), escala = t.niveles[0].ancho / nv.ancho, geo = geografia(t.gcp, t.niveles[0].ancho, t.niveles[0].alto);
  const d = detectar(px, nv.ancho, nv.alto);
  for (const x of d.det) { [x.lon, x.lat] = geo.aLonLat((x.x + 0.5) * escala, (x.y + 0.5) * escala); x.km = Math.round(km(PUERTO, [x.lon, x.lat]) * 10) / 10; }
  return { item, tiff: t, px, W: nv.ancho, H: nv.alto, escala, geo, ...d };
}

/** Todo el trabajo para la pasada más reciente: la compara con las dos anteriores de su misma órbita, mide cada barco y arma
 *  el resumen y la imagen. `items` viene de `buscarPasadas`. */
export async function procesar(items, permiso, avance = () => {}) {
  const orbita = items[0].properties["sat:relative_orbit"], mismas = items.filter((f) => f.properties["sat:relative_orbit"] === orbita).slice(0, 3), P = [];
  for (const it of mismas) { const p = await leerPasada(it, permiso); P.push(p); avance(`${it.properties.datetime.slice(0, 16)} ${it.properties.platform}: ${p.det.length} puntos brillantes`); }
  separarFijos(P);
  const hoy = P[0], barcos = hoy.det.filter((d) => !d.fijo), N0 = hoy.tiff.niveles[0], TW = N0.mosaicoAncho, nx0 = Math.ceil(N0.ancho / TW), piezas = new Map();
  const pieza = async (i) => { if (!piezas.has(i)) piezas.set(i, await mosaico(hoy.tiff, 0, i)); return piezas.get(i); };
  for (const d of barcos) {
    const R = 70, n = 2 * R + 1, cx = Math.round((d.x + 0.5) * hoy.escala), cy = Math.round((d.y + 0.5) * hoy.escala), out = new Float32Array(n * n);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const gx = cx - R + x, gy = cy - R + y; if (gx < 0 || gy < 0 || gx >= N0.ancho || gy >= N0.alto) continue; const m = await pieza(Math.floor(gy / TW) * nx0 + Math.floor(gx / TW)); if (m) out[y * n + x] = m[(gy % TW) * TW + (gx % TW)]; }
    const m = medir(out, n); [d.lon, d.lat] = hoy.geo.aLonLat(cx - R + m.cx + 0.5, cy - R + m.cy + 0.5); d.km = Math.round(km(PUERTO, [d.lon, d.lat]) * 10) / 10; d.largo_m = m.largo_m; d.ancho_m = m.ancho_m;
  }
  barcos.sort((a, b) => a.km - b.km);
  avance(`${barcos.length} barcos; ${hoy.det.length - barcos.length} puntos fijos descartados; ${piezas.size} mosaicos completos leídos`);
  const imagen = imagenMapa(hoy.px, hoy.W, hoy.H, hoy.esBloqueMar, (lon, lat) => { const [c, f] = hoy.geo.aPixel(lon, lat); return [c / hoy.escala - 0.5, f / hoy.escala - 0.5]; });
  const r5 = (v) => Math.round(v * 1e5) / 1e5, it = hoy.item;
  const resumen = {
    pasada: pasadaDe(it.id), cuando: new Date(it.properties.datetime).toISOString(), satelite: it.properties.platform, orbita, sentido: it.properties["sat:orbit_state"] === "ascending" ? "ascendente" : "descendente",
    procedencia: { producto: it.id, coleccion: "sentinel-1-grd", banda: "VH", servido_por: "Microsoft Planetary Computer" },
    puerto: PUERTO, huella: it.geometry.coordinates[0].map(([x, y]) => [Math.round(x * 1e4) / 1e4, Math.round(y * 1e4) / 1e4]),
    metodo: { metros_por_pixel: 80, veces_el_mar: METODO.contraste, desviaciones: METODO.k_sigma, fijo_si_repite_a_km: METODO.fijo_km, pasadas_comparadas: P.length },
    barcos: barcos.map((d) => ({ lon: r5(d.lon), lat: r5(d.lat), km: d.km, largo_m: d.largo_m, ancho_m: d.ancho_m, contraste: d.contraste })),
    fijos: hoy.det.filter((d) => d.fijo).map((d) => ({ lon: r5(d.lon), lat: r5(d.lat), km: d.km })),
    comparadas: P.map((p) => ({ pasada: pasadaDe(p.item.id), cuando: new Date(p.item.properties.datetime).toISOString(), barcos: p.det.filter((d) => !d.fijo).length })).reverse(),
    imagen: { ancho: imagen.ancho, alto: imagen.alto, esquinas: imagen.esquinas, bytes: 0, sha256: "" },
  };
  return { resumen, imagen };
}

/** PNG a WebP con lo que haya en la máquina. */
export function aWebp(rutaPng, rutaWebp) {
  const intentos = [["cwebp", ["-quiet", "-q", "84", "-m", "6", rutaPng, "-o", rutaWebp]], ["ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-i", rutaPng, "-c:v", "libwebp", "-quality", "84", "-compression_level", "6", rutaWebp]]];
  for (const [programa, args] of intentos) { try { execFileSync(programa, args, { stdio: ["ignore", "ignore", "pipe"] }); return programa; } catch (e) { if (e.code !== "ENOENT") throw e; } }
  throw new Error("no hay con qué convertir la imagen a WebP: hace falta cwebp o ffmpeg");
}

if (import.meta.main) {
  const args = process.argv.slice(2), opcion = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
  const salida = opcion("--salida") ?? "salida", hasta = opcion("--hasta") ? new Date(opcion("--hasta")) : new Date(), rutaIndice = opcion("--indice");
  const indice = rutaIndice && fs.existsSync(rutaIndice) ? JSON.parse(fs.readFileSync(rutaIndice, "utf8")) : { pasadas: [] };
  const items = await buscarPasadas(hasta);
  if (!items.length) { console.log("no hay pasadas del radar sobre Veracruz en los últimos 26 días"); process.exit(0); }
  const nueva = pasadaDe(items[0].id);
  console.log(`pasada más reciente: ${nueva} (${items[0].properties.platform}, órbita ${items[0].properties["sat:relative_orbit"]})`);
  if (indice.pasadas.some((p) => p.pasada === nueva)) { console.log("ya está publicada: no hay nada que hacer"); process.exit(0); }
  const permiso = await pedirPermiso({ avance: (m) => console.log(" ", m) });
  const { resumen, imagen } = await procesar(items, permiso, (m) => console.log(" ", m));
  fs.mkdirSync(salida, { recursive: true });
  const rutaPng = join(salida, "radar.png"), rutaWebp = join(salida, "radar.webp");
  fs.writeFileSync(rutaPng, png(imagen.ancho, imagen.alto, imagen.rgba, 4));
  console.log(`  imagen convertida con ${aWebp(rutaPng, rutaWebp)}`); fs.rmSync(rutaPng);
  const b = fs.readFileSync(rutaWebp); resumen.imagen.bytes = b.length; resumen.imagen.sha256 = createHash("sha256").update(b).digest("hex");
  fs.writeFileSync(join(salida, "resumen.json"), JSON.stringify(resumen));
  // El índice es lo que la API consulta para saber qué pasadas hay: la nueva va al final.
  fs.writeFileSync(join(salida, "indice.json"), JSON.stringify({ pasadas: [...indice.pasadas, { pasada: resumen.pasada, cuando: resumen.cuando, barcos: resumen.barcos.length }].slice(-400) }));
  fs.writeFileSync(join(salida, "pasada.txt"), resumen.pasada);
  console.log(`${resumen.pasada}: ${resumen.barcos.length} barcos en el mar (${resumen.barcos.filter((x) => x.km <= 50).length} a menos de 50 km del puerto); imagen de ${Math.round(b.length / 1024)} KB`);
}

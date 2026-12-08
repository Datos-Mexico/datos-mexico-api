// Pruebas de los barcos vistos por radar: el guion que procesa cada pasada del satélite (scripts/barcos_radar.mjs) y la fuente
// que recoge lo que el guion publica (src/barcos/radar.ts), con sus rutas. Las imágenes son de mentira pero tienen la forma de
// las reales: un GeoTIFF en mosaicos comprimidos, con sus tamaños reducidos y sus puntos de control. La pasada que la fuente
// recoge la produce el mismo guion de producción: si el guion y la fuente dejaran de entenderse, estas pruebas fallan. Nada
// sale a la red.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { afterEach, describe, test } from "node:test";
import zlib from "node:zlib";
import { montar } from "./pulso.mjs";
import { METODO, abrir, detectar, geografia, imagenMapa, km, medir, mosaico, nivelCompleto, pasadaDe, pedirPermiso, png, procesar, separarFijos } from "../scripts/barcos_radar.mjs";
import { BARCOS_RADAR, PUBLICACION, atribucion, claveDe, leerRadar, urlDe, urlIndice, validarResumen } from "../src/barcos/radar.ts";

/** Un azar que siempre da lo mismo. */
const azar = (semilla) => () => { semilla = (semilla + 0x6d2b79f5) | 0; let t = Math.imul(semilla ^ (semilla >>> 15), 1 | semilla); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

// ---- Un mar de mentira a 10 m por pixel: 20 km de ancho por 15 de alto. A la derecha, tierra con una laguna; arriba a la
// izquierda, una esquina que el radar no vio. Sobre el mar: barcos (barras de 200 m), un islote y un arrecife que apenas brilla.
const W0 = 2048, H0 = 1536, COSTA = 1560;
function escena({ barcos, semilla }) {
  const r = azar(semilla), px = new Uint16Array(W0 * H0);
  for (let y = 0; y < H0; y++) for (let x = 0; x < W0; x++) {
    if (x + y < 260) continue;                                                           // sin dato
    const laguna = x > 1700 && x < 1860 && y > 500 && y < 700;
    px[y * W0 + x] = x >= COSTA && !laguna ? 80 + Math.floor(r() * 90) : 24 + Math.floor(r() * 12);
  }
  const mancha = (cx, cy, largo, ancho, valor, diagonal = false) => { for (let a = -largo / 2; a < largo / 2; a++) for (let b = -ancho / 2; b < ancho / 2; b++) { const x = Math.round(cx + (diagonal ? a * 0.7071 - b * 0.7071 : a)), y = Math.round(cy + (diagonal ? a * 0.7071 + b * 0.7071 : b)); px[y * W0 + x] = valor; } };
  for (const [x, y, diagonal] of barcos) mancha(x, y, 20, 4, 6000, diagonal);
  mancha(600, 1200, 8, 8, 4000);                                                          // el islote: está en todas las pasadas
  mancha(1000, 1300, 16, 16, 100);                                                        // el arrecife: apenas más brillante que el mar
  mancha(1500, 800, 20, 4, 6000);                                                         // un barco pegado a la costa: no se cuenta
  return px;
}
/** Un nivel reducido: el promedio de cada bloque de f × f. */
function reducir(px, w, h, f) { const W = Math.floor(w / f), H = Math.floor(h / f), o = new Uint16Array(W * H); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { let s = 0; for (let dy = 0; dy < f; dy++) for (let dx = 0; dx < f; dx++) s += px[(y * f + dy) * w + x * f + dx]; o[y * W + x] = Math.round(s / (f * f)); } return { ancho: W, alto: H, px: o }; }
// Los puntos de control: una rejilla de 3 × 3 sobre el mar de Veracruz, con el este a la izquierda, como en una pasada descendente.
const LON0 = -95.75, LAT0 = 19.45, lonDe = (c, f) => LON0 - c * 0.000095 - f * 0.00001, latDe = (c, f) => LAT0 - f * 0.00009 + c * 0.000008;
const GCP = [0, 1024, W0 - 1].flatMap((c) => [0, 768, H0 - 1].map((f) => ({ col: c, fila: f, lon: lonDe(c, f), lat: latDe(c, f) })));

/** Un TIFF clásico en mosaicos de 256, con sus niveles reducidos y sus puntos de control, como los del producto GRD: las
 *  cabeceras de todos los tamaños van al principio y los mosaicos después. */
function tiff(niveles, { compresion = 50000, predictor = 1, gcp = GCP } = {}) {
  const T = 256, tam = (tipo) => (tipo === 3 ? 2 : tipo === 4 ? 4 : 8);
  const partes = niveles.map((nv, k) => {
    const nx = Math.ceil(nv.ancho / T), ny = Math.ceil(nv.alto / T), mosaicos = [];
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const m = new Uint16Array(T * T); for (let y = 0; y < Math.min(T, nv.alto - j * T); y++) m.set(nv.px.subarray((j * T + y) * nv.ancho + i * T, (j * T + y) * nv.ancho + Math.min(nv.ancho, (i + 1) * T)), y * T);
      if (predictor === 2) for (let f = 0; f < T; f++) for (let c = T - 1; c > 0; c--) m[f * T + c] = (m[f * T + c] - m[f * T + c - 1]) & 0xffff;
      const crudo = Buffer.from(m.buffer); mosaicos.push(compresion === 50000 ? zlib.zstdCompressSync(crudo) : compresion === 8 ? zlib.deflateSync(crudo) : crudo);
    }
    const etiquetas = [[256, 3, [nv.ancho]], [257, 3, [nv.alto]], [258, 3, [16]], [259, 3, [compresion]], [317, 3, [predictor]], [322, 3, [T]], [323, 3, [T]], [324, 4, mosaicos.map(() => 0)], [325, 4, mosaicos.map((m) => m.length)], ...(k === 0 && gcp ? [[33922, 12, gcp.flatMap((g) => [g.col, g.fila, 0, g.lon, g.lat, 0])]] : [])];
    return { mosaicos, etiquetas, ifd: 2 + etiquetas.length * 12 + 4, fuera: etiquetas.reduce((s, [, tipo, vs]) => s + (vs.length * tam(tipo) > 4 ? vs.length * tam(tipo) : 0), 0) };
  });
  let pos = 8; for (const p of partes) { p.en = pos; pos += p.ifd + p.fuera; }
  for (const p of partes) p.dondeMosaico = p.mosaicos.map((m) => { const s = pos; pos += m.length; return s; });
  const trozos = [Buffer.from([0x49, 0x49, 42, 0, 8, 0, 0, 0])];
  partes.forEach((p, k) => {
    const ifd = Buffer.alloc(p.ifd), fuera = []; let libre = p.en + p.ifd;
    ifd.writeUInt16LE(p.etiquetas.length, 0);
    p.etiquetas.forEach(([etiqueta, tipo, vs], i) => {
      const e = ifd.subarray(2 + i * 12, 14 + i * 12), valores = etiqueta === 324 ? p.dondeMosaico : vs; e.writeUInt16LE(etiqueta, 0); e.writeUInt16LE(tipo, 2); e.writeUInt32LE(valores.length, 4);
      const b = Buffer.alloc(valores.length * tam(tipo)); valores.forEach((v, j) => (tipo === 3 ? b.writeUInt16LE(v, j * 2) : tipo === 4 ? b.writeUInt32LE(v, j * 4) : b.writeDoubleLE(v, j * 8)));
      if (b.length <= 4) b.copy(e, 8); else { e.writeUInt32LE(libre, 8); libre += b.length; fuera.push(b); }
    });
    ifd.writeUInt32LE(k === partes.length - 1 ? 0 : partes[k + 1].en, 2 + p.etiquetas.length * 12);
    trozos.push(ifd, ...fuera);
  });
  for (const p of partes) trozos.push(...p.mosaicos);
  return Buffer.concat(trozos);
}
const completo = (px) => [{ ancho: W0, alto: H0, px }, reducir(px, W0, H0, 2), reducir(px, W0, H0, 4), reducir(px, W0, H0, 8)];
const deMemoria = (b) => async (desde, largo) => b.subarray(desde, Math.min(b.length, desde + largo));

describe("el lector de las imágenes del radar", () => {
  const px = escena({ barcos: [[400, 300]], semilla: 1 });
  test("abre un TIFF en mosaicos con sus niveles reducidos y sus puntos de control, y arma un nivel entero", async () => {
    const t = await abrir("memoria", deMemoria(tiff(completo(px))));
    assert.deepEqual(t.niveles.map((n) => [n.ancho, n.alto, n.compresion, n.mosaicoAncho, n.desde.length]), [[2048, 1536, 50000, 256, 48], [1024, 768, 50000, 256, 12], [512, 384, 50000, 256, 4], [256, 192, 50000, 256, 1]]);
    assert.deepEqual([t.gcp.length, t.gcp[0], t.gcp.at(-1)], [9, GCP[0], GCP.at(-1)]);
    const n0 = await nivelCompleto(t, 0), n3 = await nivelCompleto(t, 3);
    assert.deepEqual([n0.ancho, n0.alto, Buffer.from(n0.px.buffer).equals(Buffer.from(px.buffer))], [2048, 1536, true]);
    assert.deepEqual([n3.ancho, n3.alto, Buffer.from(n3.px.buffer).equals(Buffer.from(reducir(px, W0, H0, 8).px.buffer))], [256, 192, true]);
    // Un mosaico suelto: el que trae el barco.
    const m = await mosaico(t, 0, Math.floor(300 / 256) * 8 + Math.floor(400 / 256));
    assert.equal(m[(300 % 256) * 256 + (400 % 256)], 6000);
  });
  test("lee Deflate con predictor horizontal y sin comprimir; lo que no es un TIFF en mosaicos de 16 bits, lo dice", async () => {
    const chico = [reducir(px, W0, H0, 8)];
    for (const [compresion, predictor] of [[8, 2], [8, 1], [1, 1], [50000, 2]]) { const n = await nivelCompleto(await abrir("memoria", deMemoria(tiff(chico, { compresion, predictor, gcp: null }))), 0); assert.equal(Buffer.from(n.px.buffer).equals(Buffer.from(chico[0].px.buffer)), true, `compresión ${compresion}, predictor ${predictor}`); }
    await assert.rejects(abrir("memoria", deMemoria(Buffer.from("MM\0*\0\0\0\x08"))), /orden II/);
    const raro = tiff(chico, { compresion: 5, gcp: null });
    await assert.rejects(async () => nivelCompleto(await abrir("memoria", deMemoria(raro)), 0), /compresión 5 sin lector/);
  });
  test("dónde cae cada pixel: entre los puntos de control se interpola, y de coordenadas a pixel se vuelve al mismo sitio", () => {
    const g = geografia(GCP, W0, H0);
    for (const [c, f] of [[0, 0], [400, 300], [1024, 768], [1999, 1500], [2047, 1535]]) {
      const [lon, lat] = g.aLonLat(c, f); assert.ok(Math.abs(lon - lonDe(c, f)) < 1e-9 && Math.abs(lat - latDe(c, f)) < 1e-9, `${c},${f}`);
      const [c2, f2] = g.aPixel(lon, lat); assert.ok(Math.abs(c2 - c) < 0.02 && Math.abs(f2 - f) < 0.02, `${c},${f} → ${c2},${f2}`);
    }
    assert.throws(() => geografia(GCP.slice(1), W0, H0), /no forman una rejilla/);
  });
  test("el nombre de una pasada es el instante en que empieza; un PNG sale con su cabecera y sus medidas", () => {
    assert.equal(pasadaDe("S1C_IW_GRDH_1SDV_20261207T121652_20261207T121721_010668_01556A"), "20261207T121652");
    assert.equal(pasadaDe("otra-cosa"), null);
    const p = png(3, 2, new Uint8Array(3 * 2 * 4), 4);
    assert.deepEqual([[...p.subarray(0, 8)], p.readUInt32BE(16), p.readUInt32BE(20), p[24], p[25]], [[137, 80, 78, 71, 13, 10, 26, 10], 3, 2, 8, 6]);
  });
});

describe("el permiso para leer las imágenes", () => {
  // El servicio de permisos de mentira contesta, en orden, lo que se le diga; `esperas` anota cuánto se esperó entre pedidos.
  // No toca la red de verdad ni la de las otras pruebas: el guion recibe por dónde pedir.
  const servicio = (respuestas) => { const pedidos = [], esperas = [], avisos = []; const pedir = async (url) => { pedidos.push(String(url)); const r = respuestas[Math.min(pedidos.length - 1, respuestas.length - 1)]; if (r instanceof Error) throw r; return new Response(r.cuerpo, { status: r.estado, headers: r.cabeceras }); }; return { pedidos, esperas, avisos, opciones: { pedir, espera: async (ms) => { esperas.push(ms); }, avance: (m) => avisos.push(m) } }; };
  const BUENO = { estado: 200, cuerpo: JSON.stringify({ "msft:expiry": "2026-12-08T03:00:00Z", token: "st=2026&se=2026&sp=rl&sv=2025&sr=c&sig=abc%3D" }) };

  test("llega a la primera: es el permiso tal cual, y se pidió una sola vez", async () => {
    const s = servicio([BUENO]);
    assert.equal(await pedirPermiso(s.opciones), "st=2026&se=2026&sp=rl&sv=2025&sr=c&sig=abc%3D");
    assert.deepEqual([s.pedidos.length, s.esperas.length, /\/token\/sentinel-1-grd$/.test(s.pedidos[0])], [1, 0, true]);
  });
  test("si el servicio pide esperar, se espera lo que pide; si falla por su lado o la red se cae, cada vez más; y al final llega", async () => {
    const s = servicio([{ estado: 429, cuerpo: '{"message":"Rate limit is exceeded. Try again in 7 seconds."}', cabeceras: { "retry-after": "7" } }, { estado: 503, cuerpo: "no disponible" }, new TypeError("fetch failed"), BUENO]);
    assert.match(await pedirPermiso(s.opciones), /sig=abc/);
    assert.deepEqual([s.pedidos.length, s.esperas], [4, [7000, 4000, 8000]]);
    assert.match(s.avisos[0], /HTTP 429: .*Rate limit.*se vuelve a pedir en 7 s/);
  });
  test("si lo niega, o contesta sin permiso, no se insiste y el error dice qué contestó, sin copiar ningún permiso", async () => {
    let s = servicio([{ estado: 403, cuerpo: '{"detail":"no  se\n permite desde aquí"}' }]);
    await assert.rejects(pedirPermiso(s.opciones), /no dio permiso para leer las imágenes del radar \(HTTP 403: \{"detail":"no se permite desde aquí"\}\)/);
    assert.deepEqual([s.pedidos.length, s.esperas.length], [1, 0]);
    s = servicio([{ estado: 200, cuerpo: JSON.stringify({ aviso: "x", token: "sin-firma" }) }]);
    await assert.rejects(pedirPermiso(s.opciones), (e) => /HTTP 200 sin permiso: trae aviso, token/.test(e.message) && !/sin-firma/.test(e.message));
    s = servicio([{ estado: 200, cuerpo: "<html>mantenimiento</html>" }]);
    await assert.rejects(pedirPermiso(s.opciones), /HTTP 200 sin permiso\)/);
  });
  test("si pide esperar más de dos minutos, o no llega en ocho pedidos, se deja para la siguiente corrida", async () => {
    let s = servicio([{ estado: 429, cuerpo: "despacio", cabeceras: { "retry-after": "900" } }]);
    await assert.rejects(pedirPermiso(s.opciones), /HTTP 429: despacio \(pide esperar 900 s\)/);
    assert.deepEqual([s.pedidos.length, s.esperas.length], [1, 0]);
    s = servicio([{ estado: 429, cuerpo: "despacio" }]);
    await assert.rejects(pedirPermiso(s.opciones), /HTTP 429: despacio/);
    assert.deepEqual([s.pedidos.length, s.esperas], [8, [2000, 4000, 8000, 16000, 32000, 60000, 60000]]);
  });
});

describe("qué es un barco para el radar", () => {
  const hoy = reducir(escena({ barcos: [[400, 300], [800, 900, true], [1100, 500]], semilla: 2 }), W0, H0, 8);
  test("encuentra los barcos y el islote; no cuenta el arrecife que apenas brilla, ni la tierra, ni la laguna, ni lo pegado a la costa", () => {
    const { det, esMar, esBloqueMar } = detectar(hoy.px, hoy.ancho, hoy.alto);
    const sitios = det.map((d) => [Math.round(d.x * 8 / 10) * 10, Math.round(d.y * 8 / 10) * 10]).sort((a, b) => a[0] - b[0]);
    assert.deepEqual(sitios, [[400, 300], [600, 1200], [800, 900], [1100, 500]]);
    assert.ok(det.every((d) => d.contraste >= METODO.contraste && d.pico > 4 * d.fondo));
    // El mar: lo oscuro unido al mar abierto. La laguna es oscura pero está tierra adentro; la esquina sin dato no es mar.
    assert.deepEqual([esBloqueMar(50, 100), esBloqueMar(220, 100), esBloqueMar(222, 75), esBloqueMar(5, 5)], [true, false, false, false]);
    // La costa se aparta dos bloques: a 1.3 km de la orilla ya no se busca.
    assert.deepEqual([esMar(170, 30), esMar(185, 30), esBloqueMar(185, 30)], [true, false, true]);
  });
  test("lo que está en el mismo lugar en las tres pasadas no es un barco; lo que repite en una sola, sí", () => {
    const geo = geografia(GCP, W0, H0), pasada = (barcos, semilla) => { const n = reducir(escena({ barcos, semilla }), W0, H0, 8), d = detectar(n.px, n.ancho, n.alto); for (const x of d.det) [x.lon, x.lat] = geo.aLonLat((x.x + 0.5) * 8, (x.y + 0.5) * 8); return d; };
    // El barco de (400, 300) sigue fondeado en la segunda pasada, pero no en la tercera.
    const P = separarFijos([pasada([[400, 300], [800, 900, true], [1100, 500]], 2), pasada([[400, 300], [300, 700]], 3), pasada([[1200, 1000]], 4)]);
    assert.deepEqual(P.map((p) => [p.det.length, p.det.filter((d) => d.fijo).length]), [[4, 1], [3, 1], [2, 1]]);
    const fijo = P[0].det.find((d) => d.fijo); assert.ok(km([fijo.lon, fijo.lat], [lonDe(600, 1200), latDe(600, 1200)]) < 0.1);
    // Con menos de tres pasadas no hay con qué decidir: nada se descarta.
    assert.equal(separarFijos([pasada([[400, 300]], 5), pasada([[400, 300]], 6)]).every((p) => p.det.every((d) => !d.fijo)), true);
  });
  test("el largo sale de cómo se reparte el brillo a lo largo del barco, no del borde de la mancha", () => {
    const n = 141, r = azar(7), recorte = (largo, ancho, giro, destello = 0) => { const o = new Float32Array(n * n).map(() => 26 + r() * 8), c = Math.cos(giro), s = Math.sin(giro); for (let a = -largo / 2; a < largo / 2; a += 0.5) for (let b = -ancho / 2; b < ancho / 2; b += 0.5) o[Math.round(70 + a * s + b * c) * n + Math.round(70 + a * c - b * s)] = 2000; for (let k = -destello; k <= destello; k++) { o[70 * n + 70 + k] = Math.max(o[70 * n + 70 + k], 260); o[(70 + k) * n + 70] = Math.max(o[(70 + k) * n + 70], 260); } return o; };
    for (const [largo, giro] of [[20, 0], [20, 0.6], [30, 1.2], [12, 2.4]]) { const m = medir(recorte(largo, 3, giro), n); assert.ok(Math.abs(m.largo_m - largo * 10) <= 20, `${largo * 10} m a ${giro} rad: salió ${m.largo_m}`); assert.ok(m.ancho_m <= 45, `ancho ${m.ancho_m}`); }
    // Los destellos en cruz del radar alargan el borde de la mancha, pero casi no mueven la medida.
    assert.ok(Math.abs(medir(recorte(20, 3, 0.6, 30), n).largo_m - 200) <= 30);
  });
  test("la imagen para el mapa: el mar en azul, la tierra en gris, lo que el radar no vio y lo que queda fuera, transparente", () => {
    const geo = geografia(GCP, W0, H0), { esBloqueMar } = detectar(hoy.px, hoy.ancho, hoy.alto);
    const caja = { oeste: LON0 - 0.26, este: LON0 + 0.02, sur: LAT0 - 0.17, norte: LAT0 + 0.03 }, im = imagenMapa(hoy.px, hoy.ancho, hoy.alto, esBloqueMar, (lon, lat) => { const [c, f] = geo.aPixel(lon, lat); return [c / 8 - 0.5, f / 8 - 0.5]; }, caja, 280);
    assert.deepEqual([im.ancho, im.esquinas, im.rgba.length], [280, [[caja.oeste, caja.norte], [caja.este, caja.norte], [caja.este, caja.sur], [caja.oeste, caja.sur]], 280 * im.alto * 4]);
    const en = (c, f) => { const x = Math.round(((lonDe(c, f) - caja.oeste) / (caja.este - caja.oeste)) * 280), my = (lat) => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)), y = Math.round(((my(caja.norte) - my(latDe(c, f))) / (my(caja.norte) - my(caja.sur))) * im.alto); return [...im.rgba.subarray((y * 280 + x) * 4, (y * 280 + x) * 4 + 4)]; };
    const mar = en(900, 700), tierra = en(1900, 1000), barco = en(400, 300);
    assert.ok(mar[3] === 255 && mar[2] > mar[0] + 15, `mar ${mar}`); assert.ok(tierra[3] === 255 && Math.abs(tierra[2] - tierra[0]) < 25 && tierra[0] > mar[0], `tierra ${tierra}`); assert.ok(barco[0] > 150, `barco ${barco}`);
    assert.deepEqual([en(40, 40)[3], im.rgba[3], im.rgba.at(-1)], [0, 0, 0]);
  });
});

// ---- Una pasada completa con el guion de producción: tres imágenes de la misma órbita, servidas desde memoria.
const item = (id, cuando, satelite = "sentinel-1c") => ({ id, properties: { datetime: cuando, platform: satelite, "sat:relative_orbit": 70, "sat:orbit_state": "descending" }, assets: { vh: { href: `https://almacen.prueba/${id}/iw-vh.tiff` } }, geometry: { type: "Polygon", coordinates: [[[lonDe(0, H0), latDe(0, H0)], [LON0, LAT0], [lonDe(W0, 0), latDe(W0, 0)], [lonDe(W0, H0), latDe(W0, H0)], [lonDe(0, H0), latDe(0, H0)]]] } });
const ITEMS = [item("S1C_IW_GRDH_1SDV_20261207T121652_20261207T121721_010668_01556A", "2026-12-07T12:17:06.745936Z"), item("S1D_IW_GRDH_1SDV_20261201T121705_20261201T121734_005711_00AFA4", "2026-12-01T12:17:20.085950Z", "sentinel-1d"), item("S1C_IW_GRDH_1SDV_20261125T121652_20261125T121722_010493_014F9A", "2026-11-25T12:17:07.460537Z")];
const ESCENAS = [[[400, 300], [800, 900, true], [1100, 500]], [[400, 300], [300, 700]], [[1200, 1000]]];
async function pasadaProcesada() {
  const archivos = new Map(ITEMS.map((it, k) => [it.assets.vh.href, tiff(completo(escena({ barcos: ESCENAS[k], semilla: 10 + k })))])), pedidos = [], real = globalThis.fetch;
  globalThis.fetch = async (url, init) => { const [u, permiso] = String(url).split("?"), b = archivos.get(u), [, a, z] = /bytes=(\d+)-(\d+)/.exec(init.headers.range); pedidos.push({ u, permiso, bytes: z - a + 1 }); return new Response(b.subarray(Number(a), Math.min(b.length, Number(z) + 1)), { status: 206 }); };
  try { const avisos = [], r = await procesar(ITEMS, "sv=permiso-de-prueba", (m) => avisos.push(m)); return { ...r, pedidos, avisos }; } finally { globalThis.fetch = real; }
}
const PROCESADA = await pasadaProcesada();
/** Lo que el guion deja publicado de una pasada: el resumen y una imagen WebP (aquí, de mentira). */
function publicada(pasada = "20261207T121652", cambios = {}) {
  const webp = Buffer.concat([Buffer.from("RIFF"), Buffer.from([20, 0, 0, 0]), Buffer.from("WEBPVP8 "), Buffer.from(pasada)]);
  const inicio = `${pasada.slice(0, 4)}-${pasada.slice(4, 6)}-${pasada.slice(6, 8)}T${pasada.slice(9, 11)}:${pasada.slice(11, 13)}:${pasada.slice(13, 15)}Z`;
  const resumen = { ...structuredClone(PROCESADA.resumen), pasada, cuando: new Date(Date.parse(inicio) + 14_745).toISOString(), ...cambios };
  resumen.imagen = { ...resumen.imagen, bytes: webp.length, sha256: createHash("sha256").update(webp).digest("hex") };
  return { "resumen.json": Buffer.from(JSON.stringify(resumen)), "radar.webp": webp, resumen };
}

describe("una pasada completa con el guion de producción", () => {
  const { resumen, imagen, pedidos, avisos } = PROCESADA;
  test("compara las tres pasadas de la misma órbita, deja los barcos de la más reciente y descarta el islote", () => {
    assert.deepEqual([resumen.pasada, resumen.cuando, resumen.satelite, resumen.orbita, resumen.sentido], ["20261207T121652", "2026-12-07T12:17:06.745Z", "sentinel-1c", 70, "descendente"]);
    assert.deepEqual([resumen.barcos.length, resumen.fijos.length, resumen.comparadas], [3, 1, [{ pasada: "20261125T121652", cuando: "2026-11-25T12:17:07.460Z", barcos: 1 }, { pasada: "20261201T121705", cuando: "2026-12-01T12:17:20.085Z", barcos: 2 }, { pasada: "20261207T121652", cuando: "2026-12-07T12:17:06.745Z", barcos: 3 }]]);
    assert.deepEqual(resumen.metodo, { metros_por_pixel: 80, veces_el_mar: 4, desviaciones: 6, fijo_si_repite_a_km: 0.25, pasadas_comparadas: 3 });
    assert.match(avisos.at(-1), /^3 barcos; 1 puntos fijos descartados; \d+ mosaicos completos leídos$/);
  });
  test("cada barco queda donde está, con su distancia al puerto y su largo: 200 metros, medidos en la imagen completa", () => {
    const verdad = ESCENAS[0].map(([c, f]) => [lonDe(c, f), latDe(c, f)]);
    for (const b of resumen.barcos) {
      assert.ok(verdad.some((v) => km(v, [b.lon, b.lat]) < 0.03), `barco en ${b.lon}, ${b.lat}`);
      assert.ok(Math.abs(b.largo_m - 200) <= 20 && b.ancho_m <= 45 && b.contraste >= 4, JSON.stringify(b));
      assert.ok(Math.abs(b.km - km([-96.1208, 19.2024], [b.lon, b.lat])) < 0.06);
    }
    assert.deepEqual(resumen.barcos.map((b) => b.km), [...resumen.barcos.map((b) => b.km)].sort((a, b) => a - b), "van del más cercano al puerto al más lejano");
    assert.ok(km([resumen.fijos[0].lon, resumen.fijos[0].lat], [lonDe(600, 1200), latDe(600, 1200)]) < 0.1);
  });
  test("lee poco: la cabecera y el tamaño de 80 m de cada pasada, y de la más reciente solo los mosaicos donde hay barcos", () => {
    const de = (k) => pedidos.filter((p) => p.u === ITEMS[k].assets.vh.href);
    assert.ok(pedidos.every((p) => p.permiso === "sv=permiso-de-prueba"));
    assert.deepEqual([de(1).length, de(2).length], [2, 2], "la cabecera y el mosaico de 80 m");
    assert.ok(de(0).length >= 5 && de(0).length <= 14, `${de(0).length} pedidos`);
    const mosaicosCompletos = 48, leidos = de(0).length - 2; assert.ok(leidos < mosaicosCompletos / 3, `${leidos} de ${mosaicosCompletos} mosaicos completos`);
  });
  test("la imagen sale en la proyección del mapa, con sus cuatro esquinas, y transparente donde el radar no vio", () => {
    assert.deepEqual([imagen.ancho, imagen.alto, resumen.imagen.ancho, resumen.imagen.alto, resumen.imagen.esquinas], [2400, 2293, 2400, 2293, [[-97.15, 20.47], [-94.72, 20.47], [-94.72, 18.28], [-97.15, 18.28]]]);
    let opacos = 0; for (let i = 3; i < imagen.rgba.length; i += 4) if (imagen.rgba[i]) opacos++;
    assert.ok(opacos > 20_000 && opacos < imagen.ancho * imagen.alto * 0.02, `${opacos} pixeles con dato`);
  });
});

describe("el resumen publicado se comprueba antes de entrar", () => {
  const bueno = publicada().resumen;
  test("el de la pasada pedida, con sus barcos, sus pasadas comparadas y su imagen descrita", () => assert.equal(validarResumen(structuredClone(bueno), "20261207T121652").barcos.length, 3));
  test("el de otra pasada, uno con la hora cambiada, con un barco fuera del mar de Veracruz o incompleto, no entra", () => {
    assert.throws(() => validarResumen(structuredClone(bueno), "20261204T003128"), /no es el de la pasada 20261204T003128/);
    assert.throws(() => validarResumen(null, "20261207T121652"), /no es el de la pasada/);
    assert.throws(() => validarResumen({ ...bueno, cuando: "2026-12-07T15:00:00.000Z" }, "20261207T121652"), /una hora que no es la suya/);
    assert.throws(() => validarResumen({ ...bueno, sentido: "de lado" }, "20261207T121652"), /no dice cuándo ni con qué satélite/);
    assert.throws(() => validarResumen({ ...bueno, barcos: [{ ...bueno.barcos[0], lon: -80 }] }, "20261207T121652"), /fuera del mar de Veracruz o sin medidas/);
    assert.throws(() => validarResumen({ ...bueno, barcos: [{ lon: -96, lat: 19.3, km: 12 }] }, "20261207T121652"), /sin medidas/);
    assert.throws(() => validarResumen({ ...bueno, comparadas: [{ pasada: "ayer", barcos: 2 }] }, "20261207T121652"), /incompleto/);
    assert.throws(() => validarResumen({ ...bueno, imagen: { ...bueno.imagen, sha256: "abc" } }, "20261207T121652"), /no describe su imagen/);
  });
});

describe("la fuente completa: lectura, custodia y cara pública", () => {
  let mundo;
  afterEach(() => mundo?.desmontar());
  /** Los «releases» de mentira: `pub.indice` es la lista de pasadas publicadas (o `null` si todavía no existe) y `pub.pasadas`,
   *  los archivos de cada una. */
  const github = (m, pub = {}) => {
    pub.pasadas ??= {}; pub.indice ??= null; pub.pedidos = [];
    m.externo(`${PUBLICACION}/`, async (url, init) => {
      const ruta = url.slice(PUBLICACION.length + 1); pub.pedidos.push({ ruta, copia: init.cache }); m.avanzar(200);
      if (pub.falla) return new Response("error", { status: pub.falla });
      if (ruta === "barcos-radar/indice.json") return pub.indice ? new Response(JSON.stringify({ pasadas: pub.indice.map((p) => ({ pasada: p, cuando: pub.pasadas[p]?.resumen.cuando, barcos: 3 })) })) : new Response("Not Found", { status: 404 });
      const [, mes, pasada, archivo] = /^barcos-radar-(\d{4}-\d{2})\/(\d{8}T\d{6})\.(.+)$/.exec(ruta) ?? [], cuerpo = pasada && mes === `${pasada.slice(0, 4)}-${pasada.slice(4, 6)}` ? pub.pasadas[pasada]?.[archivo] : null;
      return cuerpo ? new Response(cuerpo) : new Response("Not Found", { status: 404 });
    });
    return pub;
  };
  const ctx = () => ({ fetch: mundo.interno, signal: new AbortController().signal });
  const leer = () => leerRadar(mundo.env, new Date(mundo.ahora()), ctx());
  const enCustodia = async () => (await mundo.env.DB_PLATAFORMA.prepare("SELECT pasada FROM barcos_radar_pasadas ORDER BY pasada").all()).results.map((f) => f.pasada);
  const INICIO = "2026-12-07T20:00:00.000Z";

  test("está en el catálogo: escalón 1, por evento, consulta cada 30 minutos y no declara latencia", async () => {
    mundo = await montar(INICIO);
    const f = (await mundo.api("/api/v1/fuentes")).fuentes.find((x) => x.dato === "barcos-radar-veracruz");
    assert.deepEqual([f.escalon.numero, f.activa, f.relojes.fuente_tipo, f.relojes.fuente_ms, f.relojes.latencia_fuente_ms, f.relojes.refresco_ms, f.cupo], [1, true, "evento", null, null, 1_800_000, { diario: null, pedidos_por_dia: 48 }]);
    assert.match(f.condiciones.atribucion, /Copernicus Sentinel/); assert.match(f.escalon.motivo, /guion público/);
    assert.equal(atribucion("2026-12-07T12:17:06.745Z"), "Contiene datos modificados de Copernicus Sentinel (2026)");
  });

  test("mientras el guion no publica su primera pasada no hay nada que recoger, y no es una falla", async () => {
    mundo = await montar(INICIO); const pub = github(mundo);
    assert.deepEqual(await leer(), { items: 0, nuevos: 0, detalle: "todavía no hay pasadas del radar publicadas" });
    assert.deepEqual([pub.pedidos, await enCustodia()], [[{ ruta: "barcos-radar/indice.json", copia: "no-store" }], []]);
    for (const ruta of ["/api/v1/barcos/veracruz/radar/ultima", "/api/v1/barcos/veracruz/radar/ultima/imagen", "/api/v1/barcos/veracruz/radar/hoy"]) assert.equal((await mundo.interno(`https://api.prueba${ruta}`)).status, 404, ruta);
    assert.deepEqual((await mundo.api("/api/v1/barcos/veracruz/radar")).pasadas, []);
  });

  test("recoge las pasadas que faltan, una por lectura y de la más antigua a la más reciente, y mide cuánto tardó cada una", async () => {
    mundo = await montar(INICIO);
    const pub = github(mundo, { indice: ["20261204T003128", "20261207T121652"], pasadas: { "20261204T003128": publicada("20261204T003128", { orbita: 107, sentido: "ascendente", satelite: "sentinel-1d" }), "20261207T121652": publicada() } });
    const uno = await leer();
    assert.deepEqual([uno.items, uno.nuevos, uno.evento], [1, 1, { n: 1, latencia_max_ms: Date.parse(INICIO) - Date.parse("2026-12-04T00:31:42.745Z") }]);
    assert.match(uno.detalle, /^entró la pasada 20261204T003128: 3 barcos en el mar, 3 a 50 km o menos del puerto; llegó 91\.5 h después de la pasada; faltan 1 más$/);
    assert.deepEqual(pub.pedidos.map((p) => p.ruta), ["barcos-radar/indice.json", "barcos-radar-2026-12/20261204T003128.resumen.json", "barcos-radar-2026-12/20261204T003128.radar.webp"]);
    mundo.poner(Date.parse(INICIO) + 30 * 60_000);
    const dos = await leer();
    assert.match(dos.detalle, /^entró la pasada 20261207T121652: 3 barcos en el mar, 3 a 50 km o menos del puerto; llegó 8\.2 h después de la pasada$/);
    assert.deepEqual(await enCustodia(), ["20261204T003128", "20261207T121652"]);
    const fila = await mundo.env.DB_PLATAFORMA.prepare("SELECT * FROM barcos_radar_pasadas WHERE pasada = '20261207T121652'").first();
    assert.deepEqual([fila.cuando, fila.satelite, fila.orbita, fila.sentido, fila.barcos, fila.cerca, fila.visto_en, fila.latencia_s, fila.imagen_bytes, fila.imagen_sha256, JSON.parse(fila.resumen).barcos.length],
      ["2026-12-07T12:17:06.745Z", "sentinel-1c", 70, "descendente", 3, 3, "2026-12-07T20:30:00.000Z", 29_573, pub.pasadas["20261207T121652"]["radar.webp"].length, pub.pasadas["20261207T121652"].resumen.imagen.sha256, 3]);
    const guardada = await mundo.env.DATOS.get(claveDe("20261207T121652"));
    assert.deepEqual([Buffer.from(guardada.body).equals(pub.pasadas["20261207T121652"]["radar.webp"]), guardada.httpMetadata, guardada.customMetadata], [true, { contentType: "image/webp" }, { sha256: fila.imagen_sha256, origen: urlDe("20261207T121652", "radar.webp") }]);
    // Ya al día: solo se consulta el índice.
    pub.pedidos.length = 0; mundo.poner(Date.parse(INICIO) + 60 * 60_000);
    assert.deepEqual([await leer(), pub.pedidos.map((p) => p.ruta)], [{ items: 2, nuevos: 0, detalle: "al día: 2 pasadas en custodia, la última es la 20261207T121652" }, ["barcos-radar/indice.json"]]);
  });

  test("una pasada que no se entiende no entra: ni la de otra pasada, ni una imagen que no es la que dice el resumen", async () => {
    mundo = await montar(INICIO);
    const buena = publicada(), pub = github(mundo, { indice: ["20261207T121652"], pasadas: { "20261207T121652": { ...buena, "resumen.json": publicada("20261204T003128")["resumen.json"] } } });
    await assert.rejects(leer(), /no es el de la pasada 20261207T121652/);
    pub.pasadas["20261207T121652"] = { ...buena, "radar.webp": Buffer.concat([buena["radar.webp"], Buffer.from("x")]) };
    await assert.rejects(leer(), /no es la que describe su resumen/);
    pub.pasadas["20261207T121652"] = { ...buena, "radar.webp": Buffer.from("esto no es una imagen") };
    await assert.rejects(leer(), /no es un WebP/);
    pub.pasadas["20261207T121652"] = { ...buena, "resumen.json": Buffer.from("<html>") };
    await assert.rejects(leer(), /no es JSON/);
    assert.deepEqual([await enCustodia(), mundo.env.DATOS.objetos.size], [[], 0]);
    // Si GitHub falla, la lectura falla y lo dice; si el índice desaparece con pasadas ya en custodia, también.
    pub.falla = 503; await assert.rejects(leer(), /GitHub respondió 503 al pedir el índice/);
    pub.falla = null; pub.pasadas["20261207T121652"] = buena; await leer();
    pub.indice = null; await assert.rejects(leer(), /el índice de pasadas ya no aparece publicado/);
  });

  test("las rutas: las pasadas en custodia, los barcos de una pasada y su imagen", async () => {
    mundo = await montar(INICIO);
    const pub = github(mundo, { indice: ["20261204T003128", "20261207T121652"], pasadas: { "20261204T003128": publicada("20261204T003128", { orbita: 107, sentido: "ascendente" }), "20261207T121652": publicada() } });
    await leer(); mundo.poner(Date.parse(INICIO) + 30 * 60_000); await leer();
    const lista = await mundo.api("/api/v1/barcos/veracruz/radar");
    assert.deepEqual(lista.pasadas.map((p) => [p.pasada, p.orbita, p.barcos, p.cerca, p.latencia_s]), [["20261207T121652", 70, 3, 3, 29_573], ["20261204T003128", 107, 3, 3, 329_297]]);
    assert.deepEqual([lista.procedencia.escalon.numero, lista.procedencia.atribucion, lista.dpm.dato], [1, "Contiene datos modificados de Copernicus Sentinel (2026)", "barcos-radar-veracruz"]);
    assert.match(lista.procedencia.aviso, /no dice qué barco es ni qué lleva/);
    const ultima = await mundo.api("/api/v1/barcos/veracruz/radar/ultima");
    assert.deepEqual([ultima.pasada.pasada, ultima.resumen.barcos.length, ultima.resumen.comparadas.length, ultima.resumen.imagen.esquinas.length, ultima.pasada.enlaces], ["20261207T121652", 3, 3, 4, { pasada: "/api/v1/barcos/veracruz/radar/20261207T121652", imagen: `/api/v1/barcos/veracruz/radar/20261207T121652/imagen?h=${pub.pasadas["20261207T121652"].resumen.imagen.sha256.slice(0, 12)}` }]);
    assert.equal((await mundo.api("/api/v1/barcos/veracruz/radar/20261204T003128")).pasada.sentido, "ascendente");
    const img = await mundo.interno(`https://api.prueba${ultima.pasada.enlaces.imagen}`);
    assert.deepEqual([img.status, img.headers.get("content-type"), img.headers.get("cache-control"), img.headers.get("x-sha256"), Buffer.from(await img.arrayBuffer()).equals(pub.pasadas["20261207T121652"]["radar.webp"])], [200, "image/webp", "public, max-age=604800, immutable", pub.pasadas["20261207T121652"].resumen.imagen.sha256, true]);
    const sinHuella = await mundo.interno("https://api.prueba/api/v1/barcos/veracruz/radar/ultima/imagen");
    assert.deepEqual([sinHuella.status, sinHuella.headers.get("cache-control")], [200, "public, max-age=300"]);
    assert.equal((await mundo.interno("https://api.prueba/api/v1/barcos/veracruz/radar")).headers.get("cache-control"), "public, max-age=300");
    for (const ruta of ["/api/v1/barcos/veracruz/radar/20261101T121652", "/api/v1/barcos/veracruz/radar/20261101T121652/imagen", "/api/v1/barcos/veracruz/radar/ayer"]) assert.equal((await mundo.interno(`https://api.prueba${ruta}`)).status, 404, ruta);
    assert.deepEqual([urlIndice(), urlDe("20261207T121652", "resumen.json"), BARCOS_RADAR.ficha.dato], [`${PUBLICACION}/barcos-radar/indice.json`, `${PUBLICACION}/barcos-radar-2026-12/20261207T121652.resumen.json`, "barcos-radar-veracruz"]);
  });
});

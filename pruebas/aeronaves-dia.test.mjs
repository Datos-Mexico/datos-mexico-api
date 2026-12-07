// Pruebas del guion que procesa el archivo diario de aeronaves (scripts/aeronaves_dia.mjs). Los archivos son de mentira y
// tienen la forma de los reales (un tar partido en trozos con una traza comprimida por aeronave, formato de readsb); nada
// sale a la red.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";
import zlib from "node:zlib";
import { archivosDelTar, buscarRelease, cerrar, dia, enElMar, franja, lienzo, png, procesar, sumarTraza } from "../scripts/aeronaves_dia.mjs";
import { territorio } from "../src/focos/territorio.ts";

const T = await territorio();
const FECHA = "2026-12-05", BASE = Date.parse(`${FECHA}T00:00:00Z`) / 1000;
/** Una traza como las de readsb: puntos [segundos, lat, lon, altitud, velocidad, rumbo, banderas, ascenso, detalle, origen]. */
const traza = (icao, puntos, { r = "XA-ABC", t = "A320", dbFlags = 0, vuelo = "AMX123  ", category = "A3" } = {}) => ({
  icao, r, t, dbFlags, desc: "AIRBUS A-320", timestamp: BASE,
  trace: puntos.map(([s, lat, lon, alt, rumbo = 0], i) => [s, lat, lon, alt, 440, rumbo, 0, 0, i === 0 && vuelo ? { type: "adsb_icao", flight: vuelo, category } : null, "adsb_icao", typeof alt === "number" ? alt : null, 0, 300, 0]),
});
/** Un vuelo en línea recta, un punto cada 10 segundos. */
const recta = ([lat0, lon0], [lat1, lon1], desdeS, minutos, alt = 35000) => Array.from({ length: minutos * 6 + 1 }, (_, i) => { const k = i / (minutos * 6); return [desdeS + i * 10, lat0 + (lat1 - lat0) * k, lon0 + (lon1 - lon0) * k, alt, 0]; });
const CDMX = [19.43, -99.13], MTY = [25.78, -100.11], HOUSTON = [29.98, -95.34], DALLAS = [32.9, -97.04], GOLFO_A = [22.5, -94.5], GOLFO_B = [23.5, -92.5];
const luz = (img, lon, lat) => { const x = Math.round((lon + 119) * img.ppg), y = Math.round((Math.log(Math.tan(Math.PI / 4 + (33.5 * Math.PI) / 360)) - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360))) * ((img.ppg * 180) / Math.PI)); let s = 0; for (const c of img.capas) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) s += c[(y + dy) * img.ancho + x + dx] ?? 0; return s; };

/** Un tar de mentira (ustar), con los nombres largos como los escribe GNU. */
function tar(archivos) {
  const cabecera = (nombre, tamano, tipo) => { const c = Buffer.alloc(512); c.write(nombre.slice(0, 100), 0, "utf8"); c.write("0000644\0", 100); c.write("0000000\0", 108); c.write("0000000\0", 116); c.write(tamano.toString(8).padStart(11, "0") + "\0", 124); c.write("00000000000\0", 136); c.fill(" ", 148, 156); c.write(tipo, 156); c.write("ustar\0", 257); c.write("00", 263); let s = 0; for (const b of c) s += b; c.write(s.toString(8).padStart(6, "0") + "\0 ", 148); return c; };
  const relleno = (n) => Buffer.alloc((512 - (n % 512)) % 512), partes = [];
  for (const { nombre, datos, carpeta } of archivos) {
    if (carpeta) { partes.push(cabecera(nombre, 0, "5")); continue; }
    if (nombre.length > 100) { const largo = Buffer.from(nombre + "\0"); partes.push(cabecera("././@LongLink", largo.length, "L"), largo, relleno(largo.length)); }
    partes.push(cabecera(nombre, datos.length, "0"), datos, relleno(datos.length));
  }
  partes.push(Buffer.alloc(1024));
  return Buffer.concat(partes);
}
const enTrozos = (buf, tamano) => { const dir = mkdtempSync(join(tmpdir(), "aeronaves-dia-")), rutas = []; for (let i = 0, k = 0; i < buf.length; i += tamano, k++) { const r = join(dir, `dia.tar.a${String.fromCharCode(97 + k)}`); writeFileSync(r, buf.subarray(i, i + tamano)); rutas.push(r); } return { dir, rutas }; };
const gz = (o) => zlib.gzipSync(JSON.stringify(o));

describe("el archivo: un tar partido en trozos", () => {
  test("entrega los archivos que se piden, aunque un archivo quede partido entre dos trozos o su nombre sea largo", async () => {
    const largo = `./traces/${"x".repeat(120)}/trace_full_0d0003.json`;
    const { dir, rutas } = enTrozos(tar([{ nombre: "./traces/", carpeta: true }, { nombre: "./README.txt", datos: Buffer.from("hola") }, { nombre: "./traces/ab/trace_full_0d0001.json", datos: Buffer.from("a".repeat(1300)) }, { nombre: "./heatmap/00.bin.ttf", datos: Buffer.alloc(700, 7) }, { nombre: "./traces/cd/trace_full_0d0002.json", datos: Buffer.alloc(0) }, { nombre: largo, datos: Buffer.from("zz") }]), 1000);
    try {
      assert.ok(rutas.length > 4);
      const vistos = []; for await (const a of archivosDelTar(rutas, (n) => n.includes("trace_full_"))) vistos.push([a.nombre, a.datos.length, a.datos.toString().slice(0, 2)]);
      assert.deepEqual(vistos, [["./traces/ab/trace_full_0d0001.json", 1300, "aa"], ["./traces/cd/trace_full_0d0002.json", 0, ""], [largo, 2, "zz"]]);
    } finally { rmSync(dir, { recursive: true }); }
  });
  test("un archivo cortado a la mitad es un error, no un día corto", async () => {
    const completo = tar([{ nombre: "./traces/ab/trace_full_0d0001.json", datos: Buffer.from("a".repeat(3000)) }]);
    const { dir, rutas } = enTrozos(completo.subarray(0, 1500), 4000);
    try { await assert.rejects(async () => { for await (const _ of archivosDelTar(rutas, () => true)); }, /el archivo se corta en .*0d0001/); } finally { rmSync(dir, { recursive: true }); }
  });
});

describe("lo que se cuenta y lo que se dibuja de cada aeronave", () => {
  test("un vuelo de aerolínea sobre México: cuenta en cada minuto y en cada entidad que cruza, y se dibuja", () => {
    const d = dia(FECHA, T);
    sumarTraza(d, traza("0d0001", recta(CDMX, MTY, 3600, 60)));
    const { resumen, instante } = cerrar(d);
    assert.deepEqual(resumen.aeronaves, { trazas_en_el_archivo: 1, en_la_caja: 1, sobre_mexico: 1, omitidas: 0, ilegibles: 0 });
    assert.deepEqual([resumen.a_la_vez.maximo, resumen.por_minuto.slice(60, 121).every((n) => n === 1), resumen.por_minuto[59], resumen.por_minuto[121]], [1, true, 0, 0]);
    assert.deepEqual(resumen.por_entidad.map((e) => e.nombre).sort(), ["Ciudad de México", "Guanajuato", "Hidalgo", "México", "Nuevo León", "Querétaro", "San Luis Potosí", "Tamaulipas"].filter((n) => resumen.por_entidad.some((e) => e.nombre === n)).sort());
    assert.ok(resumen.por_entidad.some((e) => e.nombre === "Nuevo León") && resumen.por_entidad.every((e) => e.aeronaves === 1));
    assert.equal(resumen.por_entidad.reduce((n, e) => n + e.minutos, 0), 61);
    assert.deepEqual([resumen.indicativos, resumen.minutos_por_altura.sobre_30_mil_ft, resumen.minutos_por_origen], [{ de_aerolinea: 1, igual_a_la_matricula: 0, otro: 0, sin_indicativo: 0 }, 61, { adsb_icao: 61 }]);
    assert.ok(luz(d.lienzo, -99.6, 22.5) > 0, "a medio camino entre la Ciudad de México y Monterrey hay luz");
    assert.deepEqual([instante.aeronaves.length, instante.aeronaves[0].vuelo, instante.aeronaves[0].tipo, instante.aeronaves[0].sobre_mexico], [1, "AMX123", "A320", true]);
  });

  test("ni la matrícula ni la dirección ICAO salen; el indicativo de una aeronave privada es su matrícula y tampoco sale", () => {
    const d = dia(FECHA, T);
    sumarTraza(d, traza("0d0abc", recta(CDMX, MTY, 3600, 30), { r: "XB-XYZ", vuelo: "XBXYZ   ", t: "C172", category: "A1" }));
    sumarTraza(d, traza("0d0abd", recta(MTY, CDMX, 3600, 30), { r: "XA-VOI", vuelo: "VOI456  " }));
    sumarTraza(d, traza("0d0abe", recta(CDMX, MTY, 3600, 30), { r: "N123AB", vuelo: null }));
    const { resumen, instante } = cerrar(d), todo = JSON.stringify([resumen, instante]);
    assert.deepEqual(resumen.indicativos, { de_aerolinea: 1, igual_a_la_matricula: 1, otro: 0, sin_indicativo: 1 });
    assert.deepEqual(instante.aeronaves.map((a) => a.vuelo).sort(), ["VOI456", null, null].sort());
    assert.equal(/XBXYZ|XB-XYZ|XA-VOI|N123AB|0d0ab/i.test(todo), false);
  });

  test("militares y con petición de privacidad no entran en nada: ni en la cuenta ni en el dibujo; se cuentan como omitidas", () => {
    const d = dia(FECHA, T);
    for (const [k, dbFlags] of [[1, 1], [2, 4], [3, 8], [4, 9]]) sumarTraza(d, traza(`ae000${k}`, recta(CDMX, MTY, 3600, 30), { dbFlags }));
    const { resumen, instante } = cerrar(d);
    assert.deepEqual([resumen.aeronaves.omitidas, resumen.aeronaves.sobre_mexico, resumen.a_la_vez.maximo, instante.aeronaves.length, png(d.lienzo).pintados], [4, 0, 0, 0, 0]);
    sumarTraza(d, traza("0d0001", recta(CDMX, MTY, 3600, 30), { dbFlags: 2 }));
    assert.equal(cerrar(d).resumen.aeronaves.sobre_mexico, 1, "las demás banderas de la base no son privacidad");
  });

  test("sobre otro país no se cuenta ni se dibuja; sobre el mar que rodea a México se dibuja y no se cuenta", () => {
    const texas = dia(FECHA, T);
    sumarTraza(texas, traza("a00001", recta(HOUSTON, DALLAS, 3600, 40), { r: "N1", vuelo: "UAL55   " }));
    assert.deepEqual([cerrar(texas).resumen.aeronaves, png(texas.lienzo).pintados], [{ trazas_en_el_archivo: 1, en_la_caja: 1, sobre_mexico: 0, omitidas: 0, ilegibles: 0 }, 0]);
    const golfo = dia(FECHA, T);
    sumarTraza(golfo, traza("a00002", recta(GOLFO_A, GOLFO_B, 3600, 20), { r: "N2", vuelo: "UAL77   " }));
    const c = cerrar(golfo);
    assert.deepEqual([c.resumen.aeronaves.sobre_mexico, c.resumen.a_la_vez.maximo, png(golfo.lienzo).pintados > 0], [0, 0, true]);
    // El instante de un día sin nadie sobre México es su primer minuto: la aeronave del Golfo todavía no vuela.
    assert.deepEqual([enElMar(-93.5, 23), enElMar(-95.34, 29.98), enElMar(-90.5, 15.5), franja(9999), franja(10000), franja(29999), franja(41000)], [true, false, false, 0, 1, 2, 3]);
    assert.equal(c.resumen.instante.minuto, "2026-12-05T00:00:00.000Z");
  });

  test("en tierra no se dibuja, y dos puntos separados por más de cuatro minutos no se unen", () => {
    const d = dia(FECHA, T);
    sumarTraza(d, traza("0d0001", [[3600, 19.43, -99.07, "ground"], [3610, 19.44, -99.07, "ground"], [3620, 19.45, -99.07, "ground"]]));
    assert.deepEqual([png(d.lienzo).pintados, cerrar(d).resumen.minutos_por_altura.en_tierra, cerrar(d).instante.aeronaves.length], [0, 1, 0]);
    // Se oye al salir de la Ciudad de México, se pierde y vuelve a oírse llegando a Monterrey: en medio no hay línea.
    const salida = recta(CDMX, [20.2, -99.25], 3600, 6), llegada = recta([25.0, -100.0], MTY, 3600 + 45 * 60, 6);
    const e = dia(FECHA, T); sumarTraza(e, traza("0d0002", [...salida, ...llegada]));
    assert.deepEqual([luz(e.lienzo, -99.19, 19.8) > 0, luz(e.lienzo, -99.6, 22.5), luz(e.lienzo, -100.05, 25.4) > 0], [true, 0, true]);
  });

  test("una traza que no se entiende cuenta como ilegible; una fuera de la caja ni se mira", () => {
    const d = dia(FECHA, T);
    sumarTraza(d, null); sumarTraza(d, { icao: "x" }); sumarTraza(d, traza("400001", recta([51.4, -0.4], [48.8, 2.3], 3600, 30)));
    assert.deepEqual(cerrar(d).resumen.aeronaves, { trazas_en_el_archivo: 3, en_la_caja: 0, sobre_mexico: 0, omitidas: 0, ilegibles: 2 });
    assert.throws(() => dia("5 de diciembre", T), /fecha inválida/);
  });
});

describe("la imagen de los corredores", () => {
  test("es un PNG transparente del tamaño dicho, con luz solo donde pasó una línea, y brilla más donde se cruzan muchas", () => {
    const l = lienzo(16);
    for (let k = 0; k < 40; k++) l.linea(3, -105, 20, -95, 20);
    l.linea(0, -110, 25, -100, 25);
    const { bytes, pintados } = png(l);
    assert.deepEqual([...bytes.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
    assert.deepEqual([bytes.readUInt32BE(16), bytes.readUInt32BE(20), bytes[24], bytes[25]], [l.ancho, l.alto, 8, 6]);
    const crudo = zlib.inflateSync(bytes.subarray(bytes.indexOf("IDAT") + 4, bytes.indexOf("IEND") - 8));
    assert.equal(crudo.length, l.alto * (1 + l.ancho * 4));
    const px = (lon, lat) => { const x = Math.round((lon + 119) * 16), y = Math.round((Math.log(Math.tan(Math.PI / 4 + (33.5 * Math.PI) / 360)) - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360))) * ((16 * 180) / Math.PI)), o = y * (1 + l.ancho * 4) + 1 + x * 4; return [...crudo.subarray(o, o + 4)]; };
    const [muchas, una, nada] = [px(-100, 20), px(-105, 25), px(-105, 30)];
    assert.deepEqual(nada, [0, 0, 0, 0]);
    assert.ok(muchas[3] > 240 && una[3] > 20 && una[3] < 160, `opacidad con muchas líneas ${muchas[3]}, con una ${una[3]}`);
    assert.ok(muchas[0] > 200 && una[0] > una[2], "muchas líneas tiran a blanco; una sola de baja altura es dorada");
    assert.ok(pintados > 100 && pintados < l.ancho * l.alto * 0.05);
    assert.deepEqual(l.esquinas, [[-119, 33.5], [-86, 33.5], [-86, 13.5], [-119, 13.5]]);
  });
});

describe("el día completo, desde las partes del archivo", () => {
  test("lee las trazas del tar, comprimidas o no, y deja resumen, imagen e instante", async () => {
    const { dir, rutas } = enTrozos(tar([
      { nombre: "./traces/01/trace_full_0d0001.json", datos: gz(traza("0d0001", recta(CDMX, MTY, 3600, 60))) },
      { nombre: "./traces/02/trace_full_0d0002.json", datos: Buffer.from(JSON.stringify(traza("0d0002", recta(MTY, CDMX, 3600 + 600, 60), { vuelo: "VIV900  " }))) },
      { nombre: "./traces/03/trace_full_roto.json", datos: Buffer.from([0x1f, 0x8b, 1, 2, 3]) },
      { nombre: "./heatmap/00.bin.ttf", datos: Buffer.alloc(900, 1) },
    ]), 4096);
    try {
      const { resumen, corredores, instante } = await procesar(FECHA, rutas, T, { procedencia: { archivo: "v2026.12.05-planes-readsb-prod-0" } });
      assert.deepEqual(resumen.aeronaves, { trazas_en_el_archivo: 3, en_la_caja: 2, sobre_mexico: 2, omitidas: 0, ilegibles: 1 });
      assert.deepEqual([resumen.fecha, resumen.desde, resumen.hasta, resumen.a_la_vez.maximo, resumen.a_la_vez.minuto_del_maximo, resumen.por_minuto.length, resumen.por_hora.length], [FECHA, "2026-12-05T00:00:00.000Z", "2026-12-06T00:00:00.000Z", 2, "2026-12-05T01:10:00.000Z", 1440, 24]);
      assert.deepEqual([resumen.por_hora[1], resumen.por_hora[2].maximo, resumen.por_hora[3].maximo], [{ hora_utc: 1, mediana: 2, maximo: 2 }, 2, 0]);
      assert.deepEqual([resumen.procedencia.archivo, /ODbL/.test(resumen.procedencia.licencia), resumen.corredores.bytes, resumen.corredores.esquinas.length], ["v2026.12.05-planes-readsb-prod-0", true, corredores.length, 4]);
      assert.equal(resumen.entidades_sin_ninguna.length + resumen.por_entidad.length, 32);
      assert.deepEqual([instante.minuto, instante.aeronaves.length, instante.aeronaves.map((a) => a.vuelo).sort(), instante.aeronaves.map((a) => a.estela.length).sort()], ["2026-12-05T01:10:00.000Z", 2, ["AMX123", "VIV900"], [1, 9]], "la que acaba de aparecer tiene un solo punto de estela; la otra, sus nueve minutos");
    } finally { rmSync(dir, { recursive: true }); }
    const vacio = enTrozos(tar([{ nombre: "./README.txt", datos: Buffer.from("nada") }]), 4096);
    try { await assert.rejects(procesar(FECHA, vacio.rutas, T), /no trae ninguna traza/); } finally { rmSync(vacio.dir, { recursive: true }); }
  });
});

describe("dónde está el archivo del día", () => {
  const release = (etiqueta) => ({ published_at: "2026-12-06T03:26:35Z", assets: [{ name: `${etiqueta}.tar.ab`, size: 1046203392, digest: "sha256:eff5", browser_download_url: `https://github.com/x/${etiqueta}.tar.ab` }, { name: `${etiqueta}.tar.aa`, size: 2000000000, digest: "sha256:858e", browser_download_url: `https://github.com/x/${etiqueta}.tar.aa` }, { name: "notas.txt", size: 10 }] });
  test("el de producción, con sus partes en orden y su huella", async () => {
    const pedidos = [], r = await buscarRelease(FECHA, async (url) => { pedidos.push(url); return new Response(JSON.stringify(release("v2026.12.05-planes-readsb-prod-0"))); });
    assert.deepEqual(pedidos, ["https://api.github.com/repos/adsblol/globe_history_2026/releases/tags/v2026.12.05-planes-readsb-prod-0"]);
    assert.deepEqual([r.etiqueta, r.publicado_en, r.partes.map((p) => [p.nombre.slice(-6), p.sha256, p.bytes])], ["v2026.12.05-planes-readsb-prod-0", "2026-12-06T03:26:35Z", [["tar.aa", "858e", 2000000000], ["tar.ab", "eff5", 1046203392]]]);
  });
  test("si el de producción falta, el de respaldo; si no hay ninguno, todavía no se publica", async () => {
    const r = await buscarRelease(FECHA, async (url) => (url.includes("prod-0") ? new Response("{}", { status: 404 }) : new Response(JSON.stringify(release("v2026.12.05-planes-readsb-staging-0")))));
    assert.equal(r.etiqueta, "v2026.12.05-planes-readsb-staging-0");
    await assert.rejects(buscarRelease(FECHA, async () => new Response("{}", { status: 404 })), /todavía no publica el archivo del 2026-12-05/);
    await assert.rejects(buscarRelease(FECHA, async () => new Response("{}", { status: 403 })), /GitHub respondió 403/);
  });
});

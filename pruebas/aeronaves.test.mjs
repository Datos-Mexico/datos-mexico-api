// Pruebas de la fuente de aeronaves (src/aeronaves/). La respuesta de adsb.lol es de mentira y tiene la forma de la real
// (los campos de su OpenAPI y de las lecturas del 4 de diciembre de 2026); nada sale a la red.
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { montar } from "./pulso.mjs";
import { AERONAVES, ADSB_LOL_URL, interpretar, leerAeronaves } from "../src/aeronaves/fuente.ts";
import { FUENTES } from "../src/fuentes/catalogo.ts";
import { cabeEnElCupo, pedidosPorDia } from "../src/fuentes/molde.ts";

const T0 = Date.parse("2026-12-01T12:00:00.000Z");
const avion = (hex, extra = {}) => ({ hex, type: "adsb_icao", flight: "AMX123  ", r: "XA-ABC", t: "B738", alt_baro: 35000, alt_geom: 36100, gs: 450.2, track: 270.5, category: "A3", lat: 19.9, lon: -99.5, seen_pos: 0.4, seen: 0.2, messages: 1000, rssi: -20.1, dst: 30.1, dir: 310.2, ...extra });
const respuesta = (generado, ac) => ({ ac, msg: "No error", now: generado, total: ac.length, ctime: generado, ptime: 0 });

describe("lo que se entiende de la respuesta de adsb.lol", () => {
  test("una aeronave con posición vigente entra con sus datos, sin matrícula, y su posición lleva su propio instante", () => {
    const i = interpretar(respuesta(T0 + 300, [avion("0D0ABC")]), T0);
    assert.deepEqual(i, { generado_en: "2026-12-01T12:00:00.300Z", omitidas: 0, ilegibles: 0, aeronaves: [
      { hex: "0d0abc", posicion_en: "2026-12-01T11:59:59.000Z", lat: 19.9, lon: -99.5, alt_ft: 35000, en_tierra: false, vel_kt: 450.2, rumbo: 270.5, vuelo: "AMX123", tipo: "B738", categoria: "A3", origen: "adsb_icao", edad_s: 0.4, vertical_fpm: null },
    ] });
    assert.equal(JSON.stringify(i).includes("XA-ABC"), false);
  });
  test("en tierra: sin altitud y marcada", () => {
    const [a] = interpretar(respuesta(T0, [avion("0d0001", { alt_baro: "ground", gs: 12 })]), T0).aeronaves;
    assert.deepEqual([a.en_tierra, a.alt_ft], [true, null]);
  });
  test("militares y con petición de privacidad (PIA, LADD) se cuentan y no entran", () => {
    const i = interpretar(respuesta(T0, [avion("0d0001"), avion("ae0001", { dbFlags: 1 }), avion("a00001", { dbFlags: 4 }), avion("a00002", { dbFlags: 8 }), avion("a00003", { dbFlags: 9 }), avion("0d0002", { dbFlags: 2 })]), T0);
    assert.deepEqual([i.aeronaves.map((a) => a.hex), i.omitidas], [["0d0001", "0d0002"], 4]);
  });
  test("sin posición, con posición de más de 60 segundos o fuera de rango: ilegible", () => {
    const i = interpretar(respuesta(T0, [avion("0d0001"), avion("0d0002", { lat: null, lon: null, seen_pos: null }), avion("0d0003", { seen_pos: 75.2 }), avion("0d0004", { lat: 119.9 }), { type: "mode_s", seen: 3 }, avion("0d0005", { seen_pos: 59.9 })]), T0);
    assert.deepEqual([i.aeronaves.map((a) => a.hex), i.ilegibles], [["0d0001", "0d0005"], 4]);
  });
  test("una aeronave repetida cuenta una vez; sin indicativo, tipo o categoría quedan vacíos", () => {
    const i = interpretar(respuesta(T0, [avion("0D0001"), avion("0d0001", { flight: "        ", t: undefined, category: undefined, gs: undefined, track: undefined, alt_baro: undefined })]), T0);
    assert.equal(i.aeronaves.length, 1);
    assert.deepEqual([i.aeronaves[0].vuelo, i.aeronaves[0].tipo, i.aeronaves[0].categoria, i.aeronaves[0].vel_kt, i.aeronaves[0].alt_ft], [null, null, null, null, null]);
  });
  test("cielo vacío es una lectura válida", () => assert.deepEqual(interpretar(respuesta(T0, []), T0).aeronaves, []));
  test("una respuesta que no es la esperada no es una lectura", () => {
    assert.throws(() => interpretar({ msg: "No error", now: T0 }, T0), /sin lista de aeronaves/);
    assert.throws(() => interpretar(null, T0), /sin lista de aeronaves/);
    assert.throws(() => interpretar({ ...respuesta(T0, []), msg: "Internal error" }, T0), /Internal error/);
    assert.throws(() => interpretar({ ac: [], msg: "No error" }, T0), /sin instante de generación/);
    assert.throws(() => interpretar(respuesta(T0 - 6 * 60_000, [avion("0d0001")]), T0), /su reloj difiere 360 s/);
  });
});

describe("la fuente completa: lectura, custodia, pulso y cara pública", () => {
  let mundo;
  afterEach(() => mundo?.desmontar());
  /** adsb.lol de mentira: 3 aeronaves que se mueven con el reloj, una LADD y una sin posición. Tarda 600 ms en contestar. */
  const cielo = (m) => m.externo("https://api.adsb.lol/", async (url, init) => {
    cielo.pedidos.push({ url, llave: init.headers["x-api-key"] ?? null });
    m.avanzar(600);
    const t = m.ahora(), paso = Math.floor(t / 1000) % 100000 / 100000;
    const ac = [avion("0d0001", { lat: 19.5 + paso, flight: "AMX123  " }), avion("0d0002", { lat: 20.5 + paso, flight: "VOI456  ", t: "A320" }), avion("0d0003", { lat: 18.5, lon: -98.2, alt_baro: "ground", flight: "XAABC   ", t: "C172", category: "A1", seen_pos: 12.3 }), avion("a00009", { dbFlags: 8 }), avion("0d0004", { lat: null, lon: null, seen_pos: null })];
    return new Response(JSON.stringify(respuesta(t - 300, ac)), { status: cielo.estado ?? 200, headers: { "content-type": "application/json" } });
  });
  const posiciones = async () => (await mundo.env.DB_PLATAFORMA.prepare("SELECT COUNT(*) AS n FROM aeronaves_posiciones").first()).n;

  test("está en el catálogo con su escalón y sus condiciones, y sin llave no se consulta", async () => {
    mundo = await montar("2026-12-01T12:00:00.000Z"); cielo.pedidos = []; cielo.estado = 200; cielo(mundo);
    const [r] = await mundo.correr(1, [AERONAVES]);
    assert.deepEqual([r.intentos, r.pulso, cielo.pedidos.length], [0, "inactiva: falta la llave de adsb.lol", 0]);
    const { jerarquia, fuentes } = await mundo.api("/api/v1/fuentes");
    assert.equal(jerarquia.length, 3);
    const f = fuentes.find((x) => x.dato === "aeronaves-centro");
    assert.deepEqual([f.escalon.numero, f.activa, f.motivo_inactiva, f.relojes.refresco_ms, f.relojes.fuente_ms, f.relojes.verificacion, f.cupo], [3, false, "falta la llave de adsb.lol", 90_000, 1_000, null, { diario: 1_000, pedidos_por_dia: 960 }]);
    assert.match(f.condiciones.licencia, /ODbL/);
    assert.match(f.condiciones.atribucion, /adsb\.lol/);
  });

  test("cada lectura guarda las posiciones que no tenía y manda su llave", async () => {
    mundo = await montar("2026-12-01T12:00:00.000Z"); cielo.pedidos = []; cielo.estado = 200; cielo(mundo);
    mundo.env.ADSB_LOL_LLAVE = "llave-de-prueba";
    const ctx = { fetch: mundo.interno, signal: new AbortController().signal };
    const uno = await leerAeronaves(mundo.env, new Date(mundo.ahora()), ctx);
    assert.deepEqual([uno.items, uno.nuevos, uno.detalle], [3, 3, "3 aeronaves, 3 posiciones nuevas, 1 omitidas, 1 ilegibles"]);
    assert.deepEqual(cielo.pedidos, [{ url: ADSB_LOL_URL, llave: "llave-de-prueba" }]);
    mundo.avanzar(5_000);
    const dos = await leerAeronaves(mundo.env, new Date(mundo.ahora()), ctx);
    assert.deepEqual([dos.items, dos.nuevos, await posiciones()], [3, 3, 6]);
    const guardada = await mundo.env.DB_PLATAFORMA.prepare("SELECT * FROM aeronaves_posiciones WHERE hex = '0d0003' ORDER BY posicion_en LIMIT 1").first();
    assert.deepEqual([guardada.en_tierra, guardada.alt_ft, guardada.vuelo, guardada.tipo, Object.keys(guardada).includes("matricula")], [1, null, "XAABC", "C172", false]);
    assert.equal((await mundo.env.DB_PLATAFORMA.prepare("SELECT COUNT(*) AS n FROM aeronaves_posiciones WHERE hex = 'a00009'").first()).n, 0);
  });

  test("la misma posición no se guarda dos veces", async () => {
    mundo = await montar("2026-12-01T12:00:00.000Z");
    const fija = respuesta(T0 + 300, [avion("0d0001"), avion("0d0002")]);
    mundo.externo("https://api.adsb.lol/", async () => new Response(JSON.stringify(fija)));
    const ctx = { fetch: mundo.interno, signal: new AbortController().signal };
    assert.equal((await leerAeronaves(mundo.env, new Date(T0), ctx)).nuevos, 2);
    assert.deepEqual([(await leerAeronaves(mundo.env, new Date(T0 + 1_000), ctx)).nuevos, await posiciones()], [0, 2]);
  });

  test("si la fuente niega el pedido o falla, la lectura falla y no se guarda nada", async () => {
    mundo = await montar("2026-12-01T12:00:00.000Z"); cielo.pedidos = []; cielo(mundo);
    const ctx = { fetch: mundo.interno, signal: new AbortController().signal };
    cielo.estado = 429; await assert.rejects(leerAeronaves(mundo.env, new Date(mundo.ahora()), ctx), /cupo del día agotado/);
    cielo.estado = 503; await assert.rejects(leerAeronaves(mundo.env, new Date(mundo.ahora()), ctx), /adsb\.lol respondió 503/);
    assert.equal(await posiciones(), 0);
  });

  test("con el pulso de producción: reporta cada 90 segundos, queda fuera de clase por su cadencia y la comprobación coincide", async () => {
    mundo = await montar("2026-12-01T12:00:00.000Z"); cielo.pedidos = []; cielo.estado = 200; cielo(mundo);
    mundo.env.ADSB_LOL_LLAVE = "llave-de-prueba"; mundo.env.AERONAVES_CADA_90S = "1";
    const ciclos = await mundo.correr(68, [AERONAVES]);          // 12:00 a 13:07
    assert.equal(cielo.pedidos.length, 46);                       // 68 minutos / 90 s, redondeado hacia arriba
    assert.equal(ciclos.filter((r) => r.fallas.length).length, 0);
    const dato = await mundo.leer("/datos/datos-mexico/aeronaves-centro");
    assert.deepEqual([dato.clase, dato.relojes.refresco_peor_intervalo_ms, dato.relojes.fuente_ms, dato.modo, dato.fuente], ["fuera-de-clase", 90_250, 1_000, "custodiado", "adsb.lol, red de receptores ADS-B de voluntarios"]);
    const c = (await mundo.leer("/datos/datos-mexico/aeronaves-centro/comprobaciones")).comprobaciones;
    assert.deepEqual(c.map((k) => k.resultado).filter((x) => x !== "coincide"), []);
    assert.deepEqual([c[0].instante.slice(11, 16), c[0].refrescos_hora_vistos, c[0].refrescos_hora_reportados], ["13:00", 40, 40]);

    const ahora = await mundo.api("/api/v1/aeronaves/ahora");
    assert.deepEqual([ahora.lectura.aeronaves, ahora.aeronaves.length, ahora.lectura.omitidas, ahora.lectura.ilegibles, ahora.radio_nm, ahora.refresco_ms], [3, 3, 1, 1, 250, 90_000]);
    assert.deepEqual(ahora.aeronaves.map((a) => a.vuelo).sort(), ["AMX123", "VOI456", "XAABC"]);
    assert.equal(/hex|0d000|XA-ABC|matricula/.test(JSON.stringify(ahora.aeronaves)), false, "no se publican la dirección ICAO ni la matrícula");
    assert.deepEqual([ahora.procedencia.escalon.numero, ahora.dpm.dato], [3, "aeronaves-centro"]);
    const serie = await mundo.api("/api/v1/aeronaves/serie?horas=1");
    assert.deepEqual([serie.lecturas.length, serie.lecturas.at(-1).aeronaves, serie.lecturas.at(-1).omitidas], [40, 3, 1]);
    const f = (await mundo.api("/api/v1/fuentes")).fuentes.find((x) => x.dato === "aeronaves-centro");
    assert.deepEqual([f.activa, f.lecturas.ultima_hora], [true, { correctas: 40, fallidas: 0 }]);
  });
});

describe("toda fuente del catálogo cumple lo que el molde exige", () => {
  for (const { ficha } of FUENTES) {
    test(ficha.dato, () => {
      assert.match(ficha.dato, /^[a-z0-9][a-z0-9-]{1,62}$/);
      assert.ok(cabeEnElCupo(ficha), `${pedidosPorDia(ficha.cadencia_ms)} pedidos al día no caben en un cupo de ${ficha.cupo_diario}`);
      assert.ok([1, 2, 3].includes(ficha.escalon) && ficha.escalon_motivo.length > 40, "el escalón se dice y se explica");
      assert.ok(ficha.nombre.length <= 200 && ficha.fuente.length <= 200, "nombre y fuente caben en el catálogo del pulso");
      for (const u of [ficha.fuente_url, ficha.licencia_url]) assert.match(u, /^https:\/\//);
      assert.ok(ficha.licencia.length > 10 && ficha.atribucion.length > 10, "las condiciones de uso se dicen");
      assert.ok(Number.isInteger(ficha.declara_minuto) && ficha.declara_minuto >= 0 && ficha.declara_minuto < 60);
      assert.equal(ficha.ruta_comprobacion, `/api/v1/fuentes/${ficha.dato}/comprobacion`);
      assert.equal(ficha.fuente_tipo === "calendario" ? ficha.latencia_fuente_ms : ficha.reloj_fuente_ms, null, "solo se declara el reloj que corresponde al tipo de fuente");
    });
  }
  test("ningún dato está dos veces", () => assert.equal(new Set(FUENTES.map((f) => f.ficha.dato)).size, FUENTES.length));
});

// Pruebas de la fuente que recoge cada día de aeronaves ya procesado (src/aeronaves/dia.ts) y de sus rutas. Los días
// publicados son de mentira pero los hace el mismo guion de producción (scripts/aeronaves_dia.mjs): si el guion y la fuente
// dejaran de entenderse, estas pruebas fallan. Nada sale a la red.
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { montar } from "./pulso.mjs";
import { cerrar, dia, sumarTraza } from "../scripts/aeronaves_dia.mjs";
import { AERONAVES_DIA, PUBLICACION, claveDe, leerDia, urlDe, validarResumen } from "../src/aeronaves/dia.ts";
import { territorio } from "../src/focos/territorio.ts";

const T = await territorio();
const CDMX = [19.43, -99.13], MTY = [25.78, -100.11];
/** Un día publicado: dos vuelos entre la Ciudad de México y Monterrey, procesados con el guion de verdad. */
function publicar(fecha, { vuelos = 2 } = {}) {
  const base = Date.parse(`${fecha}T00:00:00Z`) / 1000, d = dia(fecha, T, 8);
  for (let k = 0; k < vuelos; k++) {
    const [a, b] = k % 2 ? [MTY, CDMX] : [CDMX, MTY];
    sumarTraza(d, { icao: `0d000${k}`, r: `XA-AA${k}`, t: "A320", dbFlags: 0, timestamp: base, trace: Array.from({ length: 361 }, (_, i) => [3600 + k * 600 + i * 10, a[0] + ((b[0] - a[0]) * i) / 360, a[1] + ((b[1] - a[1]) * i) / 360, 35000, 440, 0, 0, 0, i === 0 ? { flight: `AMX10${k}  `, category: "A3" } : null, "adsb_icao"]) });
  }
  const { resumen, corredores, instante } = cerrar(d, { archivo: `v${fecha.replaceAll("-", ".")}-planes-readsb-prod-0` });
  return { "resumen.json": Buffer.from(JSON.stringify(resumen)), "corredores.png": corredores, "instante.json": Buffer.from(JSON.stringify(instante)), resumen };
}

describe("el resumen publicado se comprueba antes de entrar", () => {
  const bueno = publicar("2026-12-06").resumen;
  test("el del día pedido, con sus cuentas, sus 1,440 minutos y su imagen descrita", () => assert.equal(validarResumen(structuredClone(bueno), "2026-12-06").aeronaves.sobre_mexico, 2));
  test("el de otro día, o uno incompleto, no entra", () => {
    assert.throws(() => validarResumen(structuredClone(bueno), "2026-12-05"), /no es el del 2026-12-05/);
    assert.throws(() => validarResumen(null, "2026-12-06"), /no es el del 2026-12-06/);
    assert.throws(() => validarResumen({ ...bueno, aeronaves: { sobre_mexico: 2 } }, "2026-12-06"), /no trae sus cuentas/);
    assert.throws(() => validarResumen({ ...bueno, por_minuto: bueno.por_minuto.slice(1) }, "2026-12-06"), /no trae sus 1,440 minutos/);
    assert.throws(() => validarResumen({ ...bueno, corredores: { ...bueno.corredores, esquinas: [[1, 2]] } }, "2026-12-06"), /no describe la imagen/);
  });
});

describe("la fuente completa: lectura, custodia, pulso y cara pública", () => {
  let mundo;
  afterEach(() => mundo?.desmontar());
  /** Los «releases» de mentira: `pub.dias[fecha]` son los tres archivos de un día. */
  const github = (m, pub = { dias: {} }) => {
    pub.pedidos = [];
    m.externo(`${PUBLICACION}/`, async (url, init) => {
      const metodo = init.method ?? "GET", [, mes, fecha, archivo] = /aeronaves-(\d{4}-\d{2})\/(\d{4}-\d{2}-\d{2})\.(.+)$/.exec(url) ?? [];
      pub.pedidos.push(`${metodo} ${fecha}.${archivo}`);
      m.avanzar(150);
      if (pub.falla) return new Response("error", { status: pub.falla });
      const cuerpo = fecha?.startsWith(mes) ? pub.dias[fecha]?.[archivo] : null;
      if (!cuerpo) return new Response("Not Found", { status: 404 });
      return new Response(metodo === "HEAD" ? null : cuerpo, { status: 200 });
    });
    return pub;
  };
  const ctx = () => ({ fetch: mundo.interno, signal: new AbortController().signal });
  const leer = () => leerDia(mundo.env, new Date(mundo.ahora()), ctx());
  const dias = async () => (await mundo.env.DB_PLATAFORMA.prepare("SELECT fecha FROM aeronaves_dias ORDER BY fecha").all()).results.map((f) => f.fecha);

  test("está en el catálogo: escalón 3, fuente por evento, pregunta cada 10 minutos", async () => {
    mundo = await montar("2026-12-07T05:00:00.000Z");
    const f = (await mundo.api("/api/v1/fuentes")).fuentes.find((x) => x.dato === "aeronaves-dia");
    assert.deepEqual([f.escalon.numero, f.activa, f.relojes.fuente_tipo, f.relojes.latencia_fuente_ms, f.relojes.refresco_ms, f.cupo.diario], [3, true, "evento", 28_800_000, 600_000, null]);
    assert.match(f.condiciones.licencia, /ODbL/);
    assert.equal(urlDe("2026-12-06", "corredores.png"), "https://github.com/Datos-Mexico/datos-mexico-api/releases/download/aeronaves-2026-12/2026-12-06.corredores.png");
  });

  test("mientras no se publica el día de ayer, pregunta por él y por los tres anteriores, y no guarda nada", async () => {
    mundo = await montar("2026-12-07T03:00:00.000Z"); const pub = github(mundo);
    const r = await leer();
    assert.deepEqual([r.items, r.nuevos, r.detalle, r.evento], [0, 0, "0 días en custodia; todavía no se publica el 2026-12-06", undefined]);
    assert.deepEqual(pub.pedidos, ["HEAD 2026-12-06.resumen.json", "HEAD 2026-12-05.resumen.json", "HEAD 2026-12-04.resumen.json", "HEAD 2026-12-03.resumen.json"]);
    assert.deepEqual([await dias(), mundo.env.DATOS.objetos.size], [[], 0]);
  });

  test("cuando el día se publica lo recoge: archivos al almacén con su huella, fila con el resumen, y la latencia desde que cerró el día", async () => {
    mundo = await montar("2026-12-07T05:10:00.000Z"); const pub = github(mundo, { dias: { "2026-12-06": publicar("2026-12-06") } });
    const r = await leer();
    assert.deepEqual([r.items, r.nuevos, r.evento, r.detalle], [1, 1, { n: 1, latencia_max_ms: 5 * 3_600_000 + 10 * 60_000 }, "entró el 2026-12-06: 2 aeronaves sobre México, hasta 2 a la vez; llegó 5.2 h después de cerrar el día"]);
    assert.deepEqual(pub.pedidos, ["HEAD 2026-12-06.resumen.json", "GET 2026-12-06.resumen.json", "GET 2026-12-06.corredores.png", "GET 2026-12-06.instante.json"]);
    const img = await mundo.env.DATOS.get(claveDe("2026-12-06", "corredores.png")), fila = await mundo.env.DB_PLATAFORMA.prepare("SELECT * FROM aeronaves_dias").first();
    assert.deepEqual([Buffer.from(img.body).equals(pub.dias["2026-12-06"]["corredores.png"]), img.httpMetadata.contentType, img.customMetadata.sha256.length, img.customMetadata.sha256 === fila.corredores_sha256], [true, "image/png", 64, true]);
    assert.deepEqual([fila.fecha, fila.visto_en, fila.latencia_s, fila.archivo, fila.sobre_mexico, fila.a_la_vez_maximo, fila.corredores_bytes, JSON.parse(fila.resumen).fecha], ["2026-12-06", "2026-12-07T05:10:00.000Z", 18_600, "v2026.12.06-planes-readsb-prod-0", 2, 2, img.size, "2026-12-06"]);
    assert.ok(await mundo.env.DATOS.head(claveDe("2026-12-06", "instante.json")));
  });

  test("ya al día, pregunta por un solo día de los que faltan de la semana, uno distinto cada vez, y recoge el que aparezca", async () => {
    mundo = await montar("2026-12-07T05:10:00.000Z"); const pub = github(mundo, { dias: { "2026-12-06": publicar("2026-12-06") } });
    await leer(); pub.pedidos.length = 0;
    const vistos = [];
    for (let k = 1; k <= 6; k++) { mundo.poner(Date.parse("2026-12-07T05:10:00.000Z") + k * 600_000); const r = await leer(); assert.deepEqual([r.nuevos, r.detalle], [0, "al día: 1 días en custodia, el último es el 2026-12-06"]); vistos.push(pub.pedidos.at(-1)); }
    assert.deepEqual([pub.pedidos.length, new Set(vistos).size, vistos.every((p) => /^HEAD 2026-1[12]-\d\d\.resumen\.json$/.test(p) && !p.includes("12-06"))], [6, 6, true]);
    // Se publica un día atrasado: entra en cuanto le toca la pregunta.
    pub.dias["2026-12-04"] = publicar("2026-12-04", { vuelos: 1 });
    let entro = null;
    for (let k = 7; k <= 12 && !entro; k++) { mundo.poner(Date.parse("2026-12-07T05:10:00.000Z") + k * 600_000); const r = await leer(); if (r.nuevos) entro = r; }
    assert.match(entro.detalle, /^entró el 2026-12-04: 1 aeronaves sobre México/);
    assert.deepEqual(await dias(), ["2026-12-04", "2026-12-06"]);
  });

  test("con la semana completa, pregunta por el día de ayer; si desaparece de la publicación, la lectura falla", async () => {
    mundo = await montar("2026-12-07T05:10:00.000Z"); const pub = github(mundo, { dias: { "2026-12-06": publicar("2026-12-06") } });
    await leer();
    for (const f of ["2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05"]) await mundo.env.DB_PLATAFORMA.prepare("INSERT INTO aeronaves_dias SELECT ?, visto_en, latencia_s, archivo, en_la_caja, sobre_mexico, omitidas, a_la_vez_mediana, a_la_vez_maximo, minuto_del_maximo, corredores_bytes, corredores_sha256, instante_bytes, resumen FROM aeronaves_dias WHERE fecha = '2026-12-06'").bind(f).run();
    pub.pedidos.length = 0; mundo.avanzar(600_000);
    assert.deepEqual([(await leer()).detalle, pub.pedidos], ["al día: 7 días en custodia, el último es el 2026-12-06", ["HEAD 2026-12-06.resumen.json"]]);
    delete pub.dias["2026-12-06"]; mundo.avanzar(600_000);
    await assert.rejects(leer(), /el 2026-12-06 está en custodia y ya no aparece publicado/);
  });

  test("un día mal publicado no entra: ni archivos ni fila", async () => {
    mundo = await montar("2026-12-07T05:10:00.000Z");
    const bueno = publicar("2026-12-06"), pub = github(mundo, { dias: { "2026-12-06": { ...bueno, "corredores.png": bueno["corredores.png"].subarray(0, 500) } } });
    await assert.rejects(leer(), /la imagen de corredores del 2026-12-06 pesa 500 bytes y el resumen dice \d+/);
    pub.dias["2026-12-06"] = { ...bueno, "corredores.png": Buffer.concat([Buffer.from("no soy un png"), bueno["corredores.png"].subarray(13)]) };
    await assert.rejects(leer(), /no es un PNG/);
    pub.dias["2026-12-06"] = { ...bueno, "resumen.json": publicar("2026-12-05")["resumen.json"] };
    await assert.rejects(leer(), /el resumen publicado no es el del 2026-12-06/);
    pub.dias["2026-12-06"] = { ...bueno, "instante.json": Buffer.from("{}") };
    await assert.rejects(leer(), /el instante publicado no es el del 2026-12-06/);
    pub.dias["2026-12-06"] = { ...bueno, "instante.json": null };
    await assert.rejects(leer(), /GitHub respondió 404 al bajar 2026-12-06\.instante\.json/);
    pub.falla = 503;
    await assert.rejects(leer(), /GitHub respondió 503 al preguntar por el 2026-12-06/);
    assert.deepEqual([await dias(), mundo.env.DATOS.objetos.size], [[], 0]);
  });

  test("con el pulso de producción: el día entra, queda fuera de clase por su fuente y las rutas lo sirven", async () => {
    mundo = await montar("2026-12-07T04:00:00.000Z"); const pub = github(mundo);
    // El guion publica el día a las 04:52; la fuente pregunta cada 10 minutos.
    const ciclos = await mundo.correr(130, [AERONAVES_DIA], (minuto) => { if (minuto.toISOString().slice(11, 16) === "04:52") pub.dias["2026-12-06"] = publicar("2026-12-06"); });
    const leidos = ciclos.filter((c) => c.intentos);
    assert.deepEqual([leidos.length, leidos.filter((c) => c.fallas.length).length, leidos.filter((c) => c.observaciones).map((c) => c.minuto.slice(11, 16))], [13, 0, ["05:00"]]);
    const dato = await mundo.leer("/datos/datos-mexico/aeronaves-dia");
    assert.deepEqual([dato.clase, dato.modo, dato.relojes.fuente_ms], ["fuera-de-clase", "custodiado", 28_800_000]);
    const c = (await mundo.leer("/datos/datos-mexico/aeronaves-dia/comprobaciones")).comprobaciones;
    assert.deepEqual(c.map((k) => k.resultado).filter((x) => x !== "coincide"), []);

    const lista = await mundo.api("/api/v1/aeronaves/dias");
    assert.deepEqual([lista.dias.length, lista.dias[0].fecha, lista.dias[0].sobre_mexico, lista.dias[0].a_la_vez_maximo, lista.dias[0].latencia_s, lista.procedencia.escalon.numero, lista.dpm.dato], [1, "2026-12-06", 2, 2, 18_000, 3, "aeronaves-dia"]);
    const { corredores, instante, resumen } = lista.dias[0].enlaces;
    assert.match(corredores, /^\/api\/v1\/aeronaves\/dias\/2026-12-06\/corredores\?h=[0-9a-f]{12}$/);
    for (const ruta of [resumen, "/api/v1/aeronaves/dias/ultimo"]) {
      const d = await mundo.api(ruta);
      assert.deepEqual([d.dia.fecha, d.resumen.fecha, d.resumen.por_minuto.length, d.resumen.aeronaves.sobre_mexico, d.resumen.corredores.esquinas.length, /adsb\.lol/.test(d.procedencia.atribucion)], ["2026-12-06", "2026-12-06", 1440, 2, 4, true]);
    }
    const img = await mundo.interno(`https://api.prueba${corredores}`);
    assert.deepEqual([img.status, img.headers.get("content-type"), img.headers.get("cache-control"), Buffer.from(await img.arrayBuffer()).equals(pub.dias["2026-12-06"]["corredores.png"])], [200, "image/png", "public, max-age=604800, immutable", true]);
    const sinHuella = await mundo.interno("https://api.prueba/api/v1/aeronaves/dias/ultimo/corredores");
    assert.deepEqual([sinHuella.status, sinHuella.headers.get("cache-control")], [200, "public, max-age=300"]);
    const inst = await (await mundo.interno(`https://api.prueba${instante}`)).json();
    assert.deepEqual([inst.fecha, inst.aeronaves.length, inst.aeronaves.map((a) => a.vuelo).sort()], ["2026-12-06", 2, ["AMX100", "AMX101"]]);
    assert.equal(/XA-AA|0d000/.test(JSON.stringify([lista, inst, await mundo.api(resumen)])), false, "ni matrículas ni direcciones ICAO");
    assert.equal((await mundo.interno("https://api.prueba/api/v1/aeronaves/dias")).headers.get("cache-control"), "public, max-age=300");
    for (const ruta of ["/api/v1/aeronaves/dias/2026-12-01", "/api/v1/aeronaves/dias/2026-12-01/corredores", "/api/v1/aeronaves/dias/ayer", "/api/v1/aeronaves/dias/2026-12-01/instante"]) assert.equal((await mundo.interno(`https://api.prueba${ruta}`)).status, 404, ruta);
  });
});

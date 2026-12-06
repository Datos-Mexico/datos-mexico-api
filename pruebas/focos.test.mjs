// Pruebas de la fuente de focos de calor (src/focos/). Los archivos de NASA FIRMS son de mentira y tienen la forma de los
// reales (las columnas y los valores de los archivos «Central America 24h» leídos el 6 de diciembre de 2026); nada sale a la
// red. Los puntos de control del cruce con entidades y municipios salen de los contornos íntegros del INEGI
// (scripts/focos_territorio.py).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, describe, test } from "node:test";
import { montar } from "./pulso.mjs";
import { ARCHIVOS, FIRMS_BASE, FOCOS, interpretar, leerFocos, ponerMunicipios } from "../src/focos/fuente.ts";
import { d1 } from "./d1.mjs";
import { territorio } from "../src/focos/territorio.ts";
import { ENTIDADES } from "../src/focos/entidades-nombres.ts";
import { MUNICIPIOS } from "../src/focos/municipios-nombres.ts";
import { CAPITALES } from "../src/clima/capitales.ts";

const T = await territorio();
const [N20, N21, MODIS] = ARCHIVOS;
const CAB_VIIRS = "latitude,longitude,bright_ti4,scan,track,acq_date,acq_time,satellite,confidence,version,bright_ti5,frp,daynight";
const CAB_MODIS = "latitude,longitude,brightness,scan,track,acq_date,acq_time,satellite,confidence,version,bright_t31,frp,daynight";
const viirs = (lat, lon, fecha, hora, sat = "N20", conf = "nominal", frp = 4.2) => [lat, lon, 330.5, 0.41, 0.61, fecha, hora, sat, conf, "2.0NRT", 290.1, frp, "N"].join(",");
const modis = (lat, lon, fecha, hora, conf = 31) => [lat, lon, 307.31, 1.1, 1.04, fecha, hora, "A", conf, "6.1NRT", 291.82, 8.47, "D"].join(",");
const csv = (cab, ...filas) => [cab, ...filas].join("\n") + "\n";
// Puntos dentro de una entidad y fuera de las 32, comprobados contra los contornos.
const JALISCO = [20.51234, -103.50321], JALISCO_2 = [20.51702, -103.49876], CHIAPAS = [16.50456, -92.50789], CAMPECHE = [18.90123, -90.40456], YUCATAN = [20.80321, -89.00654], OAXACA = [17.20147, -96.70258], MICHOACAN = [19.30369, -101.90741];
const TEXAS = [29.156017, -95.249783], GUATEMALA = [15.50111, -90.30222], GOLFO = [19.40333, -92.00444];
const BORDE_JALISCO = [19.34788, -104.98189]; // a 13 m del borde de Jalisco: fuera del contorno simplificado y a menos de 100 m de él
const AHORA = Date.parse("2026-12-06T12:00:00.000Z");

describe("en qué entidad cae un punto", () => {
  const { puntos } = JSON.parse(readFileSync(new URL("./datos/focos-puntos.json", import.meta.url), "utf8"));
  const margen = 2 * T.tolerancia_m + 15; // 15 m por el redondeo de coordenadas

  test("son las 32 entidades del Marco Geoestadístico, con el nombre que les da el INEGI", () => {
    assert.equal(T.entidades.length, 32);
    assert.deepEqual(T.entidades.map((e) => [e.clave, e.nombre]), ENTIDADES);
    assert.deepEqual([T.entidades[0], T.entidades[29], T.tolerancia_m], [{ clave: "01", nombre: "Aguascalientes" }, { clave: "30", nombre: "Veracruz de Ignacio de la Llave" }, 100]);
  });
  test("cada capital cae en su estado", () => {
    for (const c of CAPITALES) assert.deepEqual([c.capital, T.entidadDe(c.lon, c.lat)?.clave, T.entidadDe(c.lon, c.lat)?.borde], [c.capital, c.clave, false]);
  });
  test("a más de 200 m de todo borde, la entidad es la misma que con los contornos íntegros del INEGI", () => {
    const lejos = puntos.filter(([, , , m]) => m > margen);
    const mal = lejos.filter(([lon, lat, exacta]) => (T.entidadDe(lon, lat)?.clave ?? null) !== exacta);
    assert.ok(lejos.length > 4_000, `solo ${lejos.length} puntos de control lejos de un borde`);
    assert.ok(lejos.filter((p) => p[2]).length > 1_500 && lejos.filter((p) => !p[2]).length > 1_500, "hay puntos de control dentro y fuera del país");
    assert.deepEqual(mal, []);
  });
  test("junto a un borde puede diferir, y lo asignado por cercanía siempre está junto a un borde", () => {
    const cerca = puntos.filter(([, , , m]) => m <= margen);
    const mal = cerca.filter(([lon, lat, exacta]) => (T.entidadDe(lon, lat)?.clave ?? null) !== exacta);
    assert.ok(cerca.length > 500 && mal.length > 0 && mal.length / cerca.length < 0.35, `${mal.length} de ${cerca.length}`);
    const porCercania = puntos.filter(([lon, lat]) => T.entidadDe(lon, lat)?.borde);
    assert.ok(porCercania.length > 50);
    assert.deepEqual(porCercania.filter(([, , , m]) => m > margen), []);
    assert.deepEqual(T.entidadDe(BORDE_JALISCO[1], BORDE_JALISCO[0]), { clave: "14", nombre: "Jalisco", borde: true });
  });
  test("son los 2,478 municipios, con su clave de cinco dígitos y el nombre que les da el INEGI", () => {
    const nombre = new Map(MUNICIPIOS);
    assert.deepEqual([MUNICIPIOS.length, nombre.size, MUNICIPIOS.every(([c]) => /^\d{5}$/.test(c))], [2478, 2478, true]);
    assert.deepEqual([nombre.get("09015"), nombre.get("14039"), nombre.get("19039"), nombre.get("31050"), nombre.get("27004")], ["Cuauhtémoc", "Guadalajara", "Monterrey", "Mérida", "Centro"]);
  });
  test("el centro de cinco ciudades cae en su municipio", async () => {
    for (const [lat, lon, clave] of [[19.4326, -99.1332, "09015"], [20.6767, -103.3475, "14039"], [25.6866, -100.3161, "19039"], [20.9674, -89.5926, "31050"], [17.9869, -92.9303, "27004"]]) {
      assert.deepEqual((await T.municipiosDe(clave.slice(0, 2)))(lon, lat), { clave, borde: false });
    }
  });
  test("a más de 200 m de todo borde, el municipio es el mismo que con los contornos íntegros del INEGI", async () => {
    let lejos = 0; const mal = [];
    for (const [lon, lat, , mEntidad, exacto, mMunicipio] of puntos) {
      const e = T.entidadDe(lon, lat);
      if (!e || mEntidad <= margen || mMunicipio <= margen) continue;
      lejos++;
      const h = (await T.municipiosDe(e.clave))(lon, lat);
      if (h?.clave !== exacto || h.borde) mal.push([lon, lat, exacto, h]);
    }
    assert.ok(lejos > 1_800, `solo ${lejos} puntos de control lejos de un borde municipal`);
    assert.deepEqual(mal, []);
  });
  test("todo punto con entidad recibe un municipio de esa misma entidad, también junto a un borde", async () => {
    let con = 0, distintos = 0, cerca = 0;
    for (const [lon, lat, , , exacto, mMunicipio] of puntos) {
      const e = T.entidadDe(lon, lat);
      if (!e) continue;
      const h = (await T.municipiosDe(e.clave))(lon, lat);
      assert.ok(h && h.clave.slice(0, 2) === e.clave, `sin municipio de su entidad en ${lon}, ${lat}`);
      con++;
      if (mMunicipio <= margen) { cerca++; if (h.clave !== exacto) distintos++; }
    }
    assert.ok(con > 3_800 && cerca > 1_500 && distintos / cerca < 0.12, `${distintos} de ${cerca} junto a un borde`);
    assert.equal((await T.municipiosDe("99"))(-99.1, 19.4), null);
  });
  test("otros países y el mar quedan fuera; las islas, en su estado", () => {
    for (const [lat, lon] of [TEXAS, GUATEMALA, GOLFO, [32.7157, -117.1611], [17.1899, -88.4976]]) assert.equal(T.entidadDe(lon, lat), null);
    assert.deepEqual([T.entidadDe(-86.93, 20.43)?.clave, T.entidadDe(-118.29, 29.03)?.clave, T.entidadDe(NaN, 20)], ["23", "02", null]);
  });
});

describe("lo que se entiende de un archivo de FIRMS", () => {
  test("un foco de VIIRS entra con su entidad, su paso de satélite y sus medidas", () => {
    const i = interpretar(csv(CAB_VIIRS, viirs(...JALISCO, "2026-12-06", "0711", "N20", "high", 12.75)), N20, AHORA, T.entidadDe);
    assert.deepEqual(i, { filas: 1, fuera: 0, ilegibles: 0, adquirido_min: "2026-12-06T07:11:00.000Z", adquirido_max: "2026-12-06T07:11:00.000Z", focos: [
      { satelite: "N20", adquirido_en: "2026-12-06T07:11:00.000Z", lat: 20.51234, lon: -103.50321, entidad: "14", borde: false, municipio: null, municipio_borde: false, confianza: "high", frp_mw: 12.75, brillo_k: 330.5, barrido_km: 0.41, trayecto_km: 0.61, dia_noche: "N", version: "2.0NRT" },
    ] });
  });
  test("un foco de MODIS trae su confianza de 0 a 100 y su propia columna de brillo", () => {
    const [f] = interpretar(csv(CAB_MODIS, modis(...CAMPECHE, "2026-12-06", "1042", 87)), MODIS, AHORA, T.entidadDe).focos;
    assert.deepEqual([f.satelite, f.entidad, f.confianza, f.brillo_k, f.barrido_km, f.dia_noche, f.version], ["A", "04", "87", 307.31, 1.1, "D", "6.1NRT"]);
  });
  test("lo que cae en otro país o en el mar se cuenta y no entra", () => {
    const i = interpretar(csv(CAB_VIIRS, viirs(...JALISCO, "2026-12-06", "0711"), viirs(...TEXAS, "2026-12-06", "0711"), viirs(...GUATEMALA, "2026-12-06", "0711"), viirs(...GOLFO, "2026-12-06", "0711"), viirs(...BORDE_JALISCO, "2026-12-06", "0711")), N20, AHORA, T.entidadDe);
    assert.deepEqual([i.filas, i.fuera, i.ilegibles, i.focos.map((f) => [f.entidad, f.borde])], [5, 3, 0, [["14", false], ["14", true]]]);
  });
  test("la hora del paso puede venir sin ceros a la izquierda; el mismo foco repetido cuenta una vez", () => {
    const i = interpretar(csv(CAB_VIIRS, viirs(...CHIAPAS, "2026-12-06", "550"), viirs(...CHIAPAS, "2026-12-06", "0550"), viirs(...CHIAPAS, "2026-12-06", "5")), N20, AHORA, T.entidadDe);
    assert.deepEqual(i.focos.map((f) => f.adquirido_en), ["2026-12-06T05:50:00.000Z", "2026-12-06T00:05:00.000Z"]);
  });
  test("filas que no se entienden: coordenadas, fecha u hora imposibles, otro satélite, un paso en el futuro o de hace más de diez días", () => {
    const i = interpretar(csv(CAB_VIIRS,
      viirs(...JALISCO, "2026-12-06", "0711"), viirs(120.5, -103.5, "2026-12-06", "0711"), viirs("", -103.5, "2026-12-06", "0711"), viirs(...JALISCO, "06/12/2026", "0711"), viirs(...JALISCO, "2026-12-06", "2460"),
      viirs(...JALISCO, "2026-12-06", "0711", "N21"), viirs(...JALISCO, "2026-12-06", "1211"), viirs(...JALISCO, "2026-11-20", "0711"), "20.5,-103.5", viirs(...JALISCO_2, "2026-12-06", "1205")), N20, AHORA, T.entidadDe);
    assert.deepEqual([i.filas, i.focos.length, i.ilegibles, i.adquirido_max], [10, 2, 8, "2026-12-06T12:05:00.000Z"]);
  });
  test("a cada foco se le pone su municipio, buscado dentro de su entidad", async () => {
    const { focos } = interpretar(csv(CAB_VIIRS, viirs(...JALISCO, "2026-12-06", "0711"), viirs(...CHIAPAS, "2026-12-06", "0711"), viirs(...BORDE_JALISCO, "2026-12-06", "0711")), N20, AHORA, T.entidadDe);
    await ponerMunicipios(focos, T);
    assert.deepEqual(focos.map((f) => [f.entidad, f.municipio, f.municipio_borde]), [["14", "14097", false], ["07", "07094", false], ["14", "14043", true]]);
  });
  test("un archivo sin focos es una lectura válida (así está el de Suomi NPP desde noviembre de 2026)", () => {
    assert.deepEqual(interpretar(CAB_VIIRS + "\n", N20, AHORA, T.entidadDe), { filas: 0, focos: [], fuera: 0, ilegibles: 0, adquirido_min: null, adquirido_max: null });
  });
  test("un archivo que no es el esperado no es una lectura", () => {
    assert.throws(() => interpretar("", N20, AHORA, T.entidadDe), /llegó vacío/);
    assert.throws(() => interpretar("<html><body>Service Unavailable</body></html>", N20, AHORA, T.entidadDe), /no trae las columnas esperadas/);
    assert.throws(() => interpretar(csv("latitude,longitude,acq_date,frp", "20.5,-103.5,2026-12-06,1.2"), N20, AHORA, T.entidadDe), /no trae las columnas esperadas/);
    assert.throws(() => interpretar(csv(CAB_VIIRS, viirs("x", "y", "2026-12-06", "0711"), viirs(...JALISCO, "ayer", "0711")), N20, AHORA, T.entidadDe), /no se entendió ninguna de las 2 filas/);
  });
});

describe("la fuente completa: lectura, custodia, pulso y cara pública", () => {
  let mundo;
  afterEach(() => mundo?.desmontar());
  /** FIRMS de mentira: tres archivos con su etiqueta y su fecha. Contesta cabeceras en 150 ms y un archivo en 450 ms. No
   *  atiende pedidos condicionales, igual que el servidor real. */
  const firms = (m) => {
    const f = { archivos: new Map(), pedidos: [], falla: null, version: 0,
      poner(a, texto) { f.archivos.set(a.ruta, { texto, etag: `"v${++f.version}"`, modificado: new Date(m.ahora()).toUTCString() }); },
      /** La fuente vuelve a publicar el mismo contenido: misma etiqueta, fecha nueva. */
      republicar(a) { f.archivos.get(a.ruta).modificado = new Date(m.ahora()).toUTCString(); },
      cuenta(metodo) { return f.pedidos.filter((p) => p.startsWith(metodo)).length; } };
    m.externo("https://firms.modaps.eosdis.nasa.gov/", async (url, init = {}) => {
      const metodo = init.method ?? "GET", ruta = url.slice(FIRMS_BASE.length), a = ARCHIVOS.find((x) => x.ruta === ruta);
      f.pedidos.push(`${metodo} ${a?.archivo ?? ruta}`);
      assert.match(init.headers["user-agent"], /datosmexico\.org/);
      assert.equal(init.cache, "no-store", "todo pedido a la fuente evita la copia de la red de Cloudflare");
      m.avanzar(metodo === "HEAD" ? 150 : 450);
      const estado = f.falla?.(metodo, a?.archivo) ?? (f.archivos.has(ruta) ? 200 : 404);
      if (estado !== 200) return new Response(metodo === "HEAD" ? null : "error", { status: estado });
      const x = f.archivos.get(ruta);
      return new Response(metodo === "HEAD" ? null : x.texto, { status: 200, headers: { etag: x.etag, "last-modified": x.modificado, "content-type": "application/octet-stream" } });
    });
    return f;
  };
  /** Los tres archivos como estaban a mediodía: dos pasos de NOAA-20, uno de NOAA-21 y uno de Aqua. */
  const mediodia = (f) => {
    f.poner(N20, csv(CAB_VIIRS, viirs(...JALISCO, "2026-12-06", "0711"), viirs(...JALISCO_2, "2026-12-06", "0711", "N20", "high", 12.75), viirs(...CHIAPAS, "2026-12-06", "0849"), viirs(...TEXAS, "2026-12-06", "0849"), viirs(...GUATEMALA, "2026-12-06", "0849"), viirs(...BORDE_JALISCO, "2026-12-06", "0711")));
    f.poner(N21, csv(CAB_VIIRS, viirs(...YUCATAN, "2026-12-06", "0752", "N21"), viirs(...GOLFO, "2026-12-06", "0752", "N21")));
    f.poner(MODIS, csv(CAB_MODIS, modis(...CAMPECHE, "2026-12-06", "1042"), "ilegible,,,"));
  };
  const db = () => mundo.env.DB_PLATAFORMA;
  const focos = async () => (await db().prepare("SELECT COUNT(*) AS n FROM focos_calor").first()).n;
  const ctx = () => ({ fetch: mundo.interno, signal: new AbortController().signal });

  test("está en el catálogo como fuente oficial por evento, sin llave y sin cupo", async () => {
    mundo = await montar("2026-12-06T12:00:00.000Z");
    const f = (await mundo.api("/api/v1/fuentes")).fuentes.find((x) => x.dato === "focos-calor");
    assert.deepEqual([f.escalon.numero, f.activa, f.motivo_inactiva, f.relojes.fuente_tipo, f.relojes.fuente_ms, f.relojes.latencia_fuente_ms, f.relojes.refresco_ms, f.cupo], [2, true, null, "evento", null, 14_400_000, 300_000, { diario: null, pedidos_por_dia: 288 }]);
    assert.match(f.condiciones.atribucion, /NASA FIRMS/);
    assert.match(f.escalon.motivo, /CONABIO/);
  });

  test("la primera lectura baja los tres archivos, guarda solo lo que cae en México y no inventa latencias", async () => {
    mundo = await montar("2026-12-06T12:00:00.000Z"); const f = firms(mundo); mediodia(f);
    const uno = await leerFocos(mundo.env, new Date(mundo.ahora()), ctx());
    assert.deepEqual([uno.items, uno.nuevos, uno.evento, uno.detalle], [6, 6, undefined, "cambiaron viirs-noaa20, viirs-noaa21, modis; 6 focos en México en los archivos, 6 nuevos, carga inicial sin latencia, 1 filas ilegibles"]);
    assert.deepEqual([f.cuenta("HEAD"), f.cuenta("GET")], [3, 3]);
    const filas = (await db().prepare("SELECT satelite, entidad, borde, municipio, municipio_borde, confianza, frp_mw, latencia_s, visto_en FROM focos_calor ORDER BY satelite, adquirido_en, lat").all()).results;
    assert.deepEqual(filas.map((r) => [r.satelite, r.entidad, r.borde, r.latencia_s]), [["A", "04", 0, null], ["N20", "14", 1, null], ["N20", "14", 0, null], ["N20", "14", 0, null], ["N20", "07", 0, null], ["N21", "31", 0, null]]);
    assert.deepEqual(filas.map((r) => [r.municipio, r.municipio_borde]), [["04004", 0], ["14043", 1], ["14097", 0], ["14097", 0], ["07094", 0], ["31042", 0]]);
    assert.deepEqual([...new Set(filas.map((r) => r.visto_en))], ["2026-12-06T12:00:00.000Z"]);
    const archivos = (await db().prepare("SELECT archivo, version, filas, en_mexico, fuera, ilegibles, adquirido_max FROM focos_archivos ORDER BY archivo").all()).results;
    assert.deepEqual(archivos, [
      { archivo: "modis", version: '"v3"', filas: 2, en_mexico: 1, fuera: 0, ilegibles: 1, adquirido_max: "2026-12-06T10:42:00.000Z" },
      { archivo: "viirs-noaa20", version: '"v1"', filas: 6, en_mexico: 4, fuera: 2, ilegibles: 0, adquirido_max: "2026-12-06T08:49:00.000Z" },
      { archivo: "viirs-noaa21", version: '"v2"', filas: 2, en_mexico: 1, fuera: 1, ilegibles: 0, adquirido_max: "2026-12-06T07:52:00.000Z" },
    ]);
  });

  test("mientras los archivos no cambian solo pregunta: tres pedidos de cabeceras y ninguna bajada", async () => {
    mundo = await montar("2026-12-06T12:00:00.000Z"); const f = firms(mundo); mediodia(f);
    await leerFocos(mundo.env, new Date(mundo.ahora()), ctx());
    mundo.avanzar(300_000); f.pedidos.length = 0;
    const dos = await leerFocos(mundo.env, new Date(mundo.ahora()), ctx());
    assert.deepEqual([dos.items, dos.nuevos, dos.evento, dos.detalle, f.pedidos.sort(), await focos()], [6, 0, undefined, "sin cambios en los 3 archivos", ["HEAD modis", "HEAD viirs-noaa20", "HEAD viirs-noaa21"], 6]);
  });

  test("si la fuente vuelve a publicar un archivo con el mismo contenido, no lo baja y anota la fecha nueva", async () => {
    mundo = await montar("2026-12-06T12:00:00.000Z"); const f = firms(mundo); mediodia(f);
    await leerFocos(mundo.env, new Date(mundo.ahora()), ctx());
    mundo.poner(Date.parse("2026-12-06T12:41:07.000Z")); f.republicar(N20);
    mundo.poner(Date.parse("2026-12-06T12:45:00.250Z")); f.pedidos.length = 0;
    const r = await leerFocos(mundo.env, new Date(mundo.ahora()), ctx());
    assert.deepEqual([r.nuevos, r.detalle, f.cuenta("GET")], [0, "sin cambios en los 3 archivos; la fuente volvió a publicar viirs-noaa20 con el mismo contenido", 0]);
    const a = (await db().prepare("SELECT archivo, version, modificado, leido_en FROM focos_archivos ORDER BY archivo").all()).results;
    assert.deepEqual(a.map((x) => [x.archivo, x.version, x.modificado.slice(11, 19), x.leido_en.slice(11, 19)]), [["modis", '"v3"', "12:00:00", "12:00:00"], ["viirs-noaa20", '"v1"', "12:41:07", "12:00:00"], ["viirs-noaa21", '"v2"', "12:00:00", "12:00:00"]]);
  });

  test("cuando un archivo cambia baja solo ese, guarda lo nuevo y mide cuánto tardó la fuente en entregarlo", async () => {
    mundo = await montar("2026-12-06T12:00:00.000Z"); const f = firms(mundo); mediodia(f);
    await leerFocos(mundo.env, new Date(mundo.ahora()), ctx());
    mundo.poner(Date.parse("2026-12-06T12:45:00.250Z")); f.pedidos.length = 0;
    // NOAA-20 publica su paso de las 10:30: dos focos nuevos. Los de antes siguen en el archivo.
    f.poner(N20, csv(CAB_VIIRS, viirs(...JALISCO, "2026-12-06", "0711"), viirs(...CHIAPAS, "2026-12-06", "0849"), viirs(...OAXACA, "2026-12-06", "1030"), viirs(...MICHOACAN, "2026-12-06", "1032"), viirs(...TEXAS, "2026-12-06", "1030")));
    const r = await leerFocos(mundo.env, new Date(mundo.ahora()), ctx());
    assert.deepEqual([r.items, r.nuevos, r.evento, r.detalle], [6, 2, { n: 2, latencia_max_ms: 8_100_000 }, "cambiaron viirs-noaa20; 6 focos en México en los archivos, 2 nuevos, latencia máxima 2 h 15 min"]);
    assert.deepEqual(f.pedidos.sort(), ["GET viirs-noaa20", "HEAD modis", "HEAD viirs-noaa20", "HEAD viirs-noaa21"]);
    const nuevos = (await db().prepare("SELECT entidad, adquirido_en, visto_en, latencia_s FROM focos_calor WHERE latencia_s IS NOT NULL ORDER BY adquirido_en").all()).results;
    assert.deepEqual(nuevos, [{ entidad: "20", adquirido_en: "2026-12-06T10:30:00.000Z", visto_en: "2026-12-06T12:45:00.250Z", latencia_s: 8100 }, { entidad: "16", adquirido_en: "2026-12-06T10:32:00.000Z", visto_en: "2026-12-06T12:45:00.250Z", latencia_s: 7980 }]);
    assert.equal(await focos(), 8, "lo que salió del archivo sigue en custodia");
  });

  test("si llega una versión anterior a la que ya se tiene (una copia atrasada), no se baja ni se retrocede", async () => {
    mundo = await montar("2026-12-06T12:00:00.000Z"); const f = firms(mundo); mediodia(f);
    await leerFocos(mundo.env, new Date(mundo.ahora()), ctx());
    const vieja = { ...f.archivos.get(N21.ruta) };
    mundo.poner(Date.parse("2026-12-06T12:45:00.250Z"));
    f.poner(N21, csv(CAB_VIIRS, viirs(...YUCATAN, "2026-12-06", "0752", "N21"), viirs(...OAXACA, "2026-12-06", "1034", "N21")));
    assert.equal((await leerFocos(mundo.env, new Date(mundo.ahora()), ctx())).nuevos, 1);
    // Así pasó en producción el 6 de diciembre: quince minutos después de leer la versión nueva, volvió la anterior.
    const nueva = f.archivos.get(N21.ruta); f.archivos.set(N21.ruta, vieja);
    mundo.poner(Date.parse("2026-12-06T13:00:00.250Z")); f.pedidos.length = 0;
    const r = await leerFocos(mundo.env, new Date(mundo.ahora()), ctx());
    assert.deepEqual([r.items, r.nuevos, r.detalle, f.cuenta("GET")], [7, 0, "sin cambios en los 3 archivos; llegó una versión anterior de viirs-noaa21 y no se retrocede", 0]);
    const a = await db().prepare("SELECT version, modificado, en_mexico FROM focos_archivos WHERE archivo = 'viirs-noaa21'").first();
    assert.deepEqual([a.version, a.modificado.slice(11, 19), a.en_mexico, await focos()], [nueva.etag, "12:45:00", 2, 7]);
    // Y si la copia atrasada aparece al bajar (la pregunta por cabeceras sí vio la nueva), la lectura falla y no guarda nada.
    f.archivos.set(N21.ruta, nueva); mundo.poner(Date.parse("2026-12-06T13:05:00.250Z"));
    f.poner(N21, csv(CAB_VIIRS, viirs(...MICHOACAN, "2026-12-06", "1036", "N21")));
    const reciente = f.archivos.get(N21.ruta); let n = 0;
    Object.defineProperty(f.archivos, "get", { configurable: true, value: (ruta) => (ruta === N21.ruta && ++n > 1 ? vieja : Map.prototype.get.call(f.archivos, ruta)) });
    await assert.rejects(leerFocos(mundo.env, new Date(mundo.ahora()), ctx()), /llegó una versión anterior a la que ya se tiene/);
    delete f.archivos.get; assert.equal(await focos(), 7);
    assert.equal((await leerFocos(mundo.env, new Date(mundo.ahora()), ctx())).nuevos, 1);
    assert.equal((await db().prepare("SELECT version FROM focos_archivos WHERE archivo = 'viirs-noaa21'").first()).version, reciente.etag);
  });

  test("los focos guardados antes del cruce con municipios lo reciben en la siguiente lectura", async () => {
    mundo = await montar("2026-12-06T12:00:00.000Z"); const f = firms(mundo); mediodia(f);
    await leerFocos(mundo.env, new Date(mundo.ahora()), ctx());
    await db().prepare("UPDATE focos_calor SET municipio = NULL, municipio_borde = NULL").run();   // como quedaron los del 6 de diciembre
    mundo.avanzar(300_000);
    const r = await leerFocos(mundo.env, new Date(mundo.ahora()), ctx());
    assert.deepEqual([r.nuevos, r.detalle, f.cuenta("GET")], [0, "sin cambios en los 3 archivos; 6 focos de antes recibieron su municipio", 3]);
    const filas = (await db().prepare("SELECT municipio, municipio_borde FROM focos_calor ORDER BY satelite, adquirido_en, lat").all()).results;
    assert.deepEqual(filas.map((x) => [x.municipio, x.municipio_borde]), [["04004", 0], ["14043", 1], ["14097", 0], ["14097", 0], ["07094", 0], ["31042", 0]]);
    mundo.avanzar(300_000);
    assert.equal((await leerFocos(mundo.env, new Date(mundo.ahora()), ctx())).detalle, "sin cambios en los 3 archivos");
  });

  test("la migración deja una base anterior con las mismas columnas e índices que una nueva", () => {
    const leer = (ruta) => readFileSync(new URL(`../src/focos/${ruta}`, import.meta.url), "utf8");
    const nueva = d1(leer("schema.sql")).sqlite;
    // La tabla como se creó en producción el 6 de diciembre de 2026, antes del cruce con municipios.
    const anterior = d1("CREATE TABLE focos_calor (satelite TEXT NOT NULL, adquirido_en TEXT NOT NULL, lat REAL NOT NULL, lon REAL NOT NULL, entidad TEXT NOT NULL, borde INTEGER NOT NULL, confianza TEXT, frp_mw REAL, brillo_k REAL, barrido_km REAL, trayecto_km REAL, dia_noche TEXT, version TEXT, visto_en TEXT NOT NULL, latencia_s INTEGER, PRIMARY KEY (satelite, adquirido_en, lat, lon)); CREATE INDEX focos_calor_adquirido ON focos_calor (adquirido_en); CREATE INDEX focos_calor_visto ON focos_calor (visto_en); INSERT INTO focos_calor (satelite, adquirido_en, lat, lon, entidad, borde, visto_en) VALUES ('N20', '2026-12-06T07:11:00.000Z', 20.5, -103.5, '14', 0, '2026-12-06T20:20:14.883Z');").sqlite;
    anterior.exec(leer("migracion-municipios.sql"));
    const forma = (b) => [b.prepare("SELECT name, type, \"notnull\", pk FROM pragma_table_info('focos_calor') ORDER BY cid").all().map((c) => ({ ...c })), b.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'focos_calor' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map((i) => i.name)];
    assert.deepEqual(forma(anterior), forma(nueva));
    assert.deepEqual({ ...anterior.prepare("SELECT entidad, municipio, municipio_borde FROM focos_calor").get() }, { entidad: "14", municipio: null, municipio_borde: null });
  });

  test("si la fuente falla, la lectura falla y no se guarda nada a medias", async () => {
    mundo = await montar("2026-12-06T12:00:00.000Z"); const f = firms(mundo); mediodia(f);
    f.falla = (metodo) => (metodo === "HEAD" ? 503 : null);
    await assert.rejects(leerFocos(mundo.env, new Date(mundo.ahora()), ctx()), /FIRMS respondió 503 al preguntar por/);
    f.falla = (metodo, archivo) => (metodo === "GET" && archivo === "modis" ? 500 : null);
    await assert.rejects(leerFocos(mundo.env, new Date(mundo.ahora()), ctx()), /FIRMS respondió 500 al bajar modis/);
    assert.deepEqual([await focos(), (await db().prepare("SELECT COUNT(*) AS n FROM focos_archivos").first()).n], [0, 0]);
    f.archivos.get(N21.ruta).texto = "<html>mantenimiento</html>"; f.falla = null;
    await assert.rejects(leerFocos(mundo.env, new Date(mundo.ahora()), ctx()), /viirs-noaa21 no trae las columnas esperadas/);
    assert.equal(await focos(), 0);
    mediodia(f);
    assert.equal((await leerFocos(mundo.env, new Date(mundo.ahora()), ctx())).nuevos, 6, "a la siguiente lectura se recupera completo");
  });

  test("con el pulso de producción: pregunta cada 5 minutos, queda fuera de clase por su fuente y el pulso corrige la latencia declarada", async () => {
    mundo = await montar("2026-12-06T12:00:00.000Z"); const f = firms(mundo); mediodia(f);
    const ciclos = await mundo.correr(130, [FOCOS], async (minuto) => {               // 12:00 a 14:09
      const hm = minuto.toISOString().slice(11, 16);
      // 12:43, NOAA-20 publica su paso de las 10:30. 13:42, NOAA-21 publica el suyo de las 09:34: más de las 4 horas declaradas.
      if (hm === "12:43") f.poner(N20, csv(CAB_VIIRS, viirs(...JALISCO, "2026-12-06", "0711"), viirs(...CHIAPAS, "2026-12-06", "0849"), viirs(...OAXACA, "2026-12-06", "1030"), viirs(...MICHOACAN, "2026-12-06", "1032")));
      if (hm === "13:42") f.poner(N21, csv(CAB_VIIRS, viirs(...YUCATAN, "2026-12-06", "0752", "N21"), viirs(...YUCATAN.map((v) => v + 0.01), "2026-12-06", "0934", "N21")));
    });
    assert.deepEqual([ciclos.filter((r) => r.fallas.length).length, ciclos.filter((r) => r.intentos).length, f.cuenta("HEAD"), f.cuenta("GET")], [0, 26, 78, 5]);
    const reportes = mundo.pedidos.filter((p) => p.metodo === "POST" && p.ruta === "/dpm/v1/resumenes" && p.estado === 200).map((p) => p.cuerpo.resumenes[0]);
    assert.deepEqual(reportes.filter((r) => r.eventos).map((r) => [r.minuto.slice(11, 16), r.observaciones, r.eventos, r.latencia_fuente_max_ms]), [["12:45", 2, 2, 8_100_000], ["13:45", 1, 1, 15_060_000]]);
    assert.deepEqual([reportes.length, reportes[0].observaciones, reportes[0].eventos], [26, 6, undefined]);

    const dato = await mundo.leer("/datos/datos-mexico/focos-calor");
    assert.deepEqual([dato.clase, dato.fuente_tipo, dato.relojes.refresco_peor_intervalo_ms, dato.relojes.fuente_ms, dato.modo], ["fuera-de-clase", "evento", 300_450, 15_060_000, "custodiado"]);
    const c = (await mundo.leer("/datos/datos-mexico/focos-calor/comprobaciones")).comprobaciones;
    assert.deepEqual([c[0].instante.slice(11, 16), c[0].refrescos_hora_vistos, c[0].refrescos_hora_reportados, c[0].resultado], ["14:00", 12, 12, "coincide"]);
    assert.deepEqual(c.filter((k) => k.instante >= "2026-12-06T13:00").map((k) => k.resultado).filter((x) => x !== "coincide"), []);

    const ahora = await mundo.api("/api/v1/focos/ahora");
    assert.deepEqual([ahora.total, ahora.truncado, ahora.focos.length, ahora.paso_mas_reciente, ahora.refresco_ms, ahora.ventana.horas], [9, false, 9, "2026-12-06T10:42:00.000Z", 300_000, 24]);
    assert.deepEqual(ahora.por_entidad, [{ clave: "14", nombre: "Jalisco", focos: 3 }, { clave: "31", nombre: "Yucatán", focos: 2 }, { clave: "04", nombre: "Campeche", focos: 1 }, { clave: "07", nombre: "Chiapas", focos: 1 }, { clave: "16", nombre: "Michoacán de Ocampo", focos: 1 }, { clave: "20", nombre: "Oaxaca", focos: 1 }]);
    assert.deepEqual(ahora.por_satelite, [{ satelite: "A", focos: 1 }, { satelite: "N20", focos: 6 }, { satelite: "N21", focos: 2 }]);
    assert.deepEqual(ahora.archivos.map((a) => [a.archivo, a.plataforma, a.resolucion_m, a.en_mexico, a.fuera, a.leido_en?.slice(11, 19)]), [["viirs-noaa20", "NOAA-20", 375, 4, 0, "12:45:00"], ["viirs-noaa21", "NOAA-21", 375, 2, 0, "13:45:00"], ["modis", "Aqua", 1000, 1, 0, "12:00:00"]]);
    assert.deepEqual(ahora.por_municipio.slice(0, 3), [{ clave: "14097", nombre: "Tlajomulco de Zúñiga", entidad: "14", entidad_nombre: "Jalisco", focos: 2 }, { clave: "04004", nombre: "Champotón", entidad: "04", entidad_nombre: "Campeche", focos: 1 }, { clave: "07094", nombre: "Teopisca", entidad: "07", entidad_nombre: "Chiapas", focos: 1 }]);
    assert.deepEqual(ahora.por_municipio.map((m) => m.clave), ["14097", "04004", "07094", "14043", "16087", "20084", "31040", "31042"]);
    const tlajomulco = await mundo.api("/api/v1/focos/ahora?municipio=14097");
    assert.deepEqual([tlajomulco.total, tlajomulco.ventana.municipio, tlajomulco.por_entidad, tlajomulco.focos.map((x) => x.municipio)], [2, "14097", [{ clave: "14", nombre: "Jalisco", focos: 2 }], ["14097", "14097"]]);
    assert.deepEqual((await mundo.api("/api/v1/focos/serie?dias=2&municipio=14097")).dias.map((x) => [x.dia, x.focos]), [["2026-12-06", 2]]);
    assert.deepEqual(ahora.focos[0], { lat: 18.90123, lon: -90.40456, adquirido_en: "2026-12-06T10:42:00.000Z", satelite: "A", entidad: "04", borde: false, municipio: "04004", confianza: "31", frp_mw: 8.47, dia_noche: "D", visto_en: "2026-12-06T12:00:00.250Z", latencia_s: null, municipio_nombre: "Champotón" });
    assert.deepEqual([ahora.procedencia.escalon.numero, ahora.dpm.dato, /no necesariamente|no el lugar exacto/.test(ahora.procedencia.aviso)], [2, "focos-calor", true]);
    const jalisco = await mundo.api("/api/v1/focos/ahora?entidad=14&horas=8");
    assert.deepEqual([jalisco.total, jalisco.ventana.entidad, jalisco.por_entidad, jalisco.focos.filter((x) => x.borde).length], [3, "14", [{ clave: "14", nombre: "Jalisco", focos: 3 }], 1]);
    const serie = await mundo.api("/api/v1/focos/serie?dias=2");
    assert.deepEqual(serie.dias, [{ dia: "2026-12-06", focos: 9, latencia_s: { medidos: 3, minima: 7980, media: 10380, maxima: 15060 } }]);
    const cat = (await mundo.api("/api/v1/fuentes")).fuentes.find((x) => x.dato === "focos-calor");
    assert.deepEqual([cat.activa, cat.lecturas.ultima_hora], [true, { correctas: 12, fallidas: 0 }]);
  });
});

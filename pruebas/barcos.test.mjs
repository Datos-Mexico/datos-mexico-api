// Pruebas de la fuente de barcos del puerto de Veracruz (src/barcos/). El puerto es de mentira y sus páginas tienen la forma
// de las reales; además se leen tres recortes de los reportes reales del 7 de diciembre de 2026 (pruebas/datos/barcos-*.html).
// Nada sale a la red.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, describe, test } from "node:test";
import { montar } from "./pulso.mjs";
import { BARCOS_VERACRUZ, URL_ATRACADOS, URL_HISTORICO, URL_PROGRAMADOS, categoria, horaDelPuerto, interpretarAtracados, interpretarHistorico, interpretarProgramados, leerBarcos, tabla } from "../src/barcos/fuente.ts";
import { MUELLES, ubicacionDe } from "../src/barcos/muelles.ts";

const INICIO = "2026-12-07T18:20:00.000Z";
const T0 = Date.parse(INICIO), MIN = 60_000, HORA = 3_600_000;
const real = (archivo) => readFileSync(new URL(`./datos/${archivo}`, import.meta.url), "utf8");
/** Un instante como lo escribe el puerto: en hora del centro (UTC−6), con la hora sin cero a la izquierda. */
const local = (ms, conHora = true) => { const d = new Date(ms - 6 * HORA), dos = (n) => String(n).padStart(2, "0"); return `${dos(d.getUTCDate())}/${dos(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}${conHora ? ` ${d.getUTCHours()}:${dos(d.getUTCMinutes())}` : ""}`; };
const iso = (ms) => new Date(ms).toISOString();

const COL_A = ["Viaje", "Registro Aduana", "Buque", "Muelle", "País", "Agencia", "Fecha", "TRB", "Maniobrista", "Inicio Fondeo", "Fin Fondeo", "Descripción Carga"];
const COL_H = ["Viaje", "Registro Aduana", "Nombre del Buque", "Nombre del Muelle", "País", "Eslora", "Calado", "DC", "Descripción Carga", "Toneladas", "Origen", "Maniobrista", "Nombre Naviera", "ETA", "MANIF", "Planea", "TRB", "Arribo", "ETF", "Inicio Fondeo", "Fin Fondeo", "Atraque", "Desatraque", "Cruce escollera salida"];
const COL_P = ["Viaje", "Registro Aduana", "Fecha ETA", "Hora ETA", "Nombre del Buque", "Muelle", "País", "Eslora (m)", "Calado (m)", "D/C", "Descripción Carga", "Toneladas", "Origen", "Destino", "Permisionaria", "Agencia Naviera", "Manifiesto", "Planeación", "TRB", "Inicio Fondeo", "Fin Fondeo", "Manga (m)", "Término", "Muelle Planeado"];
/** Una página del puerto: una tabla con sus encabezados y, en los atracados, la hora del reporte. Las celdas vacías van como en las reales. */
const pagina = (columnas, renglones, sello) => `<html><body><form><div>Total de registros: <span>${renglones.length}</span> ${sello ? `Última actualización: <span id="hora">${sello}</span>` : ""}</div>
<table cellspacing="0" id="ContentPlaceHolder1_gv"><tr>${columnas.map((c) => `<th scope="col">${c.replace("í", "&#237;").replace("ó", "&#243;")}</th>`).join("")}</tr>
${renglones.map((r) => `<tr>${columnas.map((c) => `<td>${r[c] ?? "&nbsp;"}</td>`).join("")}</tr>`).join("\n")}</table></form></body></html>`;

// Cinco buques: dos de carga en la bahía vieja, un portacontenedores en la nueva, un remolcador y uno en reparación.
const escala = (viaje, buque, muelle, atraqueMs, extra = {}) => ({ Viaje: viaje, "Registro Aduana": String(1700 + Number(viaje) % 100), "Nombre del Buque": buque, "Nombre del Muelle": muelle, País: "PANAMA", Eslora: "180", Calado: "9.5", DC: "DC", Toneladas: "5000/0", Origen: "ESPA&#209;A", Maniobrista: "CICE/", "Nombre Naviera": "NAVIERA", ETA: local(atraqueMs - 30 * HORA), MANIF: "S", Planea: "S", TRB: "22000", Arribo: local(atraqueMs - 2 * HORA), Atraque: local(atraqueMs), ...extra });
const atracado = (e, extra = {}) => ({ Viaje: e.Viaje, "Registro Aduana": e["Registro Aduana"], Buque: e["Nombre del Buque"], Muelle: e["Nombre del Muelle"], País: e.País, Agencia: "AGENCIA", Fecha: e.Atraque, TRB: e.TRB, Maniobrista: e.Maniobrista, "Inicio Fondeo": e["Inicio Fondeo"], "Fin Fondeo": e["Fin Fondeo"], "Descripción Carga": e["Descripción Carga"], ...extra });
const programado = (viaje, buque, etaMs, extra = {}) => ({ Viaje: viaje, "Registro Aduana": "0", "Fecha ETA": local(etaMs, false), "Hora ETA": local(etaMs).split(" ")[1].padStart(5, "0"), "Nombre del Buque": buque, Muelle: "ND", País: "LIBERIA", "Eslora (m)": "231", "Calado (m)": "10", "D/C": "D/C", "Descripción Carga": "MERCANCIA GENERAL EN CONTENEDORES", Toneladas: "300/300", Origen: "MEXICO", Destino: "BAHAMAS", Permisionaria: "ICAVE/", "Agencia Naviera": "MSC", Manifiesto: "NO", Planeación: "NO", TRB: "36007", "Manga (m)": "32.28", Término: "LINEA", "Muelle Planeado": "N/P", ...extra });
const puerto = () => {
  const e1 = escala("261776", "SIDER MOMPOX", "1 S", T0 - 190 * HORA, { "Descripción Carga": "CARGA GENERAL", "Inicio Fondeo": local(T0 - 216 * HORA), "Fin Fondeo": local(T0 - 192 * HORA) });
  const e2 = escala("261747", "TORRENS", "6 N", T0 - 97 * HORA, { "Descripción Carga": "AUTOMOVILES", Eslora: "199.99" });
  const e3 = escala("261811", "PANAMA EXPRESS", "13 BAHIA NORTE", T0 - 27 * HORA, { "Descripción Carga": "CONTENEDORES ESPECIALIZADA", Maniobrista: "ICAVE/", Eslora: "270.07" });
  const e4 = escala("261600", "MARTY J.", "DIQUE N5 SUR", T0 - 144 * HORA, { Eslora: "121.9", Maniobrista: "TNG" });
  const viejo = escala("250101", "ONEGO ELBE", "2 N", T0 - 200 * 24 * HORA, { Desatraque: local(T0 - 198 * 24 * HORA), "Cruce escollera salida": local(T0 - 198 * 24 * HORA + 20 * MIN) });
  const remolcador = { Viaje: "250655", "Registro Aduana": "625", Buque: "SAAM HUASTECA", Muelle: "16 BAHIA NORTE", País: "MEXICO", Agencia: "CEVERTAM", Fecha: local(T0 - 60 * 24 * HORA), TRB: "381", "Descripción Carga": "ABANDERAMIENTO" };
  return {
    atracados: [atracado(e1), atracado(e2), atracado(e3), atracado(e4), remolcador],
    historico: [e1, e2, e3, e4, viejo, { ...escala("261900", "NOCTURNE", "N/D", T0), Atraque: "N/D N/D", Arribo: "ND ND" }],
    programados: [programado("261793", "MSC ZONDA III", T0 + 3 * HORA), programado("261851", "AMALIA", T0 + 30 * HORA, { "Inicio Fondeo": local(T0 - 40 * HORA, false), "Manga (m)": "30" }), programado("261811", "PANAMA EXPRESS", T0 - 28 * HORA, { "Manga (m)": "42.8" })],
  };
};

describe("lo que se entiende de los reportes del puerto", () => {
  test("las horas del puerto van en hora del centro y se guardan en UTC; lo que no es una hora, no lo es", () => {
    assert.equal(horaDelPuerto("07/12/2026 8:58"), "2026-12-07T14:58:00.000Z");
    assert.equal(horaDelPuerto("07/12/2026 12:07:05"), "2026-12-07T18:07:05.000Z");
    assert.equal(horaDelPuerto("31/12/2026 23:30"), "2027-01-01T05:30:00.000Z");
    assert.equal(horaDelPuerto("07/12/2026"), "2026-12-07T06:00:00.000Z");
    for (const no of ["N/D N/D", "ND ND", "", " ", null, undefined, "31/02/2026 10:00", "07/13/2026 10:00", "07/12/2026 24:00", "2026-12-07 10:00"]) assert.equal(horaDelPuerto(no), null, String(no));
  });
  test("la tabla: los acentos escapados se leen, el renglón que no cuadra se ignora y una página sin tabla no es un reporte", () => {
    const t = tabla("<table><tr><th>Pa&#237;s</th><th>Buque</th></tr><tr><td>ESPA&#209;A</td><td> <b>ONEGO&nbsp;ELBE</b> </td></tr><tr><td>solo una celda</td></tr><tr><td>M&Eacute;XICO</td><td>A &amp; B</td></tr></table>");
    assert.deepEqual(t, { columnas: ["País", "Buque"], renglones: [["ESPAÑA", "ONEGO ELBE"], ["MÉXICO", "A & B"]] });
    assert.throws(() => tabla("<html><body>El servicio no está disponible</body></html>"), /no trae tabla/);
  });
  test("el reporte real de atracados: 23 buques, la hora del reporte y cada campo en su lugar", () => {
    const { reporte_en, buques } = interpretarAtracados(real("barcos-atracados.html"));
    assert.deepEqual([buques.length, reporte_en], [23, "2026-12-07T18:19:39.000Z"]);
    assert.deepEqual(buques[0], { viaje: "261776", muelle: "1 S", registro: "1747", buque: "SIDER MOMPOX", pais: "PANAMA", agencia: "ROVESA", atraque: "2026-11-30T00:00:00.000Z", trb: 9989, maniobrista: "CICE", inicio_fondeo: "2026-11-28T19:42:00.000Z", fin_fondeo: "2026-11-29T22:13:00.000Z", carga: "CARGA GENERAL" });
    assert.deepEqual(buques.map((b) => categoria(b.carga, b.muelle, b.maniobrista)).reduce((m, c) => ({ ...m, [c]: (m[c] ?? 0) + 1 }), {}), { general: 5, contenedores: 1, servicio: 13, granel_agricola: 3, autos: 1 });
    assert.equal(buques.every((b) => b.muelle in MUELLES), true, "todos los muelles de la lista real están ubicados");
  });
  test("el histórico real: las escalas sin hora de atraque no entran, un viaje que cambió de muelle da dos, y el TORRENS ya salió", () => {
    const escalas = interpretarHistorico(real("barcos-historico.html"));
    assert.equal(escalas.length, 63);
    assert.deepEqual(escalas.filter((e) => e.viaje === "252075").map((e) => [e.buque, e.muelle, e.atraque, e.desatraque]), [["GREENWICH PARK", "7 E", "2026-01-02T20:20:00.000Z", "2026-01-06T22:29:00.000Z"], ["GREENWICH PARK", "7 E", "2026-01-08T21:35:00.000Z", "2026-01-09T05:48:00.000Z"]]);
    const torrens = escalas.find((e) => e.buque === "TORRENS" && e.atraque === "2026-12-03T17:35:00.000Z");
    assert.deepEqual([torrens.muelle, torrens.eslora_m, torrens.calado_m, torrens.toneladas, torrens.naviera, torrens.arribo, torrens.desatraque, torrens.cruce_salida], ["6 N", 199.99, 9.5, "505/1177", "TRANSMARINE", "2026-12-02T07:00:00.000Z", "2026-12-04T16:07:00.000Z", "2026-12-04T16:28:00.000Z"]);
  });
  test("los programados reales: la hora estimada sale de dos columnas, y el fondeo trae solo el día", () => {
    const programados = interpretarProgramados(real("barcos-programados.html"));
    assert.equal(programados.length, 18);
    assert.deepEqual([programados[0].buque, programados[0].eta, programados[0].eslora_m, programados[0].manga_m, programados[0].muelle, programados[0].muelle_planeado, programados[0].permisionaria], ["MSC ZONDA III", "2026-12-22T08:00:00.000Z", 231, 32.28, null, null, "CICE"]);
    const amalia = programados.find((p) => p.buque === "AMALIA");
    assert.deepEqual([amalia.inicio_fondeo, amalia.fin_fondeo, amalia.muelle_planeado], ["2026-12-05T06:00:00.000Z", "2026-12-07T06:00:00.000Z", "4 SP"]);
  });
  test("si el puerto quita una columna la lectura falla y dice cuál; si las cambia de orden, no pasa nada", () => {
    const p = puerto();
    assert.throws(() => interpretarAtracados(pagina(COL_A.filter((c) => c !== "Muelle"), p.atracados, "07/12/2026 12:20:00")), /cambió de forma: falta «Muelle»/);
    assert.throws(() => interpretarHistorico(pagina(COL_H.filter((c) => c !== "Atraque" && c !== "Desatraque"), p.historico)), /falta «Atraque», «Desatraque»/);
    assert.deepEqual(interpretarAtracados(pagina([...COL_A].reverse(), p.atracados, "07/12/2026 12:20:00")).buques.map((b) => b.buque), ["SIDER MOMPOX", "TORRENS", "PANAMA EXPRESS", "MARTY J.", "SAAM HUASTECA"]);
  });
  test("la carga, en siete grupos: por lo que dice el puerto y, si no dice, por quién opera y en qué muelle", () => {
    assert.deepEqual([
      categoria("CONTENEDORES ESPECIALIZADA", "13 BAHIA NORTE", "ICAVE"), categoria(null, "14 BAHIA NORTE", "ICAVE"), categoria("AUTOMOVILES", "6 N", "CICE/CPV"), categoria("GRANEL AGRICOLA ESPECIALIZADO", "5 S", "TCE"), categoria(null, "8 ESTE", "CARGILL"),
      categoria(null, "17 BAHIA NORTE", "OPEVER"), categoria("183,008.3 BLS DIESEL UBA", "PEMEX PTE", "PEMX"), categoria(null, "10 BAHIA NORTE", "ESJ RENOVABLE III"), categoria("CARGA GENERAL", "1 S", "CICE"), categoria(null, "2 N", "CICE"),
      categoria("REMOLCADOR", "2 ESTE", null), categoria("REPARACION BUQUE", "4 E", null), categoria(null, "DIQUE N5 SUR", "TNG"),
    ], ["contenedores", "contenedores", "autos", "granel_agricola", "granel_agricola", "granel_mineral", "fluidos", "fluidos", "general", "general", "servicio", "servicio", "servicio"]);
  });
  test("los muelles: cada cara tiene dos puntos dentro del puerto, y se dice cuáles salen de medidas oficiales", () => {
    for (const [nombre, m] of Object.entries(MUELLES)) for (const [lon, lat] of m.cara) assert.ok(lon > -96.18 && lon < -96.115 && lat > 19.195 && lat < 19.25, nombre);
    assert.deepEqual([ubicacionDe("4 NP"), ubicacionDe("9 SUR"), ubicacionDe("8 ESTE"), ubicacionDe("PEMEX OTE"), ubicacionDe("13 BAHIA NORTE"), ubicacionDe("DIQUE N5 SUR"), ubicacionDe("MUELLE QUE NO EXISTE")], ["por medidas oficiales", "por medidas oficiales", "por medidas oficiales", "por medidas oficiales", "estimada", "estimada", null]);
    assert.deepEqual([MUELLES["13 BAHIA NORTE"].bahia, MUELLES["4 NP"].bahia, MUELLES["DIQUE N5 SUR"].agua], ["norte", "sur", null]);
  });
});

describe("la fuente completa: lectura, custodia, retraso medido y cara pública", () => {
  let mundo;
  afterEach(() => mundo?.desmontar());
  /** El puerto de mentira. Entrega la lista en 2.7 s, el histórico en 8 y los programados en 1.2, como el real. `pto.falla(url)`
   *  puede devolver un código de error. */
  const fuente = (m, pto) => {
    pto.pedidos = [];
    m.externo("https://www.mediport.com.mx/", async (url, init) => {
      pto.pedidos.push({ url, copia: init.cache });
      m.avanzar(url === URL_HISTORICO ? 8_000 : url === URL_ATRACADOS ? 2_700 : 1_200);
      const codigo = pto.falla?.(url);
      if (codigo) return new Response("error", { status: codigo });
      if (url === URL_ATRACADOS) return new Response(pagina(COL_A, pto.atracados, local(m.ahora()) + ":00"));
      return new Response(url === URL_HISTORICO ? pagina(COL_H, pto.historico) : pagina(COL_P, pto.programados));
    });
    return pto;
  };
  const ctx = () => ({ fetch: mundo.interno, signal: new AbortController().signal });
  const leer = () => leerBarcos(mundo.env, new Date(mundo.ahora()), ctx());
  const db = () => mundo.env.DB_PLATAFORMA;
  const cuenta = async (tabla, donde = "1 = 1") => (await db().prepare(`SELECT COUNT(*) AS n FROM ${tabla} WHERE ${donde}`).first()).n;
  const urls = (pto) => pto.pedidos.map((p) => p.url.split("/").at(-1).replace(".aspx", ""));
  /** El buque `nombre` zarpa: el histórico le anota la salida a la hora `cuandoMs` (y el cruce de la escollera 20 minutos
   *  después, salvo que se pida que no) y deja de venir en la lista. */
  const zarpa = (pto, nombre, cuandoMs, { deLaLista = true, cruce = true } = {}) => {
    const e = pto.historico.find((x) => x["Nombre del Buque"] === nombre);
    e.Desatraque = local(cuandoMs); if (cruce) e["Cruce escollera salida"] = local(cuandoMs + 20 * MIN);
    if (deLaLista) pto.atracados = pto.atracados.filter((a) => a.Buque !== nombre);
  };

  test("está en el catálogo: escalón 2, por evento, una lectura cada 5 minutos, y sin latencia declarada porque el puerto no la da", async () => {
    mundo = await montar(INICIO);
    const f = (await mundo.api("/api/v1/fuentes")).fuentes.find((x) => x.dato === "barcos-veracruz");
    assert.deepEqual([f.escalon.numero, f.activa, f.relojes.fuente_tipo, f.relojes.fuente_ms, f.relojes.latencia_fuente_ms, f.relojes.refresco_ms, f.cupo], [2, true, "evento", null, null, 300_000, { diario: null, pedidos_por_dia: 288 }]);
    assert.match(f.condiciones.licencia, /no|ni/i);
    assert.match(f.condiciones.atribucion, /ASIPONA Veracruz/);
    assert.equal(BARCOS_VERACRUZ.ficha.plazo_ms, 40_000);
  });

  test("la primera lectura conoce la lista, el histórico y los programados; de lo que ya estaba no inventa retrasos", async () => {
    mundo = await montar(INICIO); const pto = fuente(mundo, puerto());
    const uno = await leer();
    assert.deepEqual([uno.items, uno.nuevos, uno.evento], [5, 0, undefined]);
    assert.equal(uno.detalle, "5 buques en la lista de atracados (primera lectura); histórico: 5 escalas, 0 movimientos nuevos; 3 programados");
    assert.deepEqual(pto.pedidos, [{ url: URL_ATRACADOS, copia: "no-store" }, { url: URL_HISTORICO, copia: "no-store" }, { url: URL_PROGRAMADOS, copia: "no-store" }]);
    assert.deepEqual([await cuenta("barcos_atracados"), await cuenta("barcos_atracados", "inicial = 1 AND en_lista = 1"), await cuenta("barcos_escalas"), await cuenta("barcos_programados"), await cuenta("barcos_lecturas")], [5, 5, 5, 3, 1]);
    // Cada escala deja sus movimientos: las cuatro vigentes, arribo y atraque (una con fondeo: dos más); la vieja, cuatro.
    assert.deepEqual([await cuenta("barcos_movimientos"), await cuenta("barcos_movimientos", "inicial = 1 AND retraso_s IS NULL")], [14, 14]);
    const lectura = await db().prepare("SELECT * FROM barcos_lecturas").first();
    assert.deepEqual({ ...lectura }, { leido_en: INICIO, reporte_en: "2026-12-07T18:20:00.000Z", atracados: 5, entraron: 0, salieron: 0, historico: 1, escalas: 5, movimientos: 0, programados: 3 });
    // Las medidas de cada buque se juntan de lo que el puerto ha dicho de él: la eslora del histórico y la manga de los programados.
    assert.deepEqual((await db().prepare("SELECT buque, eslora_m, manga_m FROM barcos_buques WHERE buque IN ('PANAMA EXPRESS', 'TORRENS', 'AMALIA') ORDER BY buque").all()).results, [{ buque: "AMALIA", eslora_m: 231, manga_m: 30 }, { buque: "PANAMA EXPRESS", eslora_m: 231, manga_m: 42.8 }, { buque: "TORRENS", eslora_m: 199.99, manga_m: null }]);
  });

  test("sin cambios solo se pide la lista: 25 KB cada 5 minutos; el histórico, en la primera lectura de cada hora", async () => {
    mundo = await montar(INICIO); const pto = fuente(mundo, puerto());   // 18:20
    await leer(); pto.pedidos.length = 0;
    const detalles = [];
    for (let i = 1; i <= 12; i++) { mundo.poner(T0 + i * 5 * MIN); const r = await leer(); assert.deepEqual([r.items, r.nuevos], [5, 0]); detalles.push(r.detalle); }
    const soloLista = "5 buques en la lista de atracados, 0 entraron y 0 salieron";
    // 18:25 a 18:55, solo la lista; 19:00, la lista y el histórico; 19:05 a 19:15, solo la lista; 19:20, la lista y los programados.
    assert.deepEqual(detalles, [...Array(7).fill(soloLista), `${soloLista}; histórico: 5 escalas, 0 movimientos nuevos`, ...Array(3).fill(soloLista), `${soloLista}; 3 programados`]);
    assert.deepEqual(urls(pto), [...Array(8).fill("BuquesAtracados"), "HistoricoBuques", ...Array(4).fill("BuquesAtracados"), "BuquesProgramados"]);
    assert.deepEqual([await cuenta("barcos_lecturas"), await cuenta("barcos_lecturas", "historico = 1"), await cuenta("barcos_lecturas", "programados IS NOT NULL"), await cuenta("barcos_movimientos")], [13, 2, 2, 14]);
    // Si el histórico se acaba de leer porque la lista cambió, la lectura en punto no lo repite.
    zarpa(pto, "TORRENS", T0 + 96 * MIN); mundo.poner(T0 + 98 * MIN); pto.pedidos.length = 0;   // 19:58
    await leer(); mundo.poner(T0 + 100 * MIN); await leer();                                    // 20:00
    assert.deepEqual(urls(pto), ["BuquesAtracados", "HistoricoBuques", "BuquesAtracados"]);
  });

  test("un buque zarpa: sale de la lista, el histórico se lee en esa misma lectura y el retraso de la salida queda medido", async () => {
    mundo = await montar(INICIO); const pto = fuente(mundo, puerto());
    await leer();
    // El PANAMA EXPRESS desatraca a las 18:31 UTC y cruza la escollera a las 18:51; el puerto lo captura antes de las 18:55.
    zarpa(pto, "PANAMA EXPRESS", T0 + 11 * MIN);
    mundo.poner(T0 + 35 * MIN);
    const r = await leer();
    assert.deepEqual([r.items, r.nuevos, r.evento], [4, 3, { n: 2, latencia_max_ms: 24 * MIN }]);
    assert.equal(r.detalle, "4 buques en la lista de atracados, 0 entraron y 1 salieron; histórico: 5 escalas, 2 movimientos nuevos, el más tardío con 24 min de retraso");
    const nuevos = (await db().prepare("SELECT tipo, cuando, muelle, buque, visto_en, retraso_s, inicial FROM barcos_movimientos WHERE inicial = 0 ORDER BY cuando").all()).results;
    assert.deepEqual(nuevos, [
      { tipo: "desatraque", cuando: iso(T0 + 11 * MIN), muelle: "13 BAHIA NORTE", buque: "PANAMA EXPRESS", visto_en: iso(T0 + 35 * MIN), retraso_s: 24 * 60, inicial: 0 },
      { tipo: "cruce_salida", cuando: iso(T0 + 31 * MIN), muelle: "13 BAHIA NORTE", buque: "PANAMA EXPRESS", visto_en: iso(T0 + 35 * MIN), retraso_s: 4 * 60, inicial: 0 },
    ]);
    const fuera = await db().prepare("SELECT en_lista, fuera_desde FROM barcos_atracados WHERE buque = 'PANAMA EXPRESS'").first();
    assert.deepEqual({ ...fuera }, { en_lista: 0, fuera_desde: iso(T0 + 35 * MIN) });
    assert.equal((await db().prepare("SELECT desatraque FROM barcos_escalas WHERE buque = 'PANAMA EXPRESS'").first()).desatraque, iso(T0 + 11 * MIN));
    // En la siguiente lectura ya no hay nada nuevo, y no se vuelve a contar.
    mundo.poner(T0 + 40 * MIN);
    assert.deepEqual([(await leer()).nuevos, await cuenta("barcos_movimientos", "inicial = 0")], [0, 2]);
  });

  test("un buque llega: entra en la lista y su arribo y su atraque quedan con el retraso con que el puerto los capturó", async () => {
    mundo = await montar(INICIO); const pto = fuente(mundo, puerto());
    await leer();
    const nueva = escala("261793", "MSC ZONDA III", "14 BAHIA NORTE", T0 + 2 * MIN, { "Descripción Carga": "CONTENEDORES", Maniobrista: "ICAVE/" });
    pto.historico.unshift(nueva); pto.atracados.push(atracado(nueva));
    mundo.poner(T0 + 10 * MIN);
    const r = await leer();
    assert.deepEqual([r.items, r.nuevos, r.evento], [6, 3, { n: 2, latencia_max_ms: 128 * MIN }]);
    assert.deepEqual((await db().prepare("SELECT tipo, retraso_s FROM barcos_movimientos WHERE inicial = 0 ORDER BY cuando").all()).results, [{ tipo: "arribo", retraso_s: 128 * 60 }, { tipo: "atraque", retraso_s: 8 * 60 }]);
    const visto = await db().prepare("SELECT visto_en, inicial, en_lista FROM barcos_atracados WHERE buque = 'MSC ZONDA III'").first();
    assert.deepEqual({ ...visto }, { visto_en: iso(T0 + 10 * MIN), inicial: 0, en_lista: 1 });
  });

  test("la lista no siempre va al día: un buque que el histórico ya da por salido sigue en ella, y la API lo dice", async () => {
    mundo = await montar(INICIO); const pto = fuente(mundo, puerto());
    // Como el TORRENS del 7 de diciembre de 2026: el histórico le anota la salida y la lista lo sigue trayendo.
    zarpa(pto, "TORRENS", T0 - 74 * HORA, { deLaLista: false });
    await leer();
    const ahora = await mundo.api("/api/v1/barcos/veracruz/ahora");
    assert.deepEqual(ahora.totales, { en_lista: 5, con_salida_registrada: 1, atracados: 4, de_carga: 2, de_servicio: 2, atraques_24h: 0, salidas_24h: 0, programados_hoy: 1, fondeados: 1 });
    const torrens = ahora.atracados.find((a) => a.buque === "TORRENS");
    assert.deepEqual([torrens.salida_registrada, torrens.categoria, torrens.muelle, torrens.bahia, torrens.ubicacion, torrens.eslora_m, torrens.manga_m, torrens.inicial], [iso(T0 - 74 * HORA), "autos", "6 N", "sur", "por medidas oficiales", 199.99, null, true]);
    assert.match(ahora.procedencia.aviso, /no siempre va al día/);
    // Cuando por fin sale de la lista, no hay movimiento nuevo que medir: la salida ya se conocía.
    pto.atracados = pto.atracados.filter((a) => a.Buque !== "TORRENS");
    mundo.poner(T0 + 5 * MIN);
    const r = await leer();
    assert.deepEqual([r.items, r.nuevos, r.evento], [4, 1, undefined]);
  });

  test("si el histórico falla, la lectura de la lista vale y se vuelve a intentar en la siguiente", async () => {
    mundo = await montar(INICIO); const pto = fuente(mundo, puerto());
    pto.falla = (url) => (url === URL_HISTORICO ? 500 : null);
    const uno = await leer();
    assert.equal(uno.detalle, "5 buques en la lista de atracados (primera lectura); no se pudo leer el histórico: el puerto de Veracruz respondió 500 al pedir el histórico; 3 programados");
    assert.deepEqual([uno.items, await cuenta("barcos_atracados"), await cuenta("barcos_escalas"), await cuenta("barcos_lecturas", "historico = 1")], [5, 5, 0, 0]);
    pto.falla = null; pto.pedidos.length = 0;
    mundo.poner(T0 + 5 * MIN);
    assert.equal((await leer()).detalle, "5 buques en la lista de atracados, 0 entraron y 0 salieron; histórico: 5 escalas, 0 movimientos nuevos");
    assert.deepEqual([urls(pto), await cuenta("barcos_escalas"), await cuenta("barcos_movimientos", "inicial = 1")], [["BuquesAtracados", "HistoricoBuques"], 5, 14]);
  });

  test("un corte pasajero con el servidor del puerto (525) se reintenta una vez en la misma lectura, y se dice", async () => {
    mundo = await montar(INICIO); const pto = fuente(mundo, puerto());
    await leer();
    // La conexión falla una vez al pedir la lista: el segundo pedido entra y la lectura vale.
    mundo.poner(T0 + 5 * MIN); pto.pedidos.length = 0;
    let cortes = 1; pto.falla = (url) => (url === URL_ATRACADOS && cortes-- > 0 ? 525 : null);
    assert.equal((await leer()).detalle, "5 buques en la lista de atracados, 0 entraron y 0 salieron; los atracados: al segundo intento (el primero, 525)");
    assert.deepEqual([urls(pto), await cuenta("barcos_lecturas")], [["BuquesAtracados", "BuquesAtracados"], 2]);
    // Dos cortes seguidos: la lectura falla, con dos pedidos y no más.
    mundo.poner(T0 + 10 * MIN); pto.pedidos.length = 0; pto.falla = () => 525;
    await assert.rejects(leer(), /respondió 525 al pedir los atracados/);
    assert.deepEqual([urls(pto), await cuenta("barcos_lecturas")], [["BuquesAtracados", "BuquesAtracados"], 2]);
    // Un error que no es un corte (el reporte no existe) no se reintenta.
    pto.pedidos.length = 0; pto.falla = () => 404;
    await assert.rejects(leer(), /respondió 404 al pedir los atracados/);
    assert.deepEqual(urls(pto), ["BuquesAtracados"]);
    // El histórico también se reintenta, y la lectura lo cuenta.
    mundo.poner(T0 + 65 * MIN); pto.pedidos.length = 0; cortes = 1; pto.falla = (url) => (url === URL_HISTORICO && cortes-- > 0 ? 522 : null);
    const hora = await leer();
    assert.match(hora.detalle, /el histórico: al segundo intento \(el primero, 522\); histórico: 5 escalas/);
    assert.deepEqual(urls(pto).filter((u) => u === "HistoricoBuques").length, 2);
  });

  test("una lista vacía cuando había buques es una falla del reporte: no se da de baja a nadie", async () => {
    mundo = await montar(INICIO); const pto = fuente(mundo, puerto());
    await leer();
    const guardados = pto.atracados; pto.atracados = [];
    mundo.poner(T0 + 5 * MIN);
    await assert.rejects(leer(), /entregó la lista de atracados vacía y había 5/);
    assert.deepEqual([await cuenta("barcos_atracados", "en_lista = 1"), await cuenta("barcos_lecturas")], [5, 1]);
    pto.atracados = guardados; pto.falla = () => 503;
    await assert.rejects(leer(), /respondió 503 al pedir los atracados/);
    assert.equal(await cuenta("barcos_atracados", "en_lista = 1"), 5);
  });

  test("una hora que el puerto anota adelantada se guarda, pero no cuenta como retraso medido", async () => {
    mundo = await montar(INICIO); const pto = fuente(mundo, puerto());
    await leer();
    // A las 18:25 UTC el puerto ya le anota al TORRENS un desatraque para las 19:10.
    zarpa(pto, "TORRENS", T0 + 50 * MIN, { cruce: false });
    mundo.poner(T0 + 5 * MIN);
    const r = await leer();
    assert.deepEqual([r.nuevos, r.evento, r.detalle], [2, undefined, "4 buques en la lista de atracados, 0 entraron y 1 salieron; histórico: 5 escalas, 1 movimientos nuevos"]);
    assert.deepEqual({ ...(await db().prepare("SELECT tipo, retraso_s, inicial FROM barcos_movimientos WHERE inicial = 0").first()) }, { tipo: "desatraque", retraso_s: -45 * 60, inicial: 0 });
    assert.deepEqual((await mundo.api("/api/v1/barcos/veracruz/ahora")).retraso, { medidos: 0, mediana_s: null, maximo_s: null, ultimo_movimiento: iso(T0 + 50 * MIN) });
  });

  test("un cambio de muelle: el mismo viaje sale de un muelle y entra en otro, y el histórico trae dos escalas", async () => {
    mundo = await montar(INICIO); const pto = fuente(mundo, puerto());
    await leer();
    // El MARTY J. sale del dique a las 18:22 UTC y atraca en el muelle de alistamiento a las 19:05.
    zarpa(pto, "MARTY J.", T0 + 2 * MIN);
    const mudanza = escala("261600", "MARTY J.", "ALIST. PTE NORTE", T0 + 45 * MIN, { Eslora: "121.9", Maniobrista: "TNG", Arribo: pto.historico.find((x) => x["Nombre del Buque"] === "MARTY J.").Arribo });
    pto.historico.unshift(mudanza); pto.atracados.push(atracado(mudanza));
    mundo.poner(T0 + 50 * MIN);
    const r = await leer();
    assert.deepEqual([r.items, r.detalle], [5, "5 buques en la lista de atracados, 1 entraron y 1 salieron; histórico: 6 escalas, 3 movimientos nuevos, el más tardío con 48 min de retraso"]);
    assert.deepEqual((await db().prepare("SELECT muelle, atraque, desatraque FROM barcos_escalas WHERE viaje = '261600' ORDER BY atraque").all()).results, [
      { muelle: "DIQUE N5 SUR", atraque: iso(T0 - 144 * HORA), desatraque: iso(T0 + 2 * MIN) }, { muelle: "ALIST. PTE NORTE", atraque: iso(T0 + 45 * MIN), desatraque: null },
    ]);
    // El arribo del viaje es el mismo en las dos escalas: no se cuenta dos veces.
    assert.equal(await cuenta("barcos_movimientos", "viaje = '261600' AND tipo = 'arribo'"), 1);
  });

  test("con el pulso de producción: lee cada 5 minutos, reporta el retraso medido y queda fuera de clase porque su fuente no declara latencia", async () => {
    mundo = await montar("2026-12-07T18:00:00.000Z"); const pto = fuente(mundo, puerto());
    // El PANAMA EXPRESS desatraca a las 18:25 y el puerto lo captura a las 18:27; el cruce de la escollera (18:45), a las 18:47.
    const ciclos = await mundo.correr(75, [BARCOS_VERACRUZ], (minuto) => {
      const hora = minuto.toISOString().slice(11, 16);
      if (hora === "18:27") zarpa(pto, "PANAMA EXPRESS", Date.parse("2026-12-07T18:25:00.000Z"), { cruce: false });
      if (hora === "18:47") pto.historico.find((x) => x["Nombre del Buque"] === "PANAMA EXPRESS")["Cruce escollera salida"] = local(Date.parse("2026-12-07T18:45:00.000Z"));
    });
    assert.deepEqual([ciclos.filter((c) => c.intentos).length, ciclos.filter((c) => c.refrescos).length, ciclos.flatMap((c) => c.fallas)], [15, 15, []]);
    const reportes = mundo.pedidos.filter((p) => p.metodo === "POST" && p.ruta === "/dpm/v1/resumenes" && p.estado === 200).map((p) => p.cuerpo.resumenes[0]);
    assert.equal(reportes.length, 15);
    // La salida de las 18:25 se vio en la lectura de las 18:30, cuando la lista cambió: 5 minutos de retraso. El cruce de la
    // escollera de las 18:45 no cambia la lista: se vio hasta la lectura del histórico de las 19:00, con 15 minutos.
    assert.deepEqual(reportes.filter((r) => r.eventos).map((r) => [r.minuto.slice(11, 16), r.eventos, Math.round(r.latencia_fuente_max_ms / 60_000)]), [["18:30", 1, 5], ["19:00", 1, 15]]);
    const dato = await mundo.leer("/datos/datos-mexico/barcos-veracruz");
    assert.deepEqual([dato.clase, dato.fuente_tipo, dato.modo], ["fuera-de-clase", "evento", "custodiado"]);
    const comprobacion = await mundo.api("/api/v1/fuentes/barcos-veracruz/comprobacion");
    assert.equal(comprobacion.refrescos_ultima_hora, 12);
    const ahora = await mundo.api("/api/v1/barcos/veracruz/ahora");
    assert.deepEqual([ahora.totales.en_lista, ahora.totales.salidas_24h, ahora.retraso.medidos, ahora.dpm.dato, ahora.refresco_ms, ahora.lectura.historico_leido_en.slice(11, 16)], [4, 1, 2, "barcos-veracruz", 300_000, "19:00"]);
    assert.deepEqual(ahora.movimientos.slice(0, 2).map((m) => [m.tipo, m.buque, m.cuando.slice(11, 16), m.visto_en.slice(11, 16), m.retraso_s !== null]), [["cruce_salida", "PANAMA EXPRESS", "18:45", "19:00", true], ["desatraque", "PANAMA EXPRESS", "18:25", "18:30", true]]);
  });

  test("lo que trae cada atracado y los que vienen: el origen y las toneladas del histórico, y los programados que aún no llegan", async () => {
    mundo = await montar(INICIO); fuente(mundo, puerto());
    await leer();
    const ahora = await mundo.api("/api/v1/barcos/veracruz/ahora"), de = (b) => ahora.atracados.find((a) => a.buque === b);
    assert.deepEqual([de("SIDER MOMPOX").origen, de("SIDER MOMPOX").descarga_t, de("SIDER MOMPOX").carga_t], ["ESPAÑA", 5000, 0]);
    // El remolcador no tiene escala en el histórico: de él no se sabe.
    assert.deepEqual([de("SAAM HUASTECA").origen, de("SAAM HUASTECA").descarga_t, de("SAAM HUASTECA").carga_t], [null, null, null]);
    // Los que vienen, en el orden en que llegan. El PANAMA EXPRESS sigue entre los programados del puerto, pero ya atracó: no va.
    const p = await mundo.api("/api/v1/barcos/veracruz/programados");
    assert.deepEqual(p.programados.map((x) => [x.buque, x.eta, x.eslora_m, x.manga_m, x.categoria, x.muelle_planeado, x.origen, x.destino]), [["MSC ZONDA III", iso(T0 + 3 * HORA), 231, 32.28, "contenedores", null, "MEXICO", "BAHAMAS"], ["AMALIA", iso(T0 + 30 * HORA), 231, 30, "contenedores", null, "MEXICO", "BAHAMAS"]]);
    assert.equal(p.leido_en, INICIO); assert.ok(Date.parse(p.hasta) - (T0 + 72 * HORA) >= 0 && Date.parse(p.hasta) - (T0 + 72 * HORA) < 60_000);
    assert.deepEqual((await mundo.api("/api/v1/barcos/veracruz/programados?horas=12")).programados.map((x) => x.buque), ["MSC ZONDA III"]);
    assert.match(p.procedencia.aviso, /no un conteo propio ni posiciones medidas/);
  });

  test("las rutas: las escalas con sus horas, el resumen de esperas y estancias, y los muelles", async () => {
    mundo = await montar(INICIO); const pto = fuente(mundo, puerto());
    zarpa(pto, "TORRENS", T0 - 74 * HORA, { deLaLista: false });
    await leer();
    const escalas = await mundo.api("/api/v1/barcos/veracruz/escalas?dias=30");
    assert.deepEqual([escalas.escalas.length, escalas.truncado, escalas.escalas.map((e) => e.buque)], [4, false, ["PANAMA EXPRESS", "TORRENS", "MARTY J.", "SIDER MOMPOX"]]);
    const sider = escalas.escalas.at(-1);
    assert.deepEqual([sider.muelle, sider.bahia, sider.categoria, sider.origen, sider.maniobrista, sider.espera_h, sider.estancia_h, sider.inicio_fondeo, sider.fin_fondeo], ["1 S", "sur", "general", "ESPAÑA", "CICE", 24, null, iso(T0 - 216 * HORA), iso(T0 - 192 * HORA)]);
    assert.deepEqual([escalas.escalas[1].estancia_h, escalas.escalas[1].desatraque], [23, iso(T0 - 74 * HORA)]);
    assert.equal((await mundo.api("/api/v1/barcos/veracruz/escalas?dias=400")).escalas.length, 5);
    const resumen = await mundo.api("/api/v1/barcos/veracruz/resumen");
    assert.deepEqual([resumen.escalas, resumen.espera, resumen.estancia], [5, { escalas: 1, proporcion: 0.2, mediana_h: 24, una_de_cada_diez_h: 24, maxima_h: 24 }, { escalas: 2, mediana_h: 35.5 }]);
    assert.deepEqual(resumen.por_mes, [{ mes: "2026-05", atraques: 1 }, { mes: "2026-11", atraques: 1 }, { mes: "2026-12", atraques: 3 }]);
    assert.deepEqual(resumen.por_categoria.map((c) => [c.categoria, c.escalas, c.espera_mediana_h]), [["general", 2, 24], ["autos", 1, null], ["contenedores", 1, null], ["servicio", 1, null]]);
    const muelles = await mundo.api("/api/v1/barcos/veracruz/muelles");
    assert.equal(muelles.muelles.length, Object.keys(MUELLES).length);
    assert.deepEqual(muelles.muelles.find((m) => m.muelle === "4 NP"), { muelle: "4 NP", bahia: "sur", cara: MUELLES["4 NP"].cara, agua: 328, ubicacion: "por medidas oficiales" });
    assert.match(muelles.procedencia.aviso, /no publica las coordenadas/);
    // Los 30 días de atraques terminan hoy, en el día del puerto, y cuentan lo que el histórico trae.
    const ahora = await mundo.api("/api/v1/barcos/veracruz/ahora");
    assert.deepEqual([ahora.por_dia.length, ahora.por_dia.at(-1), ahora.por_dia.filter((d) => d.atraques).map((d) => d.dia), ahora.retraso], [30, { dia: "2026-12-07", atraques: 0 }, ["2026-11-29", "2026-12-01", "2026-12-03", "2026-12-06"], { medidos: 0, mediana_s: null, maximo_s: null, ultimo_movimiento: iso(T0 - 27 * HORA) }]);
  });
});

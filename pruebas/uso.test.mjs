// Quién usa el observatorio: las lecturas de asistentes a nombre de una persona y las personas que reciben un dato en clase.
// Todo corre contra el Worker completo y el pulso de producción en memoria (pruebas/pulso.mjs). Nada sale a la red.
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { API, LLAVE, PULSO, montar } from "./pulso.mjs";
import { AGENTES, ASISTENTES, CATEGORIA_ASISTENTE, agenteDe, anotarLectura, contarLecturas, rutaLimpia } from "../src/uso/asistentes.ts";
import { DATOS_CONTADOS, METODO, anotarPersona, cerrarDias, contadoDe, datoDe, datosDe, huellaDe, olvidarMemoria, personasCon, tuvoClase, vieneDelObservatorio } from "../src/uso/personas.ts";
import { SITIO_API, usoDe } from "../src/uso/medio.ts";
import { ECOBICI } from "../src/ecobici/fuente.ts";
import { declaracion } from "../src/fuentes/molde.ts";

const worker = (await import("../src/index.ts")).default;
const CHATGPT = "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ChatGPT-User/1.0; +https://openai.com/bot";
const CLAUDE = "Mozilla/5.0 (compatible; Claude-User/1.0; +Claude-User@anthropic.com)";
const PERPLEXITY = "Mozilla/5.0 (compatible; Perplexity-User/1.0; +https://perplexity.ai/perplexity-user)";
const CHROME = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const SAFARI = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
const ASISTENTE = { verifiedBotCategory: CATEGORIA_ASISTENTE };

let mundo;
afterEach(() => { mundo?.desmontar(); mundo = undefined; olvidarMemoria(); });

/** Una visita a la API como la ve el Worker en producción: con lo que Cloudflare dice del visitante (`cf`) y sus cabeceras.
 *  Espera a que termine lo que el Worker deja para después de responder. */
async function visita(ruta, { cf, cabeceras = {}, metodo = "GET" } = {}) {
  const pedido = new Request(`${API}${ruta}`, { method: metodo, headers: cabeceras });
  if (cf) Object.defineProperty(pedido, "cf", { value: cf });
  const tareas = [];
  const r = await worker.fetch(pedido, mundo.env, { waitUntil: (p) => tareas.push(p), passThroughOnException() {} });
  await Promise.all(tareas);
  return r;
}
const todas = async (sql, ...p) => (await mundo.env.DB_PLATAFORMA.prepare(sql).bind(...p).all()).results;
const persona = (direccion, navegador, extra = {}) => ({ cabeceras: { "cf-connecting-ip": direccion, "user-agent": navegador, origin: "https://datosmexico.org", ...extra } });

describe("qué visita es de un asistente", () => {
  test("solo la que Cloudflare verifica como asistente; lo que la visita diga de sí misma no basta", () => {
    assert.deepEqual([agenteDe(CATEGORIA_ASISTENTE, CHATGPT), agenteDe(CATEGORIA_ASISTENTE, CLAUDE), agenteDe(CATEGORIA_ASISTENTE, PERPLEXITY)], ["ChatGPT-User", "Claude-User", "Perplexity-User"]);
    assert.equal(agenteDe(CATEGORIA_ASISTENTE, "Mozilla/5.0 (compatible; AsistenteNuevo/2.0)"), "otro");
    assert.equal(agenteDe(CATEGORIA_ASISTENTE, null), "otro");
    // Dice ser ChatGPT y Cloudflare no lo verificó, o lo verificó como otra cosa: no cuenta.
    for (const categoria of [undefined, null, "", "AI Crawler", "AI Search", "Search Engine Crawler", "ai assistant", true]) assert.equal(agenteDe(categoria, CHATGPT), null, String(categoria));
    assert.deepEqual(AGENTES.map((a) => [a.agente, a.operador, a.documento.startsWith("https://")]), [["ChatGPT-User", "OpenAI", true], ["Claude-User", "Anthropic", true], ["Perplexity-User", "Perplexity", true]]);
  });
  test("de la ruta se guarda la ruta: sin la consulta, que puede traer texto de quien pregunta", () => {
    assert.equal(rutaLimpia("https://api.datosmexico.org/api/v1/denue/unidades?q=farmacia+cerca+de+mi+casa&lat=19.4"), "/api/v1/denue/unidades");
    assert.equal(rutaLimpia("https://datosmexico.org"), "/");
    assert.equal(rutaLimpia("https://datosmexico.org/" + "a".repeat(400)).length, 200);
    assert.equal(rutaLimpia("no es una dirección"), "/");
  });
});

describe("la puerta de la API", () => {
  test("anota la lectura de un asistente que obtuvo respuesta, con su asistente y su ruta, y nada más", async () => {
    mundo = await montar("2026-12-08T15:00:00.000Z");
    const r = await visita("/api/v1/fuentes?orden=nombre", { cf: ASISTENTE, cabeceras: { "user-agent": CHATGPT, "cf-connecting-ip": "203.0.113.7" } });
    assert.equal(r.status, 200);
    assert.deepEqual(await todas("SELECT ocurrio, sitio, agente, ruta, contado_en FROM uso_asistentes"), [{ ocurrio: "2026-12-08T15:00:00.000Z", sitio: SITIO_API, agente: "ChatGPT-User", ruta: "/api/v1/fuentes", contado_en: null }]);
    await visita("/dpm/v1/estado", { cf: ASISTENTE, cabeceras: { "user-agent": CLAUDE } });
    await visita("/api/v1/fuentes", { cf: ASISTENTE, cabeceras: { "user-agent": "AsistenteNuevo/2.0" } });
    assert.deepEqual((await todas("SELECT agente, ruta FROM uso_asistentes ORDER BY id")).map((f) => `${f.agente} ${f.ruta}`), ["ChatGPT-User /api/v1/fuentes", "Claude-User /dpm/v1/estado", "otro /api/v1/fuentes"]);
    // Ni la dirección ni el navegador quedan en ninguna parte.
    assert.equal(JSON.stringify(await todas("SELECT * FROM uso_asistentes")).includes("203.0.113.7"), false);
    assert.equal((await todas("SELECT COUNT(*) AS n FROM uso_personas"))[0].n, 0);
  });
  test("no anota lo que no es una lectura: sin verificar, otros robots, una ruta que no existe, un envío, una ruta fuera de la API", async () => {
    mundo = await montar("2026-12-08T15:00:00.000Z");
    await visita("/api/v1/fuentes", { cabeceras: { "user-agent": CHATGPT } });                                         // dice ser ChatGPT; Cloudflare no lo verificó
    await visita("/api/v1/fuentes", { cf: { verifiedBotCategory: "AI Crawler" }, cabeceras: { "user-agent": "GPTBot/1.2" } });
    await visita("/api/v1/fuentes", { cf: { verifiedBotCategory: "AI Search" }, cabeceras: { "user-agent": "OAI-SearchBot/1.0" } });
    await visita("/api/v1/fuentes", { cf: { verifiedBotCategory: "Search Engine Crawler" }, cabeceras: { "user-agent": "Googlebot/2.1" } });
    assert.equal((await visita("/api/v1/fuentes/no-existe/comprobacion", { cf: ASISTENTE, cabeceras: { "user-agent": CHATGPT } })).status, 404);
    await visita("/dpm/v1/resumenes", { cf: ASISTENTE, cabeceras: { "user-agent": CHATGPT }, metodo: "POST" });
    assert.equal((await visita("/openapi.json", { cf: ASISTENTE, cabeceras: { "user-agent": CHATGPT } })).status, 200);
    assert.equal((await todas("SELECT COUNT(*) AS n FROM uso_asistentes"))[0].n, 0);
  });
  test("contar no cambia la respuesta ni la rompe: sin base donde anotar, la respuesta sale igual", async () => {
    mundo = await montar("2026-12-08T15:00:00.000Z");
    const antes = await (await visita("/api/v1/fuentes")).text();
    const buena = mundo.env.DB_PLATAFORMA, errores = [], consola = console.error; console.error = (...a) => errores.push(a.join(" "));
    try {
      const pedido = new Request(`${API}/api/v1/fuentes`, { headers: { "user-agent": CHATGPT } }); Object.defineProperty(pedido, "cf", { value: ASISTENTE });
      const tareas = [];
      // La base de la plataforma falla solo al anotar: la ruta ya respondió con la buena.
      const env = { ...mundo.env, DB_PLATAFORMA: new Proxy(buena, { get: (o, k) => (k === "prepare" ? (sql) => { if (sql.startsWith("INSERT INTO uso_asistentes")) throw new Error("sin base"); return o.prepare(sql); } : o[k]) }) };
      const r = await worker.fetch(pedido, env, { waitUntil: (p) => tareas.push(p), passThroughOnException() {} });
      await Promise.all(tareas);
      assert.deepEqual([r.status, await r.text() === antes], [200, true]);
      assert.equal(errores.some((e) => e.includes("sin base")), true);
    } finally { console.error = consola; }
  });
});

describe("la fuente: lecturas de asistentes, anotadas cuando ocurren y puestas al día dos veces por minuto", () => {
  test("está en el catálogo: escalón 1, por evento, dos cuentas por minuto", async () => {
    mundo = await montar("2026-12-08T15:00:00.000Z");
    const f = (await mundo.api("/api/v1/fuentes")).fuentes.find((x) => x.dato === "asistentes-lecturas");
    assert.deepEqual([f.escalon.numero, f.activa, f.relojes.fuente_tipo, f.relojes.fuente_ms, f.relojes.latencia_fuente_ms, f.relojes.refresco_ms, f.cupo], [1, true, "evento", null, 45_000, 30_000, { diario: null, pedidos_por_dia: 2880 }]);
    assert.match(f.escalon.motivo, /Cloudflare/);
    assert.equal(f.dpm.comprobacion, "https://api.datosmexico.org/api/v1/fuentes/asistentes-lecturas/comprobacion");
  });
  test("cada cuenta toma las lecturas que faltaban, mide cuánto esperó la más antigua y no las vuelve a contar", async () => {
    mundo = await montar("2026-12-08T15:00:00.000Z");
    const db = mundo.env.DB_PLATAFORMA, t = (s) => new Date(Date.parse("2026-12-08T15:00:00.000Z") + s * 1000);
    assert.deepEqual(await contarLecturas(mundo.env, t(20)), { items: 0, nuevos: 0, detalle: "sin lecturas de asistentes desde la cuenta anterior" });
    await anotarLectura(db, { ocurrio: t(21), sitio: "datosmexico.org", agente: "ChatGPT-User", ruta: "/unam" });
    await anotarLectura(db, { ocurrio: t(33.5), sitio: SITIO_API, agente: "Claude-User", ruta: "/api/v1/ecobici/ahora" });
    await anotarLectura(db, { ocurrio: t(41), sitio: "datosmexico.org", agente: "ChatGPT-User", ruta: "/" });       // ocurre después de la cuenta de las :40
    assert.deepEqual(await contarLecturas(mundo.env, t(40)), { items: 2, nuevos: 2, evento: { n: 2, latencia_max_ms: 19_000 }, detalle: "2 lecturas de asistentes; la más antigua esperó 19.0 s" });
    assert.deepEqual((await todas("SELECT ruta, contado_en FROM uso_asistentes ORDER BY id")).map((f) => [f.ruta, f.contado_en?.slice(17, 19) ?? null]), [["/unam", "40"], ["/api/v1/ecobici/ahora", "40"], ["/", null]]);
    assert.deepEqual(await contarLecturas(mundo.env, t(60)), { items: 1, nuevos: 1, evento: { n: 1, latencia_max_ms: 19_000 }, detalle: "1 lectura de asistentes; la más antigua esperó 19.0 s" });
    assert.equal((await contarLecturas(mundo.env, t(80))).items, 0);
    // Es una sola sentencia por cuenta, haya o no lecturas nuevas.
    const sentencias = [], base = mundo.env.DB_PLATAFORMA;
    const espia = { ...mundo.env, DB_PLATAFORMA: new Proxy(base, { get: (o, k) => (k === "prepare" ? (sql) => { sentencias.push(sql.split(" ")[0]); return o.prepare(sql); } : o[k]) }) };
    await anotarLectura(base, { ocurrio: t(90), sitio: "datosmexico.org", agente: "ChatGPT-User", ruta: "/unam" });
    assert.equal((await contarLecturas(espia, t(100))).items, 1); assert.equal((await contarLecturas(espia, t(120))).items, 0);
    assert.deepEqual(sentencias, ["UPDATE", "UPDATE"]);
  });
  test("con el pulso de producción: una hora de lecturas, clase DPM, la comprobación coincide y las cifras públicas son las contadas", async () => {
    mundo = await montar("2026-12-08T12:00:00.000Z");
    const db = mundo.env.DB_PLATAFORMA;
    // Al segundo 45 de cada minuto ChatGPT lee /unam; cada cinco minutos, además, Claude lee una ruta de la API.
    const ciclos = await mundo.correr(68, [ASISTENTES], async (minuto) => {
      const ocurrio = new Date(minuto.getTime() + 45_000);
      await anotarLectura(db, { ocurrio, sitio: "datosmexico.org", agente: "ChatGPT-User", ruta: "/unam" });
      if (minuto.getUTCMinutes() % 5 === 0) await anotarLectura(db, { ocurrio, sitio: SITIO_API, agente: "Claude-User", ruta: "/api/v1/ecobici/ahora" });
    });   // 12:00 a 13:07
    assert.equal(ciclos.filter((r) => r.fallas.length).length, 0);
    assert.deepEqual(ciclos.at(-1), { dato: "asistentes-lecturas", minuto: "2026-12-08T13:07:00.000Z", intentos: 2, refrescos: 2, observaciones: 1, fallas: [], pulso: "200" });
    assert.deepEqual(ciclos.find((r) => r.minuto.slice(14, 16) === "06"), { dato: "asistentes-lecturas", minuto: "2026-12-08T12:06:00.000Z", intentos: 2, refrescos: 2, observaciones: 2, fallas: [], pulso: "200" });
    // Lo que recibió el pulso: cada lectura es un evento, y esperó 15.25 s a que la cuenta la incluyera.
    const reportes = mundo.pedidos.filter((p) => p.metodo === "POST" && p.ruta === "/dpm/v1/resumenes" && p.estado === 200).map((p) => p.cuerpo.resumenes[0]);
    assert.deepEqual([reportes.length, reportes.reduce((n, r) => n + (r.eventos ?? 0), 0), Math.max(...reportes.map((r) => r.latencia_fuente_max_ms ?? 0))], [68, 81, 15_250]);
    const dato = await mundo.leer("/datos/datos-mexico/asistentes-lecturas");
    assert.deepEqual([dato.clase, dato.fuente_tipo, dato.relojes.refresco_peor_intervalo_ms, dato.relojes.fuente_ms, dato.modo, dato.via], ["DPM", "evento", 30_000, 45_000, "custodiado", "consulta"]);
    const c = (await mundo.leer("/datos/datos-mexico/asistentes-lecturas/comprobaciones")).comprobaciones;
    assert.deepEqual(c.map((k) => k.resultado).filter((x) => x !== "coincide"), []);

    // Las cifras públicas, a las 13:08: solo lo que la cuenta ya incluyó. La lectura de las 13:07:45 todavía no.
    const a = await mundo.api("/api/v1/uso/asistentes");
    assert.deepEqual(a.lecturas, { ultima_hora: 71, ultimas_24_horas: 81, ultimos_7_dias: 81, total: 81 });
    assert.deepEqual([a.desde, a.ultima, a.contado_hasta], ["2026-12-08T12:00:45.000Z", "2026-12-08T13:06:45.000Z", "2026-12-08T13:07:00.250Z"]);
    assert.deepEqual(a.por_agente, [{ agente: "ChatGPT-User", operador: "OpenAI", lecturas: 67 }, { agente: "Claude-User", operador: "Anthropic", lecturas: 14 }]);
    assert.deepEqual(a.por_sitio, [{ sitio: "datosmexico.org", lecturas: 67 }, { sitio: SITIO_API, lecturas: 14 }]);
    assert.deepEqual(a.rutas, [{ sitio: "datosmexico.org", ruta: "/unam", lecturas: 67 }, { sitio: SITIO_API, ruta: "/api/v1/ecobici/ahora", lecturas: 14 }]);
    assert.deepEqual([a.dpm.dato, a.dpm.ficha, a.procedencia.asistentes_nombrados.length], ["asistentes-lecturas", "https://api.datosmexico.org/dpm/v1/datos/datos-mexico/asistentes-lecturas", 3]);
    assert.match(a.procedencia.que_no, /No es un número de personas ni de preguntas/);
    const s = await mundo.api("/api/v1/uso/asistentes/serie?horas=3");
    assert.deepEqual(s.serie, [{ hora: "2026-12-08T11:00:00.000Z", lecturas: 0 }, { hora: "2026-12-08T12:00:00.000Z", lecturas: 72 }, { hora: "2026-12-08T13:00:00.000Z", lecturas: 9 }]);
    assert.equal((await mundo.interno(`${API}/api/v1/uso/asistentes/serie?horas=200`)).status, 422);
    assert.equal((await mundo.interno(`${API}/api/v1/uso/asistentes`)).headers.get("cache-control"), "public, max-age=30");
  });
});

describe("quién cuenta como persona", () => {
  test("solo quien recibe un dato en clase desde una página del observatorio y no es un robot", async () => {
    mundo = await montar("2026-12-08T15:00:00.000Z");
    const db = mundo.env.DB_PLATAFORMA, ahora = new Date("2026-12-08T15:00:00.000Z");
    const v = (extra) => ({ metodo: "GET", estado: 200, url: "https://api.datosmexico.org/api/v1/ecobici/ahora", categoria: undefined, navegador: CHROME, direccion: "203.0.113.7", origen: "https://datosmexico.org", referente: null, ...extra });
    assert.notEqual(usoDe(db, v({}), ahora), null);
    assert.notEqual(usoDe(db, v({ origen: null, referente: "https://www.datosmexico.org/ecobici" }), ahora), null);
    assert.notEqual(usoDe(db, v({ url: "https://api.datosmexico.org/api/v1/ecobici/estaciones/271" }), ahora), null);
    for (const [motivo, extra] of [
      ["un dato que no está en clase", { url: "https://api.datosmexico.org/api/v1/focos/ahora" }],
      ["un programa, sin página que lo pida", { origen: null, referente: null }],
      ["una página de otro sitio", { origen: "https://otro-sitio.example" }],
      ["un sitio que se hace pasar por el observatorio", { origen: "https://datosmexico.org.otro-sitio.example" }],
      ["un robot verificado", { categoria: "Search Engine Crawler" }],
      ["sin dirección", { direccion: null }],
      ["sin navegador", { navegador: null }],
      ["una respuesta que falló", { estado: 503 }],
      ["un envío", { metodo: "POST" }],
    ]) assert.equal(usoDe(db, v(extra), ahora), null, motivo);
    assert.deepEqual([datoDe("/api/v1/ecobici/ahora"), datoDe("/api/v1/ecobici"), datoDe("/api/v1/uso/personas")], ["ecobici-estaciones", null, null]);
    // Las entregas en vivo son su ruta exacta; lo que cuelga de ellas (sus minutos, su comprobación) es consulta de otro dato.
    assert.deepEqual([datoDe("/api/v1/clima/en-vivo"), datoDe("/api/v1/vuelos/en-vivo"), datoDe("/api/v1/aeronaves/en-vivo"), datoDe("/api/v1/clima/en-vivo/x"), datoDe("/api/v1/clima/entrega/minutos")], ["clima-entrega", "vuelos-asur-entrega", "aeronaves-entrega", null, null]);
    // La marca de cada dato es su lugar en la lista, que solo crece por el final: ECOBICI es el 1 desde que se cuenta.
    assert.deepEqual(DATOS_CONTADOS.map((d) => [d.dato, contadoDe(d.prefijo + (d.enVivo ? "" : "ahora")).marca, d.enVivo]), [["ecobici-estaciones", 1, false], ["clima-entrega", 2, true], ["vuelos-asur-entrega", 4, true], ["aeronaves-entrega", 8, true]]);
    assert.deepEqual([datosDe(0), datosDe(1), datosDe(6), datosDe(15).length], [[], ["ecobici-estaciones"], ["clima-entrega", "vuelos-asur-entrega"], 4]);
    assert.deepEqual([vieneDelObservatorio("https://datosmexico.org", null), vieneDelObservatorio(null, null), vieneDelObservatorio("no es una dirección", "https://datosmexico.org/")], [true, false, false]);
    assert.equal(METODO.length <= 200, true, `el método mide ${METODO.length} caracteres`);
  });
  test("de cada persona queda una huella del día y nada más: ni su dirección ni su navegador", async () => {
    mundo = await montar("2026-12-08T15:00:00.000Z");
    assert.equal((await visita("/api/v1/ecobici/ahora", persona("203.0.113.7", CHROME))).status, 200);
    for (let i = 0; i < 4; i++) { mundo.avanzar(20_000); await visita("/api/v1/ecobici/ahora", persona("203.0.113.7", CHROME)); }      // la misma página, refrescando
    await visita("/api/v1/ecobici/serie", persona("203.0.113.7", CHROME));                                                               // otra ruta del mismo dato
    await visita("/api/v1/ecobici/ahora", persona("203.0.113.7", SAFARI));                                                               // otro navegador en la misma red
    await visita("/api/v1/ecobici/ahora", persona("198.51.100.20", CHROME));                                                             // otra red
    await visita("/api/v1/ecobici/ahora", { cabeceras: { "cf-connecting-ip": "192.0.2.9", "user-agent": "curl/8.7.1" } });               // un programa
    await visita("/api/v1/ecobici/ahora", { cf: { verifiedBotCategory: "Search Engine Crawler" }, ...persona("192.0.2.10", "Googlebot/2.1") });
    await visita("/api/v1/ecobici/ahora", { cf: ASISTENTE, ...persona("192.0.2.11", CHATGPT) });                                         // un asistente: es una lectura, no una persona
    const huellas = await todas("SELECT fecha, huella FROM uso_personas ORDER BY huella");
    assert.deepEqual([huellas.length, huellas.every((h) => h.fecha === "2026-12-08" && /^[0-9a-f]{64}$/.test(h.huella))], [3, true]);
    assert.equal((await todas("SELECT COUNT(*) AS n FROM uso_asistentes"))[0].n, 1);
    // La huella sale de la sal del día: con la sal se puede rehacer, sin ella no.
    const [{ sal }] = await todas("SELECT sal FROM uso_sales WHERE fecha = '2026-12-08'");
    assert.equal(/^[0-9a-f]{64}$/.test(sal), true);
    assert.equal(huellas.some((h) => h.huella === null) || !huellas.map((h) => h.huella).includes(await huellaDe(sal, "203.0.113.7", CHROME)), false);
    assert.equal(huellas.map((h) => h.huella).includes(await huellaDe("otra sal", "203.0.113.7", CHROME)), false);
    const todo = JSON.stringify([await todas("SELECT * FROM uso_personas"), await todas("SELECT * FROM uso_sales"), await todas("SELECT * FROM uso_dias"), await todas("SELECT * FROM uso_estado"), await todas("SELECT * FROM uso_asistentes")]);
    for (const secreto of ["203.0.113.7", "198.51.100.20", "192.0.2", "Chrome", "Safari", "Macintosh", "iPhone"]) assert.equal(todo.includes(secreto), false, secreto);
  });
  test("la misma persona al día siguiente es otra huella: no se puede seguir a nadie de un día a otro", async () => {
    mundo = await montar("2026-12-09T05:30:00.000Z");        // 23:30 del 8 de diciembre en México
    await visita("/api/v1/ecobici/ahora", persona("203.0.113.7", CHROME));
    mundo.poner(Date.parse("2026-12-09T06:30:00.000Z"));      // 00:30 del 9
    await visita("/api/v1/ecobici/ahora", persona("203.0.113.7", CHROME));
    const h = await todas("SELECT fecha, huella FROM uso_personas ORDER BY fecha");
    assert.deepEqual([h.map((x) => x.fecha), h[0].huella !== h[1].huella, (await todas("SELECT COUNT(*) AS n FROM uso_sales"))[0].n], [["2026-12-08", "2026-12-09"], true, 2]);
  });
});

describe("el cierre de cada día y su reporte al pulso", () => {
  const declarar = () => mundo.interno(`${PULSO}/datos/datos-mexico/ecobici-estaciones`, { method: "PUT", headers: { "content-type": "application/json", authorization: `Bearer ${LLAVE}` }, body: JSON.stringify(declaracion(ECOBICI.ficha, null, API)) });
  const cerrar = (iso) => { mundo.poner(Date.parse(iso)); return cerrarDias(mundo.env, new Date(iso), mundo.interno); };
  const dias = () => todas("SELECT fecha, personas, completo, reportado_en IS NOT NULL AS reportado, respuesta FROM uso_dias ORDER BY fecha");
  const enPulso = async () => (await mundo.env.DB_DPM.prepare("SELECT fecha, usuarios_distintos, metodo, datos FROM usuarios_dia WHERE sistema = 'datos-mexico' ORDER BY fecha").all()).results;

  test("el día en que se empieza a contar queda a medias y no se reporta; el primero completo, sí, y sus huellas se borran", async () => {
    mundo = await montar("2026-12-08T15:00:00.000Z");            // se enciende a las 9:00 del 8 de diciembre
    assert.equal((await declarar()).ok, true);
    assert.deepEqual(await cerrar("2026-12-08T15:07:00.000Z"), []);
    assert.deepEqual((await todas("SELECT valor FROM uso_estado WHERE clave = 'contando_desde'"))[0].valor, "2026-12-08T15:07:00.000Z");
    await visita("/api/v1/ecobici/ahora", persona("203.0.113.7", CHROME)); await visita("/api/v1/ecobici/ahora", persona("198.51.100.20", SAFARI));
    // Pasada la medianoche de México se cierra el 8: tuvo dos personas, pero el observatorio no contó el día entero.
    assert.deepEqual(await cerrar("2026-12-09T06:07:00.000Z"), []);
    assert.deepEqual((await dias()).map((d) => [d.fecha, d.personas, d.completo, d.reportado]), [["2026-12-07", 0, 0, 0], ["2026-12-08", 2, 0, 0]]);
    assert.match((await dias())[1].respuesta, /día a medias/);
    assert.deepEqual([(await todas("SELECT COUNT(*) AS n FROM uso_personas"))[0].n, (await todas("SELECT COUNT(*) AS n FROM uso_sales"))[0].n, (await enPulso()).length], [0, 0, 0]);

    // El 9 de diciembre, completo: tres personas, una de ellas varias veces.
    mundo.poner(Date.parse("2026-12-09T18:00:00.000Z"));
    for (const [d, n] of [["203.0.113.7", CHROME], ["203.0.113.7", CHROME], ["198.51.100.20", SAFARI], ["198.51.100.21", CHROME], ["203.0.113.7", CHROME]]) await visita("/api/v1/ecobici/ahora", persona(d, n));
    assert.deepEqual(await cerrar("2026-12-09T23:57:00.000Z"), []);                                  // el día no ha terminado: no se toca
    assert.equal((await todas("SELECT COUNT(*) AS n FROM uso_personas"))[0].n, 3);
    assert.deepEqual(await cerrar("2026-12-10T06:07:00.000Z"), [{ fecha: "2026-12-09", personas: 3, completo: true, pulso: "201", reportadas: 3, datos: ["ecobici-estaciones"] }]);
    assert.deepEqual(await enPulso(), [{ fecha: "2026-12-09", usuarios_distintos: 3, metodo: METODO, datos: JSON.stringify(["ecobici-estaciones"]) }]);
    assert.deepEqual([(await todas("SELECT COUNT(*) AS n FROM uso_personas"))[0].n, (await todas("SELECT COUNT(*) AS n FROM uso_sales"))[0].n], [0, 0]);
    assert.deepEqual((await dias()).at(-1), { fecha: "2026-12-09", personas: 3, completo: 1, reportado: 1, respuesta: "201" });
    assert.deepEqual(await cerrar("2026-12-10T06:17:00.000Z"), []);                                  // ya reportado: no se repite
    // Cuando no hay nada que hacer (casi siempre), el cierre es una sola consulta y no escribe nada.
    const sentencias = [], base = mundo.env.DB_PLATAFORMA;
    assert.deepEqual(await cerrarDias({ ...mundo.env, DB_PLATAFORMA: new Proxy(base, { get: (o, k) => (k === "prepare" ? (sql) => { sentencias.push(sql.split(" ")[0]); return o.prepare(sql); } : o[k]) }) }, new Date("2026-12-10T07:07:00.000Z"), mundo.interno), []);
    assert.deepEqual(sentencias, ["SELECT"]);

    // Un día sin nadie también se dice: cero.
    assert.deepEqual(await cerrar("2026-12-11T06:07:00.000Z"), [{ fecha: "2026-12-10", personas: 0, completo: true, pulso: "201", reportadas: 0, datos: ["ecobici-estaciones"] }]);
    assert.deepEqual((await enPulso()).map((u) => [u.fecha, u.usuarios_distintos]), [["2026-12-09", 3], ["2026-12-10", 0]]);

    // La cara pública de la API y la del pulso.
    const p = await mundo.api("/api/v1/uso/personas");
    assert.deepEqual([p.metodo, p.datos, p.contando_desde, p.pulso], [METODO, DATOS_CONTADOS.map((d) => d.dato), "2026-12-08T15:07:00.000Z", "https://api.datosmexico.org/dpm/v1/estado"]);
    assert.deepEqual(p.dias.map((d) => [d.fecha, d.personas, d.completo, d.reportado_en !== null, d.reportadas, d.datos]), [["2026-12-10", 0, true, true, 0, ["ecobici-estaciones"]], ["2026-12-09", 3, true, true, 3, ["ecobici-estaciones"]], ["2026-12-08", 2, false, false, null, null], ["2026-12-07", 0, false, false, null, null]]);
    assert.doesNotMatch(p.que_no, /clima en vivo/);
    const u = (await mundo.leer("/estado")).usuarios_dpm_diarios;
    assert.deepEqual([u.fecha, u.por_sistema.map((s) => [s.sistema, s.usuarios_distintos, s.metodo])], ["2026-12-10", [["datos-mexico", 0, METODO]]]);
  });
  test("si el pulso no acepta el conteo, el número se guarda y se vuelve a intentar; pasados siete días ya no", async () => {
    mundo = await montar("2026-12-08T03:00:00.000Z");            // 21:00 del 7 de diciembre: el 8 se cuenta entero
    await cerrar("2026-12-08T03:07:00.000Z");
    mundo.poner(Date.parse("2026-12-08T18:00:00.000Z")); await visita("/api/v1/ecobici/ahora", persona("203.0.113.7", CHROME));
    // El pulso todavía no conoce el dato: rechaza. Las huellas ya se borraron; queda el número.
    assert.deepEqual(await cerrar("2026-12-09T06:07:00.000Z"), [{ fecha: "2026-12-08", personas: 1, completo: true, pulso: "404", reportadas: 1, datos: ["ecobici-estaciones"] }]);
    assert.deepEqual([(await todas("SELECT COUNT(*) AS n FROM uso_personas"))[0].n, (await enPulso()).length], [0, 0]);
    assert.match((await dias()).at(-1).respuesta, /^404: /);
    await declarar();
    assert.deepEqual(await cerrar("2026-12-09T06:17:00.000Z"), [{ fecha: "2026-12-08", personas: 1, completo: true, pulso: "201", reportadas: 1, datos: ["ecobici-estaciones"] }]);
    assert.deepEqual((await enPulso()).map((u) => [u.fecha, u.usuarios_distintos]), [["2026-12-08", 1]]);
    // Sin llave no se reporta, y un día de hace más de siete ya no se intenta.
    mundo.env.DPM_LLAVE_DATOS_MEXICO = undefined;
    mundo.poner(Date.parse("2026-12-09T18:00:00.000Z")); await visita("/api/v1/ecobici/ahora", persona("203.0.113.7", CHROME));
    assert.deepEqual(await cerrar("2026-12-10T06:07:00.000Z"), [{ fecha: "2026-12-09", personas: 1, completo: true, pulso: "sin llave: no se reporta", reportadas: null, datos: [] }]);
    mundo.env.DPM_LLAVE_DATOS_MEXICO = LLAVE;
    const tarde = await cerrar("2026-12-18T06:07:00.000Z");
    assert.deepEqual(tarde.map((c) => c.fecha).includes("2026-12-09"), false);
    assert.deepEqual((await dias()).find((d) => d.fecha === "2026-12-09").reportado, 0);
  });
  test("una huella que llega a un día ya cerrado se borra sin volver a contar", async () => {
    mundo = await montar("2026-12-08T03:00:00.000Z"); await declarar();
    await cerrar("2026-12-08T03:07:00.000Z");
    mundo.poner(Date.parse("2026-12-08T18:00:00.000Z")); await visita("/api/v1/ecobici/ahora", persona("203.0.113.7", CHROME));
    assert.deepEqual((await cerrar("2026-12-09T06:07:00.000Z")).map((c) => [c.fecha, c.personas]), [["2026-12-08", 1]]);
    await anotarPersona(mundo.env.DB_PLATAFORMA, new Date("2026-12-08T23:59:59.000Z"), "198.51.100.20", SAFARI);     // un pedido del día 8 que se anotó tarde
    assert.equal((await todas("SELECT COUNT(*) AS n FROM uso_personas WHERE fecha = '2026-12-08'"))[0].n, 1);
    await cerrar("2026-12-09T06:17:00.000Z");
    assert.deepEqual([(await todas("SELECT COUNT(*) AS n FROM uso_personas WHERE fecha = '2026-12-08'"))[0].n, (await dias()).find((d) => d.fecha === "2026-12-08").personas], [0, 1]);
  });
});

describe("las personas que reciben un dato en vivo", () => {
  const AHORA = new Date("2026-12-08T18:00:00.000Z");
  const v = (ruta, estado, extra = {}) => ({ metodo: "GET", estado, url: `${API}${ruta}`, categoria: undefined, navegador: CHROME, direccion: "203.0.113.7", origen: "https://datosmexico.org", referente: null, ...extra });
  const anota = async (visita, ahora = AHORA) => { const tarea = usoDe(mundo.env.DB_PLATAFORMA, visita, ahora); if (tarea) await tarea; return tarea !== null; };
  /** Un pulso de mentira para el cierre: dice el historial de clase que se le dé a cada dato (sin historial: no lo conoce) y
   *  guarda lo que se le reporta. */
  const pulsoDe = (historiales, reportes) => async (url, init) => {
    const dato = String(url).match(/\/datos\/datos-mexico\/([a-z-]+)\/historial$/)?.[1];
    if (dato) return historiales[dato] === undefined ? new Response("{}", { status: 404 }) : historiales[dato] === "falla" ? new Response("no", { status: 500 }) : Response.json({ clases: historiales[dato] });
    if (String(url).endsWith("/usuarios")) { reportes.push(JSON.parse(init.body)); return new Response("{}", { status: 201 }); }
    throw new Error(`pedido inesperado: ${url}`);
  };
  const cerrar = (iso, pulso) => { mundo.poner(Date.parse(iso)); return cerrarDias(mundo.env, new Date(iso), pulso); };

  test("una conexión en vivo aceptada cuenta a la persona; cada persona es un renglón con la marca de lo que recibió", async () => {
    mundo = await montar("2026-12-08T15:00:00.000Z");
    assert.equal(await anota(v("/api/v1/clima/en-vivo", 101)), true);
    assert.deepEqual(await todas("SELECT fecha, datos FROM uso_personas"), [{ fecha: "2026-12-08", datos: 2 }]);
    // La misma persona recibe después ECOBICI y el tablero de vuelos, y vuelve a conectarse al clima: sigue siendo un renglón.
    for (const visita of [v("/api/v1/ecobici/ahora", 200), v("/api/v1/vuelos/en-vivo", 101), v("/api/v1/clima/en-vivo", 101), v("/api/v1/ecobici/serie", 200)]) assert.equal(await anota(visita), true);
    assert.deepEqual(await todas("SELECT fecha, datos FROM uso_personas"), [{ fecha: "2026-12-08", datos: 7 }]);
    olvidarMemoria();                                                    // otro proceso, sin memoria de lo anotado: la base no duplica ni pierde marcas
    await anota(v("/api/v1/clima/en-vivo", 101));
    assert.deepEqual(await todas("SELECT fecha, datos FROM uso_personas"), [{ fecha: "2026-12-08", datos: 7 }]);
    // Lo que no es una persona recibiendo un dato en vivo.
    for (const [que, visita] of [
      ["una conexión rechazada", v("/api/v1/aeronaves/en-vivo", 403)], ["un pedido sin conexión", v("/api/v1/aeronaves/en-vivo", 426)], ["un 200 en una ruta en vivo", v("/api/v1/aeronaves/en-vivo", 200)],
      ["un 101 en una ruta que no es en vivo", v("/api/v1/sismos/recientes", 101)], ["lo que cuelga de una ruta en vivo", v("/api/v1/aeronaves/en-vivo/minutos", 101)],
      ["una página que no es del observatorio", v("/api/v1/aeronaves/en-vivo", 101, { origen: "https://vista-previa.ejemplo.workers.dev" })], ["sin origen", v("/api/v1/aeronaves/en-vivo", 101, { origen: null })],
      ["un robot verificado", v("/api/v1/aeronaves/en-vivo", 101, { categoria: "Search Engine Crawler" })], ["un asistente", v("/api/v1/aeronaves/en-vivo", 101, { categoria: CATEGORIA_ASISTENTE, navegador: CHATGPT })],
      ["sin dirección", v("/api/v1/aeronaves/en-vivo", 101, { direccion: null })], ["sin navegador", v("/api/v1/aeronaves/en-vivo", 101, { navegador: null })], ["un envío", v("/api/v1/aeronaves/en-vivo", 101, { metodo: "POST" })],
    ]) assert.equal(await anota(visita), false, que);
    assert.deepEqual([await todas("SELECT datos FROM uso_personas"), (await todas("SELECT COUNT(*) AS n FROM uso_asistentes"))[0].n], [[{ datos: 7 }], 0]);
    // Otra persona, solo aeronaves.
    await anota(v("/api/v1/aeronaves/en-vivo", 101, { direccion: "198.51.100.20", navegador: SAFARI }));
    assert.deepEqual((await todas("SELECT datos FROM uso_personas ORDER BY datos")).map((f) => f.datos), [7, 8]);
    const todo = JSON.stringify([await todas("SELECT * FROM uso_personas"), await todas("SELECT * FROM uso_sales")]);
    for (const secreto of ["203.0.113.7", "198.51.100.20", "Chrome", "Safari", "Macintosh", "iPhone"]) assert.equal(todo.includes(secreto), false, secreto);
  });

  test("si un dato tuvo clase ese día: del historial del pulso, cada renglón vale hasta el siguiente", () => {
    const dia = [new Date("2026-12-08T06:00:00.000Z"), new Date("2026-12-09T06:00:00.000Z")];
    const tuvo = (...h) => tuvoClase(h.map(([desde, clase]) => ({ desde, clase })), ...dia);
    assert.equal(tuvo(), false);
    assert.equal(tuvo(["2026-11-09T00:00:00.000Z", "DPS"]), true);                                              // en clase desde antes y sigue
    assert.equal(tuvo(["2026-11-09T00:00:00.000Z", "DPM"], ["2026-12-08T05:59:00.000Z", "fuera-de-clase"]), false);   // la perdió un minuto antes de que empezara el día
    assert.equal(tuvo(["2026-11-09T00:00:00.000Z", "DPM"], ["2026-12-08T06:01:00.000Z", "fuera-de-clase"]), true);    // la tuvo el primer minuto
    assert.equal(tuvo(["2026-12-01T00:00:00.000Z", "fuera-de-clase"], ["2026-12-09T05:59:00.000Z", "DPMS"]), true);   // la ganó en el último minuto
    assert.equal(tuvo(["2026-12-01T00:00:00.000Z", "fuera-de-clase"], ["2026-12-09T06:00:00.000Z", "DPM"]), false);   // la ganó al empezar el día siguiente
    assert.equal(tuvo(["2026-12-01T00:00:00.000Z", "sin-ventana"], ["2026-12-08T12:00:00.000Z", "fuera-de-clase"]), false);
    assert.equal(tuvo(["2026-12-08T13:00:00.000Z", "fuera-de-clase"], ["2026-12-08T12:00:00.000Z", "DPS"], ["2026-12-01T00:00:00.000Z", "sin-ventana"]), true);   // el orden en que lleguen no importa
    // Quién cuenta, dadas las combinaciones del día: 12 solo ECOBICI, 2 ECOBICI y clima, 5 solo clima, 1 solo aeronaves.
    const combinaciones = { 1: 12, 3: 2, 2: 5, 8: 1 };
    assert.deepEqual([personasCon(combinaciones, 1), personasCon(combinaciones, 2), personasCon(combinaciones, 3), personasCon(combinaciones, 8), personasCon(combinaciones, 4), personasCon(combinaciones, 15), personasCon({}, 15)], [14, 7, 19, 1, 0, 20, 0]);
  });

  test("al pulso se le reporta a quien recibió un dato que tuvo clase ese día; las huellas se borran al cerrar, antes de preguntar", async () => {
    mundo = await montar("2026-12-08T03:00:00.000Z");            // 21:00 del 7 de diciembre: el 8 se cuenta entero
    const reportes = [];
    await cerrar("2026-12-08T03:07:00.000Z", pulsoDe({}, reportes));
    // El 8: Ana solo ECOBICI; Beto solo el clima en vivo; Carla los dos; Dani solo las aeronaves en vivo.
    for (const [direccion, visitas] of [["203.0.113.1", [v("/api/v1/ecobici/ahora", 200)]], ["203.0.113.2", [v("/api/v1/clima/en-vivo", 101)]], ["203.0.113.3", [v("/api/v1/ecobici/ahora", 200), v("/api/v1/clima/en-vivo", 101)]], ["203.0.113.4", [v("/api/v1/aeronaves/en-vivo", 101)]]])
      for (const visita of visitas) await anota({ ...visita, direccion });
    assert.equal((await todas("SELECT COUNT(*) AS n FROM uso_personas"))[0].n, 4);
    // El clima tuvo clase ese día; ECOBICI la había perdido la víspera; a las aeronaves el pulso nunca les ha dado clase.
    const historiales = { "ecobici-estaciones": [{ desde: "2026-12-01T00:00:00.000Z", clase: "DPM" }, { desde: "2026-12-08T02:00:00.000Z", clase: "fuera-de-clase" }], "clima-entrega": [{ desde: "2026-11-09T00:00:00.000Z", clase: "DPS" }], "aeronaves-entrega": [{ desde: "2026-12-01T00:00:00.000Z", clase: "sin-ventana" }] };
    // A las 00:03 el día se cierra (las huellas y la sal se borran), pero todavía no se pregunta por la clase ni se reporta.
    assert.deepEqual(await cerrar("2026-12-09T06:03:00.000Z", pulsoDe(historiales, reportes)), []);
    assert.deepEqual([(await todas("SELECT COUNT(*) AS n FROM uso_personas"))[0].n, (await todas("SELECT COUNT(*) AS n FROM uso_sales"))[0].n, reportes.length], [0, 0, 0]);
    assert.deepEqual((await todas("SELECT personas, combinaciones, reportadas, datos FROM uso_dias WHERE fecha = '2026-12-08'")).map((d) => [d.personas, JSON.parse(d.combinaciones), d.reportadas, d.datos]), [[4, { 1: 1, 2: 1, 3: 1, 8: 1 }, null, null]]);
    // Si el pulso no da un historial, no se reporta a ciegas: el día queda pendiente.
    const [fallo] = await cerrar("2026-12-09T06:07:00.000Z", pulsoDe({ ...historiales, "clima-entrega": "falla" }, reportes));
    assert.deepEqual([fallo.fecha, fallo.reportadas, reportes.length], ["2026-12-08", null, 0]);
    assert.match(fallo.pulso, /^error: el pulso no dio el historial de clima-entrega: 500/);
    // Con el historial: cuentan Beto y Carla, por el clima. El total del día sigue siendo cuatro.
    assert.deepEqual(await cerrar("2026-12-09T07:07:00.000Z", pulsoDe(historiales, reportes)), [{ fecha: "2026-12-08", personas: 4, completo: true, pulso: "201", reportadas: 2, datos: ["clima-entrega"] }]);
    assert.deepEqual(reportes, [{ sistema: "datos-mexico", fecha: "2026-12-08", usuarios_distintos: 2, metodo: METODO, datos: ["clima-entrega"] }]);
    assert.deepEqual((await todas("SELECT personas, reportadas, datos, respuesta FROM uso_dias WHERE fecha = '2026-12-08'"))[0], { personas: 4, reportadas: 2, datos: '["clima-entrega"]', respuesta: "201" });
    assert.deepEqual(await cerrar("2026-12-09T08:07:00.000Z", pulsoDe(historiales, reportes)), []);        // ya reportado
  });

  test("con dos datos en clase cuenta a quien recibió cualquiera de los dos, una vez; sin ninguno en clase, a todos, y lo dice", async () => {
    for (const [historiales, esperado] of [
      [{ "ecobici-estaciones": [{ desde: "2026-12-01T00:00:00.000Z", clase: "DPM" }], "clima-entrega": [{ desde: "2026-11-09T00:00:00.000Z", clase: "DPS" }], "aeronaves-entrega": [{ desde: "2026-12-01T00:00:00.000Z", clase: "sin-ventana" }] }, [3, ["ecobici-estaciones", "clima-entrega"]]],
      [{ "ecobici-estaciones": [{ desde: "2026-12-01T00:00:00.000Z", clase: "fuera-de-clase" }], "clima-entrega": [], "aeronaves-entrega": [{ desde: "2026-12-01T00:00:00.000Z", clase: "sin-ventana" }] }, [4, ["ecobici-estaciones", "clima-entrega", "aeronaves-entrega"]]],
    ]) {
      mundo = await montar("2026-12-08T03:00:00.000Z"); olvidarMemoria();
      const reportes = [];
      await cerrar("2026-12-08T03:07:00.000Z", pulsoDe({}, reportes));
      for (const [direccion, visitas] of [["203.0.113.1", [v("/api/v1/ecobici/ahora", 200)]], ["203.0.113.2", [v("/api/v1/clima/en-vivo", 101)]], ["203.0.113.3", [v("/api/v1/ecobici/ahora", 200), v("/api/v1/clima/en-vivo", 101)]], ["203.0.113.4", [v("/api/v1/aeronaves/en-vivo", 101)]]])
        for (const visita of visitas) await anota({ ...visita, direccion });
      const [c] = await cerrar("2026-12-09T06:07:00.000Z", pulsoDe(historiales, reportes));
      assert.deepEqual([c.personas, c.reportadas, c.datos, reportes[0].usuarios_distintos, reportes[0].datos], [4, ...esperado, ...esperado]);
      mundo.desmontar(); mundo = undefined;
    }
  });

  test("un día que cerró o reportó la versión anterior se lee como lo que era: solo ECOBICI", async () => {
    mundo = await montar("2026-12-10T03:00:00.000Z");
    const db = mundo.env.DB_PLATAFORMA, reportes = [];
    await db.prepare("INSERT INTO uso_estado (clave, valor) VALUES ('contando_desde', '2026-12-01T00:00:00.000Z')").run();
    await db.prepare("INSERT INTO uso_dias (fecha, personas, completo, reportado_en, respuesta) VALUES ('2026-12-07', 6, 1, '2026-12-08T06:07:00.000Z', '201'), ('2026-12-08', 5, 1, NULL, NULL)").run();
    // Una huella que anotó la versión anterior no dice de qué dato es: queda marcada como ECOBICI, que era lo único que contaba.
    await db.prepare("INSERT INTO uso_personas (fecha, huella) VALUES ('2026-12-09', 'a')").run();
    assert.deepEqual(await todas("SELECT datos FROM uso_personas"), [{ datos: 1 }]);
    const hechos = await cerrar("2026-12-10T06:07:00.000Z", pulsoDe({ "ecobici-estaciones": [{ desde: "2026-12-01T00:00:00.000Z", clase: "DPM" }] }, reportes));
    assert.deepEqual(hechos.map((c) => [c.fecha, c.personas, c.reportadas, c.datos]), [["2026-12-08", 5, 5, ["ecobici-estaciones"]], ["2026-12-09", 1, 1, ["ecobici-estaciones"]]]);
    const p = await mundo.api("/api/v1/uso/personas");
    assert.deepEqual(p.dias.map((d) => [d.fecha, d.personas, d.reportadas, d.datos]), [["2026-12-09", 1, 1, ["ecobici-estaciones"]], ["2026-12-08", 5, 5, ["ecobici-estaciones"]], ["2026-12-07", 6, 6, ["ecobici-estaciones"]]]);
  });
});

// Pruebas de las aeronaves en vivo (src/aeronaves/envivo.ts, vista.ts y pulso.ts): se lee solo mientras alguien mira, se entrega
// por WebSocket y la latencia se mide con la regla estricta. adsb.lol es de mentira y nada sale a la red; el pulso es el de
// producción, en memoria. El objeto durable corre sobre el SQLite de Node, con páginas de mentira que confirman cada lectura.
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { montar } from "./pulso.mjs";
import { AeronavesEnVivo, CADA_MS, DATO } from "../src/aeronaves/envivo.ts";
import { reportarAeronavesEntrega, declaracionAeronaves, aeronavesApagadas, LATENCIA_FUENTE_MS } from "../src/aeronaves/pulso.ts";
import { FRESCA_S, rutaHabitual, vistaDe } from "../src/aeronaves/vista.ts";
import { AERONAVES } from "../src/aeronaves/fuente.ts";

const avion = (hex, extra = {}) => ({ hex, type: "adsb_icao", flight: "AMX123  ", r: "XA-ABC", t: "B738", alt_baro: 35000, gs: 450.2, track: 270.5, baro_rate: -640, category: "A3", lat: 19.9, lon: -99.5, seen_pos: 0.4, seen: 0.2, ...extra });
const aeronave = (extra = {}) => ({ hex: "0d0abc", posicion_en: "2026-12-01T12:00:00.000Z", lat: 20.4, lon: -95.2, alt_ft: 37000, en_tierra: false, vel_kt: 450, rumbo: 270, vuelo: "VOI1047", tipo: "A21N", categoria: "A3", origen: "adsb_icao", edad_s: 0.4, vertical_fpm: 0, ...extra });

describe("lo que se dice de cada aeronave", () => {
  test("de su indicativo salen la aerolínea, el vuelo como lo escribe un tablero, el modelo y la ruta habitual", () => {
    const v = vistaDe(aeronave(), "abc");
    assert.deepEqual([v.vuelo, v.aerolinea, v.vuelo_comercial, v.tipo, v.modelo], ["VOI1047", { codigo: "VOI", nombre: "Volaris", iata: "Y4" }, "Y41047", "A21N", "Airbus A-321neo"]);
    assert.deepEqual(v.ruta, { escalas: ["MMUN", "MMGL"], tramo: 0 });
    assert.deepEqual([v.id, v.viva, "hex" in v], ["abc", true, false]);
  });
  test("una aeronave particular que transmite su matrícula como indicativo va sin vuelo: la matrícula no se publica", () => {
    for (const vuelo of ["XAABC", "N438AM", "XBNWD", "CGABC", null]) {
      const v = vistaDe(aeronave({ vuelo, tipo: "C172" }), "x");
      assert.deepEqual([v.vuelo, v.aerolinea, v.vuelo_comercial, v.ruta], [null, null, null, null], String(vuelo));
      assert.equal(JSON.stringify(v).includes(String(vuelo)) && vuelo !== null, false);
    }
  });
  test("una posición de más de 15 segundos no es viva", () => {
    assert.equal(FRESCA_S, 15);
    assert.deepEqual([vistaDe(aeronave({ edad_s: 15 }), "x").viva, vistaDe(aeronave({ edad_s: 15.1 }), "x").viva], [true, false]);
  });
  test("con escalas, el tramo es el que menos rodeo le pide a la posición", () => {
    // VIV7016 según la base: Monterrey → Santa Lucía → Acapulco.
    assert.deepEqual(rutaHabitual("VIV7016", 23.5, -100.0), { escalas: ["MMMY", "MMSM", "MMAA"], tramo: 0 });
    assert.deepEqual(rutaHabitual("VIV7016", 18.0, -99.5), { escalas: ["MMMY", "MMSM", "MMAA"], tramo: 1 });
    assert.equal(rutaHabitual("ZZZ9999", 19, -99), null);
  });
  test("un operador que la base no conoce conserva su indicativo, sin nombre", () => {
    const v = vistaDe(aeronave({ vuelo: "QQQ12" }), "x");
    assert.deepEqual([v.vuelo, v.aerolinea, v.vuelo_comercial], ["QQQ12", null, null]);
  });
});

/** El almacén y los sockets de un objeto durable, de mentira: SQLite de Node y páginas que guardan lo que reciben. */
function contexto() {
  const db = new DatabaseSync(":memory:");
  const cursor = (filas) => ({ toArray: () => filas, one: () => { assert.equal(filas.length, 1, "one() pide una fila"); return filas[0]; }, [Symbol.iterator]: () => filas[Symbol.iterator]() });
  const sql = { exec(q, ...p) { const s = db.prepare(q); if (/^\s*(select|with)\b/i.test(q)) return cursor(s.all(...p).map((f) => ({ ...f }))); s.run(...p); return cursor([]); } };
  let alarma = null; const sockets = [];
  return { storage: { sql, getAlarm: async () => alarma, setAlarm: async (t) => { alarma = t; } }, blockConcurrencyWhile: (f) => f(), acceptWebSocket: (ws) => sockets.push(ws), getWebSockets: () => sockets, alarma: () => alarma, sonar: () => { alarma = null; }, sockets };
}
function pagina(ctx) {
  const p = { adj: { abierto_ms: Date.now(), visible: false, visto_ms: 0, previa_ms: null, acks: [] }, recibidos: [], send(m) { this.recibidos.push(JSON.parse(m)); }, serializeAttachment(a) { this.adj = structuredClone(a); }, deserializeAttachment() { return structuredClone(this.adj); }, lecturas() { return this.recibidos.filter((m) => m.t === "lectura"); }, latencias() { return this.recibidos.filter((m) => m.t === "latencia").map((m) => m.ms); } };
  ctx.sockets.push(p);
  return p;
}

describe("aeronaves en vivo: se lee solo mientras alguien mira", () => {
  let mundo;
  afterEach(() => mundo?.desmontar());

  /** Arma el mundo: adsb.lol de mentira (tarda 600 ms; tres aeronaves vivas, la más vieja con 12.3 s; una con 40 s; una LADD;
   *  una particular) y el objeto durable con su llave. */
  async function armar({ llave = "llave-de-prueba" } = {}) {
    mundo = await montar("2026-12-01T12:00:00.000Z");
    const cielo = { pedidos: [], estado: 200, quedan: 1_000 };
    mundo.externo("https://api.adsb.lol/", async (url, init) => {
      cielo.pedidos.push({ url, llave: init.headers["x-api-key"] ?? null, agente: init.headers["user-agent"] });
      mundo.avanzar(600);
      const t = mundo.ahora();
      if (cielo.estado === 429) return new Response("", { status: 429, headers: { "retry-after": "3600" } });
      if (cielo.estado !== 200) return new Response("", { status: cielo.estado });
      const ac = [avion("0d0001", { flight: "VOI1047 ", t: "A21N", lat: 20.4, lon: -95.2 }), avion("0d0002", { flight: "AMX172  " }), avion("0d0003", { flight: "VIV1065 ", seen_pos: 12.3 }), avion("0d0004", { flight: "SLI2033 ", seen_pos: 40 }), avion("a00009", { dbFlags: 8 }), avion("0d0005", { flight: "XAABC   ", t: "C172", alt_baro: "ground", gs: 3 })];
      return new Response(JSON.stringify({ ac, msg: "No error", now: t - 300, total: ac.length }), { status: 200, headers: { "content-type": "application/json", "x-ratelimit-remaining": String(--cielo.quedan), "x-ratelimit-reset": "7200" } });
    });
    if (llave) mundo.env.ADSB_LOL_LLAVE = llave;
    const ctx = contexto(), objeto = new AeronavesEnVivo(ctx, mundo.env);
    mundo.env.AERONAVES_EN_VIVO = { getByName: () => objeto };
    const decir = (p, m) => objeto.webSocketMessage(p, JSON.stringify(m));
    /** La alarma suena: lee (si alguien mira), y cada página a la vista confirma 150 ms después. */
    const latido = async () => {
      ctx.sonar(); await objeto.alarm();
      mundo.avanzar(150);
      for (const p of ctx.sockets) { const l = p.lecturas().at(-1); if (l && p.adj.visible && !p.adj.acks.includes(l.id)) await decir(p, { t: "ack", id: l.id }); }
    };
    return { cielo, ctx, objeto, decir, latido };
  }

  test("sin nadie mirando no se pide nada; al llegar alguien se lee de inmediato y luego cada 20 segundos", async () => {
    const { cielo, ctx, objeto, decir, latido } = await armar();
    const p = pagina(ctx);
    ctx.sonar(); await objeto.alarm();
    assert.deepEqual([cielo.pedidos.length, ctx.alarma()], [0, null], "una página abierta que no dice «miro» no cuenta");
    await decir(p, { t: "veo", visible: true });
    assert.equal(ctx.alarma(), mundo.ahora(), "se lee ahora mismo");
    const t0 = mundo.ahora();
    await latido();
    assert.deepEqual([cielo.pedidos.length, ctx.alarma(), cielo.pedidos[0].llave], [1, t0 + CADA_MS, "llave-de-prueba"]);
    assert.match(cielo.pedidos[0].agente, /datosmexico\.org/);
    mundo.poner(t0 + CADA_MS); await latido();
    assert.equal(cielo.pedidos.length, 2);
    // La página se oculta: la alarma ya puesta suena, no lee y no se vuelve a poner.
    await decir(p, { t: "veo", visible: false });
    mundo.poner(t0 + 2 * CADA_MS); await latido();
    assert.deepEqual([cielo.pedidos.length, ctx.alarma()], [2, null]);
    // Y una página que deja de decir «sigo aquí» deja de contar a los 75 segundos.
    await decir(p, { t: "veo", visible: true }); await latido();
    assert.equal(cielo.pedidos.length, 3);
    mundo.avanzar(80_000); ctx.sonar(); await objeto.alarm();
    assert.deepEqual([cielo.pedidos.length, ctx.alarma()], [3, null]);
  });

  test("la lectura lleva aerolínea, modelo y ruta; no lleva matrícula, dirección ICAO ni aeronaves con petición de privacidad", async () => {
    const { ctx, decir, latido } = await armar();
    const p = pagina(ctx);
    await decir(p, { t: "veo", visible: true }); await latido();
    const [l] = p.lecturas();
    assert.deepEqual(l.aeronaves.map((a) => [a.vuelo, a.aerolinea?.nombre ?? null, a.viva]), [["VOI1047", "Volaris", true], ["AMX172", "Aeroméxico", true], ["VIV1065", "VivaAerobús", true], ["SLI2033", "Aeroméxico Connect", false], [null, null, true]]);
    assert.deepEqual([l.omitidas, l.cada_ms, l.cupo.quedan], [1, 20_000, 999]);
    const voi = l.aeronaves[0];
    assert.deepEqual([voi.vuelo_comercial, voi.modelo, voi.ruta, voi.vertical_fpm, l.aeropuertos.MMUN.iata, l.aeropuertos.MMGL.ciudad], ["Y41047", "Airbus A-321neo", { escalas: ["MMUN", "MMGL"], tramo: 0 }, -640, "CUN", "Guadalajara"]);
    const texto = JSON.stringify(l);
    for (const prohibido of ["0d0001", "0d0005", "a00009", "XA-ABC", "XAABC", "\"hex\"", "\"r\""]) assert.equal(texto.includes(prohibido), false, prohibido);
    assert.match(voi.id, /^[0-9a-z]{10}$/);
    // El instante del evento más viejo es el de la posición viva más antigua: 12.3 s antes de la respuesta de la fuente.
    assert.equal(Date.parse(l.generado_en) - Date.parse(l.base_en), 12_300);
  });

  test("el identificador de una aeronave es el mismo todo el día y otro al día siguiente", async () => {
    const { ctx, decir, latido } = await armar();
    const p = pagina(ctx);
    await decir(p, { t: "veo", visible: true }); await latido();
    mundo.avanzar(CADA_MS); await latido();
    const [a, b] = p.lecturas().map((l) => l.aeronaves[0].id);
    assert.equal(a, b);
    mundo.avanzar(86_400_000); await decir(p, { t: "veo", visible: true }); await latido();
    assert.notEqual(p.lecturas().at(-1).aeronaves[0].id, a);
  });

  test("la latencia es lo más viejo que la persona tuvo en pantalla: la primera vez, la edad de esa lectura; después, la de la anterior", async () => {
    const { ctx, decir, latido } = await armar();
    const p = pagina(ctx);
    await decir(p, { t: "veo", visible: true });
    const t0 = mundo.ahora();
    await latido();
    // Primera entrega: 12.3 s de la posición más vieja + 0.3 s de la respuesta + 150 ms hasta la confirmación.
    assert.deepEqual(p.latencias(), [12_750]);
    mundo.poner(t0 + CADA_MS); await latido();
    // Segunda: la posición más vieja de la primera lectura ya tiene 20 segundos más.
    assert.deepEqual(p.latencias(), [12_750, 32_750]);
    // Una página oculta no recibe lecturas ni cuenta; una que llega después recibe la vigente y empieza su propia cuenta.
    const oculta = pagina(ctx), nueva = pagina(ctx);
    mundo.poner(t0 + CADA_MS + 5_000);
    await decir(nueva, { t: "veo", visible: true });
    assert.equal(nueva.lecturas().length, 1, "recibe la lectura vigente sin esperar");
    await decir(nueva, { t: "ack", id: nueva.lecturas()[0].id });
    assert.deepEqual(nueva.latencias(), [12_000 + 5_000], "la posición más vieja de esa lectura, 12 s antes de que se pidiera, más los 5 que lleva vigente");
    mundo.poner(t0 + 2 * CADA_MS); await latido();
    assert.deepEqual([oculta.lecturas().length, p.latencias().at(-1), nueva.latencias().at(-1)], [0, 32_750, 32_750]);
    // Confirmar dos veces la misma lectura, o una que no existe, no cuenta.
    await decir(p, { t: "ack", id: p.lecturas().at(-1).id }); await decir(p, { t: "ack", id: "no-existe" });
    assert.equal(p.latencias().length, 3);
  });

  test("una hora con alguien mirando: el pulso de producción le da DPM, y la comprobación coincide", async () => {
    const { cielo, ctx, objeto, decir, latido } = await armar();
    const p = pagina(ctx);
    await mundo.correr(66, [], async (minuto) => {
      const m = minuto.getTime();
      assert.match(await reportarAeronavesEntrega(mundo.env, minuto), /^(nada que reportar|200 \(\d+ resúmenes\))$/);
      for (const s of [5, 25, 45]) { mundo.poner(m + s * 1000); if (s === 5) await decir(p, { t: "veo", visible: true }); await latido(); }
    });
    assert.equal(cielo.pedidos.length, 66 * 3, "tres lecturas por minuto mientras alguien mira");
    const dato = await mundo.leer(`/datos/datos-mexico/${DATO}`);
    assert.deepEqual([dato.clase, dato.via, dato.modo, dato.fuente_tipo], ["DPM", "entrega", "custodiado", "evento"]);
    assert.equal(dato.relojes.refresco_peor_intervalo_ms, 32_750, "lo más viejo que tuvo en pantalla: 20 s entre lecturas más los 12.75 de la posición más vieja");
    assert.equal(dato.relojes.fuente_ms, LATENCIA_FUENTE_MS, "la latencia de la fuente declarada: nada observado la supera");
    const c = (await mundo.leer(`/datos/datos-mexico/${DATO}/comprobaciones`)).comprobaciones;
    assert.ok(c.length >= 5);
    assert.deepEqual(c.map((k) => k.resultado).filter((x) => x !== "coincide"), []);
    const cara = await mundo.api("/api/v1/aeronaves/entrega");
    assert.deepEqual([cara.dpm.dato, cara.mirando, cara.lecturas_24h, cara.latencia_24h.max_ms, cara.ultima.aeronaves.length, cara.cada_ms], [DATO, 1, { correctas: 198, fallidas: 0 }, 32_750, 5, 20_000]);
    assert.match(cara.regla, /solo mientras alguna página/);
    const minutos = (await mundo.api("/api/v1/aeronaves/entrega/minutos?horas=2")).minutos;
    assert.deepEqual([minutos.length >= 60, minutos[5].entregas, minutos[5].latencia_max_ms, minutos[5].eventos, minutos[5].reportado], [true, 3, 32_750, 12, 1]);
    assert.equal((await objeto.cifras()).refrescos_ultima_hora >= 170, true);
  });

  test("si dos lecturas seguidas fallan, lo que la persona tiene en pantalla pasa del minuto y el dato sale de clase solo", async () => {
    const { cielo, ctx, decir, latido } = await armar();
    const p = pagina(ctx);
    let fallar = false;
    const hora = async (n) => mundo.correr(n, [], async (minuto) => {
      const m = minuto.getTime();
      await reportarAeronavesEntrega(mundo.env, minuto);
      for (const s of [5, 25, 45]) {
        mundo.poner(m + s * 1000); if (s === 5) await decir(p, { t: "veo", visible: true });
        cielo.estado = fallar && minuto.getUTCMinutes() === 10 && s !== 5 ? 503 : 200;
        await latido();
      }
    });
    await hora(66);
    assert.equal((await mundo.leer(`/datos/datos-mexico/${DATO}`)).clase, "DPM");
    // En el minuto 13:10 fallan las lecturas de los segundos 25 y 45. El pulso evalúa cada minuto cinco minutos después.
    fallar = true; await hora(12);
    const dato = await mundo.leer(`/datos/datos-mexico/${DATO}`);
    assert.deepEqual([dato.clase, dato.relojes.refresco_peor_intervalo_ms], ["fuera-de-clase", 72_750]);
    assert.deepEqual(p.recibidos.filter((m) => m.t === "falla").map((m) => m.detalle), ["adsb.lol respondió 503", "adsb.lol respondió 503"]);
  });

  test("cuando se acaba el cupo del día se dice, no se vuelve a pedir, y se retoma solo", async () => {
    const { cielo, ctx, objeto, decir, latido } = await armar();
    const p = pagina(ctx);
    await decir(p, { t: "veo", visible: true }); await latido();
    cielo.estado = 429; mundo.avanzar(CADA_MS); await latido();
    const aviso = p.recibidos.at(-1);
    assert.deepEqual([aviso.t, aviso.motivo, Date.parse(aviso.hasta) - mundo.ahora() > 3_500_000], ["pausa", "se acabaron las lecturas gratuitas de hoy", true]);
    const pedidos = cielo.pedidos.length;
    mundo.avanzar(CADA_MS); await latido();
    assert.equal(cielo.pedidos.length, pedidos, "en pausa no se pide");
    assert.equal(ctx.alarma(), Date.parse(aviso.hasta) + 1_000, "la alarma queda para cuando termina la pausa");
    assert.equal((await objeto.cifras()).pausa.motivo, "se acabaron las lecturas gratuitas de hoy");
    cielo.estado = 200; mundo.poner(Date.parse(aviso.hasta) + 1_000);
    await decir(p, { t: "veo", visible: true }); await latido();
    assert.deepEqual([cielo.pedidos.length, p.recibidos.at(-1).t], [pedidos + 1, "latencia"]);
  });

  test("sin llave no se consulta la fuente, y la página lo sabe", async () => {
    const { cielo, ctx, decir, latido } = await armar({ llave: null });
    const p = pagina(ctx);
    await decir(p, { t: "veo", visible: true }); await latido();
    assert.deepEqual([cielo.pedidos.length, p.recibidos, ctx.alarma()], [0, [{ t: "inactiva", motivo: "falta la llave de adsb.lol" }], null]);
  });

  test("la llave se gasta aquí: la lectura de cada 90 segundos queda apagada", async () => {
    await armar();
    assert.equal(AERONAVES.inactiva(mundo.env), "el cupo de la llave se gasta en las lecturas a pedido de aeronaves-entrega");
    assert.equal(AERONAVES.inactiva({ ...mundo.env, AERONAVES_CADA_90S: "1" }), null);
    const d = declaracionAeronaves(null);
    assert.ok(d.nombre.length <= 200 && d.fuente.length <= 200, "nombre y fuente caben en el catálogo del pulso");
    assert.deepEqual([d.via, d.fuente_tipo, d.latencia_fuente_ms, d.url_comprobacion], ["entrega", "evento", 23_000, "https://api.datosmexico.org/api/v1/aeronaves/comprobacion/entrega"]);
  });
});

describe("con la fuente apagada, la declaración al pulso lo dice", () => {
  test("sin llave está apagada; con llave, o en la máquina de desarrollo sin ella, no", () => {
    assert.deepEqual([aeronavesApagadas({}), aeronavesApagadas({ ADSB_LOL_LLAVE: "x" }), aeronavesApagadas({ ADSB_LOL_SIN_LLAVE: "1" })], [true, false, false]);
  });
  test("apagada: el nombre y la fuente lo dicen, y caben en lo que el pulso admite", () => {
    const d = declaracionAeronaves(null, "https://api.datosmexico.org", true), viva = declaracionAeronaves(null);
    assert.match(d.nombre, /\(apagado\)$/); assert.match(d.fuente, /Apagado: /);
    assert.ok(d.nombre.length <= 200 && d.fuente.length <= 200);
    assert.ok(!/apagado/i.test(viva.nombre + viva.fuente));
    assert.deepEqual([d.via, d.fuente_tipo, d.url_comprobacion], [viva.via, viva.fuente_tipo, viva.url_comprobacion]);
  });
});


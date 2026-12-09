// Pruebas de la entrega en vivo del tablero nacional (src/vuelos/envivo.ts y pulso.ts) y de los avisos (nacional.ts). Los
// aeropuertos son de mentira y nada sale a la red; el pulso es el de producción, en memoria.
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { montar } from "./pulso.mjs";
import { CADA_MS, DATO, VuelosEnVivo } from "../src/vuelos/envivo.ts";
import { LATENCIA_FUENTE_MS, declaracionVuelos, reportarVuelosEntrega } from "../src/vuelos/pulso.ts";
import { PUERTOS, activo, avisosDe, costoDe, estadoNacional, refrescar } from "../src/vuelos/nacional.ts";

const M = 60_000, T = Date.parse("2026-12-08T23:00:00Z");
const r = (extra) => ({ aeropuerto: "MMUN", sentido: "salida", linea: "VIV", linea_nombre: "Viva", numero: "683", otro: "MMMY", otro_nombre: "Monterrey", programada: T, esperada: null, estado: "programado", estatus: "A tiempo", terminal: "2", sala: null, banda: null, ...extra });

describe("los avisos: lo que cambió entre dos lecturas de un aeropuerto", () => {
  test("un vuelo que pasa a despegado o a aterrizado es un aviso, con la hora que le pone ASUR y las dos lecturas entre las que ocurrió", () => {
    const antes = [r({}), r({ sentido: "llegada", numero: "684", estado: "programado" }), r({ numero: "700" })];
    const despues = [r({ estado: "en-vuelo", estatus: "Despegado", esperada: T + 2 * M }), r({ sentido: "llegada", numero: "684", estado: "aterrizo", estatus: "En tierra" }), r({ numero: "700", estado: "abordando" })];
    const a = avisosDe(antes, despues, T + M, T + 90_000);
    assert.deepEqual(a.map((x) => [x.tipo, x.vuelo, x.vuelo_comercial, x.aerolinea, x.aeropuerto, x.otro, x.hora, x.anterior_en, x.visto_en]), [
      ["despego", "VIV683", "VB683", "VivaAerobús", "MMUN", "MMMY", "2026-12-08T23:02:00.000Z", "2026-12-08T23:01:00.000Z", "2026-12-08T23:01:30.000Z"],
      ["aterrizo", "VIV684", "VB684", "VivaAerobús", "MMUN", "MMMY", "2026-12-08T23:00:00.000Z", "2026-12-08T23:01:00.000Z", "2026-12-08T23:01:30.000Z"],
    ]);
  });
  test("un vuelo que aparece ya despegado no es un aviso: nadie lo vio cambiar. Y fuera de ASUR el aviso va sin hora", () => {
    assert.deepEqual(avisosDe([], [r({ estado: "en-vuelo" })], T, T + M), []);
    assert.deepEqual(avisosDe([r({ estado: "en-vuelo" })], [r({ estado: "en-vuelo" })], T, T + M), []);
    const [oma] = avisosDe([r({ aeropuerto: "MMMY", sentido: "llegada" })], [r({ aeropuerto: "MMMY", sentido: "llegada", estado: "aterrizo" })], T, T + M);
    assert.deepEqual([oma.tipo, oma.hora], ["aterrizo", null]);
  });
  test("un aeropuerto está activo si tiene un vuelo por salir o por llegar a menos de 25 minutos", () => {
    assert.deepEqual([activo([r({ programada: T + 20 * M })], T), activo([r({ programada: T + 40 * M })], T), activo([r({ programada: T - 10 * M, estado: "en-vuelo" })], T), activo([r({ programada: T + 5 * M, estado: "cancelado" })], T), activo([], T)], [true, false, false, false, false]);
  });
});

function contexto() {
  const db = new DatabaseSync(":memory:");
  const cursor = (filas) => ({ toArray: () => filas, one: () => { assert.equal(filas.length, 1); return filas[0]; }, [Symbol.iterator]: () => filas[Symbol.iterator]() });
  const sql = { exec(q, ...p) { const s = db.prepare(q); if (/^\s*(select|with)\b/i.test(q)) return cursor(s.all(...p).map((f) => ({ ...f }))); s.run(...p); return cursor([]); } };
  let alarma = null; const sockets = [];
  return { storage: { sql, getAlarm: async () => alarma, setAlarm: async (t) => { alarma = t; } }, blockConcurrencyWhile: (f) => f(), acceptWebSocket: (ws) => sockets.push(ws), getWebSockets: () => sockets, alarma: () => alarma, sonar: () => { alarma = null; }, sockets };
}
function pagina(ctx) {
  const p = { adj: { abierto_ms: Date.now(), visible: false, visto_ms: 0, acks: [] }, recibidos: [], send(m) { this.recibidos.push(JSON.parse(m)); }, serializeAttachment(a) { this.adj = structuredClone(a); }, deserializeAttachment() { return structuredClone(this.adj); }, lecturas() { return this.recibidos.filter((m) => m.t === "lectura"); }, latencias() { return this.recibidos.filter((m) => m.t === "latencia").map((m) => m.ms); } };
  ctx.sockets.push(p);
  return p;
}

describe("el tablero nacional en vivo: se lee solo mientras alguien mira, y se entrega cada aviso", () => {
  let mundo;
  afterEach(() => mundo?.desmontar());
  const hora = (ms) => new Date(ms - 5 * 3_600_000).toISOString().slice(0, 19); // la hora de Cancún, como la escribe ASUR

  /** Un país de mentira: de Cancún sale un vuelo a Monterrey cada dos minutos, y su tablero lo da por despegado `atraso`
   *  milisegundos después de su hora. Los demás aeropuertos responden vacío. */
  async function armar({ atraso = 0 } = {}) {
    mundo = await montar("2026-12-08T23:00:00.000Z");
    const pedidos = { asur: 0, oma: 0, gap: 0 };
    const base = mundo.ahora() - 10 * M;
    mundo.externo("https://www.asur.com.mx/", async (url) => {
      pedidos.asur++; mundo.avanzar(150);
      const u = new URL(url), filas = [];
      if (u.searchParams.get("Airport") === "Cancun" && u.searchParams.get("Flight") === "salidas") {
        for (let k = 0; k < 60; k++) { const t = base + k * 2 * M; if (Math.abs(t - mundo.ahora()) > 40 * M) continue; filas.push({ FLIGHT_ID: String(k), AEROPUERTO: "Cancun", AEROLINEA: "Viva", NUMEROVUELO: String(1000 + k), TERMINAL: "2", ORI_DEST: "Monterrey", SCHEDULE: hora(t), EXPECTED: hora(t), ESTATUS: mundo.ahora() >= t + atraso ? "Despegado" : "A tiempo" }); }
      }
      return new Response(JSON.stringify({ sEcho: "1", iTotalRecords: filas.length, iTotalDisplayRecords: filas.length, aaData: filas }), { headers: { "content-type": "application/json" } });
    });
    mundo.externo("https://aeropuertomonterrey.oma.aero/", async () => { pedidos.oma++; mundo.avanzar(300); return new Response(JSON.stringify({ success: true, response: [], message: "sin resultados" })); });
    mundo.externo("https://www.aeropuertosgap.com.mx/", async () => { pedidos.gap++; mundo.avanzar(400); return new Response("<html><body>Page 1 of 1</body></html>"); });
    const ctx = contexto(), objeto = new VuelosEnVivo(ctx, mundo.env);
    mundo.env.VUELOS_EN_VIVO = { getByName: () => objeto };
    const decir = (p, m) => objeto.webSocketMessage(p, JSON.stringify(m));
    const latido = async () => {
      ctx.sonar(); await objeto.alarm();
      mundo.avanzar(200);
      for (const p of ctx.sockets) { const l = p.lecturas().at(-1); if (l && p.adj.visible && !p.adj.acks.includes(l.id)) await decir(p, { t: "ack", id: l.id }); }
    };
    return { pedidos, ctx, objeto, decir, latido };
  }

  test("sin nadie mirando no se le pide nada a ningún aeropuerto; al llegar alguien se leen, y los que no tienen vuelos, cada varios minutos", async () => {
    const { pedidos, ctx, objeto, decir, latido } = await armar();
    const p = pagina(ctx);
    ctx.sonar(); await objeto.alarm();
    assert.deepEqual([pedidos, ctx.alarma()], [{ asur: 0, oma: 0, gap: 0 }, null]);
    await decir(p, { t: "veo", visible: true });
    for (let i = 0; i < 6; i++) { await latido(); mundo.avanzar(CADA_MS - 2_000); }
    assert.deepEqual([pedidos.asur >= 18 + 5, pedidos.oma, pedidos.gap], [true, 26, 24], "los 34 aeropuertos leídos una vez; Cancún, que tiene vuelos saliendo, cada 30 segundos");
    const antes = { ...pedidos };
    await decir(p, { t: "veo", visible: false });
    mundo.avanzar(CADA_MS); ctx.sonar(); await objeto.alarm();
    assert.deepEqual([pedidos, ctx.alarma()], [antes, null], "la página se ocultó: no se lee ni se vuelve a programar");
  });

  test("una hora con alguien mirando: cada despegue llega en menos de un minuto y el pulso de producción fija DPM", async () => {
    const { ctx, objeto, decir, latido } = await armar();
    const p = pagina(ctx);
    await mundo.correr(66, [], async (minuto) => {
      const m = minuto.getTime();
      assert.match(await reportarVuelosEntrega(mundo.env, minuto), /^(nada que reportar|200 \(\d+ resúmenes\))$/);
      for (const s of [5, 35]) { mundo.poner(m + s * 1000); if (s === 5) await decir(p, { t: "veo", visible: true }); await latido(); }
    });
    const avisos = p.lecturas().flatMap((l) => l.avisos);
    assert.ok(avisos.length >= 30, `avisos: ${avisos.length}`);
    assert.deepEqual([...new Set(avisos.map((a) => `${a.tipo}|${a.aeropuerto}|${a.otro}|${a.aerolinea}`))], ["despego|MMUN|MMMY|VivaAerobús"]);
    assert.ok(Math.max(...p.latencias()) < 40_000 && p.latencias().length >= 30, `peor latencia: ${Math.max(...p.latencias())} ms`);
    const dato = await mundo.leer(`/datos/datos-mexico/${DATO}`);
    assert.deepEqual([dato.clase, dato.via, dato.fuente_tipo, dato.modo], ["DPM", "entrega", "evento", "custodiado"]);
    assert.ok(dato.relojes.refresco_peor_intervalo_ms < 40_000 && dato.relojes.fuente_ms === LATENCIA_FUENTE_MS);
    const c = (await mundo.leer(`/datos/datos-mexico/${DATO}/comprobaciones`)).comprobaciones;
    assert.deepEqual(c.map((k) => k.resultado).filter((x) => x !== "coincide"), []);
    const cara = await mundo.api("/api/v1/vuelos/entrega");
    assert.deepEqual([cara.dpm.dato, cara.mirando, cara.lecturas_24h.fallas, cara.avisos.length > 20, cara.avisos[0].hora !== null], [DATO, 1, 0, true, true]);
    assert.ok((await mundo.api("/api/v1/vuelos/entrega/minutos?horas=2")).minutos.length >= 25);
    // Y el tablero nacional trae esos vuelos en el aire, con lo que dijo Cancún.
    const pais = await estadoNacional(mundo.env, mundo.ahora());
    assert.ok(pais.vuelos.length >= 15 && pais.vuelos.every((v) => v.origen === "MMUN" && v.destino === "MMMY" && v.certeza === "alta" && v.salida.de === "Cancún"));
    assert.equal(pais.tableros.filter((t) => t.ok).length, 35);
  });

  test("si el tablero avisa dos minutos tarde, la latencia pasa del minuto y el dato queda fuera de clase, solo", async () => {
    const { ctx, decir, latido } = await armar({ atraso: 2 * M });
    const p = pagina(ctx);
    await mundo.correr(66, [], async (minuto) => {
      const m = minuto.getTime();
      await reportarVuelosEntrega(mundo.env, minuto);
      for (const s of [5, 35]) { mundo.poner(m + s * 1000); if (s === 5) await decir(p, { t: "veo", visible: true }); await latido(); }
    });
    const dato = await mundo.leer(`/datos/datos-mexico/${DATO}`);
    assert.equal(dato.clase, "fuera-de-clase");
    assert.ok(Math.min(...p.latencias()) >= 2 * M, "de la hora del tablero a la pantalla pasaron más de dos minutos");
    assert.ok(dato.relojes.fuente_ms >= 2 * M, "y el pulso subió la latencia declarada de la fuente a la que vio");
  });

  test("la declaración cabe en el catálogo del pulso", () => {
    const d = declaracionVuelos(null);
    assert.ok(d.nombre.length <= 200 && d.fuente.length <= 200);
    assert.deepEqual([d.via, d.fuente_tipo, d.latencia_fuente_ms, d.url_comprobacion], ["entrega", "evento", 45_000, "https://api.datosmexico.org/api/v1/vuelos/comprobacion/entrega"]);
  });
});

describe("el tope de pedidos se reparte por lo que cuesta de verdad cada aeropuerto", () => {
  let mundo;
  afterEach(() => mundo?.desmontar());
  const TODOS = PUERTOS.filter((p) => p.grupo !== "aicm").length;

  /** Un país sin vuelos: cada tablero responde vacío. El de GAP dice cuántas páginas tiene. */
  async function pais() {
    mundo = await montar("2026-12-08T23:00:00.000Z");
    const gap = { paginas: 1 };
    mundo.externo("https://www.asur.com.mx/", async () => { mundo.avanzar(150); return new Response(JSON.stringify({ sEcho: "1", iTotalRecords: 0, iTotalDisplayRecords: 0, aaData: [] }), { headers: { "content-type": "application/json" } }); });
    mundo.externo("https://aeropuertomonterrey.oma.aero/", async () => { mundo.avanzar(300); return new Response(JSON.stringify({ success: true, response: [], message: "sin resultados" })); });
    mundo.externo("https://www.aeropuertosgap.com.mx/", async () => { mundo.avanzar(400); return new Response(`<html><body>Page 1 of ${gap.paginas}</body></html>`); });
    /** Lecturas seguidas, una cada 30 segundos, hasta que todos queden leídos (o se acaben las `veces`). */
    const lecturas = async (veces) => {
      const leidos = new Set(), pedidos = [];
      for (let i = 0; i < veces && leidos.size < TODOS; i++) {
        const t0 = mundo.ahora(), r = await refrescar(mundo.env, t0);
        r.leidos.forEach((x) => leidos.add(x)); pedidos.push(r.pedidos); assert.deepEqual(r.fallas, []);
        mundo.poner(t0 + 30_000);
      }
      return { leidos: leidos.size, pedidos };
    };
    return { gap, lecturas };
  }

  test("lo que costó la última vez sale del detalle; a GAP se le suman dos; si no se sabe, lo que suele costar su grupo", () => {
    assert.deepEqual([costoDe("asur", "0 vuelos en 2 pedidos"), costoDe("gap", "26 vuelos en 10 pedidos"), costoDe("gap", null), costoDe("asur", "error: el tablero respondió 503"), costoDe("oma", undefined)], [2, 12, 12, 4, 2]);
  });

  test("después de un rato sin nadie mirando, los 34 aeropuertos se ponen al día en tres lecturas, sin pasar de 40 pedidos en ninguna", async () => {
    const { lecturas } = await pais();
    const primera = await lecturas(12);
    assert.equal(primera.leidos, TODOS, "la primera vez no se sabe cuánto cuesta cada uno: tarda más, pero llega");
    assert.ok(primera.pedidos.length > 3 && Math.max(...primera.pedidos) <= 40);
    mundo.avanzar(60 * 60_000);
    const despues = await lecturas(12);
    assert.deepEqual([despues.leidos, despues.pedidos.length], [TODOS, 3], `pedidos por lectura: ${despues.pedidos}`);
    assert.ok(Math.max(...despues.pedidos) <= 40);
  });

  test("si un tablero trae ahora más páginas que la última vez, el tope manda: los que no caben esperan a la lectura siguiente", async () => {
    const { gap, lecturas } = await pais();
    await lecturas(12);
    gap.paginas = 6; // cada aeropuerto de GAP pasa de 2 pedidos a 12
    mundo.avanzar(60 * 60_000);
    const despues = await lecturas(20);
    assert.equal(despues.leidos, TODOS, "todos acaban leídos");
    assert.ok(Math.max(...despues.pedidos) <= 40 + 12, `ninguna lectura se pasa por más de un aeropuerto: ${despues.pedidos}`);
  });
});


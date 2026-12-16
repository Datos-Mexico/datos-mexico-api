// La última respuesta buena de cada dirección (src/lib/ultimo-bueno.ts): se guarda, se entrega sin consultar mientras está
// vigente y sirve de respaldo si la consulta falla.
//   npm test
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { Hono } from "hono";

const { ultimoBueno, respaldoS, vigenciaDe } = await import("../src/lib/ultimo-bueno.ts");

/** Una API mínima con la compuerta puesta: una guarda de mentira, un reloj que se mueve a mano y una consulta que se puede hacer fallar. */
function mundo() {
  const copias = new Map(), pendientes = [], cuenta = { consultas: 0 };
  let t = Date.parse("2026-12-16T06:00:00Z"), falla = false, sinBorde = false;
  const guarda = { async match(k) { return copias.get(k.url)?.clone(); }, async put(k, r) { copias.set(k.url, r); } };
  const app = new Hono();
  app.use("*", ultimoBueno({ guarda: () => { if (sinBorde) throw new Error("sin borde"); return guarda; }, ahora: () => t }));
  // Como lib/cache.ts: la caché que cada ruta declara, puesta al salir.
  app.use("*", async (c, next) => {
    await next();
    if (c.res.status !== 200) return;
    c.res.headers.set("Cache-Control", c.req.path.startsWith("/api/v1/admin") ? "no-store" : c.req.path.startsWith("/api/v1/ecobici") ? "public, max-age=10" : "public, max-age=60");
  });
  app.get("/api/v1/*", (c) => { cuenta.consultas++; if (falla) throw new Error("D1_ERROR: tropiezo"); return c.json({ consulta: cuenta.consultas, leido_en: new Date(t).toISOString() }); });
  app.get("/dpm/v1/*", (c) => { cuenta.consultas++; return c.json({ consulta: cuenta.consultas }); });
  app.onError((_e, c) => c.json({ detail: "Internal Server Error" }, 500));
  const ctx = { waitUntil: (p) => pendientes.push(p), passThroughOnException() {} };
  const pedir = async (ruta, cabeceras = {}) => { const r = await app.request(`https://api.datosmexico.org${ruta}`, { headers: cabeceras }, {}, ctx); await Promise.all(pendientes.splice(0)); return r; };
  return { pedir, cuenta, copias, pasan: (s) => { t += s * 1000; }, fallar: (b) => { falla = b; }, quitarBorde: () => { sinBorde = true; } };
}

describe("la última respuesta buena", () => {
  test("mientras está vigente se entrega sin consultar; después se consulta otra vez", async () => {
    const m = mundo();
    const a = await m.pedir("/api/v1/sismos/recientes");
    assert.equal(a.status, 200); assert.equal(a.headers.get("x-guardado"), null); assert.equal(a.headers.get("cache-control"), "public, max-age=60");
    assert.equal((await a.json()).consulta, 1);
    m.pasan(30);
    const b = await m.pedir("/api/v1/sismos/recientes");
    assert.equal(b.headers.get("x-guardado"), "fresco; edad=30"); assert.equal(b.headers.get("age"), "30"); assert.equal(b.headers.get("cache-control"), "public, max-age=60");
    assert.equal((await b.json()).consulta, 1); assert.equal(m.cuenta.consultas, 1, "no se consultó de nuevo");
    for (const k of ["x-guardado-en", "x-vigencia-s", "x-cache-control"]) assert.equal(b.headers.get(k), null, `no sale ${k}`);
    m.pasan(31);
    const c = await m.pedir("/api/v1/sismos/recientes");
    assert.equal(c.headers.get("x-guardado"), null); assert.equal((await c.json()).consulta, 2);
  });

  test("si la consulta falla y hay copia reciente, sale la copia y se dice", async () => {
    const m = mundo();
    await m.pedir("/api/v1/clima/medicion");
    m.pasan(90); m.fallar(true);
    const r = await m.pedir("/api/v1/clima/medicion");
    assert.equal(r.status, 200); assert.equal(r.headers.get("x-guardado"), "respaldo; edad=90"); assert.match(r.headers.get("warning"), /^110 /); assert.equal(r.headers.get("cache-control"), "no-store");
    const cuerpo = await r.json();
    assert.equal(cuerpo.consulta, 1); assert.equal(cuerpo.leido_en, "2026-12-16T06:00:00.000Z", "la hora de la lectura es la de la copia, no la de ahora");
    assert.equal(m.cuenta.consultas, 2, "sí se intentó consultar");
    // El respaldo no pisa la copia buena ni se guarda como nueva.
    m.fallar(false); m.pasan(1);
    assert.equal((await (await m.pedir("/api/v1/clima/medicion")).json()).consulta, 3);
  });

  test("sin copia, o con una copia demasiado vieja, el error sale tal cual", async () => {
    const m = mundo();
    m.fallar(true);
    assert.equal((await m.pedir("/api/v1/focos/ahora")).status, 500);
    m.fallar(false);
    await m.pedir("/api/v1/ecobici/ahora");                    // vigencia de 10 s: respaldo por 300 s
    m.fallar(true); m.pasan(299);
    assert.equal((await m.pedir("/api/v1/ecobici/ahora")).headers.get("x-guardado"), "respaldo; edad=299");
    m.pasan(2);
    assert.equal((await m.pedir("/api/v1/ecobici/ahora")).status, 500);
    assert.equal(respaldoS(10), 300); assert.equal(respaldoS(1), 60); assert.equal(respaldoS(60), 900); assert.equal(respaldoS(3600), 900);
  });

  test("cada dirección, con sus parámetros, guarda lo suyo", async () => {
    const m = mundo();
    assert.equal((await (await m.pedir("/api/v1/dof/notas?limite=3")).json()).consulta, 1);
    assert.equal((await (await m.pedir("/api/v1/dof/notas?limite=4")).json()).consulta, 2);
    assert.equal((await (await m.pedir("/api/v1/dof/notas?limite=3")).json()).consulta, 1);
  });

  test("lo que no se guarda: sin caché pública, con autorización, comprobaciones y tomas del pulso", async () => {
    const m = mundo();
    for (const [ruta, cab] of [["/api/v1/admin/espejo", {}], ["/api/v1/sismos/recientes", { authorization: "Bearer x" }], ["/api/v1/fuentes/ecobici-estaciones/comprobacion", {}], ["/api/v1/clima/comprobacion/entrega", {}], ["/dpm/v1/reportes", {}], ["/api/v1/algo/toma", {}]]) {
      const antes = m.cuenta.consultas;
      await m.pedir(ruta, cab); m.pasan(1);
      const r = await m.pedir(ruta, cab);
      assert.equal(r.headers.get("x-guardado"), null, ruta); assert.equal(m.cuenta.consultas, antes + 2, `${ruta}: se consulta cada vez`);
    }
    assert.equal(vigenciaDe("no-store"), 0); assert.equal(vigenciaDe("private, max-age=60"), 0); assert.equal(vigenciaDe("public, max-age=604800, immutable"), 604800); assert.equal(vigenciaDe(null), 0);
  });

  test("quien pide sin caché recibe lo de este instante, y el respaldo si falla", async () => {
    const m = mundo();
    await m.pedir("/dpm/v1/estado"); m.pasan(5);
    const r = await m.pedir("/dpm/v1/estado", { "cache-control": "no-cache" });
    assert.equal(r.headers.get("x-guardado"), null); assert.equal((await r.json()).consulta, 2);
    await m.pedir("/api/v1/barcos/veracruz/ahora"); m.pasan(5); m.fallar(true);
    assert.equal((await m.pedir("/api/v1/barcos/veracruz/ahora", { "cache-control": "no-cache" })).headers.get("x-guardado"), "respaldo; edad=5");
  });

  test("sin borde (pruebas, workers.dev) todo sigue como antes", async () => {
    const m = mundo();
    m.quitarBorde();
    await m.pedir("/api/v1/sismos/recientes");
    const r = await m.pedir("/api/v1/sismos/recientes");
    assert.equal(r.status, 200); assert.equal(r.headers.get("x-guardado"), null); assert.equal(m.cuenta.consultas, 2);
  });
});

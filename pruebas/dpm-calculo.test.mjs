// Protocolo DPM 0.9.0 (PROTOCOLO.md §4, «El cálculo como fuente») y la insignia mínima, en el pulso de producción cargado
// en memoria.   npm test
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { LLAVE, MINUTO, PULSO, montar } from "./pulso.mjs";

const INICIO = "2026-12-14T15:00:00.000Z", SISTEMA = "datos-mexico";
let mundo, reportado;
afterEach(() => { mundo?.desmontar(); mundo = undefined; });

const cab = { "content-type": "application/json", authorization: `Bearer ${LLAVE}` };
const CARA = "https://cara.prueba/comprobacion/";
async function abrir() {
  mundo = await montar(INICIO); reportado = new Map();
  mundo.externo(CARA, async (url) => {
    const dato = url.slice(CARA.length), ahora = Date.now(), lista = reportado.get(dato) ?? [];
    const ultimo = lista.reduce((m, r) => Math.max(m, Date.parse(r.ultimo)), 0);
    const enLaHora = lista.filter((r) => Date.parse(r.minuto) >= ahora - 60 * MINUTO).reduce((s, r) => s + (r.entregas ? r.entregas : r.refrescos ?? 0), 0);
    return new Response(JSON.stringify({ ultimo_refresco: ultimo ? new Date(ultimo).toISOString() : null, refrescos_ultima_hora: enLaHora }), { headers: { "content-type": "application/json" } });
  });
}
const declarar = (dato) => mundo.interno(`${PULSO}/datos/${SISTEMA}/${dato}`, { method: "PUT", headers: cab, body: JSON.stringify({ nombre: "Pasivo calculado para cada segundo", fuente: "el propio sistema: un cálculo", fuente_tipo: "evento", latencia_fuente_ms: 0, via: "entrega", modo: "custodiado", ultima_verificacion: INICIO, url_comprobacion: `${CARA}${dato}` }) });
const reportar = async (resumenes) => {
  const r = await mundo.interno(`${PULSO}/resumenes`, { method: "POST", headers: cab, body: JSON.stringify({ sistema: SISTEMA, resumenes }) });
  if (r.status === 200) for (const x of resumenes) reportado.set(x.dato, [...(reportado.get(x.dato) ?? []), x]);
  return r;
};
async function correr(n, cada) {
  await mundo.correr(n, [], async (instante) => {
    const lote = cada(instante.getTime() - MINUTO);
    if (!lote.length) return;
    mundo.poner(instante.getTime() + 8_000);
    const r = await reportar(lote);
    assert.equal(r.status, 200, await r.clone().text());
  });
}
/** Un minuto de cálculo con alguien conectado: un valor por segundo, entregado a los 40 ms de su segundo. */
const conGente = (dato, m) => ({ dato, minuto: new Date(m).toISOString(), refrescos: 0, primero: new Date(m).toISOString(), ultimo: new Date(m + 59_000).toISOString(), intervalo_max_ms: 0, observaciones: 0, eventos: 60, latencia_fuente_max_ms: 3, entregas: 60, latencia_entrega_max_ms: 40 });
/** Un minuto de cálculo sin nadie conectado: el reloj del sistema calcula su valor del minuto. */
const sinGente = (dato, m) => ({ dato, minuto: new Date(m).toISOString(), refrescos: 0, primero: new Date(m + 2_000).toISOString(), ultimo: new Date(m + 2_000).toISOString(), intervalo_max_ms: 0, observaciones: 0, eventos: 1, latencia_fuente_max_ms: 5, entregas: 0 });

describe("el cálculo como fuente (0.9.0 §4)", () => {
  test("un valor por segundo entregado en milisegundos es DPS, con ritmo de uno por segundo y sin tocar el caudal", async () => {
    await abrir();
    await declarar("pasivo");
    const antes = (await mundo.leer("/estado")).caudal.refresco.observaciones;
    await correr(70, (m) => [conGente("pasivo", m)]);
    const d = await mundo.leer(`/datos/${SISTEMA}/pasivo`);
    assert.equal(d.clase, "DPS");
    assert.equal(d.ritmo.por_segundo, 1);
    assert.equal(d.comprobacion.ultima?.resultado, "coincide");
    const e = await mundo.leer("/estado");
    assert.equal(e.protocolo.version, "0.10.0");
    assert.equal(e.caudal.refresco.observaciones, antes, "calcular no es medir: el caudal no se mueve");
  });

  test("sin nadie conectado sigue al aire con su valor del minuto y conserva la clase de su última hora con gente", async () => {
    await abrir();
    await declarar("pasivo");
    await correr(70, (m) => [conGente("pasivo", m)]);
    await correr(70, (m) => [sinGente("pasivo", m)]);
    const d = await mundo.leer(`/datos/${SISTEMA}/pasivo`);
    assert.equal(d.clase, "DPS");
    assert.equal(d.ventana.vigente, false);
  });
});

// 0.10.0: un cálculo que el sistema hace por su cuenta va por la vía de consulta; su clase sale del peor intervalo entre
// cálculos y no de que alguien lo mire.
describe("un cálculo por su cuenta (0.10.0 §4)", () => {
  const porConsulta = () => mundo.interno(`${PULSO}/datos/${SISTEMA}/pasivo-reloj`, { method: "PUT", headers: cab, body: JSON.stringify({ nombre: "Pasivo calculado cada medio segundo", fuente: "el propio sistema: un cálculo", fuente_tipo: "evento", latencia_fuente_ms: 0, via: "consulta", modo: "custodiado", ultima_verificacion: INICIO, url_comprobacion: `${CARA}pasivo-reloj` }) });
  const minutoPropio = (m) => ({ dato: "pasivo-reloj", minuto: new Date(m).toISOString(), refrescos: 120, primero: new Date(m + 3).toISOString(), ultimo: new Date(m + 59_504).toISOString(), intervalo_max_ms: 509, observaciones: 0, eventos: 120, latencia_fuente_max_ms: 4 });
  test("sin nadie mirando, cada medio segundo es DPS y no mueve el caudal", async () => {
    await abrir();
    assert.equal((await porConsulta()).status, 200);
    const antes = (await mundo.leer("/estado")).caudal.refresco.observaciones;
    await correr(70, (m) => [minutoPropio(m)]);
    const d = await mundo.leer(`/datos/${SISTEMA}/pasivo-reloj`);
    assert.equal(d.clase, "DPS");
    assert.equal(d.ritmo.por_segundo, 2);
    assert.equal((await mundo.leer("/estado")).caudal.refresco.observaciones, antes);
  });
});

describe("la insignia mínima", () => {
  test("es el mismo estado servido por el pulso, sin fondo, y nunca dice una clase que no tiene", async () => {
    await abrir();
    const r = await mundo.interno(`${PULSO}/insignia/${SISTEMA}.svg?estilo=minima`);
    assert.equal(r.status, 200);
    assert.match(r.headers.get("content-type"), /image\/svg\+xml/);
    const svg = await r.text();
    assert.match(svg, /height="14"/);
    assert.match(svg, />Protocolo DPM(<| · )/);
    assert.doesNotMatch(svg, /<rect/);
    const oscuro = await (await mundo.interno(`${PULSO}/insignia/${SISTEMA}.svg?estilo=minima&tono=oscuro`)).text();
    assert.match(oscuro, /fill="#c9cfd8"/);
    const completa = await (await mundo.interno(`${PULSO}/insignia/${SISTEMA}.svg`)).text();
    assert.match(completa, /<rect/);
  });
});

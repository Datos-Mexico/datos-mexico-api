// Protocolo DPM 0.7.0 en el pulso de producción, cargado en memoria: la toma de cada dato, su ritmo y la lista de tomas.
//   npm test
// El reloj es el de las pruebas: una hora del protocolo pasa en milisegundos sin acortar ni un minuto de la regla.
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { LLAVE, MINUTO, PULSO, montar } from "./pulso.mjs";

const INICIO = "2026-12-10T15:00:00.000Z", SISTEMA = "datos-mexico";
let mundo;
afterEach(() => { mundo?.desmontar(); mundo = undefined; });

const cab = { "content-type": "application/json", authorization: `Bearer ${LLAVE}` };
const CARA = "https://cara.prueba/comprobacion/";
/** Lo que cada dato de la prueba lleva reportado, para que su cara pública le diga al pulso lo mismo (§8 bis). */
let reportado;
/** Monta el mundo y la cara pública de los datos de la prueba: último refresco y refrescos (o entregas) de la última hora. */
async function abrir() {
  mundo = await montar(INICIO); reportado = new Map();
  mundo.externo(CARA, async (url) => {
    const dato = url.slice(CARA.length), ahora = Date.now(), lista = reportado.get(dato) ?? [];
    const ultimo = lista.reduce((m, r) => Math.max(m, Date.parse(r.ultimo)), 0);
    const enLaHora = lista.filter((r) => Date.parse(r.minuto) >= ahora - 60 * MINUTO).reduce((s, r) => s + (r.entregas ?? r.refrescos), 0);
    return new Response(JSON.stringify({ ultimo_refresco: ultimo ? new Date(ultimo).toISOString() : null, refrescos_ultima_hora: enLaHora }), { headers: { "content-type": "application/json" } });
  });
}
const declarar = (dato, cuerpo) => mundo.interno(`${PULSO}/datos/${SISTEMA}/${dato}`, { method: "PUT", headers: cab, body: JSON.stringify({ ...cuerpo, url_comprobacion: `${CARA}${dato}` }) });
const reportar = async (resumenes) => {
  const r = await mundo.interno(`${PULSO}/resumenes`, { method: "POST", headers: cab, body: JSON.stringify({ sistema: SISTEMA, resumenes }) });
  if (r.status === 200) for (const x of resumenes) reportado.set(x.dato, [...(reportado.get(x.dato) ?? []), x]);
  return r;
};
const porCalendario = (extra = {}) => ({ nombre: "Dato de prueba por calendario", fuente: "Pruebas", fuente_tipo: "calendario", reloj_fuente_ms: 20_000, via: "consulta", modo: "custodiado", ultima_verificacion: INICIO, ...extra });
const porEvento = (extra = {}) => ({ nombre: "Dato de prueba por evento", fuente: "Pruebas", fuente_tipo: "evento", latencia_fuente_ms: 30_000, via: "entrega", modo: "custodiado", ultima_verificacion: INICIO, ...extra });
/** El resumen de un minuto ya terminado, mandado a los ocho segundos de cerrarlo (puntual). */
const minutoDe = (dato, minuto, { observaciones = 0, eventos, entregas } = {}) => ({
  dato, minuto: new Date(minuto).toISOString(), refrescos: entregas ? 0 : 3, primero: new Date(minuto + 1_000).toISOString(), ultimo: new Date(minuto + (entregas ? 50_000 : 41_000)).toISOString(), intervalo_max_ms: entregas ? 0 : 20_000, observaciones,
  ...(eventos !== undefined ? { eventos, latencia_fuente_max_ms: 4_000 } : {}), ...(entregas ? { entregas, latencia_entrega_max_ms: 6_000 } : {}),
});
/** Corre `n` minutos; en cada uno manda lo que `cada(minutoAnterior)` devuelva, ocho segundos después de cerrar ese minuto. */
async function correr(n, cada) {
  await mundo.correr(n, [], async (instante) => {
    const lote = cada(instante.getTime() - MINUTO);
    if (lote.length === 0) return;
    mundo.poner(instante.getTime() + 8_000);
    const r = await reportar(lote);
    assert.equal(r.status, 200, await r.clone().text());
  });
}

describe("la toma de un dato (0.7.0 §6 bis)", () => {
  test("se declara con el dato, se publica en su ficha y queda en su historial", async () => {
    await abrir();
    const r = await declarar("con-toma", porCalendario({ toma_url: "https://api.prueba/api/v1/con-toma/ahora" }));
    assert.equal(r.status, 200);
    assert.deepEqual((await r.json()).toma, { url: "https://api.prueba/api/v1/con-toma/ahora" });
    assert.deepEqual((await mundo.leer(`/datos/${SISTEMA}/con-toma`)).toma, { url: "https://api.prueba/api/v1/con-toma/ahora" });
    // Una toma por WebSocket también vale; una dirección sin cifrar, no.
    assert.equal((await declarar("por-enchufe", porEvento({ toma_url: "wss://vivo.prueba/v1/canal" }))).status, 200);
    assert.equal((await declarar("sin-cifrar", porCalendario({ toma_url: "http://api.prueba/abierta" }))).status, 422);
    assert.equal((await declarar("no-es-direccion", porCalendario({ toma_url: "ahora" }))).status, 422);
  });
  test("un dato que no la declara dice que no la tiene, y redeclararlo sin ella la quita", async () => {
    await abrir();
    assert.equal((await (await declarar("privado", porCalendario())).json()).toma, null);
    await declarar("cambia", porCalendario({ toma_url: "https://api.prueba/cambia" }));
    assert.equal((await (await declarar("cambia", porCalendario())).json()).toma, null);
  });
  test("declarar la toma no cambia nada de lo demás: sin ella el pulso recibe y clasifica igual", async () => {
    await abrir();
    await declarar("de-antes", porCalendario());
    await correr(70, (m) => [minutoDe("de-antes", m, { observaciones: 6 })]);
    const d = await mundo.leer(`/datos/${SISTEMA}/de-antes`);
    assert.equal(d.clase, "DPM");
    assert.equal(d.toma, null);
  });
});

describe("el ritmo de un dato (0.7.0 §7)", () => {
  test("fuente por calendario: observaciones nuevas por segundo, en la hora de su clase", async () => {
    await abrir();
    await declarar("bicis", porCalendario());
    await correr(70, (m) => [minutoDe("bicis", m, { observaciones: 30 })]);
    const d = await mundo.leer(`/datos/${SISTEMA}/bicis`);
    assert.equal(d.clase, "DPM");
    assert.deepEqual(d.ritmo, { por_segundo: 0.5, datos: 1800, minutos: 60 });
  });
  test("fuente por evento: cuenta los eventos de la fuente, aunque no traigan observaciones nuevas", async () => {
    await abrir();
    await declarar("emision", porEvento());
    await correr(70, (m) => [minutoDe("emision", m, { observaciones: 0, eventos: 128, entregas: 256 })]);
    const d = await mundo.leer(`/datos/${SISTEMA}/emision`);
    assert.equal(d.clase, "DPM");
    assert.deepEqual(d.ritmo, { por_segundo: 2.1333, datos: 7680, minutos: 60 });
  });
  test("mientras fluye: los minutos que no reportaron no lo diluyen, y lo que llegó tarde no cuenta", async () => {
    await abrir();
    await declarar("latidos", porEvento());
    // Diez minutos de pulso (doce lecturas por minuto) y después nadie comparte.
    const t0 = Date.parse(INICIO);
    await correr(10, (m) => [minutoDe("latidos", m, { observaciones: 12, eventos: 12, entregas: 12 })].filter(() => m >= t0));
    await correr(20, () => []);
    let d = await mundo.leer(`/datos/${SISTEMA}/latidos`);
    assert.equal(d.clase, "DPM");
    assert.equal(d.ventana.vigente, true);
    assert.equal(d.ritmo.por_segundo, 0.2);
    assert.ok(d.ritmo.minutos <= 10 && d.ritmo.minutos >= 9, JSON.stringify(d.ritmo));
    // Un minuto viejo mandado ahora entra como tardío: ni clase ni ritmo.
    const tardio = await reportar([minutoDe("latidos", t0 - 30 * MINUTO, { observaciones: 5000, eventos: 5000, entregas: 1 })]);
    assert.equal((await tardio.json()).tardios, 1);
    assert.equal((await mundo.leer(`/datos/${SISTEMA}/latidos`)).ritmo.por_segundo, 0.2);
    // Dos horas después sigue en clase con la hora en que sí entregó, y el ritmo es el de esa misma hora.
    await correr(120, () => []);
    d = await mundo.leer(`/datos/${SISTEMA}/latidos`);
    assert.equal(d.clase, "DPM");
    assert.equal(d.ventana.vigente, false);
    assert.equal(d.ritmo.por_segundo, 0.2);
  });
  test("sin ventana no hay ritmo que decir", async () => {
    await abrir();
    await declarar("nuevo", porEvento());
    const d = await mundo.leer(`/datos/${SISTEMA}/nuevo`);
    assert.equal(d.clase, "sin-ventana");
    assert.equal(d.ritmo, null);
  });
});

describe("la lista de tomas y el estado", () => {
  test("/tomas trae un renglón por dato con toma, con su clase y su ritmo, y dice cuántos no la publican", async () => {
    await abrir();
    await declarar("bicis", porCalendario({ toma_url: "https://api.prueba/api/v1/bicis/ahora" }));
    await declarar("latidos", porEvento({ toma_url: "wss://vivo.prueba/v1/latidos" }));
    await declarar("privado", porCalendario());
    await correr(70, (m) => [minutoDe("bicis", m, { observaciones: 30 }), minutoDe("latidos", m, { observaciones: 12, eventos: 12, entregas: 12 })]);
    const t = await mundo.leer("/tomas");
    assert.equal(t.sin_toma, 1);
    assert.deepEqual(t.tomas.map((x) => [x.sistema, x.dato, x.toma.url, x.via, x.clase, x.ritmo.por_segundo, x.adhesion]), [
      ["datos-mexico", "bicis", "https://api.prueba/api/v1/bicis/ahora", "consulta", "DPM", 0.5, "declarada"],
      ["datos-mexico", "latidos", "wss://vivo.prueba/v1/latidos", "entrega", "DPM", 0.2, "declarada"],
    ]);
    assert.equal(t.tomas[0].sistema_nombre, "Datos México");
    assert.equal(t.tomas[0].ventana.vigente, true);
  });
  test("/estado dice la versión vigente y cada dato lleva su toma y su ritmo junto a su clase", async () => {
    await abrir();
    await declarar("bicis", porCalendario({ toma_url: "https://api.prueba/api/v1/bicis/ahora" }));
    await correr(70, (m) => [minutoDe("bicis", m, { observaciones: 30 })]);
    const e = await mundo.leer("/estado");
    assert.equal(e.protocolo.version, "0.10.0");
    const d = e.sistemas.find((s) => s.sistema === SISTEMA).datos.find((x) => x.dato === "bicis");
    assert.deepEqual([d.clase, d.toma.url, d.ritmo.por_segundo], ["DPM", "https://api.prueba/api/v1/bicis/ahora", 0.5]);
  });
});

// Protocolo DPM 0.8.0 (PROTOCOLO.md §4, «La emisión como fuente»): una emisión está al aire aunque nadie la reciba.
describe("una emisión al aire (0.8.0 §4)", () => {
  /** El minuto de una emisión que nadie recibió: lo que emitió, sin refrescos ni entregas. */
  const alAire = (dato, minuto, eventos) => ({ dato, minuto: new Date(minuto).toISOString(), refrescos: 0, primero: new Date(minuto + 200).toISOString(), ultimo: new Date(minuto + 59_700).toISOString(), intervalo_max_ms: 0, observaciones: 0, eventos, latencia_fuente_max_ms: 0 });

  test("sin nadie conectado, el pulso recibe el minuto con lo que emitió; uno que no trae nada sigue sin aceptarse", async () => {
    await abrir();
    await declarar("emision", porEvento());
    const m = Date.parse(INICIO);
    mundo.poner(m + MINUTO + 8_000);
    assert.equal((await reportar([alAire("emision", m, 150)])).status, 200);
    const vacio = await reportar([{ ...alAire("emision", m, 0), eventos: undefined, latencia_fuente_max_ms: undefined }]);
    assert.equal(vacio.status, 422);
    assert.match(JSON.stringify(await vacio.json()), /emisión al aire/);
    // En un dato por vía de consulta nada cambia: sin refrescos no se acepta, traiga o no eventos.
    await declarar("bicis", porCalendario());
    assert.equal((await reportar([alAire("bicis", m, 150)])).status, 422);
  });

  test("conserva la clase de su última hora con entregas y dice el ritmo de lo que emite ahora", async () => {
    await abrir();
    await declarar("emision", porEvento());
    // Una hora con gente oyendo (128 golpes por minuto, dos pantallas) y después hora y media sin nadie: emite 150 por minuto.
    await correr(70, (m) => [minutoDe("emision", m, { observaciones: 0, eventos: 128, entregas: 256 })]);
    let d = await mundo.leer(`/datos/${SISTEMA}/emision`);
    assert.equal(d.clase, "DPM");
    assert.equal(d.ventana.vigente, true);
    await correr(90, (m) => [alAire("emision", m, 150)]);
    d = await mundo.leer(`/datos/${SISTEMA}/emision`);
    assert.equal(d.clase, "DPM", "la clase sale de entregas reales a personas: sin nadie conectado se conserva");
    assert.equal(d.ventana.vigente, false);
    assert.deepEqual(d.ritmo, { por_segundo: 2.5, datos: 9000, minutos: 60 }, "el ritmo es el de la hora vigente: lo que el canal emite ahora");
    assert.equal(d.comprobacion.ultima?.resultado, "coincide", "la cara pública dice lo mismo: último evento reciente y cero entregas en la hora");
  });

  test("una emisión que nadie ha recibido todavía no tiene clase, pero sí ritmo; y lo emitido no entra al caudal", async () => {
    await abrir();
    await declarar("emision", porEvento());
    const antes = (await mundo.leer("/estado")).caudal.refresco.observaciones;
    await correr(70, (m) => [alAire("emision", m, 128)]);
    const d = await mundo.leer(`/datos/${SISTEMA}/emision`);
    assert.equal(d.clase, "sin-ventana");
    assert.deepEqual(d.ritmo, { por_segundo: 2.1333, datos: 7680, minutos: 60 });
    assert.equal((await mundo.leer("/estado")).caudal.refresco.observaciones, antes, "emitir no es medir: el caudal no se mueve");
  });
});

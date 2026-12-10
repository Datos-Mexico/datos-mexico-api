// La serie del pulso (GET /dpm/v1/serie): lo que llegó minuto a minuto, el día por horas y los cambios de clase.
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

const HORA = 60 * MINUTO, T0 = Date.parse(INICIO);
const de = (lista, dato) => lista.filter((x) => x.dato === dato);

describe("la serie del pulso", () => {
  test("los últimos 15 minutos: cada resumen con sus instantes, contado con la regla del ritmo", async () => {
    await abrir();
    assert.equal((await declarar("por-calendario", porCalendario())).status, 200);
    assert.equal((await declarar("por-evento", porEvento())).status, 200);
    assert.equal((await declarar("callado", porCalendario())).status, 200);
    // Veinte minutos: el de calendario trae 2 observaciones por minuto; el de evento, 5 eventos y 5 entregas.
    await correr(20, (min) => [minutoDe("por-calendario", min, { observaciones: 2 }), minutoDe("por-evento", min, { eventos: 5, entregas: 5 })]);
    const s = await mundo.leer("/serie"), ahora = mundo.ahora();
    assert.equal(s.minutos.desde, new Date(Math.floor(ahora / MINUTO) * MINUTO - 15 * MINUTO).toISOString());
    // Se reportaron los minutos 14:59 a 15:18; de esos, la ventana alcanza los que empiezan a las 15:05 o después.
    const cal = de(s.minutos.resumenes, "por-calendario"), ev = de(s.minutos.resumenes, "por-evento");
    assert.equal(cal.length, 14); assert.equal(ev.length, 14);
    assert.equal(cal[0].minuto, new Date(T0 + 5 * MINUTO).toISOString()); assert.equal(cal.at(-1).minuto, new Date(T0 + 18 * MINUTO).toISOString());
    for (const r of cal) { assert.equal(r.datos, 2); assert.equal(r.refrescos, 3); assert.equal(r.puntual, true); assert.equal(r.primero, new Date(Date.parse(r.minuto) + 1_000).toISOString()); assert.equal(r.ultimo, new Date(Date.parse(r.minuto) + 41_000).toISOString()); }
    // Con eventos reportados, lo que cuenta son los eventos de la fuente (la misma regla del ritmo, §8).
    for (const r of ev) assert.equal(r.datos, 5);
    // Un dato que no reportó nada no aparece: la serie dice lo que llegó, no inventa ceros.
    assert.equal(de(s.minutos.resumenes, "callado").length, 0); assert.equal(de(s.horas.totales, "callado").length, 0);
  });

  test("el día por horas: minutos con reporte, refrescos, datos y el último refresco de cada hora", async () => {
    await abrir();
    assert.equal((await declarar("por-calendario", porCalendario())).status, 200);
    // Dos horas y diez minutos, de las 14:59 a las 17:08.
    await correr(130, (min) => [minutoDe("por-calendario", min, { observaciones: 2 })]);
    const s = await mundo.leer("/serie"), horas = de(s.horas.totales, "por-calendario");
    assert.equal(s.horas.desde, new Date(Math.floor(mundo.ahora() / HORA) * HORA - 23 * HORA).toISOString());
    assert.deepEqual(horas.map((h) => [h.hora, h.minutos, h.refrescos, h.datos]), [
      [new Date(T0 - HORA).toISOString(), 1, 3, 2],
      [new Date(T0).toISOString(), 60, 180, 120],
      [new Date(T0 + HORA).toISOString(), 60, 180, 120],
      [new Date(T0 + 2 * HORA).toISOString(), 9, 27, 18],
    ]);
    assert.equal(horas[1].ultimo, new Date(T0 + 59 * MINUTO + 41_000).toISOString());
    // La suma de los minutos de la serie coincide con lo que el propio pulso guarda del dato.
    assert.equal(horas.reduce((n, h) => n + h.minutos, 0), 130);
  });

  test("de un dato por entrega: cuántas entregas hubo, cuánto tardó la más lenta y en cuántos minutos todas llegaron a tiempo", async () => {
    await abrir();
    assert.equal((await declarar("por-evento", porEvento())).status, 200);
    assert.equal((await declarar("por-calendario", porCalendario())).status, 200);
    // Media hora: el de evento entrega 2 por minuto en 6 segundos; en cinco de esos minutos, una entrega tardó 5 minutos.
    const lento = (min) => { const k = Math.round((min - (T0 - MINUTO)) / MINUTO); return k >= 10 && k < 15; };
    await correr(30, (min) => [{ ...minutoDe("por-evento", min, { eventos: 3, entregas: 2 }), ...(lento(min) ? { latencia_entrega_max_ms: 300_000 } : {}) }, minutoDe("por-calendario", min, { observaciones: 1 })]);
    const s = await mundo.leer("/serie"), ev = de(s.horas.totales, "por-evento"), cal = de(s.horas.totales, "por-calendario");
    // Los 30 minutos reportados van de las 14:59 a las 15:28: uno cae en la hora de las 14 y 29 en la de las 15.
    assert.deepEqual(ev.map((h) => [h.eventos, h.entregas, h.minutos_con_entregas, h.minutos_con_entregas_a_tiempo, h.latencia_entrega_max_ms]), [[3, 2, 1, 1, 6_000], [87, 58, 29, 24, 300_000]]);
    // Un dato que no va por entrega no trae entregas ni latencia.
    assert.deepEqual(cal.map((h) => [h.entregas, h.minutos_con_entregas, h.latencia_entrega_max_ms]), [[0, 0, null], [0, 0, null]]);
    const minEv = de(s.minutos.resumenes, "por-evento"), minCal = de(s.minutos.resumenes, "por-calendario");
    assert.ok(minEv.length > 0); for (const r of minEv) { assert.equal(r.eventos, 3); assert.equal(r.entregas, 2); assert.equal(typeof r.latencia_entrega_max_ms, "number"); }
    for (const r of minCal) { assert.equal(r.entregas, null); assert.equal(r.latencia_entrega_max_ms, null); }
  });

  test("los cambios de clase del día son los mismos del historial del dato; de antes solo queda la clase vigente", async () => {
    await abrir();
    assert.equal((await declarar("por-calendario", porCalendario())).status, 200);
    // Una hora y cuarto reportando a tiempo: el pulso le fija clase. Luego calla más de un día: la pierde.
    await correr(75, (min) => [minutoDe("por-calendario", min, { observaciones: 2 })]);
    const historial = async () => (await mundo.leer(`/datos/${SISTEMA}/por-calendario/historial`)).clases.map((k) => ({ desde: k.desde, clase: k.clase }));
    const antes = await historial(), s1 = await mundo.leer("/serie");
    assert.ok(antes.length >= 1, "el dato ya debe tener al menos una clase fijada");
    assert.deepEqual(de(s1.clases, "por-calendario").map((k) => ({ desde: k.desde, clase: k.clase })), antes);
    assert.equal(de(s1.clases, "por-calendario").at(-1).clase, (await mundo.leer(`/datos/${SISTEMA}/por-calendario`)).clase);
    await correr(26 * 60, () => []);
    const todo = await historial(), s2 = await mundo.leer("/serie"), k = de(s2.clases, "por-calendario");
    const previas = todo.filter((x) => x.desde < s2.horas.desde), dentro = todo.filter((x) => x.desde >= s2.horas.desde);
    // De lo anterior a la ventana solo viaja la última (la que estaba vigente al empezar); lo de dentro, completo.
    assert.deepEqual(k.map((x) => ({ desde: x.desde, clase: x.clase })), [...previas.slice(-1), ...dentro]);
    assert.equal(de(s2.minutos.resumenes, "por-calendario").length, 0); assert.equal(de(s2.horas.totales, "por-calendario").length, 0);
  });
});

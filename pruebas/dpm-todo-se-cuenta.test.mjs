// Protocolo DPM 0.12.0, «todo lo que pasa se cuenta», en el pulso de producción cargado en memoria:
// las personas y el caudal de todos los sistemas desde su primer reporte, la cadencia de cada dato en palabras, si está al
// día con su fuente, por qué no está en clase, la consulta a demanda y la clase en la insignia.   npm test
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { LLAVE, MINUTO, PULSO, montar } from "./pulso.mjs";
import { cadenciaEnPalabras } from "../src/dpm/comun.ts";
import { peorIntervaloDeRacha } from "../src/dpm/evaluacion.ts";

const INICIO = "2026-12-15T15:00:00.000Z", SISTEMA = "datos-mexico", HORA = 60 * MINUTO;
let mundo, reportado;
afterEach(() => { mundo?.desmontar(); mundo = undefined; });

const cab = { "content-type": "application/json", authorization: `Bearer ${LLAVE}` };
const CARA = "https://cara.prueba/comprobacion/";
async function abrir() {
  mundo = await montar(INICIO); reportado = new Map();
  mundo.externo(CARA, async (url) => {
    const dato = url.slice(CARA.length), ahora = Date.now(), lista = reportado.get(dato) ?? [];
    const ultimo = lista.reduce((m, r) => Math.max(m, Date.parse(r.ultimo)), 0);
    const enLaHora = lista.filter((r) => Date.parse(r.minuto) >= ahora - HORA).reduce((s, r) => s + (r.entregas ? r.entregas : r.refrescos ?? 0), 0);
    return new Response(JSON.stringify({ ultimo_refresco: ultimo ? new Date(ultimo).toISOString() : null, refrescos_ultima_hora: enLaHora }), { headers: { "content-type": "application/json" } });
  });
}
const declarar = (dato, cuerpo, conCara = true) => mundo.interno(`${PULSO}/datos/${SISTEMA}/${dato}`, { method: "PUT", headers: cab, body: JSON.stringify({ nombre: `Dato de prueba ${dato}`, fuente: "Pruebas", modo: "custodiado", ultima_verificacion: INICIO, ...(conCara ? { url_comprobacion: `${CARA}${dato}` } : {}), ...cuerpo }) });
const reportar = async (resumenes) => {
  const r = await mundo.interno(`${PULSO}/resumenes`, { method: "POST", headers: cab, body: JSON.stringify({ sistema: SISTEMA, resumenes }) });
  if (r.status === 200) for (const x of resumenes) reportado.set(x.dato, [...(reportado.get(x.dato) ?? []), x]);
  return r;
};
/** Corre `n` minutos; en cada uno manda lo que `cada(minutoAnterior)` devuelva, ocho segundos después de cerrar ese minuto. */
async function correr(n, cada = () => []) {
  await mundo.correr(n, [], async (instante) => {
    const lote = cada(instante.getTime() - MINUTO).filter(Boolean);
    if (!lote.length) return;
    mundo.poner(instante.getTime() + 8_000);
    const r = await reportar(lote);
    assert.equal(r.status, 200, await r.clone().text());
  });
}
const t = (ms) => new Date(ms).toISOString();
/** Un minuto con consultas cada `cadaS` segundos, empezando en el segundo `desdeS`. */
const consultas = (dato, m, cadaS, desdeS = 0, extra = {}) => {
  const n = Math.floor((59 - desdeS) / cadaS) + 1;
  return { dato, minuto: t(m), refrescos: n, primero: t(m + desdeS * 1000), ultimo: t(m + (desdeS + (n - 1) * cadaS) * 1000), intervalo_max_ms: n > 1 ? cadaS * 1000 : 0, observaciones: 0, ...extra };
};
/** Una sola consulta en el minuto, en el segundo `s`. */
const una = (dato, m, s = 5, extra = {}) => ({ dato, minuto: t(m), refrescos: 1, primero: t(m + s * 1000), ultimo: t(m + s * 1000), intervalo_max_ms: 0, observaciones: 0, ...extra });
const leerDato = (dato) => mundo.leer(`/datos/${SISTEMA}/${dato}`);
/** Da de alta otro sistema, con su llave, en el estado que se pida. */
async function otroSistema(sistema, estado = "declarada") {
  const { sha256hex } = await import("../src/dpm/comun.ts");
  const llave = `dpm_${sistema}_llave-de-prueba`;
  await mundo.env.DB_DPM.prepare("INSERT INTO sistemas (sistema, nombre, operador, url, estado, adhesion_declarada, llave_hash, creado_en) VALUES (?, ?, 'Pruebas', NULL, ?, ?, ?, ?)").bind(sistema, sistema, estado, INICIO.slice(0, 10), await sha256hex(llave), INICIO).run();
  return { "content-type": "application/json", authorization: `Bearer ${llave}` };
}

describe("la cadencia en palabras (0.12.0 §1)", () => {
  test("cada duración se dice con la unidad que le queda, y lo que pasa de un minuto nunca suena a «por minuto»", () => {
    const dice = (ms, via = "consulta", aDemanda = false) => cadenciaEnPalabras(ms, via, aDemanda);
    assert.deepEqual([dice(1), dice(500), dice(1000), dice(1165), dice(23_419), dice(60_000), dice(61_000), dice(90_000), dice(119_000)], ["cada milisegundo", "cada 500 milisegundos", "cada segundo", "cada 1.2 segundos", "cada 23 segundos", "cada 60 segundos", "cada 61 segundos", "cada 90 segundos", "cada 119 segundos"]);
    assert.deepEqual([dice(120_000), dice(300_593), dice(898_920), dice(3_600_000), dice(41_714_722), dice(86_400_000), dice(7 * 86_400_000)], ["cada 2 minutos", "cada 5 minutos", "cada 15 minutos", "cada hora", "cada 12 horas", "cada día", "cada 7 días"]);
    assert.deepEqual([dice(368, "entrega"), dice(7_166, "entrega"), dice(82_998_000, "entrega")], ["llega en 368 milisegundos", "llega en 7.2 segundos", "llega en 23 horas"]);
    assert.equal(dice(15_000, "consulta", true), "cada 15 segundos, mientras alguien lo consulta");
  });
});

describe("todo dato dice su cadencia, si está al día con su fuente y por qué no tiene clase (0.12.0 §4)", () => {
  test("un dato que vuelve cada cinco minutos por una fuente de quince: sin sigla, «cada 5 minutos», al día, y no es una falla", async () => {
    await abrir();
    await declarar("clima", { fuente_tipo: "calendario", reloj_fuente_ms: 15 * MINUTO, via: "consulta" });
    await correr(75, (m) => [new Date(m).getUTCMinutes() % 5 === 0 ? una("clima", m, 0) : null]);
    const d = await leerDato("clima");
    assert.equal(d.clase, "fuera-de-clase");
    assert.equal(d.motivo, "refresco");
    assert.equal(d.cadencia.texto, "cada 5 minutos");
    assert.equal(d.al_dia, true);
    assert.equal(d.a_demanda, false);
  });

  test("un dato rápido con una fuente lenta: lo frena su fuente, y aun así está al día", async () => {
    await abrir();
    await declarar("avisos", { fuente_tipo: "calendario", reloj_fuente_ms: HORA, via: "consulta" });
    await correr(75, (m) => [consultas("avisos", m, 30)]);
    const d = await leerDato("avisos");
    assert.deepEqual([d.clase, d.motivo, d.cadencia.texto, d.al_dia], ["fuera-de-clase", "fuente", "cada 30 segundos", true]);
  });

  test("un dato que vuelve más lento que su fuente no está al día, aunque esté en clase", async () => {
    await abrir();
    await declarar("lento", { fuente_tipo: "calendario", reloj_fuente_ms: 10_000, via: "consulta" });
    await correr(75, (m) => [consultas("lento", m, 30)]);
    const d = await leerDato("lento");
    assert.deepEqual([d.clase, d.motivo, d.cadencia.texto, d.al_dia], ["DPM", null, "cada 30 segundos", false]);
  });

  test("sin el reloj de su fuente o sin dirección de comprobación no hay clase, y el motivo lo dice", async () => {
    await abrir();
    await declarar("sin-reloj", { fuente_tipo: "calendario", reloj_fuente_ms: null, via: "consulta" });
    await declarar("sin-cara", { fuente_tipo: "calendario", reloj_fuente_ms: 20_000, via: "consulta" }, false);
    await correr(75, (m) => [consultas("sin-reloj", m, 20), consultas("sin-cara", m, 20)]);
    const a = await leerDato("sin-reloj"), b = await leerDato("sin-cara");
    assert.deepEqual([a.clase, a.motivo, a.cadencia.texto, a.al_dia], ["fuera-de-clase", "sin-cota", "cada 20 segundos", null]);
    assert.deepEqual([b.clase, b.motivo, b.cadencia.texto, b.al_dia], ["fuera-de-clase", "sin-comprobacion", "cada 20 segundos", true]);
  });

  test("tres comprobaciones seguidas sin coincidir: pierde la clase y el motivo es la comprobación", async () => {
    await abrir();
    await declarar("mudo", { fuente_tipo: "calendario", reloj_fuente_ms: 20_000, via: "consulta" });
    await correr(75, (m) => [consultas("mudo", m, 20)]);
    assert.equal((await leerDato("mudo")).clase, "DPM");
    // La cara pública deja de contestar; el sistema sigue reportando en regla.
    await mundo.env.DB_DPM.prepare("UPDATE datos SET url_comprobacion = ? WHERE dato = 'mudo'").bind("https://caida.prueba/mudo").run();
    mundo.externo("https://caida.prueba/", async () => new Response("no", { status: 500 }));
    await correr(35, (m) => [consultas("mudo", m, 20)]);
    const d = await leerDato("mudo");
    assert.deepEqual([d.clase, d.motivo, d.comprobacion.ultima.resultado], ["fuera-de-clase", "comprobacion", "sin-respuesta"]);
  });

  test("un dato que vuelve una vez cada tres horas dice «cada 3 horas», no lo que lleva sin volver", async () => {
    await abrir();
    await declarar("diario", { fuente_tipo: "calendario", reloj_fuente_ms: 24 * HORA, via: "consulta" });
    const inicio = Date.parse(INICIO);
    await correr(3 * 60 + 40, (m) => [(m - inicio) % (3 * HORA) === 0 ? una("diario", m, 0) : null]);
    const d = await leerDato("diario");
    assert.deepEqual([d.clase, d.motivo, d.cadencia.texto, d.al_dia], ["fuera-de-clase", "refresco", "cada 3 horas", true]);
  });

  test("una entrega dice lo que más tardó en llegar, y de ella no se dice «al día»", async () => {
    await abrir();
    await declarar("aviso", { fuente_tipo: "evento", latencia_fuente_ms: 2_000, via: "entrega" });
    await correr(75, (m) => [{ dato: "aviso", minuto: t(m), refrescos: 0, primero: t(m + 1_000), ultimo: t(m + 50_000), intervalo_max_ms: 0, observaciones: 1, eventos: 1, latencia_fuente_max_ms: 1_500, entregas: 4, latencia_entrega_max_ms: 7_166 }]);
    const d = await leerDato("aviso");
    assert.deepEqual([d.clase, d.motivo, d.cadencia.texto, d.al_dia], ["DPM", null, "llega en 7.2 segundos", null]);
  });
});

describe("la consulta a demanda (0.12.0 §6): lo que funciona cuenta, lo mire alguien o no", () => {
  test("el peor intervalo de una racha: cuentan los intervalos dentro de un minuto y los que cruzan al vecino; una consulta suelta no mide", () => {
    const m0 = Date.parse(INICIO);
    assert.equal(peorIntervaloDeRacha([]), null);
    assert.equal(peorIntervaloDeRacha([una("x", m0)]), null, "una consulta suelta no mide nada");
    assert.equal(peorIntervaloDeRacha([una("x", m0), una("x", m0 + 2 * MINUTO), una("x", m0 + 4 * MINUTO)]), null, "consultas separadas por un minuto entero son rachas distintas");
    assert.equal(peorIntervaloDeRacha([consultas("x", m0, 15)]), 15_000);
    assert.equal(peorIntervaloDeRacha([consultas("x", m0, 15), consultas("x", m0 + MINUTO, 15)]), 15_000);
    // Dos minutos vecinos con una consulta cada uno, a 90 segundos: la racha es lenta y se mide.
    assert.equal(peorIntervaloDeRacha([una("x", m0, 5), una("x", m0 + MINUTO, 35)]), 90_000);
    // Alguien mira diez minutos, se va media hora y vuelve: el hueco no cuenta.
    assert.equal(peorIntervaloDeRacha([consultas("x", m0, 15), consultas("x", m0 + 30 * MINUTO, 20)]), 20_000);
  });

  test("una pantalla que se refresca cada 15 segundos mientras alguien la mira es DPM, y lo sigue siendo cuando ya nadie la mira", async () => {
    await abrir();
    assert.equal((await declarar("conversacion", { fuente_tipo: "evento", latencia_fuente_ms: 5_000, via: "consulta", a_demanda: true })).status, 200);
    const inicio = Date.parse(INICIO);
    // Alguien la mira los primeros diez minutos. Después, nadie en cuatro horas.
    await correr(4 * 60, (m) => [m - inicio < 10 * MINUTO ? consultas("conversacion", m, 15) : null]);
    const d = await leerDato("conversacion");
    assert.equal(d.a_demanda, true);
    assert.equal(d.clase, "DPM");
    assert.equal(d.motivo, null);
    assert.equal(d.cadencia.texto, "cada 15 segundos, mientras alguien lo consulta");
    assert.equal(d.al_dia, null, "una fuente por evento no tiene periodo con el cual medirse: de ella no se dice «al día»");
    assert.equal(d.ventana.vigente, false, "la clase viene de su hora más reciente con una racha medida");
    assert.equal(d.ventana.hasta, t(inicio + 10 * MINUTO));
    assert.equal(d.comprobacion.ultima.resultado, "coincide");
    // El mismo dato sin declararse a demanda queda fuera de clase por el hueco: es lo que pasaba hasta la 0.11.0.
    await declarar("sin-declarar", { fuente_tipo: "evento", latencia_fuente_ms: 5_000, via: "consulta" });
    const ahora = Math.floor(mundo.ahora() / MINUTO) * MINUTO;
    await correr(3 * 60, (m) => [m - ahora < 10 * MINUTO ? consultas("sin-declarar", m, 15) : null]);
    const s = await leerDato("sin-declarar");
    assert.deepEqual([s.clase, s.motivo], ["fuera-de-clase", "refresco"]);
  });

  test("una racha lenta sí le quita la clase, y una buena se la devuelve", async () => {
    await abrir();
    await declarar("ofertas", { fuente_tipo: "evento", latencia_fuente_ms: 1_000, via: "consulta", a_demanda: true });
    const inicio = Date.parse(INICIO);
    await correr(20, (m) => [m - inicio < 10 * MINUTO ? consultas("ofertas", m, 20) : null]);
    assert.equal((await leerDato("ofertas")).clase, "DPM");
    // Vuelve alguien, pero la pantalla se refresca cada 90 segundos: dos minutos vecinos, una consulta en cada uno.
    const lenta = Math.floor(mundo.ahora() / MINUTO) * MINUTO;
    await correr(10, (m) => [m === lenta ? una("ofertas", m, 5) : m === lenta + MINUTO ? una("ofertas", m, 35) : null]);
    const d = await leerDato("ofertas");
    assert.deepEqual([d.clase, d.motivo, d.cadencia.texto], ["fuera-de-clase", "refresco", "cada 90 segundos, mientras alguien lo consulta"]);
    // Pasa la hora de esa racha y vuelve una buena: recupera la clase.
    await correr(70);
    const buena = Math.floor(mundo.ahora() / MINUTO) * MINUTO;
    await correr(70, (m) => [m - buena < 5 * MINUTO ? consultas("ofertas", m, 20) : null]);
    assert.equal((await leerDato("ofertas")).clase, "DPM");
  });

  test("consultas sueltas no dan clase; y a demanda solo existe en la vía de consulta", async () => {
    await abrir();
    await declarar("reportes", { fuente_tipo: "evento", latencia_fuente_ms: 1_000, via: "consulta", a_demanda: true });
    await correr(75, (m) => [new Date(m).getUTCMinutes() % 3 === 0 ? una("reportes", m) : null]);
    const d = await leerDato("reportes");
    assert.deepEqual([d.clase, d.cadencia, d.ventana], ["sin-ventana", null, null]);
    const r = await declarar("por-entrega", { fuente_tipo: "evento", latencia_fuente_ms: 1_000, via: "entrega", a_demanda: true });
    assert.equal(r.status, 422);
    // El catálogo guarda la declaración y su historial la conserva.
    const h = await mundo.leer(`/datos/${SISTEMA}/reportes/historial`);
    assert.equal(h.catalogo.at(-1).a_demanda, true);
  });
});

describe("las cifras cuentan a todos los sistemas desde su primer reporte (0.12.0 §7)", () => {
  test("las personas de un sistema con adhesión declarada cuentan, y la cifra dice cuántas vienen de sistemas verificados", async () => {
    await abrir();
    const nuevo = await otroSistema("recien-llegado"), viejo = await otroSistema("con-historia", "verificada");
    const ayer = "2026-12-14";
    const reporta = (cabeceras, cuerpo) => mundo.interno(`${PULSO}/usuarios`, { method: "POST", headers: cabeceras, body: JSON.stringify({ fecha: ayer, ...cuerpo }) });
    // Sin lista de datos también vale (0.12.0): lo que cuenta es la persona atendida.
    assert.equal((await reporta(nuevo, { sistema: "recien-llegado", usuarios_distintos: 120, metodo: "Reproductores distintos que escucharon con sonido" })).status, 201);
    assert.equal((await reporta(viejo, { sistema: "con-historia", usuarios_distintos: 30, metodo: "Clientes y técnicos distintos", datos: [] })).status, 201);
    const e = await mundo.leer("/estado");
    assert.deepEqual([e.personas.fecha, e.personas.total, e.personas.de_sistemas_verificados], [ayer, 150, 30]);
    assert.deepEqual(e.personas.por_sistema, [
      { sistema: "con-historia", personas: 30, metodo: "Clientes y técnicos distintos", adhesion: "verificada" },
      { sistema: "recien-llegado", personas: 120, metodo: "Reproductores distintos que escucharon con sonido", adhesion: "declarada" },
    ]);
    // La cifra anterior se conserva para quien ya la lee, y dice lo mismo.
    assert.deepEqual([e.usuarios_dpm_diarios.total, e.usuarios_dpm_diarios.por_sistema.map((s) => [s.sistema, s.usuarios_distintos, s.cuenta])], [150, [["con-historia", 30, true], ["recien-llegado", 120, true]]]);
    const u = await mundo.leer(`/usuarios?desde=${ayer}&hasta=${ayer}`);
    assert.deepEqual([u.dias[0].total, u.dias[0].por_sistema.map((s) => [s.sistema, s.adhesion, s.cuenta])], [150, [["con-historia", "verificada", true], ["recien-llegado", "declarada", true]]]);
    // Un dato que no está en el catálogo sigue sin poder listarse.
    assert.equal((await reporta(nuevo, { sistema: "recien-llegado", usuarios_distintos: 1, metodo: "x", datos: ["no-existe"] })).status, 404);
  });

  test("sin ningún reporte de personas todavía no hay cifra que decir", async () => {
    await abrir();
    const e = await mundo.leer("/estado");
    assert.deepEqual([e.personas.total, e.personas.por_sistema, e.usuarios_dpm_diarios.total], [null, [], null]);
  });

  test("el caudal cuenta las observaciones de un sistema con adhesión declarada, y el latido separa lo medido de lo emitido", async () => {
    await abrir();
    await declarar("bicis", { fuente_tipo: "calendario", reloj_fuente_ms: 20_000, via: "consulta" });
    await declarar("emision", { fuente_tipo: "evento", latencia_fuente_ms: 0, via: "entrega" });
    // Cada minuto: 60 observaciones medidas y 300 golpes emitidos (que no son medición nueva).
    await correr(70, (m) => [consultas("bicis", m, 20, 0, { observaciones: 60 }), { dato: "emision", minuto: t(m), refrescos: 0, primero: t(m), ultimo: t(m + 59_000), intervalo_max_ms: 0, observaciones: 0, eventos: 300, latencia_fuente_max_ms: 0, entregas: 0 }]);
    const e = await mundo.leer("/estado");
    assert.equal(e.sistemas.find((s) => s.sistema === SISTEMA).estado, "declarada");
    assert.equal(e.caudal.refresco.observaciones, 70 * 60);
    assert.equal(e.caudal.refresco.de_sistemas_verificados, 0);
    assert.equal(e.caudal.refresco.observaciones_por_minuto, Math.round((70 * 60 / 1440) * 100) / 100);
    // El latido es de la última hora evaluada: 60 minutos de 60 medidos y 300 emitidos.
    assert.deepEqual([e.latido.por_segundo, e.latido.medidos_por_segundo, e.latido.emitidos_o_calculados_por_segundo, e.latido.datos], [6, 1, 5, 60 * 360]);
    assert.deepEqual([e.protocolo.nombre, e.protocolo.lema, e.protocolo.version], ["Protocolo DPM · Datos Por México", "El pulso de México, en vivo y comprobable.", "0.12.0"]);
  });
});

describe("la insignia dice la clase desde que el pulso la confirma (0.12.0)", () => {
  test("un sistema con adhesión declarada y un dato en clase muestra la clase; sin datos en clase, su estado", async () => {
    await abrir();
    const insignia = async (extra = "") => (await mundo.interno(`${PULSO}/insignia/${SISTEMA}.svg${extra}`)).text();
    assert.match(await insignia(), /adhesión declarada/);
    await declarar("bicis", { fuente_tipo: "calendario", reloj_fuente_ms: 20_000, via: "consulta" });
    await correr(70, (m) => [consultas("bicis", m, 20)]);
    assert.equal((await mundo.leer("/estado")).sistemas[0].estado, "declarada");
    const completa = await insignia(), minima = await insignia("?estilo=minima");
    assert.match(completa, />DPM</); assert.match(completa, /#166534/); assert.doesNotMatch(completa, /adhesión declarada/);
    assert.match(minima, /Protocolo DPM · DPM/); assert.match(minima, /#16a34a/);
  });
});

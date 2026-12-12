// El aviso del pulso por correo (src/dpm/avisos.ts), con el pulso de producción cargado en memoria: cuando la cara pública
// de un dato falla tres comprobaciones seguidas, sale un correo, uno por racha. Es la falla del 12 de diciembre de 2026: la
// emisión de BPM Stream siguió a la vista de todos, su sistema dejó de reportar y el pulso la sacó de clase sin avisar.
//   npm test
// El reloj es el de las pruebas: una hora del protocolo pasa en milisegundos sin acortar ni un minuto de la regla.
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { LLAVE, MINUTO, PULSO, montar } from "./pulso.mjs";

const INICIO = "2026-12-12T10:00:00.000Z", SISTEMA = "datos-mexico", PARA = "quien-opera@prueba.mx";
const CARA = "https://cara.prueba/comprobacion/";
const cab = { "content-type": "application/json", authorization: `Bearer ${LLAVE}` };
let mundo, enviados, reportado, sigueAlAire;
afterEach(() => { mundo?.desmontar(); mundo = undefined; });

/** Monta el mundo, el enlace de correo de mentira y la cara pública de los datos de la prueba. Un dato en `sigueAlAire`
 *  es el caso de la falla: su cara pública dice que hace tres segundos pasó algo, reporte o no su sistema. */
async function abrir({ para = PARA } = {}) {
  mundo = await montar(INICIO); enviados = []; reportado = new Map(); sigueAlAire = new Set();
  mundo.env.AVISOS = { send: async (m) => { enviados.push(m); } };
  if (para) mundo.env.AVISOS_PARA = para;
  mundo.externo(CARA, async (url) => {
    const dato = url.slice(CARA.length), ahora = Date.now(), lista = reportado.get(dato) ?? [];
    const ultimo = lista.reduce((m, r) => Math.max(m, Date.parse(r.ultimo)), 0);
    const enLaHora = lista.filter((r) => Date.parse(r.minuto) >= ahora - 60 * MINUTO).reduce((s, r) => s + (r.entregas ?? r.refrescos), 0);
    const vista = sigueAlAire.has(dato) ? { ultimo_refresco: new Date(ahora - 3_000).toISOString(), refrescos_ultima_hora: 180 } : { ultimo_refresco: ultimo ? new Date(ultimo).toISOString() : null, refrescos_ultima_hora: enLaHora };
    return new Response(JSON.stringify(vista), { headers: { "content-type": "application/json" } });
  });
}
const declarar = async (dato, cuerpo) => assert.equal((await mundo.interno(`${PULSO}/datos/${SISTEMA}/${dato}`, { method: "PUT", headers: cab, body: JSON.stringify({ ...cuerpo, url_comprobacion: `${CARA}${dato}` }) })).status, 200);
const porConsulta = { nombre: "Dato de prueba por consulta", fuente: "Pruebas", fuente_tipo: "calendario", reloj_fuente_ms: 20_000, via: "consulta", modo: "custodiado", ultima_verificacion: INICIO };
const porEntrega = { nombre: "Emisión de prueba", fuente: "Pruebas", fuente_tipo: "evento", latencia_fuente_ms: 0, via: "entrega", modo: "custodiado", ultima_verificacion: INICIO };
/** El resumen de un minuto ya terminado: tres refrescos, o tres entregas si el dato va por entrega. */
const minutoDe = (dato, minuto, entrega) => ({
  dato, minuto: new Date(minuto).toISOString(), refrescos: entrega ? 0 : 3, primero: new Date(minuto + 1_000).toISOString(), ultimo: new Date(minuto + (entrega ? 50_000 : 41_000)).toISOString(), intervalo_max_ms: entrega ? 0 : 20_000, observaciones: 0,
  ...(entrega ? { eventos: 3, latencia_fuente_max_ms: 0, entregas: 3, latencia_entrega_max_ms: 6_000 } : {}),
});
/** Corre `n` minutos; en cada uno manda lo que `cada(minutoAnterior)` devuelva, ocho segundos después de cerrar ese minuto. */
async function correr(n, cada = () => []) {
  await mundo.correr(n, [], async (instante) => {
    const lote = cada(instante.getTime() - MINUTO);
    if (lote.length === 0) return;
    mundo.poner(instante.getTime() + 8_000);
    const r = await mundo.interno(`${PULSO}/resumenes`, { method: "POST", headers: cab, body: JSON.stringify({ sistema: SISTEMA, resumenes: lote }) });
    assert.equal(r.status, 200, await r.clone().text());
    for (const x of lote) reportado.set(x.dato, [...(reportado.get(x.dato) ?? []), x]);
  });
}
const claseDe = async (dato) => (await mundo.leer(`/datos/${SISTEMA}/${dato}`)).clase;
/** El asunto y el texto de un correo, como los leería quien lo recibe. */
function leer(correo) {
  const [cabecera, cuerpo] = correo.raw.split("\r\n\r\n");
  const utf8 = (b) => Buffer.from(b.replace(/\s+/g, ""), "base64").toString("utf8");
  return { de: correo.from, para: correo.to, asunto: utf8(/Subject: =\?UTF-8\?B\?(.+)\?=/.exec(cabecera)[1]), texto: utf8(cuerpo) };
}

describe("el aviso cuando un dato deja de coincidir (§7 bis)", () => {
  test("una emisión en clase cuyo sistema deja de reportar: un solo correo, en la tercera comprobación fallida, y dice que sale de clase", async () => {
    await abrir();
    await declarar("emision", porEntrega);
    await correr(70, (m) => [minutoDe("emision", m, true)]);
    assert.equal(await claseDe("emision"), "DPM");
    assert.equal(enviados.length, 0, "mientras coincide no hay correo");

    // El canal sigue al aire a la vista de todos; su sistema ya no le reporta nada al pulso.
    sigueAlAire.add("emision");
    await correr(25);
    assert.equal(enviados.length, 0, "con dos comprobaciones fallidas todavía no se avisa");
    await correr(10);
    assert.equal(enviados.length, 1, "a la tercera, un correo");
    const c = leer(enviados[0]);
    assert.deepEqual([c.de, c.para], ["avisos@datosmexico.org", PARA]);
    assert.equal(c.asunto, "Protocolo DPM: datos-mexico/emision sale de clase");
    assert.match(c.texto, /datos-mexico\/emision · Emisión de prueba/);
    assert.match(c.texto, /Estaba en DPM: el pulso lo saca de clase\./);
    assert.match(c.texto, /último: visto .* vs reportado/);
    assert.match(c.texto, /\/datos\/datos-mexico\/emision\/comprobaciones/);
    assert.equal(await claseDe("emision"), "fuera-de-clase", "y el pulso, en efecto, lo sacó");

    await correr(60);
    assert.equal(enviados.length, 1, "la falla sigue una hora más y el aviso no se repite");
  });

  test("si vuelve a coincidir y falla otra vez, es otra racha y otro correo", async () => {
    await abrir();
    await declarar("emision", porEntrega);
    await correr(70, (m) => [minutoDe("emision", m, true)]);
    sigueAlAire.add("emision");
    await correr(35);
    assert.equal(enviados.length, 1);
    // Su sistema vuelve a reportar y la cara pública dice lo mismo que el pulso recibe.
    sigueAlAire.delete("emision");
    await correr(20, (m) => [minutoDe("emision", m, true)]);
    assert.equal(await claseDe("emision"), "DPM", "al coincidir de nuevo recupera su clase");
    sigueAlAire.add("emision");
    await correr(40);
    assert.equal(enviados.length, 2);
  });

  test("un dato por consulta ya perdió la clase por su reloj cuando llega la tercera falla: el correo lo dice así", async () => {
    await abrir();
    await declarar("lecturas", porConsulta);
    await correr(70, (m) => [minutoDe("lecturas", m)]);
    assert.equal(await claseDe("lecturas"), "DPM");
    sigueAlAire.add("lecturas");
    await correr(40);
    assert.equal(enviados.length, 1);
    const c = leer(enviados[0]);
    assert.equal(c.asunto, "Protocolo DPM: datos-mexico/lecturas dejó de coincidir");
    assert.match(c.texto, /No estaba en clase\./);
  });

  test("un dato que se queda quieto de verdad no avisa: pierde la clase por su reloj y su cara pública dice lo mismo que reportó", async () => {
    await abrir();
    await declarar("lecturas", porConsulta);
    await correr(70, (m) => [minutoDe("lecturas", m)]);
    await correr(90);
    assert.notEqual(await claseDe("lecturas"), "DPM");
    assert.equal(enviados.length, 0);
  });

  test("sin dirección de destino no se manda nada, y el pulso sigue su ciclo", async () => {
    await abrir({ para: null });
    await declarar("emision", porEntrega);
    await correr(70, (m) => [minutoDe("emision", m, true)]);
    sigueAlAire.add("emision");
    await correr(40);
    assert.equal(enviados.length, 0);
    assert.equal(await claseDe("emision"), "fuera-de-clase");
  });

  test("dos datos que fallan en la misma comprobación van en un solo correo", async () => {
    await abrir();
    await declarar("emision", porEntrega);
    await declarar("lecturas", porConsulta);
    await correr(70, (m) => [minutoDe("emision", m, true), minutoDe("lecturas", m)]);
    sigueAlAire.add("emision"); sigueAlAire.add("lecturas");
    await correr(40);
    assert.equal(enviados.length, 1);
    const c = leer(enviados[0]);
    assert.equal(c.asunto, "Protocolo DPM: 2 datos dejaron de coincidir (1 sale de clase)");
    assert.match(c.texto, /datos-mexico\/emision/);
    assert.match(c.texto, /datos-mexico\/lecturas/);
  });

  test("el aviso de prueba va marcado como prueba, y la ruta que lo manda pide llave de administración", async () => {
    await abrir();
    const { avisarFallas } = await import("../src/dpm/avisos.ts");
    const falla = { sistema: "sistema-de-prueba", dato: "dato-de-prueba", nombre: "Dato de prueba", clase: "DPM", desde: INICIO, resultado: "no-coincide", detalle: "prueba" };
    assert.equal(await avisarFallas(mundo.env, [falla], true), "enviado");
    const c = leer(enviados[0]);
    assert.equal(c.asunto, "PRUEBA · Protocolo DPM: sistema-de-prueba/dato-de-prueba sale de clase");
    assert.match(c.texto, /^ESTO ES UNA PRUEBA del canal de avisos/);
    const sinLlave = await mundo.interno(`${PULSO}/admin/aviso`, { method: "POST" });
    assert.equal(sinLlave.status, 401);
    assert.equal(enviados.length, 1, "sin llave no sale ningún correo");
  });
});

// Pruebas del molde de las fuentes en vivo (src/fuentes/molde.ts).
//   npm test
// La primera parte prueba las cuentas del molde. La segunda lo pone a reportar al pulso de producción, cargado en memoria,
// y deja correr el reloj del protocolo: la clase la fija el pulso, igual que afuera.
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { MINUTO, fuenteDePrueba, montar } from "./pulso.mjs";
import { instantesDelCiclo, instantesDelMinuto, pedidosPorDia, cabeEnElCupo, resumenDelMinuto, declaracion } from "../src/fuentes/molde.ts";

const M0 = Date.parse("2026-12-01T12:00:00.000Z");
const hora = (ms) => new Date(ms).toISOString().slice(11, 23);

describe("los instantes en que toca refrescar", () => {
  test("cada 20 segundos son tres por minuto, en :00, :20 y :40", () => {
    assert.deepEqual(instantesDelMinuto(20_000, M0).map(hora), ["12:00:00.000", "12:00:20.000", "12:00:40.000"]);
  });
  test("cada 60 segundos es uno por minuto, al empezar", () => {
    assert.deepEqual(instantesDelMinuto(60_000, M0 + 7 * MINUTO).map(hora), ["12:07:00.000"]);
  });
  test("cada 90 segundos son dos de cada tres minutos, nunca dos seguidos a menos de 90 segundos", () => {
    const todos = [0, 1, 2, 3, 4, 5].flatMap((i) => instantesDelMinuto(90_000, M0 + i * MINUTO));
    assert.deepEqual(todos.map(hora), ["12:00:00.000", "12:01:30.000", "12:03:00.000", "12:04:30.000"]);
  });
  test("cada 5 minutos es uno cada cinco minutos y ninguno en los otros cuatro", () => {
    assert.deepEqual([0, 1, 2, 3, 4, 5].map((i) => instantesDelMinuto(300_000, M0 + i * MINUTO).length), [1, 0, 0, 0, 0, 1]);
  });
  test("en un día entero nunca se pasa de los pedidos que dice `pedidosPorDia`", () => {
    for (const cadencia of [7_000, 20_000, 86_400, 90_000, 173_000, 300_000]) {
      let n = 0; for (let m = 0; m < 1440; m++) n += instantesDelMinuto(cadencia, M0 + m * MINUTO).length;
      assert.ok(n <= pedidosPorDia(cadencia), `${cadencia} ms: ${n} pedidos en el día, tope ${pedidosPorDia(cadencia)}`);
      assert.ok(n >= pedidosPorDia(cadencia) - 1, `${cadencia} ms: ${n} pedidos, se esperaban casi ${pedidosPorDia(cadencia)}`);
    }
  });
  test("una cadencia de menos de un segundo o con decimales se rechaza", () => {
    assert.throws(() => instantesDelMinuto(999, M0), RangeError);
    assert.throws(() => instantesDelMinuto(1500.5, M0), RangeError);
  });
});

describe("las lecturas de un minuto se reparten desde que llega el disparador", () => {
  const seg = (xs) => xs.map((t) => (t - M0) / 1000);
  test("si llega a tiempo, quedan a la distancia de la cadencia desde ese momento", () => {
    assert.deepEqual(seg(instantesDelCiclo(20_000, M0, M0 + 250)), [0.25, 20.25, 40.25]);
    assert.deepEqual(seg(instantesDelCiclo(20_000, M0, M0)), [0, 20, 40]);
    assert.deepEqual(seg(instantesDelCiclo(20_000, M0, M0 - 300)), [0, 20, 40], "si el reloj va un poco atrás, empieza con el minuto");
  });
  test("si llega 16 segundos tarde, como en producción: 16, 35 y 54, y no 16, 20 y 40", () => {
    const xs = seg(instantesDelCiclo(20_000, M0, M0 + 16_000));
    assert.deepEqual(xs, [16, 35, 54]);
    const huecos = [xs[1] - xs[0], xs[2] - xs[1], 60 + xs[0] - xs[2]];
    assert.deepEqual(huecos, [19, 19, 22], "antes eran 4, 20 y 36");
    assert.deepEqual(seg(instantesDelCiclo(30_000, M0, M0 + 16_000)), [16, 46]);
    assert.deepEqual(seg(instantesDelCiclo(10_000, M0, M0 + 16_000)), [16, 23.6, 31.2, 38.8, 46.4, 54]);
  });
  test("la última lectura empieza al menos seis segundos antes del fin del minuto, llegue cuando llegue el disparador", () => {
    for (const cadencia of [5_000, 10_000, 15_000, 20_000, 30_000]) for (let retraso = 0; retraso <= 54_000; retraso += 500) {
      const xs = instantesDelCiclo(cadencia, M0, M0 + retraso);
      assert.ok(xs.at(-1) <= M0 + 54_000, `cadencia ${cadencia}, retraso ${retraso}: la última empieza en ${hora(xs.at(-1))}`);
      assert.equal(xs[0], M0 + retraso);
      for (let i = 1; i < xs.length; i++) assert.ok(xs[i] - xs[i - 1] <= cadencia && xs[i] - xs[i - 1] >= cadencia / 2, `cadencia ${cadencia}, retraso ${retraso}: lecturas a ${xs[i] - xs[i - 1]} ms`);
      assert.ok(xs.length <= MINUTO / cadencia, "nunca más lecturas que las de la cadencia");
    }
  });
  test("si llega muy tarde hace menos lecturas, en vez de amontonarlas", () => {
    assert.deepEqual(seg(instantesDelCiclo(20_000, M0, M0 + 34_000)), [34, 44, 54]);
    assert.deepEqual(seg(instantesDelCiclo(20_000, M0, M0 + 35_000)), [35, 54]);
    assert.deepEqual(seg(instantesDelCiclo(20_000, M0, M0 + 40_000)), [40, 54]);
    assert.deepEqual(seg(instantesDelCiclo(20_000, M0, M0 + 45_000)), [45]);
    assert.deepEqual(seg(instantesDelCiclo(20_000, M0, M0 + 57_000)), [57]);
    assert.deepEqual(seg(instantesDelCiclo(20_000, M0, M0 + 75_000)), [60], "pasado el minuto, el ciclo ya no alcanza a leer");
  });
  test("las cadencias de un minuto o más, y las que no caben justas en el minuto, no cambian", () => {
    for (const cadencia of [60_000, 90_000, 300_000, 600_000, 45_000, 7_000]) for (const minuto of [M0, M0 + MINUTO, M0 + 5 * MINUTO])
      assert.deepEqual(instantesDelCiclo(cadencia, minuto, minuto + 16_000), instantesDelMinuto(cadencia, minuto), `cadencia ${cadencia}`);
  });
});

describe("el cupo de la fuente", () => {
  test("la cadencia cabe o no cabe en el cupo de la fuente", () => {
    assert.equal(pedidosPorDia(90_000), 960);
    assert.equal(cabeEnElCupo({ cadencia_ms: 90_000, cupo_diario: 1_000 }), true);
    assert.equal(cabeEnElCupo({ cadencia_ms: 60_000, cupo_diario: 1_000 }), false);
    assert.equal(cabeEnElCupo({ cadencia_ms: 1_000, cupo_diario: null }), true);
  });
});

describe("el resumen por minuto", () => {
  const r = (seg, extra = {}) => ({ instante: M0 + seg * 1000, lectura: { items: 10, nuevos: 2, ...extra } });
  test("sin refrescos no hay resumen", () => assert.equal(resumenDelMinuto("x", M0, []), null));
  test("con un refresco, primero y último son el mismo instante y el intervalo es cero", () => {
    assert.deepEqual(resumenDelMinuto("x", M0, [r(0.4)]), { dato: "x", minuto: "2026-12-01T12:00:00.000Z", refrescos: 1, primero: "2026-12-01T12:00:00.400Z", ultimo: "2026-12-01T12:00:00.400Z", intervalo_max_ms: 0, observaciones: 2 });
  });
  test("con varios, el intervalo es el hueco más largo y las observaciones se suman", () => {
    const s = resumenDelMinuto("x", M0, [r(40.2), r(0.4), r(25.9)]);
    assert.deepEqual([s.refrescos, s.primero.slice(17), s.ultimo.slice(17), s.intervalo_max_ms, s.observaciones], [3, "00.400Z", "40.200Z", 25_500, 6]);
  });
  test("un refresco de otro minuto no entra", () => {
    assert.equal(resumenDelMinuto("x", M0, [r(-0.001), r(60)]), null);
    assert.equal(resumenDelMinuto("x", M0, [r(59.999), r(60)]).refrescos, 1);
  });
  test("los eventos se suman y se reporta la peor latencia; sin eventos no se dice nada de ellos", () => {
    const s = resumenDelMinuto("x", M0, [r(1, { evento: { n: 2, latencia_max_ms: 1500.4 } }), r(21), r(41, { evento: { n: 1, latencia_max_ms: 900 } })]);
    assert.deepEqual([s.eventos, s.latencia_fuente_max_ms], [3, 1500]);
    assert.equal("eventos" in resumenDelMinuto("x", M0, [r(1)]), false);
  });
});

describe("lo que el dato declara al pulso", () => {
  test("una fuente por calendario declara su reloj; una por evento, su latencia", async () => {
    const mundo = await montar("2026-12-01T12:00:00.000Z");
    try {
      const cal = declaracion(fuenteDePrueba(mundo).ficha, "2026-12-01T11:59:40.400Z");
      assert.deepEqual(cal, { nombre: "Fuente de prueba del molde", fuente: "Pruebas del observatorio", fuente_tipo: "calendario", reloj_fuente_ms: 5_000, via: "consulta", url_comprobacion: "https://api.datosmexico.org/api/v1/fuentes/prueba-molde/comprobacion", modo: "custodiado", ultima_verificacion: "2026-12-01T11:59:40.400Z" });
      const ev = declaracion(fuenteDePrueba(mundo, { fuente_tipo: "evento", reloj_fuente_ms: null, latencia_fuente_ms: null }).ficha, null);
      assert.deepEqual([ev.fuente_tipo, ev.latencia_fuente_ms, "reloj_fuente_ms" in ev], ["evento", null, false]);
    } finally { mundo.desmontar(); }
  });
});

describe("el ciclo de un minuto, contra el pulso de producción en memoria", () => {
  let mundo;
  afterEach(() => mundo?.desmontar());
  const registro = async (dato) => (await mundo.env.DB_PLATAFORMA.prepare("SELECT leido_en, ok, items, nuevos, detalle FROM fuentes_lecturas WHERE dato = ? ORDER BY leido_en").bind(dato).all()).results;

  test("tres refrescos en el minuto: el pulso no conoce el dato, el molde lo declara y el resumen entra puntual", async () => {
    mundo = await montar("2026-12-01T12:00:00.000Z");
    const f = mundo.registrar(fuenteDePrueba(mundo));
    const [r] = await mundo.correr(1, [f]);
    assert.deepEqual(r, { dato: "prueba-molde", minuto: "2026-12-01T12:00:00.000Z", intentos: 3, refrescos: 3, observaciones: 6, fallas: [], pulso: "200" });
    assert.deepEqual(mundo.pedidos.map((p) => `${p.metodo} ${p.ruta} → ${p.estado}`), [
      "POST /dpm/v1/resumenes → 404", "PUT /dpm/v1/datos/datos-mexico/prueba-molde → 200", "POST /dpm/v1/resumenes → 200",
    ]);
    assert.deepEqual(mundo.pedidos[2].cuerpo.resumenes, [{ dato: "prueba-molde", minuto: "2026-12-01T12:00:00.000Z", refrescos: 3, primero: "2026-12-01T12:00:00.650Z", ultimo: "2026-12-01T12:00:40.650Z", intervalo_max_ms: 20_000, observaciones: 6 }]);
    assert.deepEqual((await registro("prueba-molde")).map((x) => [x.leido_en.slice(17), x.ok, x.detalle]), [["00.650Z", 1, "10 leídos, 2 nuevos"], ["20.650Z", 1, "10 leídos, 2 nuevos"], ["40.650Z", 1, "10 leídos, 2 nuevos"]]);
    const guardado = await mundo.env.DB_DPM.prepare("SELECT refrescos, intervalo_max_ms, observaciones, puntual FROM resumenes WHERE dato = 'prueba-molde'").first();
    assert.deepEqual(guardado, { refrescos: 3, intervalo_max_ms: 20_000, observaciones: 6, puntual: 1 });
    const dato = await mundo.leer("/datos/datos-mexico/prueba-molde");
    assert.deepEqual([dato.clase, dato.modo, dato.via, dato.relojes.fuente_ms, dato.comprobacion.url], ["sin-ventana", "custodiado", "consulta", 5_000, "https://api.prueba/api/v1/fuentes/prueba-molde/comprobacion"]);
  });

  test("un intento fallido queda en el registro y no cuenta: ni en el reporte ni en la cara pública", async () => {
    mundo = await montar("2026-12-01T12:00:00.000Z");
    const f = mundo.registrar(fuenteDePrueba(mundo, { falla: (_t, i) => i === 1 }));
    const [r] = await mundo.correr(1, [f]);
    assert.deepEqual([r.intentos, r.refrescos, r.fallas, r.pulso], [3, 2, ["la fuente no respondió"], "200"]);
    const s = mundo.pedidos.at(-1).cuerpo.resumenes[0];
    assert.deepEqual([s.refrescos, s.intervalo_max_ms, s.observaciones], [2, 40_000, 4]);
    assert.deepEqual((await registro("prueba-molde")).map((x) => [x.ok, x.detalle]), [[1, "10 leídos, 2 nuevos"], [0, "error: la fuente no respondió"], [1, "10 leídos, 2 nuevos"]]);
    const cara = await (await mundo.interno("https://api.prueba/api/v1/fuentes/prueba-molde/comprobacion")).json();
    assert.deepEqual(cara, { ultimo_refresco: "2026-12-01T12:00:40.650Z", refrescos_ultima_hora: 2 });
  });

  test("si todo falla no se reporta nada, y el ciclo no lanza", async () => {
    mundo = await montar("2026-12-01T12:00:00.000Z");
    const f = mundo.registrar(fuenteDePrueba(mundo, { falla: () => true }));
    const [r] = await mundo.correr(1, [f]);
    assert.deepEqual([r.intentos, r.refrescos, r.pulso], [3, 0, "sin refrescos que reportar"]);
    assert.equal(mundo.pedidos.length, 0);
  });

  test("una lectura que termina después de su minuto no se reporta como refresco de ese minuto", async () => {
    mundo = await montar("2026-12-01T12:00:00.000Z");
    const f = mundo.registrar(fuenteDePrueba(mundo, { latencias: [400, 400, 21_000] }));
    const [r] = await mundo.correr(1, [f]);
    assert.deepEqual([r.intentos, r.refrescos, r.fallas], [3, 2, ["la lectura terminó fuera de su minuto"]]);
    assert.equal((await registro("prueba-molde")).filter((x) => x.ok === 1).length, 2);
  });

  test("una lectura que no contesta se corta al vencer el plazo, y avisa por la señal", async () => {
    mundo = await montar("2026-12-01T12:00:00.000Z");
    let avisada = false;
    const f = mundo.registrar({ ficha: { ...fuenteDePrueba(mundo).ficha, cadencia_ms: 60_000 }, lector: (_e, _t, ctx) => new Promise((_ok, mal) => ctx.signal.addEventListener("abort", () => { avisada = true; mal(new Error("cortada")); })) });
    const r = await mundo.molde.cicloDelMinuto(mundo.env, f, new Date(mundo.ahora()), { fetchImpl: mundo.interno, plazoMs: 30 });
    assert.deepEqual([r.intentos, r.refrescos, avisada], [1, 0, true]);
    assert.match(r.fallas[0], /la lectura pasó de 30 ms|cortada/);
  });

  test("una fuente lenta puede pedir su propio plazo en la ficha: la lectura que cabe en él vale y la que no, se corta", async () => {
    mundo = await montar("2026-12-01T12:00:00.000Z");
    // Una fuente que tarda 60 ms de verdad en contestar (el plazo corre con el reloj real, no con el de las pruebas).
    const lenta = (_e, _t, ctx) => new Promise((ok, mal) => { const t = setTimeout(() => ok({ items: 1, nuevos: 0 }), 60); ctx.signal.addEventListener("abort", () => { clearTimeout(t); mal(new Error("cortada")); }); });
    const base = { ...fuenteDePrueba(mundo).ficha, cadencia_ms: 60_000 };
    const holgada = await mundo.molde.cicloDelMinuto(mundo.env, { ficha: { ...base, dato: "prueba-plazo-holgado", plazo_ms: 5_000 }, lector: lenta }, new Date(mundo.ahora()), { fetchImpl: mundo.interno });
    assert.deepEqual([holgada.intentos, holgada.refrescos, holgada.fallas], [1, 1, []]);
    const justa = await mundo.molde.cicloDelMinuto(mundo.env, { ficha: { ...base, dato: "prueba-plazo-corto", plazo_ms: 20 }, lector: lenta }, new Date(mundo.ahora()), { fetchImpl: mundo.interno });
    assert.deepEqual([justa.intentos, justa.refrescos], [1, 0]);
    assert.match(justa.fallas[0], /la lectura pasó de 20 ms|cortada/);
    // El plazo de la ficha no pasa del fin del minuto: a 3 segundos del final, una lectura no tiene 5 segundos.
    mundo.poner(Date.parse("2026-12-01T12:01:57.000Z"));
    let plazoVisto = null;
    const alFinal = await mundo.molde.cicloDelMinuto(mundo.env, { ficha: { ...base, dato: "prueba-plazo-final", plazo_ms: 5_000 }, lector: async (_e, _t, ctx) => { plazoVisto = ctx.signal.aborted; mundo.avanzar(4_000); return { items: 1, nuevos: 0 }; } }, new Date(mundo.ahora()), { fetchImpl: mundo.interno });
    assert.deepEqual([alFinal.refrescos, alFinal.fallas, plazoVisto], [0, ["la lectura terminó fuera de su minuto"], false]);
  });

  test("sin llave lee y anota, pero no reporta", async () => {
    mundo = await montar("2026-12-01T12:00:00.000Z");
    delete mundo.env.DPM_LLAVE_DATOS_MEXICO;
    const f = mundo.registrar(fuenteDePrueba(mundo));
    const [r] = await mundo.correr(1, [f]);
    assert.deepEqual([r.refrescos, r.pulso, mundo.pedidos.length, (await registro("prueba-molde")).length], [3, "sin llave: no se reporta", 0, 3]);
  });

  test("una fuente inactiva no se consulta ni deja registro", async () => {
    mundo = await montar("2026-12-01T12:00:00.000Z");
    const f = mundo.registrar({ ...fuenteDePrueba(mundo), inactiva: () => "falta su llave" });
    const [r] = await mundo.correr(1, [f]);
    assert.deepEqual([r.intentos, r.pulso, (await registro("prueba-molde")).length], [0, "inactiva: falta su llave", 0]);
  });

  test("sin `fetchImpl` usa el fetch del entorno sin atarlo a otro objeto, como exige Workers", async () => {
    mundo = await montar("2026-12-01T12:00:00.000Z");
    // En Workers, `fetch` llamado como método de otro objeto falla con «Illegal invocation». Aquí se imita esa regla: así
    // falló la primera lectura de verdad dentro de workerd (6 de diciembre de 2026), y en Node no se notaba.
    const interno = globalThis.fetch;
    globalThis.fetch = function (...a) { if (this !== undefined && this !== globalThis) throw new TypeError("Illegal invocation: function called with incorrect `this` reference"); return interno(...a); };
    mundo.externo("https://fuente.prueba/", async () => new Response("{}"));
    const f = mundo.registrar({ ...fuenteDePrueba(mundo, { cadencia_ms: 60_000 }), lector: async (_env, _instante, ctx) => { await ctx.fetch("https://fuente.prueba/dato", { signal: ctx.signal }); return { items: 1, nuevos: 1 }; } });
    const r = await mundo.molde.cicloDelMinuto(mundo.env, f, new Date(mundo.ahora()), { esperar: async (ms) => mundo.avanzar(ms) });
    assert.deepEqual([r.intentos, r.refrescos, r.fallas, r.pulso], [1, 1, [], "200"]);
  });

  test("si la base no deja anotar el intento, el refresco no se reporta", async () => {
    mundo = await montar("2026-12-01T12:00:00.000Z");
    await mundo.env.DB_PLATAFORMA.exec("DROP TABLE fuentes_lecturas");
    const f = mundo.registrar(fuenteDePrueba(mundo));
    const r = await mundo.molde.cicloDelMinuto(mundo.env, f, new Date(mundo.ahora()), { fetchImpl: mundo.interno, esperar: async (ms) => mundo.avanzar(ms) });
    assert.deepEqual([r.intentos, r.refrescos, r.fallas.length], [3, 0, 3]);
  });

  test("una vez por hora redeclara el dato con su última verificación", async () => {
    mundo = await montar("2026-12-01T12:05:00.000Z");
    const f = mundo.registrar(fuenteDePrueba(mundo));
    await mundo.correr(3, [f]); // 12:05, 12:06 y 12:07; declara_minuto = 7
    const declaraciones = mundo.pedidos.filter((p) => p.metodo === "PUT");
    assert.deepEqual(declaraciones.map((p) => p.cuerpo.ultima_verificacion), ["2026-12-01T12:05:40.650Z", "2026-12-01T12:07:40.650Z"]);
    assert.equal((await mundo.leer("/datos/datos-mexico/prueba-molde")).relojes.verificacion, "2026-12-01T12:07:40.650Z");
  });
});

describe("la clase la fija el pulso, por reloj", () => {
  let mundo;
  afterEach(() => mundo?.desmontar());
  const clase = async (dato = "prueba-molde") => { const d = await mundo.leer(`/datos/datos-mexico/${dato}`); return [d.clase, d.relojes.refresco_peor_intervalo_ms]; };
  const historial = async (dato = "prueba-molde") => (await mundo.leer(`/datos/datos-mexico/${dato}/historial`)).clases.map((k) => `${k.desde.slice(11, 16)} ${k.clase} ${k.w_ms}`);
  const comprobaciones = async (dato = "prueba-molde") => (await mundo.leer(`/datos/datos-mexico/${dato}/comprobaciones`)).comprobaciones.reverse().map((k) => `${k.instante.slice(11, 16)} ${k.resultado} ${k.refrescos_hora_vistos}/${k.refrescos_hora_reportados}`);

  test("cada 20 segundos: sin ventana durante la primera hora y DPM a los 66 minutos, con W de 20 segundos justos", async () => {
    mundo = await montar("2026-12-01T12:00:00.000Z");
    const f = mundo.registrar(fuenteDePrueba(mundo));
    await mundo.correr(65, [f]);                       // 12:00 a 13:04
    assert.deepEqual(await clase(), ["sin-ventana", null]);
    await mundo.correr(2, [f]);                        // 13:05 y 13:06: el pulso evalúa T = 13:00 y T = 13:01
    assert.deepEqual(await clase(), ["DPM", 20_000]); // las tres lecturas se reparten desde que llega el disparador: :00.650, :20.650 y :40.650
    assert.deepEqual(await historial(), ["13:01 DPM 20000"]);
    assert.deepEqual(await comprobaciones(), ["12:10 coincide 30/30", "12:20 coincide 60/60", "12:30 coincide 90/90", "12:40 coincide 120/120", "12:50 coincide 150/150", "13:00 coincide 180/180"]);
  });

  test("con el disparador 16 segundos tarde, como en producción: DPM con W de 22 segundos, y de 41 si falla una lectura de cada tres", async () => {
    mundo = await montar("2026-12-01T12:00:00.000Z");
    const f = mundo.registrar(fuenteDePrueba(mundo));
    await mundo.correr(67, [f], undefined, { retrasoMs: 16_000 });
    assert.deepEqual(await clase(), ["DPM", 22_000]); // lecturas en :16, :35 y :54; con los múltiplos fijos eran 36 segundos
    const registro = (await mundo.env.DB_PLATAFORMA.prepare("SELECT leido_en FROM fuentes_lecturas WHERE dato = 'prueba-molde' ORDER BY leido_en LIMIT 4").all()).results.map((x) => x.leido_en.slice(14, 23));
    assert.deepEqual(registro, ["00:16.400", "00:35.400", "00:54.400", "01:16.400"]);
    mundo.desmontar();
    // La peor falla posible: la última lectura de cada minuto. Con los múltiplos fijos quedaban 56 segundos de 60.
    mundo = await montar("2026-12-01T12:00:00.000Z");
    const g = mundo.registrar(fuenteDePrueba(mundo, { falla: (_t, i) => i % 3 === 2 }));
    const ciclos = await mundo.correr(67, [g], undefined, { retrasoMs: 16_000 });
    assert.deepEqual([ciclos.every((r) => r.refrescos === 2 && r.fallas.length === 1), await clase()], [true, ["DPM", 41_000]]);
  });

  test("cada 90 segundos: fuera de clase, con W de 90 segundos y un cuarto", async () => {
    mundo = await montar("2026-12-01T12:00:00.000Z");
    const f = mundo.registrar(fuenteDePrueba(mundo, { cadencia_ms: 90_000 }));
    await mundo.correr(68, [f]);
    assert.deepEqual(await clase(), ["fuera-de-clase", 90_250]);
  });

  test("una vez por minuto no sostiene DPM: basta que una lectura tarde medio segundo más que la anterior", async () => {
    mundo = await montar("2026-12-01T12:00:00.000Z");
    const f = mundo.registrar(fuenteDePrueba(mundo, { cadencia_ms: 60_000, latencias: [300, 800] }));
    await mundo.correr(68, [f]);
    assert.deepEqual(await clase(), ["fuera-de-clase", 60_500]);
  });

  test("si la fuente se cae tres minutos, la clase se cae sola y regresa sola una hora después", async () => {
    mundo = await montar("2026-12-01T12:00:00.000Z");
    const caida = (t) => t.toISOString() >= "2026-12-01T13:20:00.000Z" && t.toISOString() < "2026-12-01T13:23:00.000Z";
    const f = mundo.registrar(fuenteDePrueba(mundo, { falla: caida }));
    await mundo.correr(160, [f]);                      // 12:00 a 14:39
    assert.deepEqual(await historial(), ["13:01 DPM 20000", "13:21 fuera-de-clase 79350", "14:24 DPM 20000"]);
    const c = await comprobaciones();
    assert.equal(c.filter((x) => !x.includes(" coincide ")).length, 0, `todas las comprobaciones coinciden: ${c.join(" · ")}`);
    assert.equal(c.find((x) => x.startsWith("13:30")), "13:30 coincide 171/171");
  });
});

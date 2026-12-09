// Pruebas del camino de verdad de cada ruta (src/vuelos/camino.ts) y de cómo se aprende de las trazas (scripts/rutas_reales.mjs).
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { TRAMOS, acopioVacio, desplazar, desvioEn, perfilDe, proyectar, sumarVuelo, unir } from "../src/vuelos/camino.ts";
import { cercano, rutaDe, sumarTraza, tramosDeVuelo } from "../scripts/rutas_reales.mjs";
import { aeropuerto, distanciaKm } from "../src/aeronaves/vista.ts";

const MEX = aeropuerto("MMMX"), CUN = aeropuerto("MMUN"), MTY = aeropuerto("MMMY");

describe("la geometría del camino", () => {
  test("un punto corrido a la derecha de la ruta vuelve a dar su fracción y su desvío", () => {
    for (const [f, d] of [[0.25, 40], [0.5, -120], [0.8, 0], [0.05, 15]]) {
      const p = desplazar(MEX, CUN, f, d), q = proyectar(MEX, CUN, p);
      assert.ok(Math.abs(q.f - f) < 0.002 && Math.abs(q.desvio_km - d) < 0.5, `${f}, ${d} → ${q.f}, ${q.desvio_km}`);
    }
    assert.ok(distanciaKm(desplazar(MEX, CUN, 0, 0), MEX) < 0.01 && distanciaKm(desplazar(MEX, CUN, 1, 0), CUN) < 0.01);
  });
  test("derecha es derecha: de la Ciudad de México a Cancún (hacia el este), un desvío positivo cae al sur", () => {
    assert.ok(desplazar(MEX, CUN, 0.5, 100).lat < desplazar(MEX, CUN, 0.5, 0).lat);
    assert.ok(proyectar(MEX, CUN, MTY).desvio_km < -400, "Monterrey queda a la izquierda de esa ruta");
  });
  test("el desvío de un perfil baja a cero en las dos puntas y se une entre tramo y tramo", () => {
    const perfil = Array.from({ length: TRAMOS }, (_, i) => (i === 0 ? 30 : i === 1 ? 50 : i === TRAMOS - 1 ? -20 : 0));
    assert.deepEqual([desvioEn(perfil, 0), desvioEn(perfil, 1), desvioEn(perfil, -0.1), desvioEn([], 0.5)], [0, 0, 0, 0]);
    assert.equal(desvioEn(perfil, 0.5 / TRAMOS), 30, "en el centro del primer tramo, lo que dice el tramo");
    assert.equal(desvioEn(perfil, 1 / TRAMOS), 40, "entre el primero y el segundo, a medias");
    assert.ok(Math.abs(desvioEn(perfil, 0.25 / TRAMOS) - 15) < 1e-9, "a medio camino de la pista al primer centro, la mitad");
    assert.ok(Math.abs(desvioEn(perfil, 1 - 0.25 / TRAMOS) + 10) < 1e-9);
  });
  test("el perfil de una ruta es la mediana de sus vuelos en cada tramo, y cero donde no pasó ninguno", () => {
    const ac = acopioVacio();
    sumarVuelo(ac, [{ f: 0.01, desvio_km: 10 }, { f: 0.02, desvio_km: 20 }, { f: 0.5, desvio_km: 100 }], 120);
    sumarVuelo(ac, [{ f: 0.01, desvio_km: 40 }, { f: 1.2, desvio_km: 999 }], null);
    sumarVuelo(ac, [{ f: 0.03, desvio_km: 20 }], 130);
    sumarVuelo(ac, [{ f: 1.5, desvio_km: 5 }], 90); // ningún punto dentro de la ruta: no cuenta
    const p = perfilDe(ac);
    assert.deepEqual([p.n, p.desvio[0], p.desvio[12], p.dura_min, p.n_dura, p.vel_kmh, p.n_vel], [3, 20, 100, 125, 2, null, 0]);
    assert.ok(Math.abs(p.desvio[6] - 60) < 1e-9, "entre el tramo 0 (20 km) y el 12 (100 km), el 6 va a la mitad: no vuelve a la línea recta");
    assert.ok(p.desvio[18] > 0 && p.desvio[18] < 100 && p.desvio[23] < p.desvio[18], "después del último que se conoce, baja hacia el aeropuerto");
  });
  test("unir: lo que no se sabe sale de lo que se sabe a cada lado, y de cero en las puntas", () => {
    assert.deepEqual(unir([null, null, null]), [0, 0, 0]);
    assert.deepEqual(unir([10, null, 30, null, null, 60]), [10, 20, 30, 40, 50, 60]);
    assert.deepEqual(unir([null, 30, null, null]).map((v) => Math.round(v)), [10, 30, 18, 6]);
  });
});

describe("aprender de una traza", () => {
  /** Una traza de mentira: de la Ciudad de México a Cancún en 110 minutos, pasando 60 km al sur de la línea recta a medio camino. */
  const vuelo = (extra = {}) => {
    const t0 = 1_800_000_000, trace = [[0, MEX.lat, MEX.lon, "ground", 10, 90, 0, 0, { flight: "AMX540  " }]];
    for (let i = 0; i <= 110; i++) {
      const f = i / 110, p = desplazar(MEX, CUN, f, 60 * Math.sin(Math.PI * f));
      trace.push([60 + i * 60, p.lat, p.lon, i < 2 ? 8200 : i > 108 ? 600 : 36000, 450, 90, 0, 0, i === 3 ? { flight: "AMX540  " } : null]);
    }
    trace.push([60 + 111 * 60, CUN.lat, CUN.lon, "ground", 20, 90, 0, 0, null]);
    return { icao: "0d0abc", r: "XA-ABC", timestamp: t0, trace, ...extra };
  };

  test("el aeropuerto más cercano, y ninguno si queda lejos", () => {
    assert.equal(cercano(19.44, -99.07).icao, "MMMX");
    assert.equal(cercano(22.0, -95.0), null);
  });
  test("un vuelo oído de pista a pista: su ruta, su duración y cuánto se apartó de la línea recta", () => {
    const [seg] = tramosDeVuelo(vuelo());
    assert.deepEqual([seg.vuelo, seg.pts.length], ["AMX540", 111]);
    const r = rutaDe(seg);
    assert.deepEqual([r.origen.icao, r.destino.icao, r.visto, Math.round(r.dura_min)], ["MMMX", "MMUN", { salida: true, llegada: true }, 112]);
    const d = { trazas: 0, tramos: 0, completos: 0, descartados: 0, rutas: {} };
    sumarTraza(d, vuelo());
    const p = perfilDe(d.rutas["MMMX-MMUN"]);
    assert.deepEqual([d.tramos, d.completos, p.n, Math.round(p.dura_min), p.vel_kmh, p.n_vel], [1, 1, 1, 112, Math.round(450 * 1.852), 1]);
    assert.ok(Math.abs(p.desvio[12] - 60) < 2 && p.desvio[0] < 10 && p.desvio.every((v) => v >= -1), `a medio camino: ${p.desvio[12]} km a la derecha`);
    assert.equal(JSON.stringify(d).includes("XA-ABC") || JSON.stringify(d).includes("0d0abc") || JSON.stringify(d).includes("AMX540"), false, "ni matrícula, ni dirección, ni indicativo");
  });
  test("si solo se oyó salir, el destino sale de la ruta habitual de su indicativo; sin indicativo de aerolínea no se usa", () => {
    const t = vuelo(); t.trace = t.trace.slice(0, 40);
    const r = rutaDe(tramosDeVuelo(t)[0]);
    assert.deepEqual([r.origen.icao, r.destino.icao, r.dura_min, r.visto], ["MMMX", "MMUN", null, { salida: true, llegada: false }]);
    const privado = vuelo(); for (const p of privado.trace) if (p[8]) p[8].flight = "XAABC   ";
    const d = { trazas: 0, tramos: 0, completos: 0, descartados: 0, rutas: {} };
    sumarTraza(d, privado); sumarTraza(d, vuelo({ dbFlags: 8 })); sumarTraza(d, null);
    assert.deepEqual([d.trazas, d.tramos, Object.keys(d.rutas)], [3, 0, []]);
  });
  test("un vuelo que no va hacia donde dice la tabla se descarta", () => {
    const alReves = vuelo(); alReves.trace = alReves.trace.slice(20, 60).reverse().map((p, i) => [i * 60, ...p.slice(1, 8), i === 0 ? { flight: "AMX540  " } : null]);
    const d = { trazas: 0, tramos: 0, completos: 0, descartados: 0, rutas: {} };
    sumarTraza(d, alReves);
    assert.deepEqual([d.tramos, d.descartados], [0, 1]);
  });
});

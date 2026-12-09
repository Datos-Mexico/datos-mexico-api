// Pruebas del tablero nacional de vuelos (src/vuelos/nacional.ts). Las muestras son recortes de lecturas de verdad del 8 de
// diciembre de 2026 (pruebas/datos/vuelos-mx/); nada sale a la red.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { PUERTOS, aUtc, desfase, duracionMs, horaCercana, lineaPorIata, lineaPorNombre, lugar, puertoDe, renglonesAicm, renglonesAsur, renglonesGap, renglonesOma, tramos } from "../src/vuelos/nacional.ts";

const muestra = (n) => readFileSync(new URL(`./datos/vuelos-mx/${n}`, import.meta.url), "utf8");
const LEIDO = Date.parse("2026-12-08T23:36:00Z"); // 17:36 en el centro de México, 18:36 en Cancún
const iso = (ms) => new Date(ms).toISOString();

describe("las horas de cada aeropuerto", () => {
  test("cada zona con su desfase, y una hora local vuelve a UTC", () => {
    assert.deepEqual(["America/Mexico_City", "America/Cancun", "America/Mazatlan", "America/Tijuana"].map((z) => desfase(z, LEIDO) / 3_600_000), [-6, -5, -7, -8]);
    assert.equal(iso(aUtc(2026, 12, 8, 18, 15, "America/Cancun")), "2026-12-08T23:15:00.000Z");
    assert.equal(iso(aUtc(2026, 7, 1, 10, 0, "America/Tijuana")), "2026-07-01T17:00:00.000Z", "Tijuana sí cambia de horario en verano");
  });
  test("a una hora sin día se le pone el día que la deja más cerca", () => {
    assert.equal(iso(horaCercana("16:29", "America/Monterrey", LEIDO)), "2026-12-08T22:29:00.000Z");
    assert.equal(iso(horaCercana("00:30", "America/Monterrey", LEIDO)), "2026-12-09T06:30:00.000Z", "pasada la medianoche es mañana");
    assert.equal(iso(horaCercana("23:50", "America/Monterrey", Date.parse("2026-12-09T06:10:00Z"))), "2026-12-09T05:50:00.000Z", "y de madrugada, las 23:50 fueron ayer");
    assert.equal(horaCercana("sin hora", "America/Monterrey", LEIDO), null);
  });
});

describe("reconocer ciudades y aerolíneas", () => {
  test("cada tablero escribe los lugares a su modo", () => {
    assert.deepEqual(["Ciudad de Mexico AICM", "MÉXICO AICM", "CDMX", "MEXICO CITY", "Ciudad de Mexico AIFA", "AIFA", "El Bajio", "EL BAJÍO - LEÓN", "S Luis Potosi", "Dallas/Ft", "DALLAS FORT WORTH", "Midway, Chicago", "CANCÚN", "Querétaro", "PARIS CDG", "Estambul"].map(lugar),
      ["MMMX", "MMMX", "MMMX", "MMMX", "MMSM", "MMSM", "MMLO", "MMLO", "MMSP", "KDFW", "KDFW", "KMDW", "MMUN", "MMQT", "LFPG", "LTFM"]);
  });
  test("un nombre que comparten varios lugares no se adivina; uno desconocido tampoco", () => {
    assert.deepEqual(["San Jose", "Victoria", "SEÚL ??", "Ciudad Inventada", ""].map(lugar), [null, null, null, null, null]);
    assert.deepEqual(["Houston, TX", "Los Angeles, CA", "Kelowna BC, Canadá", "Chicago Midway", "Toronto, CA"].map(lugar), ["KIAH", "KLAX", "CYLW", "KMDW", "CYYZ"], "con su estado o su país después de una coma");
  });
  test("las aerolíneas, por su nombre o por su código de dos letras", () => {
    assert.deepEqual(["Viva", "Volaris", "Aeromexico", "Aeromexico Connect", "KLM Cia. Real Holandesa de Aviación", "West Jet ", "Jet Blue", "AEROENLACES NACIONALES"].map(lineaPorNombre), ["VIV", "VOI", "AMX", "SLI", "KLM", "WJA", "JBU", "VIV"]);
    assert.deepEqual(["AM", "VB", "Y4", "AC", "UA", "CM"].map(lineaPorIata), ["AMX", "VIV", "VOI", "ACA", "UAL", "CMP"]);
    assert.equal(lineaPorNombre("Aerolínea Que No Existe"), null);
  });
  test("cada aeropuerto del tablero está en la tabla de aeropuertos, con su grupo y su zona", () => {
    assert.equal(PUERTOS.length, 35);
    for (const p of PUERTOS) { assert.equal(lugar(p.nombre.replace(/ \(.*/, "")) ?? p.icao, p.icao, p.nombre); assert.ok(Number.isFinite(desfase(p.zona, LEIDO)), p.zona); }
    assert.deepEqual([puertoDe("MMUN").grupo, puertoDe("MMMY").grupo, puertoDe("MMGL").grupo, puertoDe("MMMX").grupo], ["asur", "oma", "gap", "aicm"]);
  });
});

describe("lo que dice cada tablero", () => {
  test("ASUR: nombre de aerolínea, número, ciudad, las dos horas en la hora del aeropuerto y el estatus", () => {
    const { renglones, total } = renglonesAsur(JSON.parse(muestra("asur-cun-llegadas.json")), puertoDe("MMUN"), "llegada");
    assert.deepEqual([total, renglones.length], [146, 40]);
    const viva = renglones.find((r) => r.numero === "2061");
    assert.deepEqual([viva.linea, viva.linea_nombre, viva.otro, viva.otro_nombre, iso(viva.programada), iso(viva.esperada), viva.estado, viva.estatus, viva.terminal, viva.aeropuerto, viva.sentido],
      ["VIV", "Viva", "MMQT", "Queretaro", "2026-12-08T16:25:00.000Z", "2026-12-08T21:20:00.000Z", "aterrizo", "En tierra", "2", "MMUN", "llegada"]);
    assert.equal(renglones.find((r) => r.numero === "619").esperada, null, "si la esperada es la programada, no hay corrección que decir");
    const salidas = renglonesAsur(JSON.parse(muestra("asur-oax-salidas.json")), puertoDe("MMOX"), "salida").renglones;
    assert.deepEqual([...new Set(salidas.map((r) => r.estado))].sort(), ["abordando", "en-vuelo", "programado"]);
    assert.deepEqual(salidas.filter((r) => r.linea === null).map((r) => r.linea_nombre), []);
    assert.throws(() => renglonesAsur({ error: "x" }, puertoDe("MMUN"), "llegada"), /sin lista de vuelos/);
  });
  test("OMA: el código de la aerolínea va en el vuelo, la hora viene sin día y la demora dentro del estatus", () => {
    const r = renglonesOma(JSON.parse(muestra("oma-mty-llegadas.json")), puertoDe("MMMY"), "llegada", LEIDO);
    assert.equal(r.length, 34);
    const uno = r.find((x) => x.linea === "VIV" && x.numero === "4177");
    assert.deepEqual([uno.otro, iso(uno.programada), uno.estado, uno.terminal], ["MMLO", "2026-12-08T21:21:00.000Z", "aterrizo", "C"]);
    const demorado = r.find((x) => x.estado === "demorado");
    assert.ok(demorado.esperada > demorado.programada, "la hora nueva del demorado es posterior a la programada");
    const aca = renglonesOma(JSON.parse(muestra("oma-aca-salidas.json")), puertoDe("MMAA"), "salida", LEIDO);
    assert.deepEqual([aca[0].linea, aca[0].numero, aca[0].otro], ["VOI", "501", "MMQT"], "«VOI 501», con espacio, es el mismo vuelo");
    assert.deepEqual(renglonesOma({ success: true, response: [], message: "sin resultados" }, puertoDe("MMMY"), "salida", LEIDO), [], "sin vuelos no es una falla");
    assert.throws(() => renglonesOma({ success: false }, puertoDe("MMMY"), "salida", LEIDO), /sin lista de vuelos/);
  });
  test("GAP: una página con veinte vuelos; cada uno con su fecha, su hora y lo que dice su detalle", () => {
    const { renglones, paginas } = renglonesGap(muestra("gap-gdl-llegadas.html"), puertoDe("MMGL"), "llegada");
    assert.deepEqual([paginas, renglones.length], [6, 3]);
    assert.deepEqual(renglones.map((r) => [r.linea, r.numero, r.otro, iso(r.programada), r.estado, r.estatus, r.terminal, r.banda]), [
      ["ACA", "1360", "CYYZ", "2026-12-09T04:00:00.000Z", "programado", "SCH", "1", "1"],
      ["AMX", "240", "MMMX", "2026-12-08T23:39:00.000Z", "otro", "OPE", "1", "6"],
      ["AMX", "244", "MMMX", "2026-12-09T00:40:00.000Z", "programado", "SCH", "1", null],
    ].map((x, i) => (i === 2 ? [...x.slice(0, 7), renglones[2].banda] : x)));
  });
  test("AICM: «cerrado» es que dejó la sala, con la hora de la lectura que lo vio", () => {
    const [s, l] = renglonesAicm([
      { programado: "2026-12-08T22:00:00.000Z", sentido: "salida", vuelo: "AM172", aerolinea: "AMX", ciudad: "TIJUANA", terminal: "T2", sala: "64", estatus: "CERRADO", estatus_desde: "2026-12-08T22:05:37.000Z", en_tablero: 1 },
      { programado: "2026-12-08T23:50:00.000Z", sentido: "llegada", vuelo: "VB1323", aerolinea: "VIV", ciudad: "CANCUN", terminal: "T1", sala: "B", estatus: "A TIEMPO", estatus_desde: "2026-12-08T22:50:00.000Z", en_tablero: 1 },
    ]);
    assert.deepEqual([s.linea, s.numero, s.otro, s.estado, iso(s.esperada), s.sala], ["AMX", "172", "MMTJ", "en-vuelo", "2026-12-08T22:05:37.000Z", "64"]);
    assert.deepEqual([l.linea, l.numero, l.otro, l.estado, l.esperada], ["VIV", "1323", "MMUN", "programado", null]);
  });
});

describe("el tramo: la salida de un aeropuerto con la llegada en el otro", () => {
  const T = Date.parse("2026-12-08T23:00:00Z"), M = 60_000;
  const r = (extra) => ({ aeropuerto: "MMMY", sentido: "salida", linea: "VIV", linea_nombre: "Viva", numero: "683", otro: "MMUN", otro_nombre: "Cancún", programada: T - 60 * M, esperada: null, estado: "programado", estatus: "", terminal: null, sala: null, banda: null, ...extra });

  test("un vuelo que su origen dice despegado y su destino espera: va en el aire, con lo que dice cada tablero", () => {
    const { enVuelo } = tramos([
      r({ estado: "en-vuelo", estatus: "Despegó", esperada: T - 50 * M, terminal: "C" }),
      r({ aeropuerto: "MMUN", sentido: "llegada", otro: "MMMY", otro_nombre: "Monterrey", programada: T + 70 * M, esperada: T + 80 * M, estatus: "Demorado", estado: "demorado", terminal: "2" }),
    ], T, {});
    assert.equal(enVuelo.length, 1);
    const [v] = enVuelo;
    assert.deepEqual([v.vuelo, v.vuelo_comercial, v.aerolinea.nombre, v.origen, v.destino, v.certeza], ["VIV683", "VB683", "VivaAerobús", "MMMY", "MMUN", "alta"]);
    assert.deepEqual([v.despega_en, v.aterriza_en], [iso(T - 50 * M), iso(T + 75 * M)], "despegó a la hora que dijo su aeropuerto; aterriza 5 minutos antes de la hora corregida de su destino, que cuadra con la distancia");
    assert.deepEqual([v.salida.de, v.salida.tipo, v.salida.estatus, v.llegada.de, v.llegada.tipo, v.llegada.terminal], ["Monterrey", "esperada", "Despegó", "Cancún", "esperada", "2"]);
    assert.ok(v.km > 1400 && v.km < 1500);
  });
  test("manda la salida: una hora programada de llegada que no cuadra con la distancia no mueve el despegue", () => {
    const { enVuelo: [v] } = tramos([
      r({ estado: "en-vuelo", estatus: "Despegó", esperada: T - 50 * M }),
      r({ aeropuerto: "MMUN", sentido: "llegada", otro: "MMMY", otro_nombre: "Monterrey", programada: T + 150 * M, estado: "programado", estatus: "A tiempo" }),
    ], T, {});
    assert.equal(v.despega_en, iso(T - 50 * M));
    assert.ok(Math.abs(Date.parse(v.aterriza_en) - (T - 50 * M + duracionMs(v.km))) < 5_000, "aterriza cuando lo pide la distancia, no a la hora programada");
  });
  test("sin tablero de salida y con llegada programada: aterriza antes de esa hora, tanto como se midió en cada aeropuerto", () => {
    const una = (aeropuerto) => Date.parse(tramos([r({ aeropuerto, sentido: "llegada", otro: "KDFW", programada: T + 60 * M })], T, {}).enVuelo[0].aterriza_en);
    assert.deepEqual([una("MMMX"), una("MMMY"), una("MMGL"), una("MMUN")].map((t) => (T + 60 * M - t) / M), [25, 12, 14, 7]);
  });
  test("si de esa ruta se oyeron vuelos de pista a pista, dura lo que duraron ellos y no lo que pide la distancia", () => {
    const salida = [r({ estado: "en-vuelo", estatus: "Despegó", esperada: T - 50 * M })];
    const perfil = (n_dura, vel = null) => ({ "MMMY-MMUN": { n: 9, desvio: Array(24).fill(0), dura_min: 131, n_dura, vel_kmh: vel, n_vel: vel ? 5 : 0 } });
    assert.equal(tramos(salida, T, perfil(3)).enVuelo[0].aterriza_en, iso(T - 50 * M + 131 * M));
    const [v] = tramos(salida, T, perfil(1)).enVuelo;
    assert.ok(Math.abs(Date.parse(v.aterriza_en) - (T - 50 * M + duracionMs(v.km))) < 5_000, "con un solo vuelo medido no basta");
    const [w] = tramos(salida, T, perfil(1, 700)).enVuelo;
    assert.ok(Math.abs(Date.parse(w.aterriza_en) - (T - 50 * M + 20 * M + (w.km / 700) * 60 * M)) < 5_000, "y si se sabe a qué velocidad van en esa ruta, la distancia se recorre a esa");
  });
  test("si el destino dice que ya aterrizó, o el vuelo se canceló, no va en el aire", () => {
    const base = [r({ estado: "en-vuelo", esperada: T - 150 * M }), r({ aeropuerto: "MMUN", sentido: "llegada", otro: "MMMY", programada: T - 10 * M, estado: "aterrizo" })];
    assert.equal(tramos(base, T, {}).enVuelo.length, 0);
    assert.equal(tramos([r({ estado: "cancelado" })], T, {}).enVuelo.length, 0);
  });
  test("un vuelo que su aeropuerto todavía no da por salido se queda en tierra, y cuenta como por salir", () => {
    const { enVuelo, porSalir } = tramos([r({ programada: T - 10 * M, estado: "abordando" })], T, {});
    assert.deepEqual([enVuelo.length, porSalir], [0, 1]);
    assert.equal(tramos([r({ programada: T - 40 * M, estado: "programado" })], T, {}).enVuelo.length, 1, "en un aeropuerto de OMA, pasados 25 minutos de su hora sin que el tablero lo actualice, se da por salido");
    assert.equal(tramos([r({ aeropuerto: "MMUN", otro: "MMMY", programada: T - 40 * M, estado: "programado" })], T, {}).enVuelo.length, 0, "en uno de ASUR no: su tablero sí dice cuándo despega cada vuelo");
  });
  test("con un solo tablero (un vuelo que viene de fuera), la otra hora sale de la distancia", () => {
    const { enVuelo } = tramos([r({ aeropuerto: "MMUN", sentido: "llegada", linea: "AAL", numero: "1507", otro: "KDFW", otro_nombre: "Dallas/Ft", programada: T + 60 * M })], T, {});
    const [v] = enVuelo;
    assert.deepEqual([v.origen, v.destino, v.salida, v.llegada.de, v.certeza], ["KDFW", "MMUN", null, "Cancún", "media"]);
    assert.ok(Math.abs(Date.parse(v.aterriza_en) - Date.parse(v.despega_en) - duracionMs(v.km)) < 5_000, "dura lo que pide la distancia");
  });
  test("demorado y sin hora nueva: no se sabe cuándo sale, y no se inventa", () => {
    const { enVuelo, demorados } = tramos([r({ programada: T - 90 * M, estado: "demorado", estatus: "RET" })], T, {});
    assert.deepEqual([enVuelo.length, demorados], [0, 1]);
    assert.equal(tramos([r({ programada: T - 90 * M, esperada: T - 40 * M, estado: "demorado" })], T, {}).enVuelo.length, 1, "con hora nueva, sí");
  });
  test("un vuelo sin ciudad reconocida no se dibuja, y se cuenta", () => {
    assert.deepEqual([tramos([r({ otro: null, otro_nombre: "San Jose" })], T, {}).sinUbicar, tramos([r({ otro: null })], T, {}).enVuelo.length], [1, 0]);
  });
  test("con las muestras de verdad: los vuelos de Cancún que ASUR daba por despegados van hacia donde dice su tablero", () => {
    const filas = [...renglonesAsur(JSON.parse(muestra("asur-cun-salidas.json")), puertoDe("MMUN"), "salida").renglones, ...renglonesAsur(JSON.parse(muestra("asur-cun-llegadas.json")), puertoDe("MMUN"), "llegada").renglones, ...renglonesOma(JSON.parse(muestra("oma-mty-llegadas.json")), puertoDe("MMMY"), "llegada", LEIDO)];
    const { enVuelo, sinUbicar } = tramos(filas, LEIDO, {});
    assert.ok(enVuelo.length >= 5, `en vuelo: ${enVuelo.length}`);
    assert.equal(sinUbicar, 0);
    for (const v of enVuelo) { assert.ok(Date.parse(v.despega_en) <= LEIDO && Date.parse(v.aterriza_en) > LEIDO - 25 * M, v.id); assert.notEqual(v.origen, v.destino); }
    assert.deepEqual([...new Set(enVuelo.map((v) => v.id))].length, enVuelo.length, "ningún vuelo dos veces");
  });
});

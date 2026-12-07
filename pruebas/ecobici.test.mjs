// Pruebas de la fuente de ECOBICI (src/ecobici/). La fuente es de mentira y tiene la forma de la real (los campos y los valores
// de `station_status.json` y `station_information.json` leídos el 7 de diciembre de 2026); nada sale a la red.
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { montar } from "./pulso.mjs";
import { ECOBICI, URL_ESTACIONES, URL_ESTADO, interpretar, interpretarFichas, leerEcobici } from "../src/ecobici/fuente.ts";

const INICIO = "2026-12-07T12:00:00.000Z";
const T0 = Date.parse(INICIO), S0 = T0 / 1000;
const est = (id, extra = {}) => ({ station_id: id, num_bikes_available: 6, num_bikes_disabled: 2, num_docks_available: 11, num_docks_disabled: 0, is_installed: 1, is_renting: 1, is_returning: 1, last_reported: S0 - 90, eightd_has_available_keys: false, is_charging: false, ...extra });
const estado = (actualizadoMs, stations, ttl = 10) => ({ last_updated: Math.floor(actualizadoMs / 1000), ttl, data: { stations } });
// Tres estaciones reales, cada una en una alcaldía distinta, y su ficha tal como la da la fuente (con su doble espacio).
const FICHAS = [
  { station_id: "1", external_id: "e961269c-34c4-4b70-8e30-a51aa95a8429", name: "CE-710 Molino del Rey - Glorieta de la Lealtad", short_name: "710", lat: 19.416795, lon: -99.192508, rental_methods: ["KEY", "CREDITCARD"], capacity: 39, has_kiosk: true },
  { station_id: "5", external_id: "3ea89109-d2f3-46eb-9c41-c43742050340", name: "CE-407  Prolongación Xochicalco-General Emiliano Zapata", short_name: "407", lat: 19.36726591257277, lon: -99.15865559132271, rental_methods: ["KEY", "CREDITCARD"], capacity: 19, has_kiosk: true },
  { station_id: "9", external_id: "00000000-0000-4000-8000-000000000009", name: "CE-001 Plaza de la Constitución", short_name: "001", lat: 19.4326, lon: -99.1332, rental_methods: ["KEY"], capacity: 27, has_kiosk: true },
];

describe("lo que se entiende del estado que entrega ECOBICI", () => {
  test("una estación entra con sus números, sus tres banderas y el instante de su último reporte", () => {
    const i = interpretar(estado(T0 - 8_000, [est("1")]), T0);
    assert.deepEqual(i, { actualizado_en: "2026-12-07T11:59:52.000Z", edad_s: 8, ttl_s: 10, ilegibles: 0, estaciones: [
      { estacion: "1", bicis: 6, descompuestas: 2, anclajes: 11, anclajes_descompuestos: 0, renta: true, recibe: true, instalada: true, reportado_en: "2026-12-07T11:58:30.000Z" },
    ] });
  });
  test("sin identificador o sin sus cuentas: ilegible. Repetida: cuenta una vez. Sin descompuestas ni reporte: ceros y vacío", () => {
    const i = interpretar(estado(T0, [est("1"), est("1", { num_bikes_available: 3 }), est(undefined), est("2", { num_bikes_available: undefined }), est("3", { num_docks_available: -1 }), est("4", { num_bikes_available: 2.5 }),
      { station_id: 7, num_bikes_available: 0, num_docks_available: 15, is_installed: 1, is_renting: 0, is_returning: 0 }]), T0);
    assert.equal(i.ilegibles, 4);
    assert.deepEqual(i.estaciones, [
      { estacion: "1", bicis: 3, descompuestas: 2, anclajes: 11, anclajes_descompuestos: 0, renta: true, recibe: true, instalada: true, reportado_en: "2026-12-07T11:58:30.000Z" },
      { estacion: "7", bicis: 0, descompuestas: 0, anclajes: 15, anclajes_descompuestos: 0, renta: false, recibe: false, instalada: true, reportado_en: null },
    ]);
  });
  test("lo que la fuente entrega con más de un minuto no es un refresco; un minuto justo, sí", () => {
    assert.equal(interpretar(estado(T0 - 60_000, [est("1")]), T0).edad_s, 60);
    assert.throws(() => interpretar(estado(T0 - 61_000, [est("1")]), T0), /la fuente lleva 61 s sin actualizarse/);
    assert.throws(() => interpretar(estado(T0 - 10 * 86_400_000, [est("1")]), T0), /sin actualizarse/);
    assert.throws(() => interpretar(estado(T0 + 61_000, [est("1")]), T0), /su reloj va 61 s adelante/);
    assert.equal(interpretar(estado(T0 + 2_000, [est("1")]), T0).edad_s, 0);
  });
  test("una respuesta que no es la esperada no es una lectura", () => {
    assert.throws(() => interpretar(null, T0), /sin lista de estaciones/);
    assert.throws(() => interpretar({ last_updated: S0, ttl: 10, data: {} }, T0), /sin lista de estaciones/);
    assert.throws(() => interpretar({ ttl: 10, data: { stations: [] } }, T0), /sin instante de actualización/);
    assert.throws(() => interpretar({ last_updated: "2026-12-07T12:00:00Z", data: { stations: [] } }, T0), /sin instante de actualización/);
  });
  test("un sistema sin estaciones es una lectura válida", () => assert.deepEqual(interpretar(estado(T0, []), T0).estaciones, []));
  test("la ficha: el nombre sin espacios de más, la clave como texto y la posición solo si está en rango", () => {
    assert.deepEqual(interpretarFichas({ data: { stations: [FICHAS[1], { station_id: "8", name: "  ", short_name: 12, lat: 119.4, lon: -99.1, capacity: 15 }, { name: "sin identificador" }] } }), [
      { estacion: "5", clave: "407", nombre: "CE-407 Prolongación Xochicalco-General Emiliano Zapata", lat: 19.36726591257277, lon: -99.15865559132271, capacidad: 19 },
      { estacion: "8", clave: "12", nombre: null, lat: null, lon: null, capacidad: 15 },
    ]);
    assert.throws(() => interpretarFichas({ data: {} }), /ficha de estaciones sin lista/);
  });
});

describe("la fuente completa: lectura, custodia, pulso y cara pública", () => {
  let mundo;
  afterEach(() => mundo?.desmontar());
  /** ECOBICI de mentira. `sis.estaciones` es el estado que entrega; `sis.fichas`, la ficha. Contesta en 400 ms y fecha su
   *  actualización 7 segundos antes. `sis.falla(url)` puede devolver un código de error. */
  const fuente = (m, sis) => {
    sis.pedidos = [];
    m.externo("https://gbfs.mex.lyftbikes.com/", async (url, init) => {
      sis.pedidos.push({ url, copia: init.cache });
      m.avanzar(400);
      const codigo = sis.falla?.(url, m.ahora());
      if (codigo) return new Response("error", { status: codigo });
      if (url === URL_ESTACIONES) return new Response(JSON.stringify({ last_updated: Math.floor(m.ahora() / 1000), ttl: 10, data: { stations: sis.fichas } }));
      return new Response(JSON.stringify(estado(m.ahora() - (sis.atraso ?? 7_000), sis.estaciones)), { headers: { "content-type": "application/json" } });
    });
    return sis;
  };
  const tres = () => ({ estaciones: [est("1"), est("5", { num_bikes_available: 9, num_bikes_disabled: 0, num_docks_available: 10 }), est("9", { num_bikes_available: 0, num_docks_available: 27, num_bikes_disabled: 0 })], fichas: structuredClone(FICHAS) });
  const ctx = () => ({ fetch: mundo.interno, signal: new AbortController().signal });
  const leer = () => leerEcobici(mundo.env, new Date(mundo.ahora()), ctx());
  const cuenta = async (tabla, donde = "1 = 1") => (await mundo.env.DB_PLATAFORMA.prepare(`SELECT COUNT(*) AS n FROM ${tabla} WHERE ${donde}`).first()).n;
  const pedidosDe = (sis, url) => sis.pedidos.filter((p) => p.url === url).length;

  test("está en el catálogo con su escalón, sus condiciones y sus relojes: tres lecturas por minuto, sin cupo declarado", async () => {
    mundo = await montar(INICIO);
    const f = (await mundo.api("/api/v1/fuentes")).fuentes.find((x) => x.dato === "ecobici-estaciones");
    assert.deepEqual([f.escalon.numero, f.activa, f.relojes.fuente_tipo, f.relojes.refresco_ms, f.relojes.fuente_ms, f.cupo], [2, true, "calendario", 20_000, 30_000, { diario: null, pedidos_por_dia: 4_320 }]);
    assert.match(f.condiciones.licencia, /sin declarar una licencia/);
    assert.match(f.condiciones.atribucion, /ECOBICI/);
  });

  test("la primera lectura conoce las estaciones, lee su ficha y les pone alcaldía; no cuenta como cambio observado", async () => {
    mundo = await montar(INICIO); const sis = fuente(mundo, tres());
    const uno = await leer();
    assert.deepEqual([uno.items, uno.nuevos], [3, 3]);
    assert.equal(uno.detalle, "3 estaciones, 15 bicicletas disponibles, 3 conocidas en esta lectura, 0 con cambio; la fuente se actualizó 7 s antes; se leyó la ficha de 3 estaciones");
    assert.deepEqual(sis.pedidos, [{ url: URL_ESTADO, copia: "no-store" }, { url: URL_ESTACIONES, copia: "no-store" }]);
    assert.deepEqual([await cuenta("ecobici_estado"), await cuenta("ecobici_cambios"), await cuenta("ecobici_cambios", "inicial = 1")], [3, 3, 3]);
    const fichas = (await mundo.env.DB_PLATAFORMA.prepare("SELECT estacion, clave, nombre, capacidad, alcaldia, alcaldia_borde, vista_en FROM ecobici_estaciones ORDER BY estacion").all()).results;
    assert.deepEqual(fichas.map((f) => [f.estacion, f.clave, f.capacidad, f.alcaldia, f.alcaldia_borde]), [["1", "710", 39, "09016", 0], ["5", "407", 19, "09014", 0], ["9", "001", 27, "09015", 0]]);
    assert.equal(fichas[1].nombre, "CE-407 Prolongación Xochicalco-General Emiliano Zapata");
    const lectura = await mundo.env.DB_PLATAFORMA.prepare("SELECT * FROM ecobici_lecturas").first();
    assert.deepEqual({ ...lectura }, { leido_en: "2026-12-07T12:00:00.000Z", actualizado_en: "2026-12-07T11:59:53.000Z", edad_s: 7, ttl_s: 10, estaciones: 3, en_servicio: 3, bicis: 15, descompuestas: 2, anclajes: 48, anclajes_descompuestos: 0, cambios: 0, ilegibles: 0 });
  });

  test("sin cambios no se guarda ninguna estación; con uno, solo esa, y su estado dice desde cuándo está así", async () => {
    mundo = await montar(INICIO); const sis = fuente(mundo, tres());
    await leer();
    mundo.poner(T0 + 20_000);
    const dos = await leer();
    assert.deepEqual([dos.items, dos.nuevos, await cuenta("ecobici_cambios"), await cuenta("ecobici_lecturas")], [3, 0, 3, 2]);
    // Alguien se lleva una bicicleta de la estación 5; el último reporte de la 1 cambia sin que cambie su estado.
    sis.estaciones[1] = est("5", { num_bikes_available: 8, num_bikes_disabled: 0, num_docks_available: 11, last_reported: S0 + 35 });
    sis.estaciones[0] = est("1", { last_reported: S0 + 30 });
    mundo.poner(T0 + 40_000);
    const tres_ = await leer();
    assert.deepEqual([tres_.nuevos, tres_.detalle], [1, "3 estaciones, 14 bicicletas disponibles, 1 con cambio; la fuente se actualizó 7 s antes"]);
    const cambios = (await mundo.env.DB_PLATAFORMA.prepare("SELECT estacion, visto_en, reportado_en, bicis, anclajes, inicial FROM ecobici_cambios WHERE inicial = 0").all()).results;
    assert.deepEqual(cambios.map((c) => ({ ...c })), [{ estacion: "5", visto_en: "2026-12-07T12:00:40.000Z", reportado_en: "2026-12-07T12:00:35.000Z", bicis: 8, anclajes: 11, inicial: 0 }]);
    const vigente = (await mundo.env.DB_PLATAFORMA.prepare("SELECT estacion, bicis, cambio_en FROM ecobici_estado ORDER BY estacion").all()).results.map((e) => [e.estacion, e.bicis, e.cambio_en.slice(11, 19)]);
    assert.deepEqual(vigente, [["1", 6, "12:00:00"], ["5", 8, "12:00:40"], ["9", 0, "12:00:00"]]);
    assert.equal((await mundo.env.DB_PLATAFORMA.prepare("SELECT cambios FROM ecobici_lecturas ORDER BY leido_en DESC").first()).cambios, 1);
    assert.equal(pedidosDe(sis, URL_ESTACIONES), 1, "la ficha no se vuelve a pedir en cada lectura");
  });

  test("una estación que deja de venir queda como ausente, y vuelve cuando la fuente la trae otra vez", async () => {
    mundo = await montar(INICIO); const sis = fuente(mundo, tres());
    await leer();
    const [uno, cinco, nueve] = sis.estaciones;
    sis.estaciones = [uno, cinco]; mundo.poner(T0 + 20_000);
    assert.equal((await leer()).nuevos, 1);
    assert.deepEqual({ ...(await mundo.env.DB_PLATAFORMA.prepare("SELECT en_fuente, bicis, anclajes, cambio_en FROM ecobici_estado WHERE estacion = '9'").first()) }, { en_fuente: 0, bicis: 0, anclajes: 27, cambio_en: "2026-12-07T12:00:20.000Z" });
    assert.deepEqual((await mundo.api("/api/v1/ecobici/ahora")).estaciones.map((e) => e.estacion), ["5", "1"], "la ausente no se publica; las demás, por número de cicloestación (407, 710)");
    mundo.poner(T0 + 40_000); assert.equal((await leer()).nuevos, 0, "ausente una vez: no se anota de nuevo en cada lectura");
    sis.estaciones = [uno, cinco, nueve]; mundo.poner(T0 + 60_000);
    assert.equal((await leer()).nuevos, 1);
    const historia = (await mundo.api("/api/v1/ecobici/estaciones/9?horas=1")).cambios.map((c) => [c.visto_en.slice(14, 19), c.en_fuente, c.inicial]);
    assert.deepEqual(historia, [["01:00", true, false], ["00:20", false, false], ["00:00", true, true]]);
  });

  test("una respuesta con menos de la mitad de las estaciones conocidas es una falla de la fuente, no la baja de las demás", async () => {
    mundo = await montar(INICIO);
    const sis = fuente(mundo, { estaciones: Array.from({ length: 24 }, (_, k) => est(String(k + 1))), fichas: [] });
    assert.equal((await leer()).nuevos, 24);
    sis.estaciones = sis.estaciones.slice(0, 11); mundo.poner(T0 + 20_000);
    await assert.rejects(leer(), /la respuesta trae 11 estaciones y se conocían 24/);
    assert.deepEqual([await cuenta("ecobici_estado", "en_fuente = 1"), await cuenta("ecobici_lecturas")], [24, 1]);
    sis.estaciones = Array.from({ length: 13 }, (_, k) => est(String(k + 1))); mundo.poner(T0 + 40_000);
    assert.equal((await leer()).nuevos, 11, "con más de la mitad sí se cree: once estaciones salieron");
  });

  test("si la fuente falla o entrega lo de hace rato, la lectura falla y no se guarda nada", async () => {
    mundo = await montar(INICIO); const sis = fuente(mundo, tres());
    sis.falla = () => 503; await assert.rejects(leer(), /ECOBICI respondió 503/);
    sis.falla = null; sis.atraso = 95_000; await assert.rejects(leer(), /la fuente lleva 95 s sin actualizarse/);
    assert.deepEqual([await cuenta("ecobici_estado"), await cuenta("ecobici_cambios"), await cuenta("ecobici_lecturas")], [0, 0, 0]);
  });

  test("la ficha de las estaciones no tumba la lectura: si falla se reintenta al minuto, y la estación que la fuente no describe se anota una sola vez", async () => {
    mundo = await montar(INICIO); const sis = fuente(mundo, tres());
    sis.falla = (url) => (url === URL_ESTACIONES ? 500 : null);
    const uno = await leer();
    assert.match(uno.detalle, /no se pudo leer la ficha de las estaciones: ECOBICI respondió 500/);
    assert.deepEqual([uno.nuevos, await cuenta("ecobici_estado"), await cuenta("ecobici_estaciones")], [3, 3, 0]);
    assert.equal((await mundo.api("/api/v1/ecobici/ahora")).estaciones[0].nombre, null, "sin ficha, la estación se publica sin nombre");
    mundo.poner(T0 + 20_000); await leer(); mundo.poner(T0 + 40_000); await leer();
    assert.equal(pedidosDe(sis, URL_ESTACIONES), 1, "no se reintenta en las otras lecturas del minuto");
    // Al minuto siguiente la fuente ya da la ficha, pero no la de la estación 9.
    sis.falla = null; sis.fichas = FICHAS.slice(0, 2); mundo.poner(T0 + 60_000);
    assert.match((await leer()).detalle, /se leyó la ficha de 2 estaciones/);
    assert.deepEqual((await mundo.env.DB_PLATAFORMA.prepare("SELECT estacion, nombre IS NULL AS sin_nombre FROM ecobici_estaciones ORDER BY estacion").all()).results.map((f) => [f.estacion, f.sin_nombre]), [["1", 0], ["5", 0], ["9", 1]]);
    mundo.poner(T0 + 120_000); await leer();
    assert.equal(pedidosDe(sis, URL_ESTACIONES), 2, "la estación sin ficha no hace pedirla en cada minuto");
    // Un día después se vuelve a leer, y la que faltaba ya viene.
    sis.fichas = structuredClone(FICHAS); sis.fichas[0].capacity = 41; mundo.poner(T0 + 86_400_000 + 60_000);
    assert.match((await leer()).detalle, /se leyó la ficha de 3 estaciones/);
    const fichas = (await mundo.env.DB_PLATAFORMA.prepare("SELECT estacion, capacidad, alcaldia, vista_en FROM ecobici_estaciones ORDER BY estacion").all()).results.map((f) => [f.estacion, f.capacidad, f.alcaldia, f.vista_en.slice(0, 16)]);
    assert.deepEqual(fichas, [["1", 41, "09016", "2026-12-07T12:01"], ["5", 19, "09014", "2026-12-07T12:01"], ["9", 27, "09015", "2026-12-07T12:01"]]);
  });

  test("cuando el sistema cierra de noche se dice: cerrado, con sus bicicletas ancladas y desde cuándo; y al abrir, igual", async () => {
    mundo = await montar(INICIO); const sis = fuente(mundo, tres());
    await leer();                                                  // 12:00:00, abierto
    assert.deepEqual((await mundo.api("/api/v1/ecobici/ahora")).servicio, { abierto: true, rentando: 3, estaciones: 3, desde: null, horario: "Las cicloestaciones prestan bicicletas de 05:00 a 00:30, los 365 días del año", horario_url: "https://ecobici.cdmx.gob.mx/horario-y-ubicaciones/" });
    // Al cerrar, la fuente deja de rentar, pone en cero las disponibles y pasa todas las ancladas a no disponibles. Así se vio
    // la primera noche en producción (7 de diciembre de 2026, 00:30:15).
    const abiertas = sis.estaciones;
    sis.estaciones = abiertas.map((e) => ({ ...e, is_renting: 0, num_bikes_available: 0, num_bikes_disabled: e.num_bikes_available + e.num_bikes_disabled }));
    mundo.poner(T0 + 20_000);
    assert.equal((await leer()).detalle, "3 estaciones, sistema cerrado (rentan 0), 17 bicicletas ancladas, 3 con cambio; la fuente se actualizó 7 s antes");
    mundo.poner(T0 + 40_000); await leer();
    const cerrado = await mundo.api("/api/v1/ecobici/ahora");
    assert.deepEqual([cerrado.servicio.abierto, cerrado.servicio.rentando, cerrado.servicio.desde], [false, 0, "2026-12-07T12:00:20.000Z"]);
    assert.deepEqual(cerrado.totales, { estaciones: 3, en_servicio: 0, capacidad: 85, bicis: 0, no_disponibles: 17, ancladas: 17, anclajes: 48, anclajes_no_disponibles: 0 });
    assert.deepEqual(cerrado.estaciones.map((e) => [e.clave, e.renta, e.recibe, e.bicis, e.no_disponibles]), [["001", false, true, 0, 0], ["407", false, true, 0, 9], ["710", false, true, 0, 8]]);
    // Cuatro horas y media después abre.
    sis.estaciones = abiertas; mundo.poner(T0 + 4.5 * 3_600_000);
    assert.match((await leer()).detalle, /^3 estaciones, 15 bicicletas disponibles, 3 con cambio/);
    mundo.avanzar(20_000); await leer();
    const abierto = await mundo.api("/api/v1/ecobici/ahora");
    assert.deepEqual([abierto.servicio.abierto, abierto.servicio.desde, abierto.totales.bicis, abierto.totales.ancladas], [true, "2026-12-07T16:30:00.000Z", 15, 17]);
    // La serie dice en qué tramos estuvo cerrado; la historia de una estación, cuándo dejó de rentar.
    const serie = await mundo.api("/api/v1/ecobici/serie?horas=6&paso=1");
    assert.deepEqual(serie.puntos.map((p) => [p.desde.slice(11, 16), p.abierto, p.bicis, p.ancladas]), [["12:00", false, 5, 17], ["16:30", true, 15, 17]]);
    assert.deepEqual((await mundo.api("/api/v1/ecobici/estaciones/1?horas=6")).cambios.map((c) => [c.visto_en.slice(11, 19), c.renta, c.bicis, c.no_disponibles]), [["16:30:00", true, 6, 2], ["12:00:20", false, 0, 8], ["12:00:00", true, 6, 2]]);
    // Si pasa más de un día sin que el observatorio vea un cambio, no inventa desde cuándo.
    mundo.poner(T0 + 31 * 3_600_000); await leer();
    assert.equal((await mundo.api("/api/v1/ecobici/ahora")).servicio.desde, null);
    // Una estación sin renta en pleno día no cierra el sistema: hace falta que deje de rentar más de la mitad.
    sis.estaciones = [abiertas[0], abiertas[1], { ...abiertas[2], is_renting: 0 }]; mundo.avanzar(20_000); await leer();
    const unaMenos = (await mundo.api("/api/v1/ecobici/ahora")).servicio;
    assert.deepEqual([unaMenos.abierto, unaMenos.rentando], [true, 2]);
  });

  test("con el pulso de producción: tres lecturas por minuto, clase DPM, y la comprobación coincide", async () => {
    mundo = await montar(INICIO); const sis = fuente(mundo, tres());
    // Al cierre de cada minuto alguien toma o deja una bicicleta en la estación 1: el cambio se ve en el minuto siguiente.
    const ciclos = await mundo.correr(68, [ECOBICI], (minuto) => { const n = minuto.getUTCMinutes() % 2; sis.estaciones[0] = est("1", { num_bikes_available: 6 - n, num_docks_available: 11 + n }); });   // 12:00 a 13:07
    assert.deepEqual([pedidosDe(sis, URL_ESTADO), pedidosDe(sis, URL_ESTACIONES), ciclos.filter((r) => r.fallas.length).length], [204, 1, 0]);
    assert.deepEqual(ciclos.at(-1), { dato: "ecobici-estaciones", minuto: "2026-12-07T13:07:00.000Z", intentos: 3, refrescos: 3, observaciones: 1, fallas: [], pulso: "200" });
    const dato = await mundo.leer("/datos/datos-mexico/ecobici-estaciones");
    assert.deepEqual([dato.clase, dato.relojes.refresco_peor_intervalo_ms, dato.relojes.fuente_ms, dato.modo], ["DPM", 20_000, 30_000, "custodiado"]);
    const c = (await mundo.leer("/datos/datos-mexico/ecobici-estaciones/comprobaciones")).comprobaciones;
    assert.deepEqual(c.map((k) => k.resultado).filter((x) => x !== "coincide"), []);
    assert.deepEqual([c[0].instante.slice(11, 16), c[0].refrescos_hora_vistos, c[0].refrescos_hora_reportados], ["13:00", 180, 180]);

    const ahora = await mundo.api("/api/v1/ecobici/ahora");
    assert.deepEqual(ahora.totales, { estaciones: 3, en_servicio: 3, capacidad: 85, bicis: 15, no_disponibles: 2, ancladas: 17, anclajes: 48, anclajes_no_disponibles: 0 });
    assert.deepEqual([ahora.servicio.abierto, ahora.servicio.rentando, ahora.servicio.desde], [true, 3, null]);
    assert.deepEqual([ahora.lectura.leido_en.slice(11, 19), ahora.lectura.edad_s, ahora.refresco_ms, ahora.procedencia.escalon.numero, ahora.dpm.dato], ["13:07:40", 7, 20_000, 2, "ecobici-estaciones"]);
    assert.deepEqual(ahora.estaciones.map((e) => [e.clave, e.alcaldia_nombre, e.bicis, e.capacidad, e.renta]), [["001", "Cuauhtémoc", 0, 27, true], ["407", "Benito Juárez", 9, 19, true], ["710", "Miguel Hidalgo", 6, 39, true]]);
    assert.deepEqual(ahora.por_alcaldia.map((a) => [a.alcaldia, a.nombre, a.estaciones, a.bicis]).sort(), [["09014", "Benito Juárez", 1, 9], ["09015", "Cuauhtémoc", 1, 0], ["09016", "Miguel Hidalgo", 1, 6]]);
    const una = await mundo.api("/api/v1/ecobici/ahora?alcaldia=09016");
    assert.deepEqual([una.estaciones.length, una.totales.bicis, una.por_alcaldia.length], [1, 6, 3]);

    const serie = await mundo.api("/api/v1/ecobici/serie?horas=1");
    assert.deepEqual([serie.paso_min, serie.puntos.length, serie.puntos.at(-1)], [1, 60, { desde: "2026-12-07T13:07:00.000Z", lecturas: 3, abierto: true, bicis: 15, bicis_min: 15, bicis_max: 15, no_disponibles: 2, ancladas: 17, anclajes: 48, en_servicio: 3, cambios: 1, edad_max_s: 7 }]);
    assert.deepEqual([(await mundo.api("/api/v1/ecobici/serie?horas=168")).paso_min, (await mundo.api("/api/v1/ecobici/serie?horas=168&paso=1")).paso_min, (await mundo.api("/api/v1/ecobici/serie?horas=2&paso=15")).paso_min], [15, 15, 15]);
    const historia = await mundo.api("/api/v1/ecobici/estaciones/1?horas=1");
    assert.deepEqual([historia.estacion.nombre, historia.truncado, historia.cambios.length, historia.cambios[0].bicis, historia.cambios[0].inicial], ["CE-710 Molino del Rey - Glorieta de la Lealtad", false, 60, 6, false]);
    await assert.rejects(mundo.api("/api/v1/ecobici/estaciones/999"), /HTTP 404/);
    const f = (await mundo.api("/api/v1/fuentes")).fuentes.find((x) => x.dato === "ecobici-estaciones");
    assert.deepEqual([f.activa, f.lecturas.ultima_hora], [true, { correctas: 180, fallidas: 0 }]);
  });

  test("una lectura fallida de cada tres no saca al dato de la clase; un minuto entero sin leer, sí", async () => {
    mundo = await montar(INICIO); const sis = fuente(mundo, tres());
    // La segunda lectura de cada minuto falla: entre la primera y la tercera quedan casi 40 segundos.
    sis.falla = (url, t) => (url === URL_ESTADO && Math.floor(t / 1000) % 60 >= 20 && Math.floor(t / 1000) % 60 < 40 ? 502 : null);
    const ciclos = await mundo.correr(68, [ECOBICI]);
    assert.deepEqual([ciclos.every((r) => r.refrescos === 2), ciclos.every((r) => r.fallas.length === 1)], [true, true]);
    const dato = await mundo.leer("/datos/datos-mexico/ecobici-estaciones");
    assert.deepEqual([dato.clase, dato.relojes.refresco_peor_intervalo_ms], ["DPM", 40_000]);
    // Ahora la fuente se cae un minuto completo.
    const caida = Math.floor(mundo.ahora() / 60_000) + 3;
    sis.falla = (url, t) => (url === URL_ESTADO && Math.floor(t / 60_000) === caida ? 503 : null);
    await mundo.correr(20, [ECOBICI]);
    const despues = await mundo.leer("/datos/datos-mexico/ecobici-estaciones");
    assert.equal(despues.clase, "fuera-de-clase");
    assert.ok(despues.relojes.refresco_peor_intervalo_ms > 60_000, `el peor intervalo fue de ${despues.relojes.refresco_peor_intervalo_ms} ms`);
  });
});

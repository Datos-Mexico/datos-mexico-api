// La red de cada sistema (GET /dpm/red/<sistema>): la página a la que lleva la insignia de cada sitio.
//   npm test
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, describe, test } from "node:test";
import { API, montar } from "./pulso.mjs";

const INICIO = "2026-12-14T15:00:00.000Z";
let mundo;
afterEach(() => { mundo?.desmontar(); mundo = undefined; });

/** Los archivos de la página, servidos como lo hace el enlace de archivos del worker: por ruta exacta. */
const TIPOS = { html: "text/html; charset=utf-8", js: "text/javascript; charset=utf-8", woff2: "font/woff2" };
const archivos = { fetch: async (pedido) => {
  const ruta = new URL(pedido.url).pathname;
  try { return new Response(readFileSync(new URL(`../publico${ruta}`, import.meta.url)), { headers: { "content-type": TIPOS[ruta.split(".").pop()] ?? "application/octet-stream", etag: '"prueba"' } }); } catch { return new Response("no", { status: 404 }); }
} };
async function abrir() { mundo = await montar(INICIO); mundo.env.ARCHIVOS = archivos; }
const pedir = (ruta) => mundo.interno(`${API}${ruta}`, { redirect: "manual" });

describe("la red de cada sistema", () => {
  test("qué se sirve en cada ruta", async () => {
    const { queSirve } = await import("../src/dpm/red.ts");
    assert.deepEqual(queSirve("/dpm/red"), { tipo: "protocolo" });
    assert.deepEqual(queSirve("/dpm/red/"), { tipo: "protocolo" });
    assert.deepEqual(queSirve("/dpm/red/bpm-stream"), { tipo: "pagina", sistema: "bpm-stream" });
    assert.deepEqual(queSirve("/dpm/red/bpm-stream/"), { tipo: "sin-barra", a: "/dpm/red/bpm-stream" });
    assert.deepEqual(queSirve("/dpm/red/red.js"), { tipo: "archivo", ruta: "/dpm/red/red.js" });
    assert.deepEqual(queSirve("/dpm/red/tipografias/inter-latin.woff2"), { tipo: "archivo", ruta: "/dpm/red/tipografias/inter-latin.woff2" });
    for (const mala of ["/dpm/red/index.html", "/dpm/red/../v1/estado", "/dpm/red/a/b", "/dpm/red/Mayusculas", "/dpm/redes", "/dpm/red/tipografias/x.woff2/y"]) assert.deepEqual(queSirve(mala), { tipo: "nada" }, mala);
  });

  test("un sistema registrado recibe la página; uno que no existe, 404", async () => {
    await abrir();
    const r = await pedir("/dpm/red/datos-mexico");
    assert.equal(r.status, 200);
    assert.match(r.headers.get("content-type"), /^text\/html/);
    assert.equal(r.headers.get("cache-control"), "public, max-age=300");
    const html = await r.text();
    assert.match(html, /<script src="red\.js"><\/script>/, "la página pide su programa con ruta relativa: sirve igual suelta que en el pulso");
    const no = await pedir("/dpm/red/no-existe");
    assert.equal(no.status, 404);
    assert.match(await no.text(), /no conoce ese sistema/);
  });

  test("los archivos de la página salen por su ruta, y nada más", async () => {
    await abrir();
    const js = await pedir("/dpm/red/red.js");
    assert.equal(js.status, 200);
    assert.match(js.headers.get("content-type"), /javascript/);
    const letra = await pedir("/dpm/red/tipografias/inter-latin.woff2");
    assert.equal(letra.status, 200);
    assert.equal(letra.headers.get("cache-control"), "public, max-age=604800");
    assert.equal((await pedir("/dpm/red/tipografias/no-hay.woff2")).status, 404);
    assert.equal((await pedir("/dpm/red/index.html")).status, 404, "la página solo sale con el nombre de un sistema");
  });

  test("sin sistema lleva al protocolo; con barra al final, a la dirección sin barra", async () => {
    await abrir();
    const r = await pedir("/dpm/red");
    assert.equal(r.status, 302);
    assert.equal(r.headers.get("location"), "https://datosmexico.org/dpm");
    const b = await pedir("/dpm/red/datos-mexico/");
    assert.equal(b.status, 301);
    assert.equal(b.headers.get("location"), "/dpm/red/datos-mexico");
  });

  test("una toma se entiende si es JSON o si es una tabla en CSV", async () => {
    await import("../publico/dpm/red/red.js"); // sin página, el programa solo entrega sus cuentas
    const { deCsv, deToma, registrosDe } = globalThis.redDeUnSistema;
    // JSON: el arreglo de registros más largo, con su nombre y lo que vale.
    const json = JSON.stringify({ generado: "x", estaciones: [{ nombre: "CE-001 Río Sena", bicis: 7 }, { nombre: "CE-002 Río Guadalquivir", bicis: 0 }], otros: [{ a: 1 }] });
    const sinCampos = (lista) => lista.map(({ campos, ...resto }) => resto);
    assert.deepEqual(sinCampos(deToma(json)), [{ nombre: "CE-001 Río Sena", valor: 7, que: "bicis" }, { nombre: "CE-002 Río Guadalquivir", valor: 0, que: "bicis" }]);
    assert.deepEqual(deToma(json)[0].campos, [["nombre", "CE-001 Río Sena"], ["bicis", 7]], "cada registro guarda sus campos sencillos, para decirlos al tocarlo");
    // CSV como el de INDEPAR: fin de línea de Windows, celdas vacías y un texto entre comillas con coma.
    const csv = 'fecha,afore,comision_sobre_saldo_pct,total_cuentas,nota\r\n1997-12-01,banamex,,1368487.0,"uno, dos"\r\n1997-12-01,inbursa,,294633.0,\r\n';
    const filas = deCsv(csv);
    assert.equal(filas.length, 2);
    assert.deepEqual(filas[0], { fecha: "1997-12-01", afore: "banamex", comision_sobre_saldo_pct: "", total_cuentas: 1368487, nota: "uno, dos" });
    const reg = deToma(csv);
    assert.deepEqual(sinCampos(reg)[0], { nombre: "banamex · 1997-12", valor: 1368487, que: "total_cuentas" }, "el registro se nombra por su afore y su mes, y vale su primera cifra");
    assert.deepEqual(reg[0].campos, [["fecha", "1997-12-01"], ["afore", "banamex"], ["total_cuentas", 1368487], ["nota", "uno, dos"]], "las celdas vacías no se dicen");
    // Una reparación se nombra con su aparato y su marca, y no enseña su identificador ni sus listas.
    const rep = deToma(JSON.stringify({ registros: [{ id: "2c65f8b5d5", mes: "2026-09", aparato: "lavadora", marca: "Samsung", sintoma_nombre: "Prende pero no lava / no gira", causas: ["tarjeta"], precio_reparacion: 2200, alcaldia: "Miguel Hidalgo" }] }));
    assert.equal(rep[0].nombre, "lavadora Samsung · 2026-09");
    assert.equal(rep[0].valor, 2200);
    assert.deepEqual(rep[0].campos.map(([k]) => k), ["mes", "aparato", "marca", "sintoma_nombre", "precio_reparacion", "alcaldia"]);
    assert.equal(reg[1].nombre, "inbursa · 1997-12");
    // Lo que no es ni lo uno ni lo otro no inventa registros.
    assert.deepEqual(deToma("<html>no</html>"), []);
    assert.deepEqual(deToma(""), []);
    assert.deepEqual(registrosDe({ sin: "arreglos" }), []);
  });

  test("la página lee del pulso solo rutas que el pulso publica", () => {
    const programa = readFileSync(new URL("../publico/dpm/red/red.js", import.meta.url), "utf8");
    assert.match(programa, /api\.datosmexico\.org\/dpm\/v1/);
    for (const ruta of ["/sistemas/", "/serie", "/estado"]) assert.ok(programa.includes(`\${PULSO}${ruta}`), `falta ${ruta}`);
  });

  test("la tarjeta en vivo de cada sistema sale de su toma pública, y entre lecturas solo avanza lo que la toma permite", async () => {
    await import("../publico/dpm/red/red.js");
    const { EN_VIVO } = globalThis.redDeUnSistema;
    assert.deepEqual(Object.keys(EN_VIVO).sort(), ["bpm-stream", "datos-mexico", "flujo-actuarial", "indepar", "networkalert"]);
    for (const c of Object.values(EN_VIVO)) { assert.match(c.toma, /^https:\/\//); assert.match(c.pagina, /^https:\/\//); assert.ok(c.rotulo.startsWith("En vivo · ") && c.ir); }
    const T = Date.parse("2026-12-15T22:30:00.000Z");

    // Un saldo con su ritmo por segundo: diez segundos después vale lo leído más diez veces su ritmo.
    const saldo = EN_VIVO.indepar.lee({ saldo: 171225.5, por_segundo: { total: 0.0007 }, instante: "2026-12-15T22:30:00.000Z" });
    assert.deepEqual(EN_VIVO.indepar.pinta(saldo, T + 10_000), { cifra: "$171,225", resto: ".5070", nota: "crece $0.0007 cada segundo" });
    assert.equal(EN_VIVO.indepar.lee({ saldo: 1 }), null, "sin ritmo o sin instante no hay tarjeta");
    const pasivo = EN_VIVO["flujo-actuarial"].lee({ pasivo: { obd: 563106594.97, por_segundo: 2.05 }, s: "2026-12-15T22:30:00.000Z" });
    assert.deepEqual(EN_VIVO["flujo-actuarial"].pinta(pasivo, T + 1000), { cifra: "$563,106,597", resto: ".02", nota: "crece $2.05 cada segundo" });

    // Un set que se repite con un reloj común: su posición es (ahora − inicio) módulo su duración, con la hora del receptor.
    const toma = { ahora_ms: T + 4000, canales: [{ titulo: "Un set <b>de prueba</b>", frase: "Once pulsos latiendo en vivo al mismo ritmo", inicio_ms: T - 3 * 7_279_830 - 1_018_000, duracion_ms: 7_279_830 }, { titulo: "otro" }] };
    const set = EN_VIVO["bpm-stream"].lee(toma, T); // el reloj de quien mira va cuatro segundos atrás
    assert.equal(set.desfase, 4000);
    assert.deepEqual(EN_VIVO["bpm-stream"].pinta(set, T), { cifra: "0:17", resto: ":02", nota: "Un set <b>de prueba</b> · Once pulsos latiendo en vivo al mismo ritmo" });
    assert.equal(EN_VIVO["bpm-stream"].pinta(set, T + 1000).resto, ":03");
    assert.deepEqual([EN_VIVO["bpm-stream"].pinta(set, T + (7_279_830 - 1_022_000)).cifra, EN_VIVO["bpm-stream"].pinta(set, T + (7_279_830 - 1_022_000)).resto], ["0:00", ":00"], "al terminar el set vuelve a empezar");
    assert.equal(EN_VIVO["bpm-stream"].lee({ ahora_ms: T, canales: [] }, T), null);

    // Una lectura con su hora: la cifra no se mueve entre lecturas; solo se dice hace cuánto se leyó.
    const bicis = EN_VIVO["datos-mexico"].lee({ totales: { bicis: 5124, en_servicio: 661 }, servicio: { abierto: true }, lectura: { actualizado_en: "2026-12-15T22:29:51.000Z" } });
    assert.deepEqual(EN_VIVO["datos-mexico"].pinta(bicis, T), { cifra: "5,124", nota: "en 661 cicloestaciones · leído hace 9 s" });
    const denoche = EN_VIVO["datos-mexico"].lee({ totales: { bicis: 6900, en_servicio: 0 }, servicio: { abierto: false }, lectura: { actualizado_en: "2026-12-15T22:25:00.000Z" } });
    assert.equal(EN_VIVO["datos-mexico"].pinta(denoche, T).nota, "cicloestaciones cerradas a esta hora · leído hace 5 min");
    assert.equal(EN_VIVO["datos-mexico"].lee({ totales: {} }), null);

    const plataformas = EN_VIVO.networkalert.lee({ generated_at: "2026-12-15T22:20:00.000Z", platforms: [{ indicator: "none" }, { indicator: "none" }, { indicator: "minor" }] });
    assert.deepEqual(EN_VIVO.networkalert.pinta(plataformas, T), { cifra: "2", resto: " de 3", nota: "operan con normalidad · revisado hace 10 min" });
    assert.equal(EN_VIVO.networkalert.lee({ platforms: [] }), null);

    // Lo que llega de fuera se escribe como texto, nunca como HTML.
    const programa = readFileSync(new URL("../publico/dpm/red/red.js", import.meta.url), "utf8");
    assert.equal(/ev-cifra'\)\.innerHTML|cifra\.innerHTML|nota\.innerHTML/.test(programa), false);
  });
});

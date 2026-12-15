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
});

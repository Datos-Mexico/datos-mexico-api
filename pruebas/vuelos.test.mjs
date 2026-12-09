// Pruebas de la fuente de vuelos del AICM (src/vuelos/). El aeropuerto es de mentira y sus páginas tienen la forma de las
// reales; además se leen dos recortes del tablero real del 8 de diciembre de 2026 (pruebas/datos/vuelos-aicm-*.html).
// Nada sale a la red.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, describe, test } from "node:test";
import { montar } from "./pulso.mjs";
import { TABLERO_URL, VUELOS_AICM, interpretarTablero, leerVuelos, programadoDe, urlDe } from "../src/vuelos/fuente.ts";

const INICIO = "2026-12-08T15:00:00.000Z";   // las 9:00 en la Ciudad de México
const T0 = Date.parse(INICIO), MIN = 60_000, HORA = 3_600_000;
const real = (archivo) => readFileSync(new URL(`./datos/${archivo}`, import.meta.url), "utf8");
const iso = (ms) => new Date(ms).toISOString();
/** Una hora como la escribe el tablero: en hora del centro (UTC−6) y sin día. */
const hhmm = (ms) => new Date(ms - 6 * HORA).toISOString().slice(11, 16);

const paginador = (letra, n, total) => total < 2 ? "" : Array.from({ length: total }, (_, i) => i + 1).map((k) => k === n ? `<span aria-current="page" class="page-numbers current">${k}</span>` : `<a class="page-numbers" href="/pasajeros/vuelos?da=${letra}&#038;busca&#038;ciudad&#038;air&#038;in0=n&#038;cpage=${k}">${k}</a>`).join("\n");
const renglon = (v) => `<tr><td><img decoding="async" src="/svg/imgfids/Logo_${v.aerolinea}.svg" alt=""/></td><td>${v.vuelo}</td><td> ${v.hora}</td><td class="azule">${v.ciudad}</td><td>${v.terminal}</td><td>${v.sala}</td><td><div style="font-weight: bold;" class=" verde">${v.estatus}</div></td></tr>`;
/** Una página del tablero con la forma de la real: el paginador arriba y abajo, y la tabla con sus siete columnas. */
const pagina = (sentido, vuelos, n = 1, total = 1) => `<html><body><form action="" method="get" name="busca_fids" id="busca_fids"><input name="in0" type="hidden" value="n"></form>
<div class='centerl'>${paginador(sentido === "salida" ? "d" : "a", n, total)}</div><br><table width="60%" cellspacing="0" cellpadding="0" summary="Informaci&oacute;n de vuelos" class="footable fondotable"><thead><tr><th>AEROLíNEA</th><th>VUELO</th><th>HORA</th><th>${sentido === "salida" ? "DESTINO" : "ORIGEN"}</th><th>TERMINAL</th><th>SALA</th><th>ESTATUS</th></tr></thead><tbody>${vuelos.map(renglon).join("")}</tbody></table><table><tfoot><tr><td colspan="7">${paginador(sentido === "salida" ? "d" : "a", n, total)}
</div></body></html>`;

/** Una salida y una llegada a `min` minutos de las 9:00. Las que ya pasaron están cerradas o aterrizadas, como en el tablero. */
const salida = (i, min, extra = {}) => ({ vuelo: `AM${100 + i}`, hora: hhmm(T0 + min * MIN), aerolinea: "AMX", ciudad: "CANCUN", terminal: "T2", sala: String(50 + (i % 20)), estatus: min < 0 ? "CERRADO" : "A TIEMPO", ...extra });
const llegada = (i, min, extra = {}) => ({ vuelo: `VB${200 + i}`, hora: hhmm(T0 + min * MIN), aerolinea: "VIV", ciudad: "MONTERREY", terminal: "T1", sala: "A", estatus: min < 0 ? "ATERRIZO" : "A TIEMPO", ...extra });
/** El tablero de una mañana: 45 salidas (tres páginas) de 75 minutos atrás a 57 adelante, y 25 llegadas (dos páginas). */
const tablero = (salidas = 45, llegadas = 25) => ({ salidas: Array.from({ length: salidas }, (_, i) => salida(i, -75 + 3 * i)), llegadas: Array.from({ length: llegadas }, (_, i) => llegada(i, -60 + 5 * i)) });

describe("lo que se entiende del tablero del AICM", () => {
  test("la hora del tablero va en hora del centro y sin día: se le pone el día que la deja más cerca de la lectura", () => {
    assert.equal(programadoDe("08:15", Date.parse("2026-12-08T15:33:00Z")), "2026-12-08T14:15:00.000Z");
    assert.equal(programadoDe(" 10:30", Date.parse("2026-12-08T15:33:00Z")), "2026-12-08T16:30:00.000Z");
    // Cerca de la medianoche de la Ciudad de México (las 06:00 UTC): la 00:20 vista a las 23:50 es de mañana; las 23:30 vistas a las 00:10 son de ayer.
    assert.equal(programadoDe("00:20", Date.parse("2026-12-09T05:50:00Z")), "2026-12-09T06:20:00.000Z");
    assert.equal(programadoDe("23:30", Date.parse("2026-12-09T06:10:00Z")), "2026-12-09T05:30:00.000Z");
    assert.equal(programadoDe("23:55", Date.parse("2026-12-09T05:50:00Z")), "2026-12-09T05:55:00.000Z");
    for (const no of ["", "24:00", "12:60", "8", "08:15:00", "N/D"]) assert.equal(programadoDe(no, T0), null, no);
  });
  test("la dirección de cada página es la que el propio sitio escribe en sus enlaces", () => {
    assert.equal(urlDe("salida", 1), "https://www.aicm.com.mx/pasajeros/vuelos?da=d&busca&ciudad&air&in0=n");
    assert.equal(urlDe("llegada", 3), "https://www.aicm.com.mx/pasajeros/vuelos?da=a&busca&ciudad&air&in0=n&cpage=3");
  });
  test("la primera página real de salidas: 20 vuelos, cuatro páginas y cada campo en su lugar", () => {
    const { renglones, paginas } = interpretarTablero(real("vuelos-aicm-salidas-1.html"), "salida");
    assert.deepEqual([renglones.length, paginas], [20, 4]);
    assert.deepEqual(renglones[0], { vuelo: "AM172", hora: "08:15", aerolinea: "AMX", ciudad: "TIJUANA", terminal: "T2", sala: "64", estatus: "CERRADO" });
    assert.deepEqual(renglones.at(-1), { vuelo: "AM430", hora: "08:45", aerolinea: "AMX", ciudad: "RALEIGH/DURHAM", terminal: "T2", sala: "R-3", estatus: "CERRADO" });
    assert.deepEqual(renglones.find((r) => r.vuelo === "AV169"), { vuelo: "AV169", hora: "08:20", aerolinea: "AVA", ciudad: "BOGOTA", terminal: "T1", sala: renglones.find((r) => r.vuelo === "AV169").sala, estatus: renglones.find((r) => r.vuelo === "AV169").estatus });
    assert.equal(renglones.every((r) => /^[A-Z0-9]{3,7}$/.test(r.vuelo) && /^\d{2}:\d{2}$/.test(r.hora) && /^[A-Z]{3}$/.test(r.aerolinea) && /^T[12]$/.test(r.terminal) && r.sala && r.estatus), true);
  });
  test("la segunda página real de llegadas: 13 vuelos y dos páginas; pedida como salidas, falla", () => {
    const { renglones, paginas } = interpretarTablero(real("vuelos-aicm-llegadas-2.html"), "llegada");
    assert.deepEqual([renglones.length, paginas], [13, 2]);
    assert.deepEqual(renglones[0], { vuelo: "AM429", hora: "09:50", aerolinea: "AMX", ciudad: "MIAMI", terminal: "T2", sala: "P", estatus: "ATERRIZO" });
    assert.deepEqual([renglones.at(-1).vuelo, renglones.at(-1).ciudad, renglones.at(-1).estatus], ["AM103", "TORREON", "A TIEMPO"]);
    assert.throws(() => interpretarTablero(real("vuelos-aicm-llegadas-2.html"), "salida"), /entregó el tablero de llegadas cuando se pidieron las salidas/);
  });
  test("una página sin tablero no es una lectura: mantenimiento, otra cosa, o una tabla a la que le falta una columna", () => {
    assert.throws(() => interpretarTablero("<html><body><h1>Sitio en mantenimiento</h1></body></html>", "salida"), /dice estar en mantenimiento/);
    assert.throws(() => interpretarTablero("<html><body><table><tr><td>otra tabla</td></tr></table></body></html>", "salida"), /no trae el tablero/);
    assert.throws(() => interpretarTablero(pagina("salida", [salida(0, 10)]).replace("<th>SALA</th>", ""), "salida"), /cambió de forma: falta «SALA»/);
  });
  test("un tablero de una página no trae paginador; el renglón que no cuadra o no trae hora se ignora; las columnas se leen por su nombre", () => {
    const una = pagina("llegada", [llegada(0, 10), llegada(1, 15, { hora: "" }), llegada(2, 20, { ciudad: "LE&Oacute;N / BAJ&Iacute;O", estatus: "demorado", sala: "" })]).replace("</tbody>", "<tr><td>solo una celda</td></tr></tbody>");
    const { renglones, paginas } = interpretarTablero(una, "llegada");
    assert.equal(paginas, 1);
    assert.deepEqual(renglones, [{ vuelo: "VB200", hora: "09:10", aerolinea: "VIV", ciudad: "MONTERREY", terminal: "T1", sala: "A", estatus: "A TIEMPO" }, { vuelo: "VB202", hora: "09:20", aerolinea: "VIV", ciudad: "LEÓN / BAJÍO", terminal: "T1", sala: null, estatus: "DEMORADO" }]);
    // Las mismas columnas en otro orden dan lo mismo.
    const movida = "<table class=\"footable\"><thead><tr><th>ESTATUS</th><th>VUELO</th><th>HORA</th><th>ORIGEN</th><th>SALA</th><th>TERMINAL</th><th>AEROLÍNEA</th></tr></thead><tbody><tr><td>A TIEMPO</td><td>vb 200</td><td>09:10</td><td>MONTERREY</td><td>A</td><td>T1</td><td><img src=\"/svg/imgfids/Logo_VIV.svg\"/></td></tr></tbody></table>";
    assert.deepEqual(interpretarTablero(movida, "llegada").renglones, [renglones[0]]);
  });
});

describe("la fuente de vuelos del AICM", () => {
  let mundo;
  afterEach(() => mundo?.desmontar());
  /** El aeropuerto de mentira. Entrega cada página en `aicm.tarda` milisegundos de reloj (ninguno, salvo que la prueba lo diga)
   *  y cuenta cuántos pedidos tiene abiertos a la vez.
   *  `aicm.falla(url)` puede devolver un código de error o una página; `aicm.alPedir(url)` corre antes de responder. */
  const fuente = (m, aicm) => {
    Object.assign(aicm, { pedidos: [], abiertos: 0, aLaVez: 0 });
    m.externo("https://www.aicm.com.mx/", async (url, init) => {
      aicm.pedidos.push({ url, copia: init.cache, quien: init.headers["user-agent"] });
      aicm.abiertos++; aicm.aLaVez = Math.max(aicm.aLaVez, aicm.abiertos);
      await new Promise((r) => setImmediate(r));   // deja que el lector abra el otro pedido, si lo va a abrir
      if (aicm.tarda) m.avanzar(aicm.tarda);
      aicm.abiertos--;
      aicm.alPedir?.(url);
      const falla = aicm.falla?.(url);
      if (typeof falla === "number") return new Response("error", { status: falla });
      if (typeof falla === "string") return new Response(falla);
      const u = new URL(url), sentido = u.searchParams.get("da") === "a" ? "llegada" : "salida", n = Number(u.searchParams.get("cpage") ?? 1);
      const todos = sentido === "salida" ? aicm.salidas : aicm.llegadas, total = Math.max(1, Math.ceil(todos.length / 20));
      return new Response(pagina(sentido, todos.slice((n - 1) * 20, n * 20), n, aicm.paginas?.(sentido) ?? total));
    });
    return aicm;
  };
  const ctx = () => ({ fetch: mundo.interno, signal: new AbortController().signal });
  const leer = () => leerVuelos(mundo.env, new Date(mundo.ahora()), ctx());
  const db = () => mundo.env.DB_PLATAFORMA;
  const cuenta = async (tabla, donde = "1 = 1") => (await db().prepare(`SELECT COUNT(*) AS n FROM ${tabla} WHERE ${donde}`).first()).n;
  const fila = async (vuelo) => ({ ...(await db().prepare("SELECT * FROM vuelos_aicm WHERE vuelo = ? ORDER BY programado DESC").bind(vuelo).first()) });
  const cambiosDe = async (vuelo) => (await db().prepare("SELECT campo, antes, despues, visto_en, anterior_en FROM vuelos_aicm_cambios WHERE vuelo = ? ORDER BY visto_en, campo").bind(vuelo).all()).results.map((x) => ({ ...x }));
  const paginas = (aicm) => aicm.pedidos.map((p) => { const u = new URL(p.url); return `${u.searchParams.get("da")}${u.searchParams.get("cpage") ?? 1}`; }).sort();

  test("está en el catálogo: escalón 2, por evento, una lectura cada 5 minutos, sin latencia declarada, y dice que el sitio no publica licencia", async () => {
    mundo = await montar(INICIO);
    const f = (await mundo.api("/api/v1/fuentes")).fuentes.find((x) => x.dato === "vuelos-aicm");
    assert.deepEqual([f.escalon.numero, f.activa, f.relojes.fuente_tipo, f.relojes.fuente_ms, f.relojes.latencia_fuente_ms, f.relojes.refresco_ms, f.cupo], [2, true, "evento", null, null, 300_000, { diario: null, pedidos_por_dia: 288 }]);
    assert.match(f.condiciones.licencia, /no publica condiciones/);
    assert.match(f.condiciones.licencia, /ni una licencia/);
    assert.match(f.condiciones.licencia, /robots\.txt/);
    assert.match(f.condiciones.atribucion, /Aeropuerto Internacional de la Ciudad de México/);
    assert.equal(VUELOS_AICM.ficha.plazo_ms, 45_000);
  });

  test("la primera lectura conoce el tablero completo: cinco páginas, de dos en dos, presentándose con su nombre", async () => {
    mundo = await montar(INICIO); const aicm = fuente(mundo, tablero());
    const uno = await leer();
    assert.deepEqual([uno.items, uno.nuevos, uno.evento], [70, 0, undefined]);
    assert.equal(uno.detalle, "45 salidas y 25 llegadas en 5 páginas (primera lectura)");
    assert.deepEqual([paginas(aicm), aicm.aLaVez], [["a1", "a2", "d1", "d2", "d3"], 2]);
    assert.deepEqual(aicm.pedidos.slice(0, 2).map((p) => p.url), [urlDe("salida", 1), urlDe("llegada", 1)]);
    assert.equal(aicm.pedidos.every((p) => p.copia === "no-store" && /^observatorio datosmexico\.org \(vuelos/.test(p.quien) && p.url.startsWith(TABLERO_URL)), true);
    assert.deepEqual([await cuenta("vuelos_aicm"), await cuenta("vuelos_aicm", "en_tablero = 1 AND sentido = 'salida'"), await cuenta("vuelos_aicm_cambios"), await cuenta("vuelos_aicm_cambios", "campo = 'estatus' AND antes IS NULL AND anterior_en IS NULL")], [70, 45, 70, 70]);
    // El primer vuelo del tablero: salió a las 7:45 (13:45 UTC) y ya está cerrado.
    assert.deepEqual(await fila("AM100"), { programado: iso(T0 - 75 * MIN), sentido: "salida", vuelo: "AM100", aerolinea: "AMX", ciudad: "CANCUN", terminal: "T2", sala: "50", estatus: "CERRADO", visto_en: INICIO, cambio_en: INICIO, estatus_desde: INICIO, en_tablero: 1, ausente_desde: null, fuera_desde: null });
    const lectura = { ...(await db().prepare("SELECT * FROM vuelos_aicm_lecturas").first()) };
    assert.deepEqual({ ...lectura, por_estatus: JSON.parse(lectura.por_estatus) }, { leido_en: INICIO, empezo_en: INICIO, salidas: 45, llegadas: 25, paginas: 5, entraron: 0, cambios: 0, salieron: 0, por_estatus: { salida: { CERRADO: 25, "A TIEMPO": 20 }, llegada: { ATERRIZO: 12, "A TIEMPO": 13 } } });
  });

  test("sin cambios no se escribe nada más que la lectura", async () => {
    mundo = await montar(INICIO); fuente(mundo, tablero());
    await leer(); mundo.poner(T0 + 5 * MIN);
    const dos = await leer();
    assert.deepEqual([dos.items, dos.nuevos, dos.detalle], [70, 0, "45 salidas y 25 llegadas en 5 páginas; 0 entraron, 0 cambios y 0 salieron"]);
    assert.deepEqual([await cuenta("vuelos_aicm"), await cuenta("vuelos_aicm_cambios"), await cuenta("vuelos_aicm_lecturas"), await cuenta("vuelos_aicm", `cambio_en > '${INICIO}'`)], [70, 70, 2, 0]);
  });

  test("una llegada aterriza, una salida cierra y otra cambia de sala: cada cambio queda con la lectura que lo vio y la anterior", async () => {
    mundo = await montar(INICIO); const aicm = fuente(mundo, tablero());
    await leer();
    aicm.llegadas[12].estatus = "ATERRIZO";                      // VB212, de las 9:00
    aicm.salidas[25].estatus = "CERRADO";                        // AM125, de las 9:00
    aicm.salidas[30].sala = "61";                                // AM130, de las 9:15: estaba en la 60
    aicm.salidas.push(salida(45, 60));                           // entra AM145, de las 10:00
    mundo.poner(T0 + 5 * MIN);
    const dos = await leer();
    assert.deepEqual([dos.items, dos.nuevos, dos.detalle], [71, 4, "46 salidas y 25 llegadas en 5 páginas; 1 entraron, 3 cambios y 0 salieron"]);
    const t1 = iso(T0 + 5 * MIN);
    assert.deepEqual(await cambiosDe("VB212"), [{ campo: "estatus", antes: null, despues: "A TIEMPO", visto_en: INICIO, anterior_en: null }, { campo: "estatus", antes: "A TIEMPO", despues: "ATERRIZO", visto_en: t1, anterior_en: INICIO }]);
    assert.deepEqual((await cambiosDe("AM130")).at(-1), { campo: "sala", antes: "60", despues: "61", visto_en: t1, anterior_en: INICIO });
    assert.deepEqual(await cambiosDe("AM145"), [{ campo: "estatus", antes: null, despues: "A TIEMPO", visto_en: t1, anterior_en: INICIO }]);
    const aterrizo = await fila("VB212"), deSala = await fila("AM130");
    assert.deepEqual([aterrizo.estatus, aterrizo.visto_en, aterrizo.cambio_en, aterrizo.estatus_desde], ["ATERRIZO", INICIO, t1, t1]);
    // El cambio de sala no mueve la lectura desde la que tiene su estatus.
    assert.deepEqual([deSala.sala, deSala.estatus, deSala.cambio_en, deSala.estatus_desde], ["61", "A TIEMPO", t1, INICIO]);
    assert.deepEqual({ ...(await db().prepare("SELECT entraron, cambios, salieron FROM vuelos_aicm_lecturas WHERE leido_en = ?").bind(t1).first()) }, { entraron: 1, cambios: 3, salieron: 0 });
    // En la siguiente lectura ya no hay nada nuevo, y no se vuelve a contar.
    mundo.poner(T0 + 10 * MIN);
    assert.deepEqual([(await leer()).nuevos, await cuenta("vuelos_aicm_cambios")], [0, 74]);
  });

  test("un vuelo que deja de venir se da por salido a la segunda lectura seguida, con la hora de la primera", async () => {
    mundo = await montar(INICIO); const aicm = fuente(mundo, tablero());
    await leer();
    aicm.salidas.shift();                                        // AM100, el más viejo, sale del tablero
    mundo.poner(T0 + 5 * MIN);
    const dos = await leer(), t1 = iso(T0 + 5 * MIN);
    assert.deepEqual([dos.items, dos.nuevos], [69, 0]);
    let v = await fila("AM100");
    assert.deepEqual([v.en_tablero, v.ausente_desde, v.fuera_desde], [1, t1, null]);
    // Mientras no se confirma, la última lectura ya no lo trae: `ahora` no lo muestra.
    assert.equal((await mundo.api("/api/v1/vuelos/aicm?vuelo=AM100")).salidas.length, 0);
    mundo.poner(T0 + 10 * MIN);
    const tres = await leer();
    assert.deepEqual([tres.nuevos, tres.detalle], [1, "44 salidas y 25 llegadas en 5 páginas; 0 entraron, 0 cambios y 1 salieron"]);
    v = await fila("AM100");
    assert.deepEqual([v.en_tablero, v.ausente_desde, v.fuera_desde, v.estatus], [0, null, t1, "CERRADO"]);
    mundo.poner(T0 + 15 * MIN);
    assert.equal((await leer()).nuevos, 0);
  });

  test("un vuelo que no se vio en una lectura y vuelve en la siguiente no salió: el tablero se movió mientras se leía", async () => {
    mundo = await montar(INICIO); const aicm = fuente(mundo, tablero());
    await leer();
    const [oculto] = aicm.salidas.splice(20, 1);                 // AM120 no aparece en esta lectura
    mundo.poner(T0 + 5 * MIN); await leer();
    assert.equal((await fila("AM120")).ausente_desde, iso(T0 + 5 * MIN));
    aicm.salidas.splice(20, 0, oculto);
    mundo.poner(T0 + 10 * MIN);
    const tres = await leer(), v = await fila("AM120");
    assert.deepEqual([tres.nuevos, v.en_tablero, v.ausente_desde, v.fuera_desde, v.visto_en], [0, 1, null, null, INICIO]);
    assert.equal((await cambiosDe("AM120")).length, 1);
  });

  test("un vuelo que salió del tablero y vuelve a aparecer: conserva cuándo se vio por primera vez y su vuelta queda anotada", async () => {
    mundo = await montar(INICIO); const aicm = fuente(mundo, tablero());
    await leer();
    const [demorado] = aicm.salidas.splice(0, 1);
    for (const m of [5, 10]) { mundo.poner(T0 + m * MIN); await leer(); }
    assert.equal((await fila("AM100")).en_tablero, 0);
    aicm.salidas.unshift({ ...demorado, estatus: "DEMORADO", sala: "70" });
    mundo.poner(T0 + 15 * MIN);
    const r = await leer(), v = await fila("AM100"), t3 = iso(T0 + 15 * MIN);
    assert.equal(r.detalle, "45 salidas y 25 llegadas en 5 páginas; 1 entraron, 0 cambios y 0 salieron");
    assert.deepEqual([v.en_tablero, v.fuera_desde, v.visto_en, v.estatus, v.sala, v.estatus_desde, v.cambio_en], [1, null, INICIO, "DEMORADO", "70", t3, t3]);
    assert.deepEqual((await cambiosDe("AM100")).at(-1), { campo: "estatus", antes: null, despues: "DEMORADO", visto_en: t3, anterior_en: iso(T0 + 10 * MIN) });
    assert.equal(await cuenta("vuelos_aicm"), 70);
  });

  test("una lectura es el tablero completo o no es: si una página falla, no se guarda nada y la siguiente dice desde cuándo no se leía", async () => {
    mundo = await montar(INICIO); const aicm = fuente(mundo, tablero());
    await leer();
    aicm.llegadas[12].estatus = "ATERRIZO";
    // A las 9:05 falla la segunda página de salidas; a las 9:10 el sitio está en mantenimiento; a las 9:15 entrega una página sin tabla.
    mundo.poner(T0 + 5 * MIN); aicm.falla = (url) => (url === urlDe("salida", 2) ? 503 : null);
    await assert.rejects(leer(), /el AICM respondió 503 al pedir las salidas, página 2/);
    mundo.poner(T0 + 10 * MIN); aicm.falla = () => "<html><body><p>Estamos en mantenimiento, vuelva más tarde.</p></body></html>";
    await assert.rejects(leer(), /dice estar en mantenimiento/);
    mundo.poner(T0 + 15 * MIN); aicm.falla = () => "<html><body>Error establishing a database connection</body></html>";
    await assert.rejects(leer(), /no trae el tablero/);
    assert.deepEqual([await cuenta("vuelos_aicm_lecturas"), await cuenta("vuelos_aicm_cambios"), (await fila("VB212")).estatus], [1, 70, "A TIEMPO"]);
    // A las 9:20 vuelve: el aterrizaje se ve ahora, y queda dicho que la lectura anterior fue la de las 9:00.
    mundo.poner(T0 + 20 * MIN); aicm.falla = null;
    assert.equal((await leer()).nuevos, 1);
    assert.deepEqual((await cambiosDe("VB212")).at(-1), { campo: "estatus", antes: "A TIEMPO", despues: "ATERRIZO", visto_en: iso(T0 + 20 * MIN), anterior_en: INICIO });
  });

  test("un sentido vacío cuando había vuelos por delante es una falla del tablero; de madrugada, vacío de verdad, no", async () => {
    mundo = await montar(INICIO); const aicm = fuente(mundo, tablero());
    await leer();
    const salidas = aicm.salidas; aicm.salidas = [];
    mundo.poner(T0 + 5 * MIN);
    await assert.rejects(leer(), /entregó el tablero de salidas vacío y había 18 vuelos todavía por delante/);
    assert.equal(await cuenta("vuelos_aicm", "ausente_desde IS NOT NULL"), 0);
    // Tres horas después ya no queda ninguno por delante: un tablero vacío es un tablero vacío.
    aicm.salidas = []; aicm.llegadas = [];
    mundo.poner(T0 + 3 * HORA);
    const r = await leer();
    assert.deepEqual([r.items, r.detalle], [0, "0 salidas y 0 llegadas en 2 páginas; 0 entraron, 0 cambios y 0 salieron"]);
    assert.equal(await cuenta("vuelos_aicm", "ausente_desde IS NOT NULL"), 70);
    aicm.salidas = salidas;
  });

  test("si el tablero crece mientras se lee, se pide la página nueva; con ocho páginas nunca hay más de dos pedidos abiertos", async () => {
    mundo = await montar(INICIO); const aicm = fuente(mundo, tablero(60, 25));   // tres páginas de salidas, justas
    aicm.alPedir = (url) => { if (url === urlDe("salida", 3) && aicm.salidas.length === 60) for (let i = 60; i < 65; i++) aicm.salidas.push(salida(i, 105 + i)); };
    const uno = await leer();
    assert.deepEqual([uno.items, paginas(aicm), aicm.aLaVez], [90, ["a1", "a2", "d1", "d2", "d3", "d4"], 2]);
    aicm.salidas = Array.from({ length: 100 }, (_, i) => salida(i, -75 + i)); aicm.llegadas = Array.from({ length: 60 }, (_, i) => llegada(i, -60 + 2 * i));
    aicm.pedidos.length = 0; aicm.aLaVez = 0; aicm.alPedir = null;
    mundo.poner(T0 + 5 * MIN);
    const dos = await leer();
    assert.deepEqual([dos.items, aicm.pedidos.length, aicm.aLaVez], [160, 8, 2]);
    // Un tablero que dice tener más páginas de las que se midieron no se lee a medias: falla y lo dice.
    aicm.paginas = () => 9; mundo.poner(T0 + 10 * MIN);
    await assert.rejects(leer(), /dice tener 9 páginas de (salidas|llegadas); se leen 8 como mucho/);
  });

  test("una lectura tarda: lo que vio lleva la hora en que terminó, y cada cambio queda entre el inicio de la anterior y ese fin", async () => {
    mundo = await montar(INICIO); const aicm = fuente(mundo, { ...tablero(), tarda: 4_000 });   // cinco páginas: 20 segundos
    await leer();
    const fin0 = iso(T0 + 20_000);
    assert.deepEqual({ ...(await db().prepare("SELECT leido_en, empezo_en FROM vuelos_aicm_lecturas").first()) }, { leido_en: fin0, empezo_en: INICIO });
    assert.deepEqual([(await fila("AM100")).visto_en, (await cambiosDe("AM100"))[0].visto_en], [fin0, fin0]);
    // La llegada de las 9:00 aterriza. La lectura de las 9:05 termina a las 9:05:20: el cambio ocurrió entre las 9:00:00, cuando
    // empezó la anterior, y las 9:05:20. No entre las 9:00:20 y las 9:05:20: su página pudo leerse antes de las 9:00:20.
    aicm.llegadas[12].estatus = "ATERRIZO"; mundo.poner(T0 + 5 * MIN);
    await leer();
    assert.deepEqual((await cambiosDe("VB212")).at(-1), { campo: "estatus", antes: "A TIEMPO", despues: "ATERRIZO", visto_en: iso(T0 + 5 * MIN + 20_000), anterior_en: INICIO });
    const ahora = await mundo.api("/api/v1/vuelos/aicm?vuelo=VB212");
    assert.deepEqual([ahora.lectura.empezo_en, ahora.lectura.leido_en, ahora.llegadas[0].estatus_desde], [iso(T0 + 5 * MIN), iso(T0 + 5 * MIN + 20_000), iso(T0 + 5 * MIN + 20_000)]);
  });

  test("al cruzar la medianoche de la Ciudad de México cada vuelo queda en su día", async () => {
    mundo = await montar("2026-12-09T05:50:00.000Z");   // las 23:50 del 8 de diciembre
    fuente(mundo, { salidas: [salida(0, 0, { hora: "23:30" }), salida(1, 0, { hora: "00:20" })], llegadas: [llegada(0, 0, { hora: "23:55" })] });
    await leer();
    assert.deepEqual((await db().prepare("SELECT vuelo, programado FROM vuelos_aicm ORDER BY programado").all()).results.map((x) => [x.vuelo, x.programado]), [["AM100", "2026-12-09T05:30:00.000Z"], ["VB200", "2026-12-09T05:55:00.000Z"], ["AM101", "2026-12-09T06:20:00.000Z"]]);
    // Veinte minutos después, ya del día 9, los mismos vuelos siguen siendo los mismos.
    mundo.poner(Date.parse("2026-12-09T06:10:00.000Z"));
    assert.deepEqual([(await leer()).nuevos, await cuenta("vuelos_aicm")], [0, 3]);
  });

  test("el tablero de ahora: lo que traía la última lectura, con su antigüedad, y los filtros", async () => {
    mundo = await montar(INICIO); const aicm = fuente(mundo, tablero());
    assert.deepEqual([(await mundo.api("/api/v1/vuelos/aicm")).lectura, (await mundo.api("/api/v1/vuelos/aicm")).salidas], [null, []]);
    aicm.salidas[40] = salida(40, 45, { ciudad: "LEON / BAJIO", aerolinea: "VOI", vuelo: "Y4777", estatus: "DEMORADO" });
    await leer(); mundo.poner(T0 + 90_000);
    const ahora = await mundo.api("/api/v1/vuelos/aicm");
    assert.deepEqual([ahora.lectura, ahora.totales.salidas, ahora.totales.llegadas, ahora.salidas.length, ahora.llegadas.length, ahora.refresco_ms, ahora.dpm.dato], [{ leido_en: INICIO, empezo_en: INICIO, hace_s: 90, paginas: 5 }, 45, 25, 45, 25, 300_000, "vuelos-aicm"]);
    assert.deepEqual(ahora.totales.por_estatus, [{ sentido: "salida", estatus: "CERRADO", vuelos: 25 }, { sentido: "salida", estatus: "A TIEMPO", vuelos: 19 }, { sentido: "salida", estatus: "DEMORADO", vuelos: 1 }, { sentido: "llegada", estatus: "A TIEMPO", vuelos: 13 }, { sentido: "llegada", estatus: "ATERRIZO", vuelos: 12 }]);
    assert.deepEqual(ahora.salidas[0], { vuelo: "AM100", aerolinea: "AMX", programado: iso(T0 - 75 * MIN), hora_local: "07:45", ciudad: "CANCUN", terminal: "T2", sala: "50", estatus: "CERRADO", estatus_desde: INICIO, visto_en: INICIO });
    assert.match(ahora.procedencia.aviso, /no publica la hora real/);
    const con = async (q) => { const r = await mundo.api(`/api/v1/vuelos/aicm?${q}`); return [r.salidas.map((v) => v.vuelo), r.llegadas.length, r.totales.salidas]; };
    assert.deepEqual(await con("vuelo=y4%20777"), [["Y4777"], 0, 45]);
    assert.deepEqual(await con("ciudad=le%C3%B3n"), [["Y4777"], 0, 45]);
    assert.deepEqual(await con("estatus=demorado"), [["Y4777"], 0, 45]);
    assert.deepEqual(await con("aerolinea=voi&sentido=salida"), [["Y4777"], 0, 45]);
    assert.deepEqual((await con("sentido=llegada")).slice(0, 2), [[], 25]);
  });

  test("un vuelo: cada aparición con sus cambios, de la más reciente a la más antigua", async () => {
    mundo = await montar(INICIO); const aicm = fuente(mundo, tablero());
    await leer();
    aicm.llegadas[12].estatus = "DEMORADO"; mundo.poner(T0 + 5 * MIN); await leer();
    aicm.llegadas[12].sala = "E1"; aicm.llegadas[12].estatus = "ATERRIZO"; mundo.poner(T0 + 25 * MIN); await leer();
    // El mismo número, al día siguiente.
    aicm.llegadas = [llegada(12, 24 * 60 + 5)]; aicm.salidas = [];
    mundo.poner(T0 + 23.5 * HORA); await leer();
    const r = await mundo.api("/api/v1/vuelos/aicm/vuelo/vb-212");
    assert.deepEqual([r.vuelo, r.dias, r.apariciones.map((a) => [a.dia, a.sentido, a.hora_local, a.estatus, a.sala, a.en_tablero, a.cambios.length])], ["VB212", 7, [["2026-12-09", "llegada", "09:05", "A TIEMPO", "A", true, 1], ["2026-12-08", "llegada", "09:00", "ATERRIZO", "E1", true, 4]]]);
    assert.deepEqual(r.apariciones[1].cambios, [
      { campo: "estatus", antes: null, despues: "A TIEMPO", visto_en: INICIO, anterior_en: null },
      { campo: "estatus", antes: "A TIEMPO", despues: "DEMORADO", visto_en: iso(T0 + 5 * MIN), anterior_en: INICIO },
      { campo: "estatus", antes: "DEMORADO", despues: "ATERRIZO", visto_en: iso(T0 + 25 * MIN), anterior_en: iso(T0 + 5 * MIN) },
      { campo: "sala", antes: "A", despues: "E1", visto_en: iso(T0 + 25 * MIN), anterior_en: iso(T0 + 5 * MIN) },
    ]);
    assert.deepEqual((await mundo.api("/api/v1/vuelos/aicm/vuelo/XX999")).apariciones, []);
    assert.equal((await mundo.interno("https://api.prueba/api/v1/vuelos/aicm/vuelo/no%20es%20un%20vuelo!")).status, 422);
  });

  test("el día: vuelos, demorados y cuántos minutos después de su hora cerraron o aterrizaron, sin contar lo que se vio tras un hueco", async () => {
    mundo = await montar(INICIO); const aicm = fuente(mundo, tablero());
    await leer();                                                 // 9:00
    // 9:05: aterriza la llegada de las 9:00 y cierra la salida de las 9:00. La llegada de las 9:05 se demora.
    aicm.llegadas[12].estatus = "ATERRIZO"; aicm.salidas[25].estatus = "CERRADO"; aicm.llegadas[13].estatus = "DEMORADO";
    mundo.poner(T0 + 5 * MIN); await leer();
    // 9:10: cierra la salida de las 9:03. 9:15 a 9:35 no se lee. 9:40: la demorada aterrizó en el hueco y cerró la salida de las 9:06.
    aicm.salidas[26].estatus = "CERRADO"; mundo.poner(T0 + 10 * MIN); await leer();
    aicm.llegadas[13].estatus = "ATERRIZO"; aicm.salidas[27].estatus = "CERRADO"; mundo.poner(T0 + 40 * MIN); await leer();
    mundo.poner(T0 + 41 * MIN);
    const d = await mundo.api("/api/v1/vuelos/aicm/dia");
    assert.deepEqual([d.dia, d.en_curso, d.lecturas], ["2026-12-08", true, { correctas: 4, primera: INICIO, ultima: iso(T0 + 40 * MIN), hueco_max_min: 540 }]);
    // Salidas: la de las 9:00 se vio cerrada a las 9:05 (5 min) y la de las 9:03 a las 9:10 (7 min); la de las 9:06, tras el hueco, no entra.
    assert.deepEqual(d.salidas, { vuelos: 45, demorados: 0, por_estatus: [{ estatus: "CERRADO", vuelos: 28 }, { estatus: "A TIEMPO", vuelos: 17 }], marca: { estatus: "CERRADO", vuelos: 2, sin_precision: 1, minutos: { mediana: 6, p90: 7, minimo: 5, maximo: 7 } } });
    // Llegadas: una marca precisa (5 min) y la demorada, que aterrizó durante el hueco: cuenta como demorada, no en los minutos.
    assert.deepEqual(d.llegadas, { vuelos: 25, demorados: 1, por_estatus: [{ estatus: "ATERRIZO", vuelos: 14 }, { estatus: "A TIEMPO", vuelos: 11 }], marca: { estatus: "ATERRIZO", vuelos: 1, sin_precision: 1, minutos: { mediana: 5, p90: 5, minimo: 5, maximo: 5 } } });
    assert.deepEqual(d.por_hora.filter((h) => h.salidas + h.llegadas > 0), [{ hora: 7, salidas: 5, llegadas: 0, demorados: 0 }, { hora: 8, salidas: 20, llegadas: 12, demorados: 0 }, { hora: 9, salidas: 20, llegadas: 12, demorados: 1 }, { hora: 10, salidas: 0, llegadas: 1, demorados: 0 }]);
    assert.deepEqual(d.por_aerolinea, [{ aerolinea: "AMX", salidas: 45, llegadas: 0, demorados: 0 }, { aerolinea: "VIV", salidas: 0, llegadas: 25, demorados: 1 }]);
    // Otro día: sin vuelos ni lecturas. Y un día que no es un día.
    const ayer = await mundo.api("/api/v1/vuelos/aicm/dia?dia=2026-12-07");
    assert.deepEqual([ayer.en_curso, ayer.lecturas, ayer.salidas.vuelos, ayer.salidas.marca.minutos.mediana], [false, { correctas: 0, primera: null, ultima: null, hueco_max_min: null }, 0, null]);
    for (const no of ["2026-13-01", "2026-02-30", "8-dic"]) assert.equal((await mundo.interno(`https://api.prueba/api/v1/vuelos/aicm/dia?dia=${no}`)).status, 422, no);
  });

  test("con el pulso de producción: lee cada 5 minutos, una página caída es un intento fallido y no un refresco, y queda fuera de clase", async () => {
    mundo = await montar(INICIO); const aicm = fuente(mundo, { ...tablero(), tarda: 3_500 });   // cinco páginas: unos 18 segundos
    const ciclos = await mundo.correr(75, [VUELOS_AICM], (minuto) => {
      const hora = minuto.toISOString().slice(11, 16);
      aicm.falla = hora === "15:09" ? (url) => (url === urlDe("llegada", 2) ? 502 : null) : hora === "15:10" ? null : aicm.falla;
      if (hora === "15:12") aicm.llegadas[12].estatus = "ATERRIZO";
    });
    assert.deepEqual([ciclos.filter((c) => c.intentos).length, ciclos.filter((c) => c.refrescos).length, ciclos.flatMap((c) => c.fallas)], [15, 14, ["el AICM respondió 502 al pedir las llegadas, página 2"]]);
    const reportes = mundo.pedidos.filter((p) => p.metodo === "POST" && p.ruta === "/dpm/v1/resumenes" && p.estado === 200).map((p) => p.cuerpo.resumenes[0]);
    // Catorce minutos con un refresco cada uno; el de las 15:10 no está. Solo el de las 15:15 trae una observación nueva, y ninguno
    // reporta latencia de la fuente: el tablero no da con qué medirla.
    assert.deepEqual([reportes.length, reportes.every((r) => r.refrescos === 1 && r.eventos === undefined), reportes.some((r) => r.minuto.slice(11, 16) === "15:10"), reportes.filter((r) => r.observaciones).map((r) => [r.minuto.slice(11, 16), r.observaciones])], [14, true, false, [["15:15", 1]]]);
    const dato = await mundo.leer("/datos/datos-mexico/vuelos-aicm");
    assert.deepEqual([dato.clase, dato.fuente_tipo, dato.modo], ["fuera-de-clase", "evento", "custodiado"]);
    assert.equal((await mundo.api("/api/v1/fuentes/vuelos-aicm/comprobacion")).refrescos_ultima_hora, 12);
    // El aterrizaje de las 15:12 se vio en la lectura de las 15:15, y la anterior correcta fue la de las 15:05.
    const visto = (await cambiosDe("VB212")).at(-1);
    assert.deepEqual([visto.despues, visto.visto_en.slice(11, 16), visto.anterior_en.slice(11, 16)], ["ATERRIZO", "15:15", "15:05"]);
    // El conector para asistentes ya lo encuentra: la ruta sale del documento de la API.
    const rutas = Object.keys((await mundo.api("/openapi.json")).paths).filter((r) => r.startsWith("/api/v1/vuelos"));
    assert.deepEqual(rutas.sort(), ["/api/v1/vuelos/aicm", "/api/v1/vuelos/aicm/dia", "/api/v1/vuelos/aicm/vuelo/{vuelo}", "/api/v1/vuelos/comprobacion/entrega", "/api/v1/vuelos/entrega", "/api/v1/vuelos/entrega/minutos", "/api/v1/vuelos/mexico"]);
  });
});

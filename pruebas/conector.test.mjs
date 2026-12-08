// El conector para asistentes de inteligencia artificial (`POST /mcp`, Model Context Protocol; src/mcp/).
// La puerta se prueba contra el Worker completo en memoria (pruebas/pulso.mjs); las herramientas que leen bases que las
// pruebas no tienen (el directorio del INEGI), contra una API de mentira con la misma forma que la real. Nada sale a la red.
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { API, montar } from "./pulso.mjs";
import { E, META_CAPACIDADES, META_CLIENTE, META_SERVIDOR, META_VERSION, VERSIONES, VERSION_ACTUAL, origenValido, saludo } from "../src/mcp/protocolo.ts";
import { HERRAMIENTAS, MAX_ACTIVIDADES, MAX_EN_EL_PAIS, TOPE_DEL_CUADRO, TOPE_TEXTO, ErrorDeUso, argumentosDe, distanciaM, lugarDe, olvidar, radiosDe, raicesDe, recortar, rutaPedida } from "../src/mcp/herramientas.ts";
import { buscar, indiceDe, motivoCerrada, palabrasDe } from "../src/mcp/catalogo.ts";
import { identificadorDe, nombreDeIdentificador, valorDeCabecera } from "../src/mcp/servidor.ts";
import { CLIENTE_DE_VERIFICACION, SIN_NOMBRE, clienteDe } from "../src/uso/conector.ts";
import { CATEGORIA_ASISTENTE } from "../src/uso/asistentes.ts";
import { leerEcobici } from "../src/ecobici/fuente.ts";

const worker = (await import("../src/index.ts")).default;
const INICIO = "2026-12-08T12:00:00.000Z";
const T0 = Date.parse(INICIO);
const MCP = `${API}/mcp`;
const herramienta = (nombre) => HERRAMIENTAS.find((h) => h.name === nombre);

let mundo;
afterEach(() => { mundo?.desmontar(); mundo = undefined; olvidar(); });

/** Un pedido al conector como lo ve el Worker. Espera a lo que el Worker deja para después de responder (la cuenta). */
async function pedir(cuerpo, { cabeceras = {}, metodo = "POST", cf, crudo } = {}) {
  const pedido = new Request(MCP, { method: metodo, headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...cabeceras }, ...(metodo === "POST" ? { body: crudo ?? JSON.stringify(cuerpo) } : {}) });
  if (cf) Object.defineProperty(pedido, "cf", { value: cf });
  const tareas = [];
  const r = await worker.fetch(pedido, mundo.env, { waitUntil: (p) => tareas.push(p), passThroughOnException() {} });
  await Promise.all(tareas);
  const texto = await r.text();
  return { estado: r.status, cabeceras: r.headers, cuerpo: texto ? JSON.parse(texto) : null };
}

let serie = 0;
const META = { [META_VERSION]: VERSION_ACTUAL, [META_CAPACIDADES]: {}, [META_CLIENTE]: { name: "AsistenteDePrueba", version: "1.0" } };
/** Un pedido de la revisión vigente: su versión y sus capacidades en `_meta`, y las cabeceras que repiten el cuerpo. */
const vigente = (metodo, params = {}, { meta = META, cabeceras = {}, ...resto } = {}) => pedir(
  { jsonrpc: "2.0", id: ++serie, method: metodo, params: { ...params, _meta: meta } },
  { cabeceras: { "mcp-protocol-version": VERSION_ACTUAL, "mcp-method": metodo, ...(metodo === "tools/call" && params.name ? { "mcp-name": params.name } : {}), ...cabeceras }, ...resto });
/** Un pedido de una revisión anterior, ya pasado el saludo: sin `_meta` y con la versión acordada en la cabecera. */
const anterior = (metodo, params, version = "2025-06-18", extra = {}) => pedir({ jsonrpc: "2.0", id: ++serie, method: metodo, ...(params ? { params } : {}) }, { cabeceras: version ? { "mcp-protocol-version": version, ...extra } : extra });
/** Llama a una herramienta por la puerta y devuelve lo que entregó. */
async function usar(nombre, args = {}, opciones = {}) {
  const r = await vigente("tools/call", { name: nombre, arguments: args }, opciones);
  assert.equal(r.estado, 200, JSON.stringify(r.cuerpo));
  assert.ok(r.cuerpo.result, JSON.stringify(r.cuerpo));
  return { datos: JSON.parse(r.cuerpo.result.content[0].text), error: r.cuerpo.result.isError, resultado: r.cuerpo.result };
}
const filas = async (sql, ...p) => (await mundo.env.DB_PLATAFORMA.prepare(sql).bind(...p).all()).results;

// ---- la puerta ----------------------------------------------------------------------------------------------------------

describe("la puerta: un mensaje por pedido, solo por POST", () => {
  test("GET y DELETE no existen en la revisión vigente: 405, y dice qué es esto", async () => {
    mundo = await montar(INICIO);
    for (const metodo of ["GET", "DELETE"]) {
      const r = await pedir(null, { metodo });
      assert.equal(r.estado, 405);
      assert.equal(r.cabeceras.get("allow"), "POST, OPTIONS");
      assert.match(r.cuerpo.detail, /conector del Observatorio Datos México/);
    }
  });
  test("una página de otro sitio puede usarlo desde el navegador: el permiso previo deja pasar POST y las cabeceras del protocolo", async () => {
    mundo = await montar(INICIO);
    const previo = (ruta, metodo) => worker.fetch(new Request(`${API}${ruta}`, { method: "OPTIONS", headers: { origin: "https://ejemplo.org", "access-control-request-method": metodo, "access-control-request-headers": "content-type,mcp-protocol-version,mcp-method,mcp-name" } }), mundo.env, { waitUntil() {} });
    const r = await previo("/mcp", "POST");
    assert.equal(r.status, 204);
    assert.equal(r.headers.get("access-control-allow-origin"), "*");
    assert.match(r.headers.get("access-control-allow-methods"), /POST/);
    assert.match(r.headers.get("access-control-allow-headers"), /mcp-protocol-version/);
    // El resto de la API sigue como estaba: solo lectura.
    assert.equal((await previo("/api/v1/fuentes", "GET")).headers.get("access-control-allow-methods"), "GET,OPTIONS");
  });
  test("un origen que no es una dirección se rechaza con 403; sin origen (un servidor) o con uno válido, pasa", async () => {
    mundo = await montar(INICIO);
    assert.deepEqual([origenValido("https://claude.ai"), origenValido("http://localhost:6274"), origenValido("null"), origenValido("file://"), origenValido("https://a.b/c"), origenValido("javascript:alert(1)")], [true, true, false, false, false, false]);
    const malo = await vigente("server/discover", {}, { cabeceras: { origin: "null" } });
    assert.equal(malo.estado, 403);
    assert.equal(malo.cuerpo.error.code, E.PEDIDO_INVALIDO);
    assert.equal("id" in malo.cuerpo, false);
    const bueno = await vigente("server/discover", {}, { cabeceras: { origin: "https://claude.ai" } });
    assert.equal(bueno.estado, 200);
    assert.equal(bueno.cabeceras.get("access-control-allow-origin"), "*");   // una sola vez: repetida, el navegador la rechaza
  });
  test("lo que no es un pedido JSON-RPC se rechaza con 400 y su código: no es JSON, un lote, sin método, `id` nulo, `params` que no es objeto", async () => {
    mundo = await montar(INICIO);
    const casos = [
      [{ crudo: "{esto no" }, E.NO_ES_JSON],
      [{ crudo: JSON.stringify([{ jsonrpc: "2.0", id: 1, method: "tools/list" }]) }, E.PEDIDO_INVALIDO],
      [{ crudo: JSON.stringify({ jsonrpc: "2.0", id: 1, result: {} }) }, E.PEDIDO_INVALIDO],
      [{ crudo: JSON.stringify({ jsonrpc: "1.0", id: 1, method: "tools/list" }) }, E.PEDIDO_INVALIDO],
      [{ crudo: JSON.stringify({ jsonrpc: "2.0", id: null, method: "tools/list" }) }, E.PEDIDO_INVALIDO],
      [{ crudo: JSON.stringify({ jsonrpc: "2.0", id: 1.5, method: "tools/list" }) }, E.PEDIDO_INVALIDO],
      [{ crudo: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: [1] }) }, E.PARAMETROS_INVALIDOS],
    ];
    for (const [opciones, codigo] of casos) {
      const r = await pedir(null, opciones);
      assert.deepEqual([r.estado, r.cuerpo.error.code], [400, codigo], opciones.crudo);
    }
    const grande = await pedir(null, { crudo: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: { relleno: "x".repeat(100_001) } }) });
    assert.equal(grande.estado, 413);
  });
  test("una notificación se acepta con 202 y sin cuerpo", async () => {
    mundo = await montar(INICIO);
    const r = await pedir({ jsonrpc: "2.0", method: "notifications/initialized" });
    assert.deepEqual([r.estado, r.cuerpo], [202, null]);
  });
});

describe("la revisión vigente (2026-07-28): cada pedido se valida solo", () => {
  test("server/discover dice las versiones, las capacidades y quién es el servidor, y cuánto se puede guardar", async () => {
    mundo = await montar(INICIO);
    const r = await vigente("server/discover");
    assert.equal(r.estado, 200);
    assert.match(r.cabeceras.get("content-type"), /^application\/json/);
    const { result } = r.cuerpo;
    assert.deepEqual([result.resultType, result.supportedVersions, result.capabilities, result.ttlMs, result.cacheScope], ["complete", [...VERSIONES], { tools: { listChanged: false } }, 3_600_000, "public"]);
    assert.equal(result.supportedVersions[0], "2026-07-28");
    assert.deepEqual([result._meta[META_SERVIDOR].name, result._meta[META_SERVIDOR].websiteUrl], ["datos-mexico", "https://datosmexico.org"]);
    assert.match(result.instructions, /di la fuente y la fecha/);
  });
  test("tools/list entrega las cuatro herramientas, siempre en el mismo orden, cada una de solo lectura y con su esquema", async () => {
    mundo = await montar(INICIO);
    const uno = (await vigente("tools/list")).cuerpo.result, dos = (await vigente("tools/list")).cuerpo.result;
    assert.deepEqual(uno.tools.map((t) => t.name), ["buscar_datos", "consultar", "lugares_cerca", "bicicletas_cerca"]);
    assert.deepEqual(uno.tools, dos.tools);
    assert.deepEqual([uno.resultType, uno.ttlMs, uno.cacheScope], ["complete", 3_600_000, "public"]);
    for (const t of uno.tools) {
      assert.match(t.name, /^[A-Za-z0-9_.-]{1,128}$/);
      assert.deepEqual([t.inputSchema.type, t.inputSchema.additionalProperties, t.annotations.readOnlyHint], ["object", false, true]);
      assert.ok(t.description.length > 80 && t.title);
      assert.deepEqual(Object.keys(t).sort(), ["annotations", "description", "inputSchema", "name", "title"]);   // lo del servidor (cupo, ejecutar) no sale
      for (const requerido of t.inputSchema.required ?? []) assert.ok(requerido in t.inputSchema.properties);
    }
  });
  test("le falta la versión, o las capacidades: pedido mal formado, 400 y -32602", async () => {
    mundo = await montar(INICIO);
    const sinVersion = await vigente("tools/list", {}, { meta: { [META_CAPACIDADES]: {} } });
    assert.deepEqual([sinVersion.estado, sinVersion.cuerpo.error.code], [400, E.PARAMETROS_INVALIDOS]);
    const sinCapacidades = await vigente("tools/list", {}, { meta: { [META_VERSION]: VERSION_ACTUAL } });
    assert.deepEqual([sinCapacidades.estado, sinCapacidades.cuerpo.error.code], [400, E.PARAMETROS_INVALIDOS]);
    assert.match(sinCapacidades.cuerpo.error.message, /clientCapabilities/);
  });
  test("una versión que no se habla: 400 y -32022, con las que sí", async () => {
    mundo = await montar(INICIO);
    const r = await vigente("tools/list", {}, { meta: { ...META, [META_VERSION]: "2027-01-01" }, cabeceras: { "mcp-protocol-version": "2027-01-01" } });
    assert.equal(r.estado, 400);
    assert.deepEqual(r.cuerpo.error, { code: -32022, message: "Unsupported protocol version", data: { supported: ["2026-07-28", "2025-11-25", "2025-06-18", "2025-03-26"], requested: "2027-01-01" } });
    // Solo la cabecera, sin `_meta`: también se le dice cuáles sí.
    const soloCabecera = await anterior("tools/list", undefined, "2024-11-05");
    assert.deepEqual([soloCabecera.estado, soloCabecera.cuerpo.error.code, soloCabecera.cuerpo.error.data.requested], [400, -32022, "2024-11-05"]);
  });
  test("las cabeceras deben decir lo mismo que el cuerpo: si faltan o difieren, 400 y -32020", async () => {
    mundo = await montar(INICIO);
    const cuerpo = (metodo, params = {}) => ({ jsonrpc: "2.0", id: 7, method: metodo, params: { ...params, _meta: META } });
    const casos = [
      ["sin MCP-Protocol-Version", cuerpo("tools/list"), { "mcp-method": "tools/list" }],
      ["versión distinta", cuerpo("tools/list"), { "mcp-protocol-version": "2025-11-25", "mcp-method": "tools/list" }],
      ["sin Mcp-Method", cuerpo("tools/list"), { "mcp-protocol-version": VERSION_ACTUAL }],
      ["método distinto", cuerpo("tools/list"), { "mcp-protocol-version": VERSION_ACTUAL, "mcp-method": "tools/call" }],
      ["sin Mcp-Name", cuerpo("tools/call", { name: "consultar", arguments: {} }), { "mcp-protocol-version": VERSION_ACTUAL, "mcp-method": "tools/call" }],
      ["nombre distinto", cuerpo("tools/call", { name: "consultar", arguments: {} }), { "mcp-protocol-version": VERSION_ACTUAL, "mcp-method": "tools/call", "mcp-name": "buscar_datos" }],
    ];
    for (const [caso, c, cabeceras] of casos) {
      const r = await pedir(c, { cabeceras });
      assert.deepEqual([r.estado, r.cuerpo.error.code, r.cuerpo.id], [400, E.CABECERA_DISTINTA, 7], caso);
      assert.match(r.cuerpo.error.message, /^Header mismatch/, caso);
    }
    assert.deepEqual(await filas("SELECT * FROM uso_conector"), []);   // un pedido rechazado no es una llamada
  });
  test("Mcp-Name puede venir en Base64, como manda la especificación para lo que no es ASCII", async () => {
    mundo = await montar(INICIO);
    assert.equal(valorDeCabecera("=?base64?SGVsbG8sIOS4lueVjA==?="), "Hello, 世界");
    assert.equal(valorDeCabecera("consultar"), "consultar");
    const r = await vigente("tools/call", { name: "buscar_datos", arguments: {} }, { cabeceras: { "mcp-name": `=?base64?${btoa("buscar_datos")}?=` } });
    assert.equal(r.estado, 200);
    assert.equal(r.cuerpo.result.isError, false);
  });
  test("un método que no existe: 404 y -32601. `ping` ya no existe en esta revisión", async () => {
    mundo = await montar(INICIO);
    for (const metodo of ["resources/list", "ping", "initialized"]) {
      const r = await vigente(metodo);
      assert.deepEqual([r.estado, r.cuerpo.error.code], [404, E.METODO_DESCONOCIDO], metodo);
    }
  });
  test("una herramienta que no existe o unos argumentos que no son un objeto: error del protocolo, -32602, y no se cuenta", async () => {
    mundo = await montar(INICIO);
    const r = await vigente("tools/call", { name: "borrar_todo", arguments: {} });
    assert.deepEqual([r.cuerpo.error.code, r.cuerpo.error.message], [E.PARAMETROS_INVALIDOS, "Unknown tool: borrar_todo"]);
    const mal = await vigente("tools/call", { name: "consultar", arguments: "ruta=/api/v1" });
    assert.deepEqual([mal.estado, mal.cuerpo.error.code], [400, E.PARAMETROS_INVALIDOS]);
    assert.deepEqual(await filas("SELECT * FROM uso_conector"), []);
  });
});

describe("las revisiones anteriores: abren con `initialize`", () => {
  test("el saludo contesta con la versión pedida si se habla; si no, con la más reciente de las de saludo", async () => {
    mundo = await montar(INICIO);
    const saludar = (version) => pedir({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: version, capabilities: {}, clientInfo: { name: "ClienteViejo", version: "0.1" } } });
    for (const [pedida, acordada] of [["2025-11-25", "2025-11-25"], ["2025-06-18", "2025-06-18"], ["2025-03-26", "2025-03-26"], ["2024-11-05", "2025-11-25"], [undefined, "2025-11-25"]]) {
      const r = await saludar(pedida);
      assert.equal(r.estado, 200);
      assert.deepEqual([r.cuerpo.result.protocolVersion, r.cuerpo.result.capabilities, r.cuerpo.result.serverInfo.name], [acordada, { tools: { listChanged: false } }, "datos-mexico"]);
      assert.equal("resultType" in r.cuerpo.result, false);
    }
    assert.equal(saludo("2026-07-28").protocolVersion, "2025-11-25");   // la vigente no se acuerda con saludo: va en cada pedido
  });
  test("no se guarda sesión: el identificador del saludo solo lleva el nombre con que el cliente se presentó, para la cuenta", async () => {
    mundo = await montar(INICIO);
    const saludar = (clientInfo) => pedir({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: {}, ...(clientInfo ? { clientInfo } : {}) } });
    const uno = (await saludar({ name: "Claude Desktop", version: "1.2" })).cabeceras.get("mcp-session-id"), dos = (await saludar({ name: "Claude Desktop", version: "1.2" })).cabeceras.get("mcp-session-id");
    assert.match(uno, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.Claude~Desktop$/);
    assert.match(uno, /^[\x21-\x7e]+$/);        // solo caracteres ASCII visibles, como pide la especificación
    assert.notEqual(uno, dos);
    assert.equal((await saludar(undefined)).cabeceras.get("mcp-session-id"), null);   // quien no dice su nombre no recibe identificador
    assert.deepEqual([nombreDeIdentificador(uno), nombreDeIdentificador(null), nombreDeIdentificador("sin-punto"), identificadorDe("\n")], ["Claude Desktop", undefined, undefined, null]);
    // En sus pedidos siguientes el cliente repite el identificador, y la llamada se cuenta con su nombre. Uno inventado no da acceso a nada.
    await anterior("tools/call", { name: "buscar_datos" }, "2025-11-25", { "mcp-session-id": uno, "user-agent": "node" });
    await anterior("tools/call", { name: "buscar_datos" }, "2025-11-25", { "mcp-session-id": "cualquier-cosa.<script>", "user-agent": "node" });
    await anterior("tools/call", { name: "buscar_datos" }, "2025-11-25", { "user-agent": "node" });
    assert.deepEqual((await filas("SELECT cliente FROM uso_conector ORDER BY id")).map((f) => f.cliente), ["Claude Desktop", "script", "node"]);
  });
  test("después del saludo: la lista, una llamada y `ping`, sin `_meta` ni las cabeceras nuevas; los errores van en una respuesta 200", async () => {
    mundo = await montar(INICIO);
    const lista = await anterior("tools/list");
    assert.equal(lista.estado, 200);
    assert.deepEqual(Object.keys(lista.cuerpo.result), ["tools"]);
    assert.equal(lista.cuerpo.result.tools.length, 4);
    assert.deepEqual((await anterior("ping")).cuerpo.result, {});
    const llamada = await anterior("tools/call", { name: "buscar_datos", arguments: { pregunta: "sismos" } });
    assert.deepEqual([llamada.estado, llamada.cuerpo.result.isError, Object.keys(llamada.cuerpo.result)], [200, false, ["content", "isError"]]);
    const sinCabecera = await anterior("tools/list", undefined, null);   // las de antes de 2025-06-18 no mandan la cabecera
    assert.equal(sinCabecera.cuerpo.result.tools.length, 4);
    const desconocido = await anterior("resources/list");
    assert.deepEqual([desconocido.estado, desconocido.cuerpo.error.code], [200, E.METODO_DESCONOCIDO]);
    const sinHerramienta = await anterior("tools/call", { name: "no_existe" });
    assert.deepEqual([sinHerramienta.estado, sinHerramienta.cuerpo.error.code], [200, E.PARAMETROS_INVALIDOS]);
    assert.deepEqual((await anterior("server/discover")).cuerpo.error.code, E.METODO_DESCONOCIDO);   // es de la revisión vigente
  });
});

// ---- qué se puede consultar ---------------------------------------------------------------------------------------------

describe("qué rutas ofrece el conector", () => {
  test("las de operación, las de un curso y las que devuelven nombres de personas quedan fuera; los agregados del padrón, dentro", () => {
    for (const r of ["/api/v1/admin/espejo", "/dpm/v1/admin/sistemas", "/api/v1/auth/me", "/api/v1/demo/estudiantes", "/api/v1/export/csv", "/api/v1/personas/", "/api/v1/personas/12", "/api/v1/nombramientos/", "/api/v1/servidores/", "/api/v1/servidores", "/api/v1/servidores/4521", "/api/v1/servidores/{servidor_id}", "/health", "/openapi.json", "/mcp"]) assert.ok(motivoCerrada(r), r);
    for (const r of ["/api/v1/servidores/stats", "/api/v1/sectores/", "/api/v1/sectores/3/stats", "/api/v1/analytics/brecha-edad", "/api/v1/consar/afores", "/api/v1/ecobici/ahora", "/dpm/v1/estado", "/api/v1/uso/conector"]) assert.equal(motivoCerrada(r), null, r);
  });
  test("el índice sale del documento de la propia API: ninguna ruta cerrada, ninguna que pida llave, y cada tema con su cuenta", async () => {
    mundo = await montar(INICIO);
    const doc = await (await mundo.interno(`${API}/openapi.json`)).json();
    const indice = indiceDe(doc);
    assert.ok(indice.rutas.length > 200, `${indice.rutas.length} rutas`);
    for (const r of indice.rutas) assert.equal(motivoCerrada(r.ruta), null, r.ruta);
    assert.equal(indice.rutas.some((r) => /personas|nombramientos|demo|admin|auth|export/.test(r.ruta.split("/")[3])), false);
    const temas = Object.fromEntries(indice.temas.map((t) => [t.tema, t.rutas]));
    assert.ok(temas.consar > 30 && temas.clima > 20 && temas.ecobici === 3 && temas.uso === 4, JSON.stringify(temas));
    for (const cerrado of ["personas", "nombramientos", "demo", "admin", "auth", "export"]) assert.equal(cerrado in temas, false, cerrado);
    assert.equal(indice.temas.reduce((s, t) => s + t.rutas, 0) >= indice.rutas.length, true);
    // Un parámetro llega con dónde va, su tipo y sus límites.
    const cerca = indice.rutas.find((r) => r.ruta === "/api/v1/denue/unidades/cerca");
    assert.deepEqual(cerca.parametros.find((p) => p.nombre === "radio"), { nombre: "radio", va_en: "consulta", obligatorio: false, tipo: "entero", minimo: 1, maximo: 5000, por_omision: 500 });
    assert.equal(indice.rutas.find((r) => r.ruta === "/api/v1/clasificadores/scian/{codigo}").parametros[0].va_en, "ruta");
  });
  test("buscar: pesa más la ruta y el título que la letra chica, entiende plurales y sinónimos, y a igual puntaje el orden es fijo", async () => {
    mundo = await montar(INICIO);
    const indice = indiceDe(await (await mundo.interno(`${API}/openapi.json`)).json());
    const primera = (pregunta, opciones) => buscar(indice, pregunta, opciones)[0]?.ruta;
    assert.equal(primera("sismos recientes"), "/api/v1/sismos/recientes");
    assert.equal(primera("¿Cuántas bicicletas hay en las cicloestaciones de ECOBICI?"), "/api/v1/ecobici/ahora");
    assert.equal(primera("focos de calor"), "/api/v1/focos/ahora");
    assert.match(primera("comisión que cobra cada afore"), /^\/api\/v1\/consar\/comisiones\//);
    assert.match(primera("buques atracados en el puerto de Veracruz"), /^\/api\/v1\/barcos\/veracruz\//);
    assert.equal(primera("actividades económicas del directorio"), "/api/v1/denue/actividades");
    assert.ok(buscar(indice, "desempleo").some((h) => h.ruta.startsWith("/api/v1/enoe/")), "el sinónimo lleva a la ENOE");
    // Palabras de la calle: llegan a la ruta que las responde aunque la API las diga de otra manera.
    assert.equal(primera("¿tembló hoy?"), "/api/v1/sismos/recientes");
    assert.equal(primera("hospital público más cercano"), "/api/v1/denue/unidades/cerca");
    assert.equal(primera("vuelos sobre la Ciudad de México ahora"), "/api/v1/aeronaves/ahora");
    const porEstado = buscar(indice, "desempleo por estado", { limite: 4 }).map((h) => h.ruta);
    assert.ok(porEstado.every((r) => r.startsWith("/api/v1/enoe/")) && porEstado.includes("/api/v1/enoe/indicadores/entidad/ranking"), porEstado.join(" "));
    assert.match(primera("incendios en Jalisco"), /^\/api\/v1\/focos\//);
    assert.deepEqual(palabrasDe("¿Cuántos hospitales hay en México?"), [["hospital", "denue"]]);
    // «hoy» y «ahora» solo afinan: solas no traen nada que no coincida por otra palabra.
    assert.equal(buscar(indice, "xyzzy hoy").length, 0);
    assert.ok(buscar(indice, "ahora").length > 0);
    assert.deepEqual(buscar(indice, "sismos", { limite: 3 }), buscar(indice, "sismos", { limite: 3 }));
    assert.deepEqual(buscar(indice, "xyzzy plugh"), []);
    assert.ok(buscar(indice, "serie", { tema: "consar", limite: 20 }).every((h) => h.temas.includes("consar")));
    assert.equal(buscar(indice, "indicadores", { limite: 20 }).length, 20);
  });
});

// ---- las herramientas, por la puerta y contra el Worker completo --------------------------------------------------------

describe("buscar_datos y consultar, de punta a punta", () => {
  test("buscar_datos: sin pregunta da los temas; con pregunta, las rutas con sus parámetros; un tema que no existe se dice", async () => {
    mundo = await montar(INICIO);
    const temas = await usar("buscar_datos");
    assert.equal(temas.error, false);
    assert.ok(temas.datos.temas.length >= 25 && temas.datos.temas.every((t) => t.tema && t.rutas > 0));
    const sismos = await usar("buscar_datos", { pregunta: "sismos recientes", limite: 2 });
    assert.deepEqual([sismos.datos.encontradas, sismos.datos.rutas[0].ruta], [2, "/api/v1/sismos/recientes"]);
    assert.ok(sismos.datos.rutas[0].parametros.some((p) => p.nombre === "limit" && p.va_en === "consulta"));
    assert.match(sismos.datos.como_seguir, /consultar/);
    const nada = await usar("buscar_datos", { pregunta: "xyzzy plugh" });
    assert.deepEqual([nada.error, nada.datos.encontradas], [false, 0]);
    assert.match(nada.datos.aviso, /si el dato no está, no lo tiene/);
    const mal = await usar("buscar_datos", { tema: "astrologia" });
    assert.equal(mal.error, true);
  });
  test("consultar lee una ruta y devuelve lo que la ruta dice, con la dirección exacta para citarla", async () => {
    mundo = await montar(INICIO);
    const directo = await mundo.api("/api/v1/uso/asistentes");
    const r = await usar("consultar", { ruta: "/api/v1/uso/asistentes" });
    assert.equal(r.error, false);
    assert.deepEqual(r.datos.respuesta, directo);
    assert.equal(r.datos.url, "https://api.datosmexico.org/api/v1/uso/asistentes");
    assert.equal(r.datos.consultado_en, INICIO);
    assert.equal("recorte" in r.datos, false);
    // Con la consulta pegada, con la dirección completa y con `parametros`: la misma lectura.
    const pegada = await usar("consultar", { ruta: "https://api.datosmexico.org/api/v1/uso/asistentes/serie?horas=3" });
    const aparte = await usar("consultar", { ruta: "api/v1/uso/asistentes/serie", parametros: { horas: 3 } });
    assert.equal(pegada.datos.url, "https://api.datosmexico.org/api/v1/uso/asistentes/serie?horas=3");
    assert.deepEqual([pegada.datos.respuesta.serie.length, aparte.datos.respuesta.serie.length, aparte.datos.url], [3, 3, pegada.datos.url]);
  });
  test("lo que la API rechaza se le dice a quien llama, para que corrija: un parámetro fuera de rango, una ruta que no existe", async () => {
    mundo = await montar(INICIO);
    const fuera = await usar("consultar", { ruta: "/api/v1/uso/asistentes/serie", parametros: { horas: 5000 } });
    assert.equal(fuera.error, true);
    assert.match(fuera.datos.error, /respondió 422/);
    assert.ok(fuera.datos.detalle && fuera.datos.que_hacer);
    const noExiste = await usar("consultar", { ruta: "/api/v1/no-existe" });
    assert.deepEqual([noExiste.error, /respondió 404/.test(noExiste.datos.error)], [true, true]);
  });
  test("una ruta cerrada, otro sitio, una ruta con trampa o un parámetro sin llenar no se leen, y se dice por qué", async () => {
    mundo = await montar(INICIO);
    for (const [ruta, motivo] of [
      ["/api/v1/personas/?nombre=juan", /nombres de personas/], ["/api/v1/servidores/", /nombres de personas/], ["/api/v1/servidores/12", /nombres de personas/],
      ["/api/v1/admin/espejo", /pide llave/], ["/api/v1/demo/estudiantes", /curso/], ["/api/v1/export/csv", /nombres de personas/],
      ["/health", /solo consulta rutas que empiezan/], ["https://ejemplo.org/api/v1/consar/afores", /es otro sitio/], ["http://api.datosmexico.org/api/v1/consar/afores", /es otro sitio/],
      ["/api/v1/consar/../admin/espejo", /no puede llevar/], ["/api/v1//personas/", /no puede llevar/], ["/api/v1/clasificadores/scian/{codigo}", /sin llenar \(\{codigo\}\)/],
    ]) {
      const r = await usar("consultar", { ruta });
      assert.equal(r.error, true, ruta);
      assert.match(r.datos.error, motivo, ruta);
    }
    assert.throws(() => rutaPedida("/api/v1/consar/afores", { filtro: { a: 1 } }), ErrorDeUso);
    assert.equal(rutaPedida("/api/v1/x?a=1&b=2#ancla", { b: 3, c: ["x", "y"], d: null, e: true }), "/api/v1/x?a=1&b=3&c=x&c=y&e=true");
  });
  test("un argumento que no sirve es un error de la herramienta, no del protocolo: quien llama lo puede corregir", async () => {
    mundo = await montar(INICIO);
    const sinRuta = await usar("consultar", {});
    assert.deepEqual([sinRuta.error, /Falta «ruta»/.test(sinRuta.datos.error)], [true, true]);
    const sobra = await usar("consultar", { ruta: "/api/v1/consar/afores", metodo: "DELETE" });
    assert.match(sobra.datos.error, /no tiene el argumento «metodo»/);
    const h = herramienta("lugares_cerca");
    assert.deepEqual(argumentosDe(h, { latitud: "19.4326", longitud: -99.1332, actividades: "622112" }), { latitud: 19.4326, longitud: -99.1332, actividades: ["622112"], radio_m: 2000, limite: 10 });
    assert.throws(() => argumentosDe(h, { latitud: 19, longitud: -99, actividades: ["622"] }), /forma/);   // solo códigos exactos de seis dígitos
    assert.throws(() => argumentosDe(h, { latitud: 48.85, longitud: 2.35 }), /«latitud» debe estar entre 14 y 33; llegó 48.85/);
    assert.throws(() => argumentosDe(h, { latitud: 19, longitud: -99, limite: 2.5 }), /número entero/);
    assert.throws(() => argumentosDe(h, { latitud: 19, longitud: -99, actividades: ["hospital"] }), /forma/);
    assert.throws(() => argumentosDe(h, { latitud: 19, longitud: -99, actividades: ["1", "2", "3", "4", "5", "6", "7"].map((n) => `62211${n}`) }), /admite 6/);
    assert.throws(() => argumentosDe(herramienta("bicicletas_cerca"), { latitud: 19, longitud: -99, necesito: "patineta" }), /uno de: bicicleta, anclaje, cualquiera/);
    assert.deepEqual(argumentosDe(herramienta("consultar"), { ruta: " /api/v1/x ", parametros: "{\"q\":\"pib\"}" }), { ruta: "/api/v1/x", parametros: { q: "pib" } });
  });
});

describe("una respuesta larga se acota y se dice qué quedó fuera", () => {
  test("lo que cabe se entrega igual; lo que no, pierde el final de sus listas, nunca un valor cambiado", () => {
    const corta = { a: 1, lista: [1, 2, 3] };
    assert.deepEqual(recortar(corta), { valor: corta, recorte: null });
    const larga = { procedencia: { fuente: "ECOBICI" }, estaciones: Array.from({ length: 677 }, (_, i) => ({ estacion: String(i), nombre: `CE-${i} Una calle con nombre largo y otra calle`, bicis: i % 20, cambios: Array.from({ length: 80 }, (_, j) => ({ j })) })) };
    const { valor, recorte } = recortar(larga);
    assert.ok(JSON.stringify(valor).length <= TOPE_TEXTO);
    assert.deepEqual(valor.procedencia, larga.procedencia);
    const n = valor.estaciones.length;
    assert.ok(n >= 1 && n < 677);
    assert.deepEqual(valor.estaciones[0].estacion, "0");
    assert.deepEqual(valor.estaciones.map((e) => e.bicis), larga.estaciones.slice(0, n).map((e) => e.bicis));
    assert.deepEqual(recorte.listas.find((l) => l.donde === "estaciones"), { donde: "estaciones", total: 677, incluidos: n });
    assert.deepEqual(recorte.listas.find((l) => l.donde === "estaciones[].cambios"), { donde: "estaciones[].cambios", total: 80, incluidos: n });
    assert.deepEqual(valor.estaciones[0].cambios, larga.estaciones[0].cambios.slice(0, n));
    assert.match(recorte.aviso, /Lo que falta no se muestra/);
  });
  test("una lista en la raíz, textos enormes y algo que ni acotado cabe", () => {
    const lista = recortar(Array.from({ length: 5000 }, (_, i) => ({ i, texto: "x".repeat(40) })));
    assert.equal(lista.recorte.listas[0].donde, "(la respuesta)");
    assert.ok(JSON.stringify(lista.valor).length <= TOPE_TEXTO);
    const textos = recortar({ filas: Array.from({ length: 10 }, () => ({ nota: "y".repeat(30_000) })) });
    assert.ok(JSON.stringify(textos.valor).length <= TOPE_TEXTO && textos.recorte.textos_cortados >= 1);
    assert.ok(textos.valor.filas[0].nota.endsWith("…"));
    const ancho = recortar(Object.fromEntries(Array.from({ length: 4000 }, (_, i) => [`campo_${i}`, i])));
    assert.match(ancho.recorte.aviso, /solo se describe su forma/);
    assert.deepEqual([ancho.valor.forma.campos, Object.keys(ancho.valor.forma.primeros).length, ancho.valor.forma.primeros.campo_0], [4000, 60, "número"]);
    assert.ok(JSON.stringify(ancho.valor).length <= TOPE_TEXTO);
  });
});

describe("bicicletas_cerca, de punta a punta con una lectura de ECOBICI", () => {
  const S0 = T0 / 1000;
  const est = (id, bicis, anclajes, extra = {}) => ({ station_id: id, num_bikes_available: bicis, num_bikes_disabled: 0, num_docks_available: anclajes, num_docks_disabled: 0, is_installed: 1, is_renting: 1, is_returning: 1, last_reported: S0 - 90, ...extra });
  const FICHAS = [
    { station_id: "1", name: "CE-710 Molino del Rey - Glorieta de la Lealtad", short_name: "710", lat: 19.416795, lon: -99.192508, capacity: 39 },
    { station_id: "5", name: "CE-407 Prolongación Xochicalco-General Emiliano Zapata", short_name: "407", lat: 19.36726591257277, lon: -99.15865559132271, capacity: 19 },
    { station_id: "9", name: "CE-001 Plaza de la Constitución", short_name: "001", lat: 19.4326, lon: -99.1332, capacity: 27 },
  ];
  /** Deja en la base una lectura de ECOBICI tomada de una fuente de mentira con la forma de la real. */
  async function conEcobici(estaciones = [est("1", 6, 11), est("5", 9, 10), est("9", 0, 27)]) {
    mundo = await montar(INICIO);
    mundo.externo("https://gbfs.mex.lyftbikes.com/", async (url) => new Response(JSON.stringify(url.endsWith("station_information.json") ? { last_updated: S0, ttl: 10, data: { stations: FICHAS } } : { last_updated: S0 - 7, ttl: 10, data: { stations: estaciones } }), { headers: { "content-type": "application/json" } }));
    await leerEcobici(mundo.env, new Date(T0), { fetch: mundo.interno, signal: new AbortController().signal });
  }
  const ZOCALO = { latitud: 19.4326, longitud: -99.1332 };

  test("las estaciones van de la más cercana a la más lejana, con lo que tienen ahora y de hace cuánto es el dato", async () => {
    await conEcobici();
    const r = await usar("bicicletas_cerca", ZOCALO);
    assert.equal(r.error, false);
    assert.deepEqual(r.datos.estaciones.map((e) => [e.clave, e.bicicletas, e.anclajes_libres, e.distancia_m]), [["001", 0, 27, 0], ["710", 6, 11, Math.round(distanciaM(19.4326, -99.1332, 19.416795, -99.192508))], ["407", 9, 10, Math.round(distanciaM(19.4326, -99.1332, 19.36726591257277, -99.15865559132271))]]);
    assert.ok(r.datos.estaciones[1].distancia_m > 6000 && r.datos.estaciones[1].distancia_m < 7000);
    assert.deepEqual([r.datos.lectura.leido_en, r.datos.lectura.edad_s], [INICIO, 7]);
    assert.match(r.datos.fuente.quien, /ECOBICI/);
    assert.equal(r.datos.protocolo_dpm.dato, "ecobici-estaciones");
    assert.equal(r.datos.estaciones[0].alcaldia, "Cuauhtémoc");
    assert.equal("aviso" in r.datos, false);
  });
  test("«bicicleta» deja solo las que prestan y tienen una; «anclaje», las que reciben y tienen lugar", async () => {
    await conEcobici([est("1", 6, 0), est("5", 9, 10, { is_renting: 0 }), est("9", 0, 27)]);
    assert.deepEqual((await usar("bicicletas_cerca", { ...ZOCALO, necesito: "bicicleta" })).datos.estaciones.map((e) => e.clave), ["710"]);
    assert.deepEqual((await usar("bicicletas_cerca", { ...ZOCALO, necesito: "anclaje" })).datos.estaciones.map((e) => e.clave), ["001", "407"]);
    assert.deepEqual((await usar("bicicletas_cerca", { ...ZOCALO, limite: 1 })).datos.estaciones.map((e) => e.clave), ["001"]);
  });
  test("lejos de la Ciudad de México lo dice; sin lectura en la base, también", async () => {
    await conEcobici();
    const monterrey = await usar("bicicletas_cerca", { latitud: 25.6866, longitud: -100.3161 });
    assert.match(monterrey.datos.aviso, /está a 7\d\d\.\d km: ECOBICI solo existe en parte de la Ciudad de México/);
    mundo.desmontar(); olvidar();
    mundo = await montar(INICIO);
    const sinLectura = await usar("bicicletas_cerca", ZOCALO);
    assert.ok(sinLectura.error === true || sinLectura.datos.estaciones.length === 0);
  });
});

// ---- lugares_cerca, contra un directorio de mentira con la forma del real -----------------------------------------------

/** El clasificador, como lo da la ruta real: código de seis dígitos, nombre y cuántos establecimientos hay en el país. */
const CLASIFICADOR = [
  ["622112", "Hospitales generales del sector público", 2775], ["622111", "Hospitales generales del sector privado", 2009],
  ["622312", "Hospitales del sector público de otras especialidades médicas", 178], ["622311", "Hospitales del sector privado de otras especialidades médicas", 1082],
  ["622212", "Hospitales psiquiátricos y para el tratamiento por adicción del sector público", 39], ["622211", "Hospitales psiquiátricos y para el tratamiento por adicción del sector privado", 92],
  ["621492", "Otros centros del sector público para la atención de pacientes que no requieren hospitalización", 40],
  ["464111", "Farmacias sin minisúper", 67_919], ["464112", "Farmacias con minisúper", 12_401], ["522110", "Banca múltiple", 12_903], ["468411", "Comercio al por menor de gasolina y diesel", 14_130],
  ["461110", "Comercio al por menor en tiendas de abarrotes, ultramarinos y misceláneas", 682_918], ["431110", "Comercio al por mayor de abarrotes", 5_551],
  ...["antojitos", "tacos y tortas", "pizzas, hamburguesas, hot dogs y pollos rostizados para llevar", "alimentos a la carta o de comida corrida", "pescados y mariscos", "autoservicio", "otros alimentos para consumo inmediato"].map((n, i) => [`72251${i + 1}`, `Restaurantes con servicio de preparación de ${n}`, 50_000]),
].map(([codigo_act, nombre_act, n_unidades]) => ({ codigo_act, nombre_act, n_unidades }));

/** Un directorio de mentira: responde las tres rutas del DENUE que usa la herramienta, con el mismo filtro y el mismo orden
 *  que la ruta real (src/denue/endpoints.ts). */
function directorio(unidades, { falla } = {}) {
  const pedidos = [];
  const leer = async (ruta, opciones) => {
    const u = new URL(ruta, "https://api.prueba");
    pedidos.push({ ruta: u.pathname, q: Object.fromEntries(u.searchParams), propia: opciones?.propia === true });
    const json = (cuerpo, estado = 200) => new Response(JSON.stringify(cuerpo), { status: estado, headers: { "content-type": "application/json" } });
    if (falla?.(u)) return json({ detail: "la base no respondió" }, 500);
    if (u.pathname === "/api/v1/denue/resumen") return json({ fuente: "INEGI — DENUE, descarga masiva por entidad", fuente_url: "https://www.inegi.org.mx/app/descarga/?ti=6", edicion: "Directorio Estadístico Nacional de Unidades Económicas (DENUE) 05_2026", fecha_diccionario: "20/05/2026" });
    if (u.pathname === "/api/v1/denue/actividades") return json({ n: CLASIFICADOR.length, items: CLASIFICADOR });
    if (u.pathname === "/api/v1/denue/unidades/cerca") {
      const lat = Number(u.searchParams.get("latitud")), lon = Number(u.searchParams.get("longitud")), radio = Number(u.searchParams.get("radio")), limit = Number(u.searchParams.get("limit")), act = u.searchParams.get("codigo_act"), q = u.searchParams.get("q")?.toLowerCase();
      const cerca = unidades.filter((e) => (!act || e.codigo_act.startsWith(act)) && (!q || e.nom_estab.toLowerCase().includes(q)))
        .map((e) => ({ ...e, distancia_m: Math.round(distanciaM(lat, lon, e.latitud, e.longitud) * 10) / 10 })).filter((e) => e.distancia_m <= radio).sort((a, b) => a.distancia_m - b.distancia_m || a.id - b.id);
      return json({ latitud: lat, longitud: lon, radio_m: radio, total: cerca.length, limit, items: cerca.slice(0, limit) });
    }
    return json({ detail: "Not Found" }, 404);
  };
  return { mundo: { leer, ahora: new Date(T0) }, pedidos, cerca: () => pedidos.filter((p) => p.ruta.endsWith("/cerca")) };
}
const PUNTO = { latitud: 19.4326, longitud: -99.1332 };
/** Un establecimiento a `metros` al norte del punto. */
const unidad = (id, codigo, nombre, metros, extra = {}) => ({
  id, clee: `09015${id}`, nom_estab: nombre, raz_social: null, codigo_act: codigo, nombre_act: CLASIFICADOR.find((c) => c.codigo_act === codigo)?.nombre_act ?? `Actividad ${codigo}`, per_ocu: "251 y más personas",
  tipo_vial: "CALLE", nom_vial: "ISABEL LA CATOLICA", numero_ext: "32", letra_ext: null, edificio: null, numero_int: null, letra_int: null, num_local: null, nom_cencom: null,
  tipo_asent: "COLONIA", nomb_asent: "CENTRO", cod_postal: "06000", municipio: "Cuauhtémoc", entidad: "Ciudad de México", telefono: null, www: null,
  latitud: PUNTO.latitud + metros / 111_195, longitud: PUNTO.longitud, ...extra,
});
const lugares = (d, args) => herramienta("lugares_cerca").ejecutar(argumentosDe(herramienta("lugares_cerca"), { ...PUNTO, ...args }), d.mundo);

describe("lugares_cerca", () => {
  const HOSPITALES = [unidad(1, "622112", "HOSPITAL GENERAL", 1800), unidad(2, "622312", "INSTITUTO NACIONAL DE PEDIATRIA", 900), unidad(3, "622111", "HOSPITAL PRIVADO", 100), unidad(4, "622212", "HOSPITAL PSIQUIATRICO", 4200), unidad(5, "464111", "FARMACIA", 50), unidad(6, "621492", "CENTRO DE SALUD", 300)];
  test("«hospitales del sector público»: las palabras se resuelven contra el clasificador, y como de eso hay pocos en el país se busca de una vez en todo el radio", async () => {
    const d = directorio(HOSPITALES);
    const r = await lugares(d, { tipo: "hospitales del sector público" });
    assert.equal(r.error, undefined);
    // Los tres hospitales públicos y nada más: un centro «que no requiere hospitalización» no es un hospital.
    assert.deepEqual(r.datos.se_busco.actividades.map((a) => a.codigo), ["622112", "622312", "622212"]);
    assert.deepEqual(r.datos.lugares.map((l) => [l.nombre, l.distancia_m, l.codigo_actividad]), [["INSTITUTO NACIONAL DE PEDIATRIA", 900, "622312"], ["HOSPITAL GENERAL", 1800, "622112"]]);
    assert.deepEqual([r.datos.radio_m, r.datos.en_el_radio, r.datos.devueltos], [2000, 2, 2]);
    // Cada búsqueda lleva un código exacto de seis dígitos (la única forma en que la base usa su índice) y es lectura propia.
    assert.deepEqual(d.cerca().map((p) => [p.q.radio, p.q.codigo_act, p.propia]), [["2000", "622112", true], ["2000", "622312", true], ["2000", "622212", true]]);
    const l = r.datos.lugares[0];
    assert.deepEqual([l.direccion, l.colonia, l.codigo_postal, l.municipio, l.entidad, l.actividad, l.ficha], ["CALLE ISABEL LA CATOLICA 32", "COLONIA CENTRO", "06000", "Cuauhtémoc", "Ciudad de México", "Hospitales del sector público de otras especialidades médicas", "https://api.datosmexico.org/api/v1/denue/unidades/2"]);
    assert.equal("telefono" in l, false);   // lo que el directorio no trae no se inventa ni se manda vacío
    assert.deepEqual([r.datos.fuente.edicion, r.datos.fuente.fecha], ["Directorio Estadístico Nacional de Unidades Económicas (DENUE) 05_2026", "20/05/2026"]);
    assert.match(r.datos.fuente.que_es, /No dice si está abierto ahora/);
  });
  test("con códigos da lo mismo que con palabras; «hospitales» a secas son los seis, públicos y privados", async () => {
    const d = directorio(HOSPITALES);
    const porCodigo = await lugares(d, { actividades: ["622112", "622312", "622212", "622112"] });
    assert.deepEqual(porCodigo.datos.lugares.map((l) => l.nombre), ["INSTITUTO NACIONAL DE PEDIATRIA", "HOSPITAL GENERAL"]);
    assert.equal(d.cerca().length, 3);
    const todos = await lugares(d, { tipo: "Hospitales", limite: 2 });
    assert.equal(todos.datos.se_busco.actividades.length, 6);
    assert.deepEqual(todos.datos.lugares.map((l) => l.nombre), ["HOSPITAL PRIVADO", "INSTITUTO NACIONAL DE PEDIATRIA"]);
    assert.deepEqual([raicesDe("Hospitales del sector público más cercanos"), raicesDe("hospitalización")], [["hospital", "sector", "publico"], ["hospitalizacion"]]);
  });
  test("lo que abunda (farmacias) se busca primero a 2 kilómetros como mucho; el radio solo crece si ahí no hubo suficientes", async () => {
    const muchas = Array.from({ length: 40 }, (_, i) => unidad(100 + i, "464111", `FARMACIA ${i}`, 20 + i * 5, { cod_postal: "6000" }));   // 40 a menos de 220 m
    const d = directorio(muchas);
    const r = await lugares(d, { tipo: "farmacias", limite: 5, radio_m: 5000 });
    assert.deepEqual(d.cerca().map((p) => [p.q.radio, p.q.codigo_act]), [["2000", "464111"], ["2000", "464112"]]);
    assert.deepEqual([r.datos.radio_m, r.datos.en_el_radio, r.datos.lugares.map((l) => l.distancia_m)], [2000, 40, [20, 25, 30, 35, 40]]);
    assert.equal(r.datos.lugares[0].codigo_postal, "06000");   // el directorio trae algunos códigos postales sin su cero inicial
    // Donde hay pocas, el radio crece hasta el pedido.
    const pocas = directorio([unidad(1, "464111", "FARMACIA LEJANA", 3900), unidad(2, "464112", "FARMACIA MEDIA", 1200)]);
    const lejos = await lugares(pocas, { tipo: "farmacias", radio_m: 4000 });
    assert.deepEqual([...new Set(pocas.cerca().map((p) => p.q.radio))], ["2000", "4000"]);
    assert.deepEqual(lejos.datos.lugares.map((l) => l.nombre), ["FARMACIA MEDIA", "FARMACIA LEJANA"]);
    assert.deepEqual([radiosDe(2000, 80_320), radiosDe(300, 80_320), radiosDe(5000, 80_320), radiosDe(5000, TOPE_DEL_CUADRO), radiosDe(1000, 2992)], [[2000], [300], [2000, 5000], [5000], [1000]]);
  });
  test("lo más abundante del país (abarrotes) no se busca: tardaría demasiado, y se dice con sus cifras", async () => {
    const d = directorio([unidad(1, "461110", "ABARROTES LUPITA", 80)]);
    const r = await lugares(d, { tipo: "abarrotes" });
    assert.equal(r.error, true);
    assert.match(r.datos.error, /De lo pedido hay 688,469 establecimientos en el país, y esta herramienta busca por cercanía hasta 100,000/);
    assert.deepEqual(r.datos.opciones, [{ codigo: "461110", actividad: "Comercio al por menor en tiendas de abarrotes, ultramarinos y misceláneas", establecimientos_en_el_pais: 682_918 }, { codigo: "431110", actividad: "Comercio al por mayor de abarrotes", establecimientos_en_el_pais: 5_551 }]);
    assert.equal(d.cerca().length, 0);
    assert.equal((await lugares(d, { actividades: ["431110"] })).error, undefined);   // la menos abundante sí
    assert.equal(MAX_EN_EL_PAIS, 100_000);
  });
  test("`nombre` afina dentro del tipo; nunca se busca solo por nombre, que obligaría a recorrer todo el directorio", async () => {
    const d = directorio([unidad(1, "622112", "HOSPITAL GENERAL DE ZONA IMSS", 700), unidad(2, "622112", "HOSPITAL DE LA MUJER", 400)]);
    const r = await lugares(d, { tipo: "hospitales generales del sector público", nombre: "imss" });
    assert.deepEqual(r.datos.lugares.map((l) => l.nombre), ["HOSPITAL GENERAL DE ZONA IMSS"]);
    assert.deepEqual([r.datos.se_busco.nombre, d.cerca().map((p) => [p.q.q, p.q.codigo_act])], ["imss", [["imss", "622112"]]]);
    await assert.rejects(() => lugares(d, { nombre: "imss" }), ErrorDeUso);
    await assert.rejects(() => lugares(d, {}), ErrorDeUso);
    assert.equal(d.cerca().length, 1);
    assert.ok(d.cerca().every((p) => /^\d{6}$/.test(p.q.codigo_act)));
  });
  test("palabras que no están en el clasificador, o que coinciden con demasiadas actividades: se dice, con las opciones", async () => {
    const d = directorio(HOSPITALES);
    const ninguna = await lugares(d, { tipo: "gasolineras" });
    assert.deepEqual([ninguna.error, /Ninguna actividad del clasificador/.test(ninguna.datos.error), /«gasolina», no «gasolinera»/.test(ninguna.datos.que_hacer)], [true, true, true]);
    const muchas = await lugares(d, { tipo: "restaurantes" });
    assert.equal(muchas.error, true);
    assert.match(muchas.datos.error, new RegExp(`coincide con 7 actividades y se buscan ${MAX_ACTIVIDADES} como mucho`));
    assert.deepEqual([muchas.datos.opciones.length, muchas.datos.opciones[0]], [7, { codigo: "722511", actividad: "Restaurantes con servicio de preparación de antojitos", establecimientos_en_el_pais: 50_000 }]);
    const noExiste = await lugares(d, { actividades: ["999999"] });
    assert.deepEqual([noExiste.error, /no hay ninguna actividad con el código 999999/.test(noExiste.datos.error)], [true, true]);
    assert.equal(d.cerca().length, 0);   // nada de esto llegó a buscar
    assert.equal((await lugares(d, { tipo: "gasolina" })).datos.se_busco.actividades[0].codigo, "468411");
  });
  test("si no hay nada cerca, se dice hasta dónde se buscó", async () => {
    const d = directorio(HOSPITALES);
    const nada = await lugares(d, { actividades: ["622212"], radio_m: 1000 });
    assert.deepEqual([nada.error, nada.datos.devueltos, "lugares" in nada.datos], [undefined, 0, false]);
    assert.match(nada.datos.aviso, /No hay ninguno a 1000 metros o menos/);
    assert.match((await lugares(d, { actividades: ["622212"], radio_m: 5000, nombre: "no existe" })).datos.aviso, /5 kilómetros/);
  });
  test("si el directorio no responde, se dice; si deja de responder al buscar más lejos, se entrega lo que ya había", async () => {
    const caido = directorio(HOSPITALES, { falla: (u) => u.pathname.endsWith("/cerca") });
    const r = await lugares(caido, { actividades: ["622112"] });
    assert.deepEqual([r.error, /El directorio no respondió \(la API contestó 500\)/.test(r.datos.error)], [true, true]);
    olvidar();
    const sinClasificador = await lugares(directorio(HOSPITALES, { falla: (u) => u.pathname.endsWith("/actividades") }), { tipo: "farmacias" });
    assert.deepEqual([sinClasificador.error, /no se pudo leer el clasificador/.test(sinClasificador.datos.error)], [true, true]);
    olvidar();
    const aMedias = directorio([unidad(1, "464111", "FARMACIA CERCANA", 200)], { falla: (u) => u.pathname.endsWith("/cerca") && u.searchParams.get("radio") !== "2000" });
    const b = await lugares(aMedias, { tipo: "farmacias", radio_m: 5000 });
    assert.deepEqual([b.error, b.datos.radio_m, b.datos.lugares.map((l) => l.nombre)], [undefined, 2000, ["FARMACIA CERCANA"]]);
    assert.match(b.datos.avisos[0], /la lista llega hasta 2000 metros/);
    olvidar();
    const sinEdicion = await lugares(directorio(HOSPITALES, { falla: (u) => u.pathname.endsWith("/resumen") }), { actividades: ["622112"] });
    assert.deepEqual([sinEdicion.datos.lugares.length, sinEdicion.datos.fuente.edicion], [1, undefined]);
    assert.match(sinEdicion.datos.fuente.quien, /INEGI/);
  });
  test("el domicilio se arma con lo que el directorio trae, sin sus maneras de decir «nada» («0», «SN», «SIN NOMBRE»)", () => {
    const domicilio = (extra) => lugarDe({ ...unidad(1, "464111", "FARMACIA", 10, extra), distancia_m: 10 });
    assert.equal(domicilio({ numero_ext: null, letra_ext: "SN" }).direccion, "CALLE ISABEL LA CATOLICA SN");
    assert.equal(domicilio({ numero_ext: "14", letra_ext: "A", numero_int: "0", letra_int: "SN", num_local: "SN" }).direccion, "CALLE ISABEL LA CATOLICA 14 A");
    assert.equal(domicilio({ numero_int: "503", edificio: "EDIFICIO SIN NOMBRE", num_local: "21 Y 22" }).direccion, "CALLE ISABEL LA CATOLICA 32, int. 503, local 21 Y 22");
    assert.deepEqual([domicilio({ nom_cencom: "PASAJE PIMENTEL" }).en, "en" in domicilio({ nom_cencom: "SIN NOMBRE" })], ["PASAJE PIMENTEL", false]);
    assert.deepEqual([domicilio({ telefono: "5555214798", www: "WWW.YZA.MX" }).telefono, domicilio({ telefono: "5555214798", www: "WWW.YZA.MX" }).sitio], ["5555214798", "WWW.YZA.MX"]);
  });
});

// ---- la cuenta y el cupo ------------------------------------------------------------------------------------------------

describe("cada llamada se cuenta una vez, y de quien pregunta no se guarda nada", () => {
  test("una fila por llamada: cuándo, qué herramienta, cómo se llama el programa y si hubo datos. Los argumentos no quedan en ninguna parte", async () => {
    mundo = await montar(INICIO);
    await usar("buscar_datos", { pregunta: "sismos cerca de 19.432611" });
    mundo.avanzar(1_000);
    await usar("consultar", { ruta: "/api/v1/no-existe", parametros: { latitud: 19.432611, longitud: -99.133209 } });
    assert.deepEqual(await filas("SELECT ocurrio, herramienta, cliente, con_datos FROM uso_conector ORDER BY id"), [
      { ocurrio: INICIO, herramienta: "buscar_datos", cliente: "AsistenteDePrueba", con_datos: 1 },
      { ocurrio: "2026-12-08T12:00:01.000Z", herramienta: "consultar", cliente: "AsistenteDePrueba", con_datos: 0 },
    ]);
    // Ni la ubicación ni la pregunta están en ninguna tabla de uso.
    for (const tabla of ["uso_conector", "uso_asistentes", "uso_personas", "uso_dias", "uso_estado"]) assert.equal(JSON.stringify(await filas(`SELECT * FROM ${tabla}`)).match(/19\.432611|99\.133209|sismos cerca/), null, tabla);
  });
  test("las comprobaciones del propio observatorio no se cuentan; quien no dice su nombre queda como lo que diga su cabecera", async () => {
    mundo = await montar(INICIO);
    await usar("buscar_datos", {}, { meta: { ...META, [META_CLIENTE]: { name: CLIENTE_DE_VERIFICACION, version: "1" } } });
    await usar("buscar_datos", {}, { meta: { [META_VERSION]: VERSION_ACTUAL, [META_CAPACIDADES]: {} }, cabeceras: { "user-agent": "openai-mcp/1.0.0 (ChatGPT)" } });
    await anterior("tools/call", { name: "buscar_datos" }, "2025-06-18", { "user-agent": "Mozilla/5.0 (compatible; Claude-User/1.0; +Claude-User@anthropic.com)" });
    await anterior("tools/call", { name: "buscar_datos" });
    assert.deepEqual((await filas("SELECT cliente FROM uso_conector ORDER BY id")).map((f) => f.cliente), ["openai-mcp", "Claude-User", SIN_NOMBRE]);
    assert.deepEqual([clienteDe("  Claude <b>Desktop</b>\n", null), clienteDe("", "curl/8.7.1"), clienteDe(undefined, "Mozilla/5.0 (Macintosh)"), clienteDe(42, null), clienteDe("x".repeat(90), null).length], ["Claude b Desktop b", "curl", SIN_NOMBRE, SIN_NOMBRE, 40]);
  });
  test("la cuenta es pública: cuántas llamadas, por herramienta y por programa, y qué no es", async () => {
    mundo = await montar(INICIO);
    assert.deepEqual((await mundo.api("/api/v1/uso/conector")).llamadas, { ultima_hora: 0, ultimas_24_horas: 0, ultimos_7_dias: 0, total: 0 });
    await usar("buscar_datos", { pregunta: "sismos" });
    await usar("buscar_datos", { tema: "no-existe" });
    await usar("consultar", { ruta: "/api/v1/uso/asistentes" });
    mundo.avanzar(2 * 3_600_000);
    await usar("consultar", { ruta: "/api/v1/uso/asistentes" });
    const c = await mundo.api("/api/v1/uso/conector");
    assert.deepEqual(c.llamadas, { ultima_hora: 1, ultimas_24_horas: 4, ultimos_7_dias: 4, total: 4 });
    assert.deepEqual(c.por_herramienta, [{ herramienta: "buscar_datos", llamadas: 2, con_datos: 1 }, { herramienta: "consultar", llamadas: 2, con_datos: 2 }]);
    assert.deepEqual(c.por_cliente, [{ cliente: "AsistenteDePrueba", llamadas: 4 }]);
    assert.deepEqual([c.desde, c.ultima, c.conector], [INICIO, "2026-12-08T14:00:00.000Z", "https://api.datosmexico.org/mcp"]);
    assert.match(c.que_no, /No es un número de personas ni de preguntas/);
    assert.match(c.que_no, /Nadie verifica quién llama/);
  });
  test("una llamada al conector no es una lectura de asistente ni una persona: son cuentas distintas", async () => {
    mundo = await montar(INICIO);
    await usar("consultar", { ruta: "/api/v1/uso/asistentes" }, { cf: { verifiedBotCategory: CATEGORIA_ASISTENTE }, cabeceras: { "user-agent": "Mozilla/5.0 (compatible; ChatGPT-User/1.0)", "cf-connecting-ip": "203.0.113.7", origin: "https://datosmexico.org" } });
    assert.equal((await filas("SELECT COUNT(*) AS n FROM uso_conector"))[0].n, 1);
    assert.equal((await filas("SELECT COUNT(*) AS n FROM uso_asistentes"))[0].n, 0);
    assert.equal((await filas("SELECT COUNT(*) AS n FROM uso_personas"))[0].n, 0);
  });
});

describe("el cupo: por dirección, en la puerta y por herramienta", () => {
  /** Limitadores de mentira que anotan cada clave que se les cobra y niegan las que la prueba diga. */
  function conLimitadores(negadas = new Set()) {
    const cobros = [];
    for (const n of [5, 10, 15, 20, 30, 60, 120, 600]) mundo.env[`RL_${n}`] = { limit: async ({ key }) => { cobros.push([n, key]); return { success: !negadas.has(key) }; } };
    return cobros;
  }
  const DE = { cabeceras: { "cf-connecting-ip": "203.0.113.7" } };
  test("cada mensaje gasta el cupo de la puerta; cada llamada, el de su herramienta; la ruta que elige quien llama, el de esa ruta para su dirección", async () => {
    mundo = await montar(INICIO);
    const cobros = conLimitadores();
    await vigente("tools/list", {}, DE);
    assert.deepEqual(cobros, [[600, "203.0.113.7:/mcp"]]);
    cobros.length = 0;
    await usar("consultar", { ruta: "/api/v1/uso/asistentes" }, DE);
    assert.deepEqual(cobros, [[600, "203.0.113.7:/mcp"], [120, "203.0.113.7:/mcp:consultar"], [60, "203.0.113.7:/api/v1/uso/asistentes"]]);
    cobros.length = 0;
    // Lo que una herramienta lee por su cuenta (aquí, el documento de la API) no gasta el cupo de ninguna ruta.
    await usar("buscar_datos", { pregunta: "sismos" }, DE);
    assert.deepEqual(cobros, [[600, "203.0.113.7:/mcp"], [120, "203.0.113.7:/mcp:buscar_datos"]]);
    assert.deepEqual(HERRAMIENTAS.map((h) => [h.name, h.cupo]), [["buscar_datos", 120], ["consultar", 120], ["lugares_cerca", 30], ["bicicletas_cerca", 60]]);
  });
  test("sin cupo en la puerta: 429. Sin cupo en la herramienta: se le dice a quien llama, y la llamada se cuenta sin datos", async () => {
    mundo = await montar(INICIO);
    conLimitadores(new Set(["203.0.113.7:/mcp:consultar", "198.51.100.9:/mcp"]));
    const puerta = await vigente("tools/list", {}, { cabeceras: { "cf-connecting-ip": "198.51.100.9" } });
    assert.deepEqual([puerta.estado, puerta.cabeceras.get("retry-after"), puerta.cuerpo.error.code], [429, "60", 429]);
    const r = await usar("consultar", { ruta: "/api/v1/uso/asistentes" }, DE);
    assert.equal(r.error, true);
    assert.match(r.datos.error, /ya atendió sus 120 llamadas de este minuto/);
    assert.deepEqual(await filas("SELECT herramienta, con_datos FROM uso_conector"), [{ herramienta: "consultar", con_datos: 0 }]);
    // Y si la que se queda sin cupo es la ruta, también se dice.
    conLimitadores(new Set(["203.0.113.7:/api/v1/uso/asistentes"]));
    const ruta = await usar("consultar", { ruta: "/api/v1/uso/asistentes" }, DE);
    assert.deepEqual([ruta.error, /cupo de pedidos de este minuto/.test(ruta.datos.error)], [true, true]);
  });
  test("la marca de pedido propio no se puede poner desde fuera: una cabecera no sirve", async () => {
    mundo = await montar(INICIO);
    const cobros = conLimitadores();
    await worker.fetch(new Request(`${API}/api/v1/uso/asistentes`, { headers: { "cf-connecting-ip": "203.0.113.7", "x-propio": "1", "x-interno": "true" } }), mundo.env, { waitUntil() {} });
    assert.deepEqual(cobros, [[60, "203.0.113.7:/api/v1/uso/asistentes"]]);
  });
});

// Pruebas del Diario Oficial de la Federación (src/dof/). El servicio SIDOF y el sitio del DOF son de mentira y tienen la forma
// de los reales (el índice del 14 de diciembre de 2026 y los ejemplares matutino del 14 y vespertino del 11, leídos ese día).
// Los ejemplares de mentira llevan una firma PKCS#7 de verdad, hecha aquí con una llave RSA de prueba y la misma estructura que
// la del DOF (RSA con SHA-1, sin atributos firmados, con el certificado del firmante dentro). Nada sale a la red.
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { montar, API } from "./pulso.mjs";
import { DOF_BASE, DOF_DIARIO, SIDOF_BASE, archivoEjemplar, completarTitulosPlanos, fechaMx, interpretarIndice, urlEjemplar, urlNota } from "../src/dof/fuente.ts";
import { analizarPdf } from "../src/dof/pdf.ts";
import { rellenarDof } from "../src/dof/relleno.ts";
import { custodiarPendientes } from "../src/dof/custodio.ts";
import { FUENTES } from "../src/fuentes/catalogo.ts";
import { cabeEnElCupo } from "../src/fuentes/molde.ts";

// --- Una firma PKCS#7 desprendida, como la del DOF ---------------------------------------------------------------------------
const largo = (n) => (n < 128 ? [n] : n < 256 ? [0x81, n] : n < 65_536 ? [0x82, n >> 8, n & 255] : [0x83, n >> 16, (n >> 8) & 255, n & 255]);
const der = (etiqueta, ...partes) => { const c = partes.flatMap((p) => [...p]); return Uint8Array.from([etiqueta, ...largo(c.length), ...c]); };
const seq = (...p) => der(0x30, ...p), conjunto = (...p) => der(0x31, ...p), entero = (b) => der(0x02, b), oid = (b) => der(0x06, b), NULO = Uint8Array.from([5, 0]);
const OID = { sha1: [0x2b, 0x0e, 0x03, 0x02, 0x1a], rsa: [0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01], datosFirmados: [0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x07, 0x02], datos: [0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x07, 0x01] };
const SERIE = [0x30, 0x31, 0x32];
function pkcs7(spki, firma) {
  const nombre = seq(), alg = (o) => seq(oid(o), NULO);
  const tbs = seq(der(0xa0, entero([2])), entero(SERIE), alg(OID.rsa), nombre, seq(), nombre, spki);
  const certificado = seq(tbs, alg(OID.rsa), der(0x03, [0, 1, 2]));
  const firmante = seq(entero([1]), seq(nombre, entero(SERIE)), alg(OID.sha1), alg(OID.rsa), der(0x04, firma));
  return seq(oid(OID.datosFirmados), der(0xa0, seq(entero([1]), conjunto(alg(OID.sha1)), seq(oid(OID.datos)), der(0xa0, certificado), conjunto(firmante))));
}
const nuevasLlaves = () => crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-1" }, true, ["sign", "verify"]);
const LLAVES = await nuevasLlaves(), OTRAS = await nuevasLlaves();
const latin1 = (x) => Uint8Array.from(x, (ch) => ch.charCodeAt(0));
const unir = (a, b) => { const u = new Uint8Array(a.length + b.length); u.set(a); u.set(b, a.length); return u; };
const CEROS = "0".repeat(10);

/** Un ejemplar de mentira con la forma del DOF: árbol de páginas, diccionario de firma con lugar, motivo e instante, y la firma
 *  en el hueco del rango. `firmaCon` permite firmar con una llave y meter el certificado de otra. */
async function ejemplar({ paginas = 3, firmado = "20261214000228-06'00'", relleno = "", firmaCon = LLAVES, certificadoDe = LLAVES } = {}) {
  const HUECO = 4_096;
  const cabeza = `%PDF-1.6\n1 0 obj\n<</Type/Catalog/Pages 2 0 R>>\nendobj\n2 0 obj\n<</Type/Pages/Count ${paginas}/Kids[]>>\nendobj\n% ${relleno}${"x".repeat(1_500)}\n3 0 obj\n<</Location(DGADOF/SEGOB)/Reason(Edici\xf3n con car\xe1cter oficial. Verificar en: www.dof.gob.mx)/ByteRange [0 ${CEROS} ${CEROS} ${CEROS} ] /M(D:${firmado})/Contents `;
  const cola = ">>\nendobj\ntrailer\n<</Root 1 0 R>>\n%%EOF\n";
  const b = cabeza.length, c = b + HUECO + 2, total = c + cola.length;
  const cab = cabeza.replace(`[0 ${CEROS} ${CEROS} ${CEROS} ]`, `[0 ${String(b).padStart(10, "0")} ${String(c).padStart(10, "0")} ${String(total - c).padStart(10, "0")} ]`);
  const firma = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", firmaCon.privateKey, unir(latin1(cab), latin1(cola))));
  const spki = new Uint8Array(await crypto.subtle.exportKey("spki", certificadoDe.publicKey));
  const hex = [...pkcs7(spki, firma)].map((x) => x.toString(16).padStart(2, "0")).join("").padEnd(HUECO, "0");
  return latin1(`${cab}<${hex}>${cola}`);
}
const leerFirma = async (b, parte) => (await analizarPdf(b, parte)).firma;
const sha256 = async (b) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", b))].map((x) => x.toString(16).padStart(2, "0")).join("");

// --- El índice del SIDOF -------------------------------------------------------------------------------------------------------
const nota = (codNota, titulo, { fecha = "14-12-2026", poder = "PODER EJECUTIVO", organo = "SECRETARIA DE HACIENDA Y CREDITO PUBLICO", pagina = 6, orden = 1, tipo = "null", estado = 2 } = {}) =>
  ({ codNota, titulo, codSeccion: "UNICA", fecha, codDiario: 331485, existeHtml: "S", existeDoc: "S", existeImagen: "S", tipoNota: tipo, estado, pagina, paginaHasta: 0, nombreCodOrgaUno: poder, codOrgaUno: "PE", ...(organo ? { codOrgaDos: organo } : {}), orden, existePdf: "S" });
const respuesta = ({ MAT = [], VES = [], EXT = [], imagenes = [] } = {}) => ({ messageCode: 200, response: "OK", NotasExtraordinarias: EXT, imagenesDiario: imagenes.map((e) => ({ [e]: true })), NotasVespertinas: VES, NotasMatutinas: MAT, audioSumario: [] });
// La entrada sin título que el índice pone antes de las notas de cada dependencia: un encabezado, no una nota.
const encabezado = (codNota, organo, orden) => { const n = nota(codNota, "", { organo, orden }); delete n.titulo; n.existeDoc = "N"; return n; };
const MAT_14 = [
  encabezado(5807516, "SECRETARIA DE GOBERNACION", 1),
  nota(5807517, "Aviso por el que se da a conocer el extracto de la solicitud de registro constitutivo como asociación religiosa.", { organo: "SECRETARIA DE GOBERNACION", pagina: 6, orden: 2 }),
  nota(5807520, "Resolución por la que se autoriza la constitución de una Empresa de Participación Estatal Mayoritaria denominada Inversión Mixta Puente Nuevo Laredo, S.A. de C.V.", { pagina: 9, orden: 4 }),
  nota(5807574, "Aviso REF:582450", { poder: "AVISOS JUDICIALES Y GENERALES", organo: null, pagina: 142, orden: 59, tipo: "AVISO", estado: -9 }),
];
const VES_14 = [nota(5807600, "Decreto por el que se reforma el artículo 27 del Código Fiscal de la Federación.", { pagina: 2, orden: 1 })];

describe("lo que se entiende del índice del SIDOF", () => {
  test("cada nota con su edición, su código, el poder y la dependencia, su página; y qué ediciones tienen ejemplar", () => {
    const i = interpretarIndice(respuesta({ MAT: MAT_14, VES: VES_14, imagenes: ["MAT"] }), "2026-12-14");
    assert.deepEqual(i.ejemplares, ["MAT"]);
    assert.deepEqual(i.notas.map((n) => [n.codigo, n.edicion, n.poder, n.organo, n.pagina, n.tipo]), [
      [5807517, "MAT", "PODER EJECUTIVO", "SECRETARIA DE GOBERNACION", 6, null],
      [5807520, "MAT", "PODER EJECUTIVO", "SECRETARIA DE HACIENDA Y CREDITO PUBLICO", 9, null],
      [5807574, "MAT", "AVISOS JUDICIALES Y GENERALES", null, 142, "AVISO"],
      [5807600, "VES", "PODER EJECUTIVO", "SECRETARIA DE HACIENDA Y CREDITO PUBLICO", 2, null],
    ]);
  });
  test("los encabezados de cada dependencia se cuentan y no son notas", () => assert.equal(interpretarIndice(respuesta({ MAT: MAT_14 }), "2026-12-14").encabezados, 1));
  test("un día sin publicación es un índice vacío, no un error", () => assert.deepEqual(interpretarIndice(respuesta(), "2026-11-28"), { fecha: "2026-11-28", notas: [], ejemplares: [], encabezados: 0, otraFecha: [] }));
  test("una respuesta que no es la esperada no es una lectura", () => {
    assert.throws(() => interpretarIndice({ messageCode: 500 }, "2026-12-14"), /messageCode 200/);
    assert.throws(() => interpretarIndice({ ...respuesta(), NotasVespertinas: undefined }, "2026-12-14"), /NotasVespertinas/);
    assert.throws(() => interpretarIndice(respuesta({ MAT: [{ titulo: "Sin código" }] }), "2026-12-14"), /sin código/);
    assert.throws(() => interpretarIndice(respuesta({ MAT: [encabezado(1, "A", 1), encabezado(2, "B", 2)] }), "2026-12-14"), /ninguna de las 2 entradas/);
    assert.throws(() => interpretarIndice(respuesta({ MAT: [nota(1, "Otra fecha", { fecha: "13-12-2026" }), nota(2, "Otra más", { fecha: "13-12-2026" }), nota(3, "Del día")] }), "2026-12-14"), /2 de las 3 notas del índice de 2026-12-14 dicen ser de otro día/);
  });
  test("una nota suelta que dice ser de otro día se guarda en el día y la edición donde la pone el índice", () => {
    // Como la 5795472: en la página 246 del matutino del 4 de agosto de 2026, con fecha del 3.
    const i = interpretarIndice(respuesta({ MAT: [nota(10, "Decreto del día."), nota(5795472, "COMISION NACIONAL BANCARIA Y DE VALORES - REF:579109", { fecha: "13-12-2026", pagina: 246 })] }), "2026-12-14");
    assert.deepEqual([i.notas.map((x) => [x.codigo, x.fecha, x.edicion, x.pagina]), i.otraFecha], [[[10, "2026-12-14", "MAT", 6], [5795472, "2026-12-14", "MAT", 246]], [5795472]]);
  });
  test("las fechas son las de la Ciudad de México (UTC−6) y los nombres, los del DOF", () => {
    assert.deepEqual([fechaMx(Date.parse("2026-12-15T05:59:59Z")), fechaMx(Date.parse("2026-12-15T06:00:00Z"))], ["2026-12-14", "2026-12-15"]);
    assert.equal(archivoEjemplar("2026-12-14", "MAT"), "14122026-MAT.pdf");
    assert.equal(urlEjemplar("2026-12-11", "VES"), "https://dof.gob.mx/abrirPDF.php?archivo=11122026-VES.pdf&anio=2026&repo=");
    assert.equal(urlNota(5807517, "2026-12-14"), "https://dof.gob.mx/nota_detalle.php?codigo=5807517&fecha=14/12/2026");
  });
});

describe("la firma del ejemplar", () => {
  test("se leen el instante, el lugar y el motivo, y la firma se verifica con el certificado que trae", async () => {
    const pdf = await ejemplar();
    const a = await analizarPdf(pdf);
    assert.deepEqual(a.firma, { firmado_en: "2026-12-14T06:02:28.000Z", lugar: "DGADOF/SEGOB", motivo: "Edición con carácter oficial. Verificar en: www.dof.gob.mx", cubre_todo: true, algoritmo: "RSA con SHA-1", verificada: true });
    assert.deepEqual([a.paginas, a.bytes, a.sha256], [3, pdf.length, await sha256(pdf)]);
  });
  test("por partes da lo mismo que entero, también con un archivo de más de 2 MB en trozos chicos y disparejos", async () => {
    const pdf = await ejemplar({ paginas: 512, relleno: "x".repeat(3_500_000) });
    const entero = await analizarPdf(pdf, pdf.length);
    for (const parte of [1, 4_093, 65_536]) assert.deepEqual(await analizarPdf(pdf, parte === 1 ? 777_777 : parte), entero);
    assert.deepEqual([entero.paginas, entero.firma.verificada, entero.sha256], [512, true, await sha256(pdf)]);
  });
  test("lo que no empieza como PDF se rechaza en la primera parte", async () => {
    await assert.rejects(analizarPdf(latin1(`<script> self.location=('x'); </script>${" ".repeat(2_000)}`)), /no es un PDF/);
  });
  test("un solo byte cambiado en lo firmado, o una firma hecha con otra llave, no se verifica", async () => {
    const pdf = await ejemplar(); pdf[100] ^= 1;
    assert.equal((await leerFirma(pdf)).verificada, false);
    assert.equal((await leerFirma(await ejemplar({ firmaCon: OTRAS, certificadoDe: LLAVES }))).verificada, false);
  });
  test("un PDF sin firma no tiene firma que leer", async () => assert.equal(await leerFirma(latin1(`%PDF-1.4\n${"x".repeat(2_000)}\n%%EOF\n`)), null));
});

/** El DOF de mentira: índices por día (DD-MM-AAAA) y ejemplares por nombre de archivo. */
function dof(m) {
  const s = { indices: new Map(), pdfs: new Map(), noPdf: new Set(), corto: new Set(), pedidosIndice: [], pedidosPdf: [], pedidosDireccion: [], repos: [], sidofFalla: false };
  m.externo(SIDOF_BASE, async (url) => {
    const dia = url.slice(SIDOF_BASE.length); s.pedidosIndice.push(dia);
    if (s.sidofFalla) return new Response("error", { status: 500 });
    return Response.json(s.indices.get(dia) ?? respuesta());
  });
  m.externo(DOF_BASE, async (url) => {
    const u = new URL(url);
    // nota_to_pdf.php da la dirección del ejemplar, como el botón del índice; los de años pasados están en repositorio/.
    if (u.pathname === "/nota_to_pdf.php") {
      const [d, me, a] = u.searchParams.get("fecha").split("/"), archivo = `${d}${me}${a}-${u.searchParams.get("edicion")}.pdf`; s.pedidosDireccion.push(archivo);
      const html = s.pdfs.has(archivo) || s.noPdf.has(archivo) ? `<script> self.location=('abrirPDF.php?archivo=${archivo}&anio=${a}&repo=${a < "2026" ? "repositorio/" : ""}'); </script><html></html>` : "<html><body></body></html>";
      return new Response(html, { headers: { "content-type": "text/html" } });
    }
    const archivo = u.searchParams.get("archivo"); s.pedidosPdf.push(archivo); s.repos.push(u.searchParams.get("repo"));
    if (s.segundosPorPdf) m.avanzar(s.segundosPorPdf * 1000); // lo que tarda en bajar, en el reloj de la prueba
    if (s.noPdf.has(archivo)) { const html = latin1(`<html>${" ".repeat(2_000)}</html>`); return new Response(html, { headers: { "content-type": "text/html", "content-length": String(html.length) } }); }
    const pdf = s.pdfs.get(archivo);
    if (!pdf) return new Response("no", { status: 404 });
    // Por partes, como llega por la red, y con su longitud declarada; `corto` entrega menos de lo que declara.
    const entrega = s.corto.has(archivo) ? pdf.subarray(0, pdf.length - 100) : pdf;
    let i = 0;
    const cuerpo = new ReadableStream({ pull(c) { if (i >= entrega.length) return c.close(); c.enqueue(entrega.slice(i, i + 65_536)); i += 65_536; } });
    return new Response(cuerpo, { headers: { "content-type": "application/pdf", "content-length": String(pdf.length) } });
  });
  return s;
}

describe("la fuente completa: índice, ejemplares, latencia, pulso y rutas", () => {
  let mundo;
  afterEach(() => mundo?.desmontar());
  const INICIO = "2026-12-14T15:00:00.000Z"; // 09:00 en la Ciudad de México
  const filasDe = async (sql) => (await mundo.env.DB_PLATAFORMA.prepare(sql).all()).results;
  const leidas = async () => filasDe("SELECT leido_en, ok, items, nuevos, detalle FROM fuentes_lecturas WHERE dato = 'dof-diario' ORDER BY leido_en");
  /** Como en producción: cada minuto el pulso, la lectura (cada 5) y luego el custodio, que baja lo anunciado. */
  // El custodio corre después de la lectura, unos segundos más tarde: como en producción, donde va en su propio hilo.
  const custodios = [];
  afterEach(() => { custodios.length = 0; });
  const correr = (n) => mundo.correr(n, [DOF_DIARIO], async (minuto) => { mundo.avanzar(5_000); custodios.push(await custodiarPendientes(mundo.env, minuto, { fetchImpl: mundo.interno })); });

  test("está en el catálogo: escalón 2, por evento, cada 5 minutos y con su toma", async () => {
    mundo = await montar(INICIO);
    const f = FUENTES.find((x) => x.ficha.dato === "dof-diario");
    assert.equal(f, DOF_DIARIO);
    assert.deepEqual([f.ficha.escalon, f.ficha.fuente_tipo, f.ficha.cadencia_ms, f.ficha.ruta_toma, cabeEnElCupo(f.ficha)], [2, "evento", 300_000, "/api/v1/dof/hoy", true]);
    const catalogo = await mundo.api("/api/v1/fuentes");
    assert.ok(JSON.stringify(catalogo).includes("dof-diario"));
  });

  test("la primera lectura guarda las notas y anuncia el ejemplar; el custodio lo guarda tal cual, sin latencia; luego no se vuelve a bajar", async () => {
    mundo = await montar(INICIO); const s = dof(mundo);
    const pdf = await ejemplar({ paginas: 156 });
    s.indices.set("14-12-2026", respuesta({ MAT: MAT_14, imagenes: ["MAT"] })); s.pdfs.set("14122026-MAT.pdf", pdf);
    const [r] = await correr(1);
    assert.deepEqual([r.refrescos, r.observaciones, r.fallas], [1, 3, []]);
    assert.match((await leidas())[0].detalle, /3 notas \(MAT\), 3 nuevas; ejemplares por bajar: 2026-12-14 MAT \(sin latencia: el observatorio no estaba mirando\)/);
    assert.match(custodios[0], /^ejemplar 2026-12-14 MAT guardado \(.* MB, firmado 06:02:28 UTC, firma verificada\)$/);
    const [e] = await filasDe("SELECT fecha, edicion, archivo, bytes, sha256, paginas, firmado_en, firma_lugar, firma_cubre_todo, firma_algoritmo, firma_verificada, latencia_s FROM dof_ejemplares");
    assert.deepEqual({ ...e }, { fecha: "2026-12-14", edicion: "MAT", archivo: "14122026-MAT.pdf", bytes: pdf.length, sha256: await sha256(pdf), paginas: 156, firmado_en: "2026-12-14T06:02:28.000Z", firma_lugar: "DGADOF/SEGOB", firma_cubre_todo: 1, firma_algoritmo: "RSA con SHA-1", firma_verificada: 1, latencia_s: null });
    const guardado = await mundo.env.DATOS.get("dof/ejemplares/2026/12/14122026-MAT.pdf");
    assert.deepEqual([Buffer.compare(Buffer.from(guardado.body), Buffer.from(pdf)), guardado.customMetadata.origen], [0, "https://dof.gob.mx/abrirPDF.php?archivo=14122026-MAT.pdf&anio=2026&repo="]);
    assert.equal((await filasDe("SELECT COUNT(*) AS n FROM dof_pendientes"))[0].n, 0);

    await correr(5);
    assert.deepEqual([s.pedidosIndice.length, s.pedidosPdf.length], [2, 1]);
    const l = await leidas();
    assert.deepEqual([l.length, l[1].nuevos, l[1].items], [2, 1, 3], "la segunda lectura cuenta el ejemplar que entró desde la anterior");
    assert.match(l[1].detalle, /entró 2026-12-14 MAT \(.* MB, firma verificada\)$/);
    assert.equal((await filasDe("SELECT COUNT(*) AS n FROM dof_notas"))[0].n, 3);
  });

  test("con el observatorio mirando, la vespertina entra con su latencia desde la firma y se reporta al pulso como evento", async () => {
    mundo = await montar("2026-12-14T23:40:00.000Z"); const s = dof(mundo); // 17:40 en la Ciudad de México
    s.indices.set("14-12-2026", respuesta({ MAT: MAT_14, imagenes: ["MAT"] })); s.pdfs.set("14122026-MAT.pdf", await ejemplar());
    await correr(6); // lee a las 23:40 y a las 23:45: la matutina entra sin latencia
    // El DOF firma la vespertina a las 17:48:17 y la publica; la lectura de las 17:50 la anuncia y el custodio la baja ese minuto.
    s.indices.set("14-12-2026", respuesta({ MAT: MAT_14, VES: VES_14, imagenes: ["MAT", "VES"] })); s.pdfs.set("14122026-VES.pdf", await ejemplar({ firmado: "20261214174817-06'00'", paginas: 36 }));
    await correr(10);
    const [ves] = await filasDe("SELECT firmado_en, latencia_s, firma_verificada FROM dof_ejemplares WHERE edicion = 'VES'");
    assert.deepEqual({ ...ves }, { firmado_en: "2026-12-14T23:48:17.000Z", latencia_s: 108, firma_verificada: 1 });
    const reportes = mundo.pedidos.filter((p) => p.metodo === "POST" && p.ruta === "/dpm/v1/resumenes" && p.cuerpo.resumenes[0].dato === "dof-diario");
    const conEvento = reportes.filter((p) => p.cuerpo.resumenes[0].eventos);
    assert.equal(conEvento.length, 1, "la matutina entró sin latencia: no es evento; la vespertina, sí, una sola vez");
    // Se reporta en la lectura siguiente a su custodia: la de las 23:55.
    assert.deepEqual([conEvento[0].cuerpo.resumenes[0].eventos, conEvento[0].cuerpo.resumenes[0].latencia_fuente_max_ms, conEvento[0].cuerpo.resumenes[0].minuto], [1, 108_000, "2026-12-14T23:55:00.000Z"]);
    assert.equal(conEvento[0].estado, 200, "el pulso aceptó el reporte con el evento");
  });

  test("lo que baja el relleno del histórico no cuenta como observación de la lectura del día", async () => {
    mundo = await montar(INICIO); const s = dof(mundo);
    s.indices.set("14-12-2026", respuesta({ MAT: MAT_14 }));
    s.indices.set("10-12-2026", respuesta({ MAT: [nota(5805001, "Acuerdo del 10.", { fecha: "10-12-2026" })], imagenes: ["MAT"] })); s.pdfs.set("10122026-MAT.pdf", await ejemplar());
    await mundo.env.DB_PLATAFORMA.prepare("INSERT INTO dof_relleno (id, siguiente, hasta, activo, cada_min) VALUES (1, '2026-12-10', '2026-12-10', 1, 1)").run();
    await correr(1);
    mundo.avanzar(10_000); await rellenarDof(mundo.env, new Date(mundo.ahora()), { fetchImpl: mundo.interno });
    assert.equal((await filasDe("SELECT COUNT(*) AS n FROM dof_ejemplares WHERE fecha = '2026-12-10'"))[0].n, 1);
    await correr(5);
    const l = await leidas();
    assert.deepEqual([l[1].nuevos, /entró/.test(l[1].detalle)], [0, false]);
  });

  test("en la primera hora del día también se mira el día anterior", async () => {
    mundo = await montar("2026-12-15T06:00:00.000Z"); const s = dof(mundo);
    await correr(1);
    assert.deepEqual(s.pedidosIndice, ["14-12-2026", "15-12-2026"]);
    mundo.poner(Date.parse("2026-12-15T07:00:00.000Z")); s.pedidosIndice.length = 0;
    await correr(1);
    assert.deepEqual(s.pedidosIndice, ["15-12-2026"]);
  });

  test("un ejemplar que el DOF no da, o no entrega como PDF, o entrega incompleto, no tumba nada, no deja nada guardado y se reintenta con pausa", async () => {
    mundo = await montar(INICIO); const s = dof(mundo);
    s.indices.set("14-12-2026", respuesta({ MAT: MAT_14, EXT: [nota(5807700, "Decreto extraordinario.", { pagina: 2 })], imagenes: ["MAT", "EXT"] }));
    s.noPdf.add("14122026-MAT.pdf");
    const [r] = await correr(1);
    assert.deepEqual([r.refrescos, r.fallas], [1, []]);
    assert.match(custodios[0], /2026-12-14 MAT: falla 1, se reintenta 15:02 UTC \(14122026-MAT\.pdf: no es un PDF/);
    assert.match(custodios[0], /2026-12-14 EXT: falla 1, se reintenta 15:02 UTC \(el DOF no da dirección para el ejemplar 14122026-EXT\.pdf\)/);
    assert.equal((await filasDe("SELECT COUNT(*) AS n FROM dof_notas WHERE edicion = 'EXT'"))[0].n, 1);
    assert.deepEqual([s.pedidosPdf, (await filasDe("SELECT COUNT(*) AS n FROM dof_ejemplares"))[0].n, mundo.env.DATOS.objetos.size], [["14122026-MAT.pdf"], 0, 0]);
    // Llega incompleto: tampoco queda nada.
    s.noPdf.delete("14122026-MAT.pdf"); s.pdfs.set("14122026-MAT.pdf", await ejemplar()); s.corto.add("14122026-MAT.pdf");
    await correr(2);
    assert.match(custodios.join(" | "), /2026-12-14 MAT: falla 2, se reintenta 15:06 UTC \(14122026-MAT\.pdf: llegaron \d+ de \d+ bytes\)/);
    assert.deepEqual([(await filasDe("SELECT COUNT(*) AS n FROM dof_ejemplares"))[0].n, mundo.env.DATOS.objetos.size], [0, 0]);
    // Y cuando llega bien, entra; la extraordinaria sin dirección acaba como faltante tras ocho intentos.
    s.corto.delete("14122026-MAT.pdf");
    await correr(4 * 60);
    assert.deepEqual([(await filasDe("SELECT edicion, firma_verificada FROM dof_ejemplares")).map((e) => [e.edicion, e.firma_verificada]), mundo.env.DATOS.objetos.size], [[["MAT", 1]], 1]);
    assert.deepEqual((await filasDe("SELECT fecha, edicion, intentos FROM dof_faltantes")).map((f) => [f.fecha, f.edicion, f.intentos]), [["2026-12-14", "EXT", 8]]);
    assert.equal((await filasDe("SELECT COUNT(*) AS n FROM dof_pendientes"))[0].n, 0);
  });

  test("si el SIDOF falla, la lectura falla y no se guarda nada", async () => {
    mundo = await montar(INICIO); const s = dof(mundo); s.sidofFalla = true;
    const [r] = await correr(1);
    assert.deepEqual([r.refrescos, r.fallas.length], [0, 1]);
    assert.match(r.fallas[0], /SIDOF respondió 500/);
    assert.equal((await filasDe("SELECT COUNT(*) AS n FROM dof_notas"))[0].n, 0);
  });

  test("las rutas: el día con sus ediciones y notas, el ejemplar byte a byte, la búsqueda y la serie", async () => {
    mundo = await montar(INICIO); const s = dof(mundo);
    const pdf = await ejemplar({ paginas: 156 });
    s.indices.set("14-12-2026", respuesta({ MAT: MAT_14, VES: VES_14, imagenes: ["MAT"] })); s.pdfs.set("14122026-MAT.pdf", pdf);
    await correr(1);

    const hoy = await mundo.api("/api/v1/dof/hoy");
    assert.deepEqual([hoy.fecha, hoy.total, hoy.url_oficial, hoy.procedencia.escalon.numero], ["2026-12-14", 4, "https://dof.gob.mx/index.php?year=2026&month=12&day=14", 2]);
    assert.deepEqual(hoy.ediciones.map((e) => [e.edicion, e.notas, e.publicaciones, e.avisos, e.ejemplar?.paginas ?? null, e.ejemplar?.firma.verificada ?? null]), [["MAT", 3, 2, 1, 156, true], ["VES", 1, 1, 0, null, null]]);
    assert.deepEqual(hoy.notas.filter((n) => n.aviso).map((n) => n.codigo), [5807574]);
    assert.equal(hoy.ediciones[0].ejemplar.url, `${API}/api/v1/dof/ejemplar/2026-12-14/MAT`);
    const hacienda = hoy.notas.find((n) => n.codigo === 5807520);
    assert.deepEqual([hacienda.url_oficial, hacienda.url_ejemplar], ["https://dof.gob.mx/nota_detalle.php?codigo=5807520&fecha=14/12/2026", `${API}/api/v1/dof/ejemplar/2026-12-14/MAT#page=9`]);
    assert.equal(hoy.notas.find((n) => n.codigo === 5807600).url_ejemplar, null, "la vespertina aún no tiene ejemplar en custodia");

    const r = await mundo.interno(`${API}/api/v1/dof/ejemplar/2026-12-14/MAT`);
    assert.deepEqual([r.status, r.headers.get("content-type"), r.headers.get("x-sha256"), r.headers.get("content-disposition")], [200, "application/pdf", await sha256(pdf), 'inline; filename="14122026-MAT.pdf"']);
    assert.equal(Buffer.compare(Buffer.from(await r.arrayBuffer()), Buffer.from(pdf)), 0);
    assert.equal((await mundo.interno(`${API}/api/v1/dof/ejemplar/2026-12-14/VES`)).status, 404);

    const busqueda = await mundo.api("/api/v1/dof/notas?q=nuevo%20laredo");
    assert.deepEqual([busqueda.total, busqueda.notas.map((n) => n.codigo)], [1, [5807520]]);
    assert.deepEqual((await mundo.api("/api/v1/dof/notas?organo=gobernacion")).notas.map((n) => n.codigo), [5807517]);
    assert.equal((await mundo.api("/api/v1/dof/notas?q=%25%25")).total, 0, "una búsqueda hecha solo de signos no encuentra nada");
    // Sin acentos, sin mayúsculas y palabra por palabra, en cualquier orden.
    for (const q of ["resolucion", "RESOLUCIÓN", "laredo nuevo", "participación estatal"]) assert.deepEqual((await mundo.api(`/api/v1/dof/notas?q=${encodeURIComponent(q)}`)).notas.map((n) => n.codigo), [5807520], q);
    assert.equal((await mundo.api("/api/v1/dof/notas?q=laredo%20tijuana")).total, 0, "cada palabra debe aparecer");
    assert.deepEqual((await mundo.api("/api/v1/dof/notas?organo=Secretar%C3%ADa%20de%20Gobernaci%C3%B3n")).notas.map((n) => n.codigo), [5807517]);
    // Una nota guardada antes de la columna en plano: se encuentra con su título original y, ya completada, también sin acentos.
    await mundo.env.DB_PLATAFORMA.prepare("INSERT INTO dof_notas (codigo, fecha, edicion, titulo, visto_en) VALUES (5700001, '2026-08-01', 'MAT', 'Resolución Miscelánea Fiscal para 2026', '2026-08-01T12:00:00Z')").run();
    assert.equal((await mundo.api("/api/v1/dof/notas?q=miscelanea")).total, 0);
    assert.deepEqual((await mundo.api("/api/v1/dof/notas?q=2026")).notas.map((n) => n.codigo), [5700001], "mientras, se compara con el título original");
    assert.deepEqual([await completarTitulosPlanos(mundo.env.DB_PLATAFORMA), await completarTitulosPlanos(mundo.env.DB_PLATAFORMA)], [1, 0]);
    assert.deepEqual((await mundo.api("/api/v1/dof/notas?q=miscelanea%20fiscal")).notas.map((n) => n.codigo), [5700001]);

    const dia = await mundo.api("/api/v1/dof/dia/2026-12-13");
    assert.deepEqual([dia.total, dia.ediciones, dia.leido.primera_lectura], [0, [], null]);
    const serie = await mundo.api("/api/v1/dof/serie?dias=7");
    assert.deepEqual(serie.dias.map((d) => [d.fecha, d.notas, d.ejemplares.map((e) => [e.edicion, e.firma_verificada])]), [["2026-12-14", { MAT: 3, VES: 1 }, [["MAT", true]]]]);
  });
});

describe("una lista de notas de más de cien días distintos", () => {
  let mundo;
  afterEach(() => mundo?.desmontar());
  test("se entrega completa, y dice qué días tienen ejemplar en custodia (la base admite a lo más 100 variables por consulta)", async () => {
    mundo = await montar("2026-12-15T12:00:00.000Z");
    const db = mundo.env.DB_PLATAFORMA, n = 130, s = [], dia = (i) => new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10);
    for (let i = 0; i < n; i++) s.push(db.prepare("INSERT INTO dof_notas (codigo, fecha, edicion, seccion, poder, organo, titulo, titulo_plano, pagina, orden, visto_en) VALUES (?, ?, 'MAT', 'UNICA', 'PODER EJECUTIVO', 'BANCO DE MEXICO', ?, ?, 5, 1, '2026-12-15T12:00:00Z')").bind(6200000 + i, dia(i), "TIPO de cambio para solventar obligaciones denominadas en moneda extranjera pagaderas en la República Mexicana.", "tipo de cambio para solventar obligaciones denominadas en moneda extranjera pagaderas en la republica mexicana"));
    s.push(db.prepare("INSERT INTO dof_ejemplares (fecha, edicion, archivo, clave_r2, bytes, sha256, capturado_en, origen) VALUES (?, 'MAT', 'x.pdf', 'dof/x.pdf', 10, ?, '2026-12-15T12:00:00Z', 'https://dof.gob.mx/x.pdf')").bind(dia(7), "a".repeat(64)));
    await db.batch(s);
    const r = await mundo.api("/api/v1/dof/notas?q=tipo%20de%20cambio&limite=200");
    assert.equal(r.total, n); assert.equal(r.notas.length, n); assert.equal(new Set(r.notas.map((x) => x.fecha)).size, n);
    assert.deepEqual(r.notas.filter((x) => x.url_ejemplar).map((x) => [x.fecha, x.url_ejemplar]), [[dia(7), `${API}/api/v1/dof/ejemplar/${dia(7)}/MAT#page=5`]]);
  });
});

describe("el relleno del histórico", () => {
  let mundo;
  afterEach(() => mundo?.desmontar());
  const AHORA = "2026-12-15T12:00:00.000Z";
  const filasDe = async (sql) => (await mundo.env.DB_PLATAFORMA.prepare(sql).all()).results;
  const estado = async () => ({ ...(await filasDe("SELECT siguiente, activo, dias, ejemplares, fallas_seguidas, reanudar_en, ocupado_hasta, terminado_en FROM dof_relleno"))[0] });
  const turno = () => rellenarDof(mundo.env, new Date(mundo.ahora()), { fetchImpl: mundo.interno });
  const arrancar = (siguiente, hasta, cada = 1) => mundo.env.DB_PLATAFORMA.prepare("INSERT INTO dof_relleno (id, siguiente, hasta, activo, cada_min, iniciado_en) VALUES (1, ?, ?, 1, ?, ?)").bind(siguiente, hasta, cada, AHORA).run();
  /** Una semana del DOF de mentira: el viernes 11 con matutina y vespertina, el jueves 10 y el miércoles 9 con matutina, el
   *  fin de semana sin publicación. */
  async function semana(s) {
    const dia = (f, codigo, eds) => s.indices.set(f, respuesta({ MAT: [nota(codigo, `Acuerdo del ${f}.`, { fecha: f })], ...(eds.includes("VES") ? { VES: [nota(codigo + 1, `Decreto vespertino del ${f}.`, { fecha: f })] } : {}), imagenes: eds }));
    dia("11-12-2026", 5806001, ["MAT", "VES"]); dia("10-12-2026", 5805001, ["MAT"]); dia("09-12-2026", 5804001, ["MAT"]);
    for (const [f, ed, firmado] of [["11122026", "MAT", "20261211000210-06'00'"], ["11122026", "VES", "20261211174817-06'00'"], ["10122026", "MAT", "20261210000155-06'00'"], ["09122026", "MAT", "20261209000301-06'00'"]]) s.pdfs.set(`${f}-${ed}.pdf`, await ejemplar({ firmado }));
  }

  test("va hacia atrás: los días sin publicación pasan en el mismo turno, y baja días con ejemplares mientras el turno lleve menos de 40 segundos", async () => {
    mundo = await montar(AHORA); const s = dof(mundo); await semana(s); await arrancar("2026-12-13", "2026-12-09");
    s.segundosPorPdf = 15; // cada ejemplar tarda 15 s en bajar: el 11 (dos ejemplares, 30 s) y el 10 (45 s); el 9 ya no cabe
    assert.match(await turno(), /^2026-12-13: 0 notas \| 2026-12-12: 0 notas \| 2026-12-11: 2 notas; MAT .* firma verificada; VES .* \| 2026-12-10: 1 notas; MAT .*$/);
    assert.deepEqual(await estado(), { siguiente: "2026-12-09", activo: 1, dias: 4, ejemplares: 3, fallas_seguidas: 0, reanudar_en: null, ocupado_hasta: null, terminado_en: null });
    mundo.avanzar(60_000); await turno();
    assert.deepEqual((await estado()).siguiente, "2026-12-08");
    mundo.avanzar(60_000); assert.match(await turno(), /^terminado: 5 días, 4 ejemplares$/);
    assert.equal((await estado()).activo, 0);
    mundo.avanzar(60_000); assert.equal(await turno(), "nada");
    const ej = await filasDe("SELECT fecha, edicion, latencia_s, firma_verificada, origen FROM dof_ejemplares ORDER BY fecha, edicion");
    assert.deepEqual(ej.map((e) => [e.fecha, e.edicion, e.latencia_s, e.firma_verificada]), [["2026-12-09", "MAT", null, 1], ["2026-12-10", "MAT", null, 1], ["2026-12-11", "MAT", null, 1], ["2026-12-11", "VES", null, 1]]);
    assert.equal(ej[0].origen, "https://dof.gob.mx/abrirPDF.php?archivo=09122026-MAT.pdf&anio=2026&repo=");
    assert.equal((await filasDe("SELECT COUNT(*) AS n FROM dof_notas"))[0].n, 4);
    assert.equal(mundo.pedidos.filter((p) => p.ruta.startsWith("/dpm/")).length, 0, "lo rellenado no se reporta al pulso");
  });

  test("los ejemplares de años pasados se bajan de donde el DOF dice que están", async () => {
    mundo = await montar(AHORA); const s = dof(mundo);
    s.indices.set("28-12-2016", respuesta({ MAT: [nota(5467001, "Decreto de 2016.", { fecha: "28-12-2016" })], imagenes: ["MAT"] })); s.pdfs.set("28122016-MAT.pdf", await ejemplar({ firmado: "20161228000200-06'00'" }));
    await arrancar("2016-12-28", "2016-12-28");
    await turno();
    assert.deepEqual([s.repos, (await filasDe("SELECT origen FROM dof_ejemplares"))[0].origen], [["repositorio/"], "https://dof.gob.mx/abrirPDF.php?archivo=28122016-MAT.pdf&anio=2016&repo=repositorio/"]);
  });

  test("con cada_min = 2 corre en los minutos pares, y otro turno en curso no se pisa", async () => {
    mundo = await montar("2026-12-15T12:01:00.000Z"); const s = dof(mundo); await semana(s); await arrancar("2026-12-11", "2026-12-09", 2);
    assert.equal(await turno(), "nada");
    mundo.avanzar(60_000);
    await mundo.env.DB_PLATAFORMA.prepare("UPDATE dof_relleno SET ocupado_hasta = ?").bind("2026-12-15T12:05:00.000Z").run();
    assert.equal(await turno(), "otro turno sigue en curso");
    mundo.poner(Date.parse("2026-12-15T12:06:00.000Z"));
    assert.match(await turno(), /^2026-12-11: 2 notas/);
  });

  test("un ejemplar que no baja se reintenta con pausa y, al tercer turno, queda como faltante y se sigue", async () => {
    mundo = await montar(AHORA); const s = dof(mundo); await semana(s); s.noPdf.add("10122026-MAT.pdf"); s.pdfs.delete("10122026-MAT.pdf");
    await arrancar("2026-12-10", "2026-12-09");
    assert.match(await turno(), /2026-12-10: 1 notas; 1 ejemplares fallaron, se reintenta/);
    let e = await estado();
    assert.deepEqual([e.siguiente, e.fallas_seguidas, e.reanudar_en], ["2026-12-10", 1, "2026-12-15T12:05:00.000Z"]);
    mundo.avanzar(60_000); assert.equal(await turno(), "nada", "en pausa");
    mundo.poner(Date.parse("2026-12-15T12:05:00.000Z")); await turno();
    e = await estado(); assert.deepEqual([e.siguiente, e.fallas_seguidas, e.reanudar_en], ["2026-12-10", 2, "2026-12-15T12:15:00.000Z"]);
    mundo.poner(Date.parse("2026-12-15T12:15:00.000Z"));
    assert.match(await turno(), /1 ejemplares quedan como faltantes tras 3 intentos/);
    e = await estado(); assert.deepEqual([e.siguiente, e.fallas_seguidas, e.reanudar_en], ["2026-12-08", 0, null], "y sigue con el día anterior en el mismo turno");
    assert.deepEqual((await filasDe("SELECT fecha, edicion, intentos FROM dof_faltantes")).map((f) => [f.fecha, f.edicion, f.intentos]), [["2026-12-10", "MAT", 3]]);
    const c = await mundo.api("/api/v1/dof/cobertura");
    assert.deepEqual([c.faltantes.length, c.relleno.siguiente, c.relleno.activo], [1, "2026-12-08", true]);
  });

  test("si el índice no llega, el día no se salta: se espera y se vuelve a intentar", async () => {
    mundo = await montar(AHORA); const s = dof(mundo); await semana(s); s.sidofFalla = true;
    await arrancar("2026-12-11", "2026-12-09");
    assert.match(await turno(), /2026-12-11: el índice no llegó, se espera/);
    for (let k = 0; k < 4; k++) { mundo.poner(Date.parse((await estado()).reanudar_en)); await turno(); }
    const e = await estado();
    assert.deepEqual([e.siguiente, e.fallas_seguidas, e.reanudar_en], ["2026-12-11", 5, "2026-12-15T14:15:00.000Z"]);
    s.sidofFalla = false; mundo.poner(Date.parse(e.reanudar_en));
    assert.match(await turno(), /^2026-12-11: 2 notas/);
    assert.equal((await estado()).fallas_seguidas, 0);
  });

  test("la cobertura dice desde y hasta qué día, cuánto pesa lo guardado y cuántas firmas se verificaron", async () => {
    mundo = await montar(AHORA); const s = dof(mundo); await semana(s); await arrancar("2026-12-11", "2026-12-09");
    for (let k = 0; k < 3; k++) { await turno(); mundo.avanzar(60_000); }
    const c = await mundo.api("/api/v1/dof/cobertura");
    const bytes = (await filasDe("SELECT SUM(bytes) AS b FROM dof_ejemplares"))[0].b;
    assert.deepEqual([c.desde, c.hasta, c.dias_leidos, c.dias_con_notas, c.notas], ["2026-12-09", "2026-12-11", 3, 3, 4]);
    assert.deepEqual(c.ejemplares, { total: 4, bytes, firma_verificada: 4, firma_no_corresponde: 0, sin_firma_verificable: 0 });
    assert.deepEqual([c.relleno.siguiente, c.relleno.dias, c.relleno.ejemplares, c.relleno.bytes, c.faltantes], ["2026-12-08", 3, 4, bytes, []]);
  });
});

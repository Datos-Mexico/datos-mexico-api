// Pruebas del Diario Oficial de la Federación (src/dof/). El servicio SIDOF y el sitio del DOF son de mentira y tienen la forma
// de los reales (el índice del 14 de diciembre de 2026 y los ejemplares matutino del 14 y vespertino del 11, leídos ese día).
// Los ejemplares de mentira llevan una firma PKCS#7 de verdad, hecha aquí con una llave RSA de prueba y la misma estructura que
// la del DOF (RSA con SHA-1, sin atributos firmados, con el certificado del firmante dentro). Nada sale a la red.
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { montar, API } from "./pulso.mjs";
import { DOF_BASE, DOF_DIARIO, SIDOF_BASE, archivoEjemplar, contarPaginas, fechaMx, interpretarIndice, leerFirma, urlEjemplar, urlNota } from "../src/dof/fuente.ts";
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
  test("un día sin publicación es un índice vacío, no un error", () => assert.deepEqual(interpretarIndice(respuesta(), "2026-11-28"), { fecha: "2026-11-28", notas: [], ejemplares: [], encabezados: 0 }));
  test("una respuesta que no es la esperada no es una lectura", () => {
    assert.throws(() => interpretarIndice({ messageCode: 500 }, "2026-12-14"), /messageCode 200/);
    assert.throws(() => interpretarIndice({ ...respuesta(), NotasVespertinas: undefined }, "2026-12-14"), /NotasVespertinas/);
    assert.throws(() => interpretarIndice(respuesta({ MAT: [{ titulo: "Sin código" }] }), "2026-12-14"), /sin código/);
    assert.throws(() => interpretarIndice(respuesta({ MAT: [encabezado(1, "A", 1), encabezado(2, "B", 2)] }), "2026-12-14"), /ninguna de las 2 entradas/);
    assert.throws(() => interpretarIndice(respuesta({ MAT: [nota(1, "Otra fecha", { fecha: "13-12-2026" })] }), "2026-12-14"), /dice ser del 13-12-2026/);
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
    assert.deepEqual(await leerFirma(pdf), { firmado_en: "2026-12-14T06:02:28.000Z", lugar: "DGADOF/SEGOB", motivo: "Edición con carácter oficial. Verificar en: www.dof.gob.mx", cubre_todo: true, algoritmo: "RSA con SHA-1", verificada: true });
    assert.equal(contarPaginas(pdf), 3);
  });
  test("un solo byte cambiado en lo firmado, o una firma hecha con otra llave, no se verifica", async () => {
    const pdf = await ejemplar(); pdf[100] ^= 1;
    assert.equal((await leerFirma(pdf)).verificada, false);
    assert.equal((await leerFirma(await ejemplar({ firmaCon: OTRAS, certificadoDe: LLAVES }))).verificada, false);
  });
  test("un PDF sin firma no tiene firma que leer", async () => assert.equal(await leerFirma(latin1(`%PDF-1.4\n${"x".repeat(2_000)}\n%%EOF\n`)), null));
});

describe("la fuente completa: índice, ejemplares, latencia, pulso y rutas", () => {
  let mundo;
  afterEach(() => mundo?.desmontar());
  const INICIO = "2026-12-14T15:00:00.000Z"; // 09:00 en la Ciudad de México
  /** El DOF de mentira: índices por día (DD-MM-AAAA) y ejemplares por nombre de archivo. */
  function dof(m) {
    const s = { indices: new Map(), pdfs: new Map(), pedidosIndice: [], pedidosPdf: [], sidofFalla: false };
    m.externo(SIDOF_BASE, async (url) => {
      const dia = url.slice(SIDOF_BASE.length); s.pedidosIndice.push(dia);
      if (s.sidofFalla) return new Response("error", { status: 500 });
      return Response.json(s.indices.get(dia) ?? respuesta());
    });
    m.externo(DOF_BASE, async (url) => {
      const archivo = new URL(url).searchParams.get("archivo"); s.pedidosPdf.push(archivo);
      const pdf = s.pdfs.get(archivo);
      return pdf ? new Response(pdf, { headers: { "content-type": "application/pdf" } }) : new Response(`<script> self.location=('abrirPDF.php?archivo=${archivo}'); </script>`, { headers: { "content-type": "text/html" } });
    });
    return s;
  }
  const filasDe = async (sql) => (await mundo.env.DB_PLATAFORMA.prepare(sql).all()).results;
  const leidas = async () => filasDe("SELECT leido_en, ok, items, nuevos, detalle FROM fuentes_lecturas WHERE dato = 'dof-diario' ORDER BY leido_en");

  test("está en el catálogo: escalón 2, por evento, cada 5 minutos y con su toma", async () => {
    mundo = await montar(INICIO);
    const f = FUENTES.find((x) => x.ficha.dato === "dof-diario");
    assert.equal(f, DOF_DIARIO);
    assert.deepEqual([f.ficha.escalon, f.ficha.fuente_tipo, f.ficha.cadencia_ms, f.ficha.ruta_toma, cabeEnElCupo(f.ficha)], [2, "evento", 300_000, "/api/v1/dof/hoy", true]);
    const catalogo = await mundo.api("/api/v1/fuentes");
    assert.ok(JSON.stringify(catalogo).includes("dof-diario"));
  });

  test("la primera lectura guarda las notas y el ejemplar tal cual, sin latencia; la segunda no vuelve a bajarlo", async () => {
    mundo = await montar(INICIO); const s = dof(mundo);
    const pdf = await ejemplar({ paginas: 156 });
    s.indices.set("14-12-2026", respuesta({ MAT: MAT_14, imagenes: ["MAT"] })); s.pdfs.set("14122026-MAT.pdf", pdf);
    const [r] = await mundo.correr(1, [DOF_DIARIO]);
    assert.deepEqual([r.refrescos, r.observaciones, r.fallas], [1, 4, []]);
    const [e] = await filasDe("SELECT fecha, edicion, archivo, bytes, sha256, paginas, firmado_en, firma_lugar, firma_cubre_todo, firma_algoritmo, firma_verificada, latencia_s FROM dof_ejemplares");
    assert.deepEqual({ ...e }, { fecha: "2026-12-14", edicion: "MAT", archivo: "14122026-MAT.pdf", bytes: pdf.length, sha256: await sha256(pdf), paginas: 156, firmado_en: "2026-12-14T06:02:28.000Z", firma_lugar: "DGADOF/SEGOB", firma_cubre_todo: 1, firma_algoritmo: "RSA con SHA-1", firma_verificada: 1, latencia_s: null });
    const guardado = await mundo.env.DATOS.get("dof/ejemplares/2026/12/14122026-MAT.pdf");
    assert.deepEqual([Buffer.compare(Buffer.from(guardado.body), Buffer.from(pdf)), guardado.customMetadata.sha256], [0, await sha256(pdf)]);
    assert.match((await leidas())[0].detalle, /3 notas \(MAT\), 3 nuevas; ejemplar 2026-12-14 MAT guardado .*firma verificada, sin latencia: el observatorio no estaba mirando/);

    await mundo.correr(5, [DOF_DIARIO]);
    assert.deepEqual([s.pedidosIndice.length, s.pedidosPdf.length], [2, 1]);
    const l = await leidas();
    assert.deepEqual([l.length, l[1].nuevos, l[1].items], [2, 0, 3]);
    assert.equal((await filasDe("SELECT COUNT(*) AS n FROM dof_notas"))[0].n, 3);
  });

  test("con el observatorio mirando, la vespertina entra con su latencia desde la firma y se reporta al pulso como evento", async () => {
    mundo = await montar("2026-12-14T23:40:00.000Z"); const s = dof(mundo); // 17:40 en la Ciudad de México
    s.indices.set("14-12-2026", respuesta({ MAT: MAT_14, imagenes: ["MAT"] })); s.pdfs.set("14122026-MAT.pdf", await ejemplar());
    await mundo.correr(6, [DOF_DIARIO]); // lee a las 23:40 y a las 23:45: la matutina entra sin latencia
    // El DOF firma la vespertina a las 17:48:17 y la publica; el observatorio la ve en su lectura de las 17:50.
    s.indices.set("14-12-2026", respuesta({ MAT: MAT_14, VES: VES_14, imagenes: ["MAT", "VES"] })); s.pdfs.set("14122026-VES.pdf", await ejemplar({ firmado: "20261214174817-06'00'", paginas: 36 }));
    await mundo.correr(5, [DOF_DIARIO]);
    const [ves] = await filasDe("SELECT firmado_en, latencia_s, firma_verificada FROM dof_ejemplares WHERE edicion = 'VES'");
    assert.deepEqual({ ...ves }, { firmado_en: "2026-12-14T23:48:17.000Z", latencia_s: 103, firma_verificada: 1 });
    const reportes = mundo.pedidos.filter((p) => p.metodo === "POST" && p.ruta === "/dpm/v1/resumenes" && p.cuerpo.resumenes[0].dato === "dof-diario");
    const conEvento = reportes.filter((p) => p.cuerpo.resumenes[0].eventos);
    assert.equal(conEvento.length, 1);
    assert.deepEqual([conEvento[0].cuerpo.resumenes[0].eventos, conEvento[0].cuerpo.resumenes[0].latencia_fuente_max_ms, conEvento[0].cuerpo.resumenes[0].minuto], [1, 103_000, "2026-12-14T23:50:00.000Z"]);
    assert.equal(conEvento[0].estado, 200, "el pulso aceptó el reporte con el evento");
  });

  test("en la primera hora del día también se mira el día anterior", async () => {
    mundo = await montar("2026-12-15T06:00:00.000Z"); const s = dof(mundo);
    await mundo.correr(1, [DOF_DIARIO]);
    assert.deepEqual(s.pedidosIndice, ["14-12-2026", "15-12-2026"]);
    mundo.poner(Date.parse("2026-12-15T07:00:00.000Z")); s.pedidosIndice.length = 0;
    await mundo.correr(1, [DOF_DIARIO]);
    assert.deepEqual(s.pedidosIndice, ["15-12-2026"]);
  });

  test("un ejemplar que el DOF no entrega como PDF no tumba la lectura: las notas se guardan y se reintenta", async () => {
    mundo = await montar(INICIO); const s = dof(mundo);
    s.indices.set("14-12-2026", respuesta({ EXT: [nota(5807700, "Decreto extraordinario.", { pagina: 2 })], imagenes: ["EXT"] }));
    const [r] = await mundo.correr(1, [DOF_DIARIO]);
    assert.deepEqual([r.refrescos, r.fallas], [1, []]);
    assert.match((await leidas())[0].detalle, /falla: el DOF no entregó un PDF para 14122026-EXT\.pdf/);
    assert.equal((await filasDe("SELECT COUNT(*) AS n FROM dof_notas WHERE edicion = 'EXT'"))[0].n, 1);
    await mundo.correr(5, [DOF_DIARIO]);
    assert.deepEqual(s.pedidosPdf, ["14122026-EXT.pdf", "14122026-EXT.pdf"]);
  });

  test("si el SIDOF falla, la lectura falla y no se guarda nada", async () => {
    mundo = await montar(INICIO); const s = dof(mundo); s.sidofFalla = true;
    const [r] = await mundo.correr(1, [DOF_DIARIO]);
    assert.deepEqual([r.refrescos, r.fallas.length], [0, 1]);
    assert.match(r.fallas[0], /SIDOF respondió 500/);
    assert.equal((await filasDe("SELECT COUNT(*) AS n FROM dof_notas"))[0].n, 0);
  });

  test("las rutas: el día con sus ediciones y notas, el ejemplar byte a byte, la búsqueda y la serie", async () => {
    mundo = await montar(INICIO); const s = dof(mundo);
    const pdf = await ejemplar({ paginas: 156 });
    s.indices.set("14-12-2026", respuesta({ MAT: MAT_14, VES: VES_14, imagenes: ["MAT"] })); s.pdfs.set("14122026-MAT.pdf", pdf);
    await mundo.correr(1, [DOF_DIARIO]);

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
    assert.equal((await mundo.api("/api/v1/dof/notas?q=50%25")).total, 0, "los comodines de LIKE se buscan como texto");

    const dia = await mundo.api("/api/v1/dof/dia/2026-12-13");
    assert.deepEqual([dia.total, dia.ediciones, dia.leido.primera_lectura], [0, [], null]);
    const serie = await mundo.api("/api/v1/dof/serie?dias=7");
    assert.deepEqual(serie.dias.map((d) => [d.fecha, d.notas, d.ejemplares.map((e) => [e.edicion, e.firma_verificada])]), [["2026-12-14", { MAT: 3, VES: 1 }, [["MAT", true]]]]);
  });
});

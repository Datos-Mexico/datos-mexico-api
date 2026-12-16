// Pruebas de las leyes estatales (src/estatales/, src/leyes/docx.ts). La lista imita la del H. Congreso de Nuevo León (filas
// con título, última reforma, PDF y Word) y los Word son de mentira (.docx armado a mano). Nada sale a la red.
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { montar } from "./pulso.mjs";
import { docxDeMentira } from "./docx.mjs";
import { textoDeDocx, textoDeDocumentXml } from "../src/leyes/docx.ts";
import { FIN_DE_CELDA } from "../src/leyes/word.ts";
import { claveDeLey, leerListaCdmx, leerListaJalisco, leerListaNuevoLeon } from "../src/estatales/estados.ts";
import { textoDePdf } from "../src/rmf/textos.ts";
import { pdfDeMentira, pagina } from "./pdf.mjs";
import { dividirEnArticulos } from "../src/leyes/articulos.ts";
import { custodiarEstatales, textoDeArchivo } from "../src/estatales/custodio.ts";

const NL = "https://www.hcnl.gob.mx/trabajo_legislativo/leyes/";
const fila = (nombre, fecha, archivo) => `<tr> <td><h5><a href="${NL}leyes/${archivo.toLowerCase()}/">${nombre}</a></h5></td> <td><span style="display: none">${fecha}</span><span style="color:#F00;">x</span></td> <td><a href="${NL}pdf/${archivo}.pdf?${fecha}">PDF</a> <a href="${NL}pdf/${archivo}.docx">Word</a></td> </tr>`;
const tabla = (filas) => `<table id="Leyes"><thead><tr><th>TÍTULO</th></tr></thead><tbody>${filas.join("")}</tbody></table>`;
const LEYES = [
  ["CONSTITUCIÓN POLÍTICA DEL ESTADO LIBRE Y SOBERANO DE NUEVO LEÓN", "2026-10-01", "CONSTITUCION"],
  ["LEY DE HACIENDA DEL ESTADO DE NUEVO LEÓN", "2023-01-25", "LEY%20DE%20HACIENDA"],
  ...Array.from({ length: 4 }, (_, i) => [`LEY NÚMERO ${i + 1} DEL ESTADO DE NUEVO LEÓN`, "2020-01-01", `LEY${i + 1}`]),
];
const CODIGOS = [["CÓDIGO FISCAL DEL ESTADO DE NUEVO LEÓN", "2025-12-20", "CODIGO%20FISCAL"]];
const HACIENDA = docxDeMentira(["LEY DE HACIENDA DEL ESTADO DE NUEVO LEÓN.", "TITULO PRIMERO", "DISPOSICIONES GENERALES", "Artículo 1o.- Los impuestos se causarán y recaudarán conforme a esta Ley.", "Artículo 2o.- Son autoridades fiscales las que señala el Código Fiscal.", ["Artículo 3o.", "cita en una tabla"], "Artículo 3o.- El impuesto sobre nóminas se causa al 3%."]);

describe("el texto de un .docx y las listas de los congresos", () => {
  test("el .docx: párrafos, tabla con su marca, campos y texto borrado fuera", async () => {
    const t = await textoDeDocx(HACIENDA);
    assert.match(t, /^LEY DE HACIENDA DEL ESTADO DE NUEVO LEÓN\.\nTITULO PRIMERO\n/);
    assert.ok(t.includes(`cita en una tabla${FIN_DE_CELDA}`));
    assert.equal(textoDeDocumentXml('<w:p><w:r><w:t>Hola </w:t></w:r><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> PAGE </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>3</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r><w:r><w:delText>borrado</w:delText></w:r><w:r><w:tab/><w:t>A &amp; B</w:t></w:r></w:p>'), "Hola 3\tA & B");
    const a = await textoDeArchivo(HACIENDA);
    assert.equal(a.formato, "docx");
    await assert.rejects(textoDeArchivo(new Uint8Array([1, 2, 3, 4])), /no es Word ni PDF/);
  });
  test("la lista de Nuevo León: nombre, tipo, última reforma, Word y PDF", () => {
    const l = leerListaNuevoLeon(tabla(LEYES.map((x) => fila(...x))), "ley");
    assert.equal(l.length, 6);
    assert.deepEqual([l[0].tipo, l[0].ultima_reforma, l[0].url_doc, l[0].url_pdf], ["constitucion", "2026-10-01", `${NL}pdf/CONSTITUCION.docx`, `${NL}pdf/CONSTITUCION.pdf`]);
    assert.equal(claveDeLey(l[1].nombre), "ley_de_hacienda_del_estado_de_nuevo_leon");
  });
});

describe("la Ciudad de México: lista del Congreso y PDF con encabezados repetidos", () => {
  test("la lista: nombre sin la nota de reforma, su fecha y la dirección del PDF", () => {
    const html = `<div class="media"><a href="archivo-e793ac29adb26ebcde17cd1aeab3faf4150fd489.pdf" target="_blank"><img src="media/icons/pdf.svg"></a></div><div class="media-body"><p class="m-0"><strong>CÓDIGO CIVIL PARA EL DISTRITO FEDEAL - Última reforma publicada en la GOCDMX el 02 de septiembre de 2026</strong></p></div>
      <a href="archivo-0a1b.pdf"><img></a><strong>LEY DE INGRESOS DE LA CIUDAD DE MÉXICO PARA EL EJERCICIO FISCAL 2024 - Publicado en la GOCDMX el 26 de diciembre de 2023</strong>`;
    const l = leerListaCdmx(html, "https://www.congresocdmx.gob.mx/marco-legal-cdmx-107-2.html");
    assert.deepEqual(l.map((x) => [x.nombre, x.tipo, x.ultima_reforma, x.url_pdf]), [
      ["CÓDIGO CIVIL PARA EL DISTRITO FEDEAL", "codigo", "2026-09-02", "https://www.congresocdmx.gob.mx/archivo-e793ac29adb26ebcde17cd1aeab3faf4150fd489.pdf"],
      ["LEY DE INGRESOS DE LA CIUDAD DE MÉXICO PARA EL EJERCICIO FISCAL 2024", "ley", "2023-12-26", "https://www.congresocdmx.gob.mx/archivo-0a1b.pdf"],
    ]);
  });
  test("el PDF: sin el encabezado y el número de página que se repiten en cada página", async () => {
    const paginas = [1, 2, 3, 4].map((n) => pagina([["L E Y D E C U L T U R A C Í V I C A D E L A C I U D A D D E M É X I C O"], ["I N S T I T U T O D E I N V E S T I G A C I O N E S L E G I S L A T I V A S"], [`Artículo ${n}.- Texto del artículo ${n}, que sigue en el`, "renglón de abajo hasta cerrar."], [String(n)]]));
    const { parrafos } = await textoDePdf(pdfDeMentira(paginas));
    assert.deepEqual(parrafos, [1, 2, 3, 4].map((n) => `Artículo ${n}.- Texto del artículo ${n}, que sigue en el renglón de abajo hasta cerrar.`));
    assert.ok(!parrafos.some((p) => /I N S T I T U T O|L E Y D E C U L|^\d$/.test(p)));
    assert.deepEqual(dividirEnArticulos(parrafos.join("\n")).articulos.map((a) => a.clave), ["1", "2", "3", "4"]);
  });
});

describe("Jalisco y las claves de nombres largos", () => {
  test("la lista de Jalisco: secciones, Word y PDF con acentos en la ruta, fecha dd/mm/aaaa", () => {
    const B = "https://congresoweb.congresojal.gob.mx/BibliotecaVirtual/busquedasleyes/Listado'2.cfm";
    const html = `<thead><tr><td colspan="6"><a name="C\u00f3digos" id="C\u00f3digos"></a><strong>C\u00f3digos</strong></td></tr></thead><tbody><tr> <td class="leyreg" align="left">C\u00f3digo Civil del Estado de Jalisco</td> <td> <a href="../legislacion/C\u00f3digos/C\u00f3digo Civil del Estado de Jalisco-101226.doc" target="_blank">W</a> </td> <td> <a href="../legislacion/C\u00f3digos/Documentos_PDF-C\u00f3digos/C\u00f3digo Civil del Estado de Jalisco-101226.pdf">P</a> </td> <td>H</td> <td></td> <td>29/10/2026</td> <td>D</td> </tr>
      <tr> <td class="leyreg" align="left">***</td> <td></td></tr></tbody>
      <thead><tr><td><a name="Constituci\u00f3n" id="Constituci\u00f3n"></a><strong>Constituci\u00f3n</strong></td></tr></thead><tbody><tr> <td class="leyreg">Constituci\u00f3n Pol\u00edtica del Estado de Jalisco</td> <td><a href="../legislacion/Constituci\u00f3n/Constituci\u00f3n-041226.doc">W</a></td> <td></td> <td></td> <td></td> <td>04/12/2026</td> <td></td> </tr></tbody>`;
    const l = leerListaJalisco(html, B);
    assert.deepEqual(l.map((x) => [x.nombre, x.tipo, x.ultima_reforma]), [["Código Civil del Estado de Jalisco", "codigo", "2026-10-29"], ["Constitución Política del Estado de Jalisco", "constitucion", "2026-12-04"]]);
    assert.equal(l[0].url_doc, "https://congresoweb.congresojal.gob.mx/BibliotecaVirtual/legislacion/C%C3%B3digos/C%C3%B3digo%20Civil%20del%20Estado%20de%20Jalisco-101226.doc");
  });
  test("dos leyes de ingresos de un municipio que solo difieren en el año tienen claves distintas", () => {
    const a = claveDeLey("Ley de Ingresos del Municipio de San Pedro Tlaquepaque, Jalisco, para el Ejercicio Fiscal del año 2025");
    const b = claveDeLey("Ley de Ingresos del Municipio de San Pedro Tlaquepaque, Jalisco, para el Ejercicio Fiscal del año 2026");
    assert.notEqual(a, b);
    assert.ok(a.length <= 90 && b.length <= 90);
    assert.equal(claveDeLey("LEY DE HACIENDA DEL ESTADO DE NUEVO LEÓN"), "ley_de_hacienda_del_estado_de_nuevo_leon");
  });
});

describe("las leyes estatales en el observatorio", () => {
  let mundo;
  afterEach(() => mundo?.desmontar());
  test("lee la lista, baja y divide cada ley, ve los cambios y las da en sus rutas, con buscador", async () => {
    mundo = await montar("2026-12-16T00:00:00.000Z");
    const paginas = { [NL]: tabla(LEYES.map((x) => fila(...x))), [`${NL}codigos.php`]: tabla(CODIGOS.map((x) => fila(...x))), [`${NL}reglamentos.php`]: tabla([]) };
    let hacienda = HACIENDA;
    mundo.externo(NL, async (url) => {
      if (paginas[url] !== undefined) return new Response(paginas[url], { headers: { "content-type": "text/html" } });
      if (url.includes("LEY%20DE%20HACIENDA.docx")) return new Response(hacienda);
      if (url.endsWith(".docx")) return new Response(docxDeMentira(["LEY", "Artículo 1.- Texto de la ley."]));
      return new Response("no", { status: 404 });
    });
    const turno = () => custodiarEstatales(mundo.env, new Date(mundo.ahora()), { fetchImpl: mundo.interno, porTurno: 2, aLaVez: 1 });
    // El borrado del buscador recorre el buscador entero: se cuenta cuántas veces se prepara.
    let borradosDelBuscador = 0;
    const base = mundo.env.DB_PLATAFORMA, preparar = base.prepare.bind(base);
    base.prepare = (sql) => { if (/DELETE FROM est_fts/.test(sql)) borradosDelBuscador++; return preparar(sql); };
    assert.match(await turno(), /^lista nl: 7 leyes, 7 nuevas, 0 cambiadas, 0 retiradas; nl\/\w+: docx, 1 artículos; nl\/\w+: docx, \d+ artículos$/);
    for (let k = 0; k < 4; k++) await turno();
    const e = await mundo.api("/api/v1/estados");
    assert.deepEqual(e.estados.filter((x) => x.estado === "nl").map((x) => [x.estado, x.leyes, x.con_articulos]), [["nl", 7, 7]]);
    const l = await mundo.api("/api/v1/estados/nl");
    assert.deepEqual(l.leyes.map((x) => x.tipo).slice(0, 2), ["constitucion", "codigo"]);
    const h = await mundo.api("/api/v1/estados/nl/leyes/ley_de_hacienda_del_estado_de_nuevo_leon");
    assert.deepEqual(h.articulos.map((a) => a.articulo), ["1", "2", "3"]);
    assert.deepEqual(h.articulos[0].ubicacion, ["TITULO PRIMERO DISPOSICIONES GENERALES"]);
    assert.equal(h.ley.copia.formato, "docx");
    const a = await mundo.api("/api/v1/estados/nl/leyes/ley_de_hacienda_del_estado_de_nuevo_leon/articulos/3");
    assert.deepEqual([a.articulo.texto, a.anterior, a.siguiente], ["El impuesto sobre nóminas se causa al 3%.", "2", null]);
    const copia = await mundo.interno(h.ley.copia.url);
    assert.deepEqual(new Uint8Array(await copia.arrayBuffer()), HACIENDA);
    const b = await mundo.api("/api/v1/estados/buscar?q=nominas&estado=nl");
    assert.deepEqual(b.resultados.map((r) => [r.ley, r.articulo]), [["ley_de_hacienda_del_estado_de_nuevo_leon", "3"]]);
    assert.equal(borradosDelBuscador, 0, "siete leyes leídas por primera vez: ninguna recorre el buscador para borrar");
    // Seis horas después la lista cambia: la Ley de Hacienda tiene reforma nueva y una ley desaparece.
    mundo.avanzar?.(6 * 3_600_000 + 60_000);
    paginas[NL] = tabla([...LEYES.slice(0, 1), ["LEY DE HACIENDA DEL ESTADO DE NUEVO LEÓN", "2026-12-15", "LEY%20DE%20HACIENDA"], ...LEYES.slice(2, 5)].map((x) => fila(...x)));
    hacienda = docxDeMentira(["LEY DE HACIENDA DEL ESTADO DE NUEVO LEÓN.", "Artículo 1o.- Los impuestos se causarán conforme a esta Ley.", "Artículo 3o.- El impuesto sobre nóminas se causa al 3.5%."]);
    await mundo.env.DB_PLATAFORMA.prepare("UPDATE est_listas SET leida_en = '2026-12-15T00:00:00Z'").run();
    assert.match(await turno(), /^lista nl: 6 leyes, 0 nuevas, 1 cambiadas, 1 retiradas; nl\/ley_de_hacienda_del_estado_de_nuevo_leon: docx, 2 artículos$/);
    assert.equal((await mundo.api("/api/v1/estados/nl/leyes/ley_de_hacienda_del_estado_de_nuevo_leon/articulos/3")).articulo.texto, "El impuesto sobre nóminas se causa al 3.5%.");
    assert.equal((await mundo.api("/api/v1/estados/nl")).leyes.length, 6);
    assert.equal(borradosDelBuscador, 1, "la ley que cambió sí borra lo suyo del buscador, una vez");
    assert.deepEqual((await mundo.api("/api/v1/estados/buscar?q=nominas&estado=nl")).resultados.map((r) => [r.ley, r.articulo]), [["ley_de_hacienda_del_estado_de_nuevo_leon", "3"]], "sin duplicados en el buscador tras el cambio");
    assert.equal((await mundo.interno("https://api.prueba/api/v1/estados/zz")).status, 404);
  });

  test("más de cincuenta resultados de leyes distintas: salen todos, cada uno con el nombre de su ley (la base admite a lo más 100 variables por consulta)", async () => {
    mundo = await montar("2026-12-16T00:00:00.000Z");
    const db = mundo.env.DB_PLATAFORMA, n = 70, s = [];
    for (let i = 1; i <= n; i++) {
      const estado = i % 2 ? "jal" : "nl", clave = `ley_de_prueba_${i}`;
      s.push(db.prepare("INSERT INTO est_leyes (estado, clave, nombre, tipo, vista_en, cambiada_en, pendiente) VALUES (?, ?, ?, 'ley', '2026-12-16T00:00:00Z', '2026-12-16T00:00:00Z', 0)").bind(estado, clave, `Ley de Prueba número ${i}`));
      s.push(db.prepare("INSERT INTO est_fts (texto, estado, clave, articulo) VALUES (?, ?, ?, '1')").bind(`La presente ley regula el aprovechamiento del agua pluvial. Caso ${i}.`, estado, clave));
    }
    await db.batch(s);
    const b = await mundo.api("/api/v1/estados/buscar?q=agua%20pluvial&limite=100");
    assert.equal(b.resultados.length, n);
    assert.ok(b.resultados.every((r) => r.nombre === `Ley de Prueba número ${r.ley.split("_").pop()}`), "cada resultado, con el nombre de su ley");
    assert.equal((await mundo.api("/api/v1/estados/buscar?q=agua%20pluvial&estado=jal&limite=100")).resultados.length, n / 2);
  });
});

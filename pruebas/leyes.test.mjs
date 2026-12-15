// Pruebas de las leyes federales (src/leyes/). El sitio de la Cámara es de mentira y tiene la forma del real: la lista de
// leyes y las páginas de reformas copian la estructura de LeyesBiblio leída el 15 de diciembre de 2026 (filas, celdas,
// enlaces, fechas «DOF 14-05-2026», imágenes `_ima`, la fila «Orig» al final, la Constitución en dos páginas), en ISO-8859-1.
// El servidor responde «sin cambios» (304) a un pedido con el ETag vigente, como el real. Nada sale a la red.
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { montar } from "./pulso.mjs";
import { LEYES_BASE, fechaDeArchivo, fechaDof, interpretarLista, interpretarReformas, interpretarReglamentos, paginasDeReformas, textoVisible } from "../src/leyes/diputados.ts";
import { LEYES_FEDERALES } from "../src/leyes/fuente.ts";
import { custodiarLeyes } from "../src/leyes/custodio.ts";
import { notaQueCorresponde } from "../src/leyes/endpoints.ts";
import { FUENTES } from "../src/fuentes/catalogo.ts";
import { cabeEnElCupo } from "../src/fuentes/molde.ts";
import { wordDeMentira } from "./word.mjs";

const latin1 = (x) => Uint8Array.from(x, (ch) => ch.charCodeAt(0));
const deLatin1 = (b) => String.fromCharCode(...b);
const sha256 = async (b) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", b))].map((x) => x.toString(16).padStart(2, "0")).join("");
/** Un PDF de mentira con su árbol de páginas. */
const pdf = (paginas, marca = "") => latin1(`%PDF-1.4\n1 0 obj\n<</Type/Catalog/Pages 2 0 R>>\nendobj\n2 0 obj\n<</Type/Pages/Count ${paginas}/Kids[]>>\nendobj\n% ${marca}${"x".repeat(3_000)}\n%%EOF\n`);

// --- La lista de leyes, como la escribe la Cámara ------------------------------------------------------------------------------
const TD = 'valign="top" style="border-bottom:1px dotted #A4A88E; padding-left:3.0pt"';
const filaLista = ({ numero, clave, nombre, publicada, ultima, archivo, nota = "" }) => `
		<tr>
			<td ${TD} align="center">
				<p style="line-height:100%; margin-top:0; margin-bottom:0">
				<font color="#595843" face="Verdana" size="2">${numero}</font></td>
			<td ${TD} align="left">
				<p style="margin-top: 0; margin-bottom: 0; line-height:100%"><b>
				<a href="ref/${clave}.htm">
				<font color="#000000" size="2" face="Verdana">${nombre}</font></a></b></p>
				${nota}<p style="margin:0 0cm; line-height:100%">
				<font face="Verdana" size="2">${publicada}</font></p>
				<p style="margin:0 0cm; line-height:100%">&nbsp;</p></td>
			<td ${TD} align="center" width="18%">
				<p style="margin-top: 0; margin-bottom: 0; line-height:100%">
				<font face="Verdana" size="2">${ultima}</font></td>
			<td ${TD} width="27%">
				<p align="center" style="margin:3px 0cm; text-align: center; line-height:100%">
				<a target="_blank" href="pdf/${archivo}">
				<img border="0" src="imagenes/principal/pdf.png" width="32" height="32"></a>&nbsp;
				<a href="doc/${archivo.replace(".pdf", ".doc")}">
				<img border="0" src="imagenes/principal/doc.png" width="32" height="32"></a></td>
		</tr>`;
// La cabecera de la página, con los enlaces de la Constitución y sin PDF: no es una ley.
const CABECERA_LISTA = `<html><head><meta http-equiv="Content-Type" content="text/html; charset=iso-8859-1"><title>Leyes Federales Vigentes</title></head><body><table><tr><td><a href="ref/cpeum.htm"><b>CPEUM</b></a> <a href="ref/cpeum_crono.htm">Reformas en Orden Cronológico</a> <a href="ref/cpeum_art.htm">Reformas por Artículo</a></td></tr>`;
const CPEUM = { numero: "001", clave: "cpeum", nombre: "CONSTITUCIÓN Política de los Estados Unidos Mexicanos", publicada: "DOF 05/02/1917", ultima: "DOF 07/10/2026", archivo: "CPEUM.pdf" };
const LFT = { numero: "173", clave: "lft", nombre: "LEY Federal del Trabajo", publicada: "DOF 01/04/1970", ultima: "DOF 14/05/2026", archivo: "LFT.pdf" };
const lista = (...leyes) => latin1(`${CABECERA_LISTA}${leyes.map(filaLista).join("")}</table></body></html>`);

// --- Las páginas de reformas ---------------------------------------------------------------------------------------------------
const P = 'style="font-size: 9pt; font-family: Verdana"';
const filaDecreto = (numero, titulo, enlaces) => `<tr><td valign="top" style="width: 39px"><p align="right"><span lang="es-mx"><font color="#595843"><span ${P}>${numero}</span></font></span></td>
<td valign="top" style="width: 1741px"><p style="line-height: 100%; margin-top: 0; margin-bottom: 3px" align="justify"><font face="Verdana" style="font-size: 9pt">${titulo}</font></p>
<p style="line-height: 100%; margin-top: 0; margin-bottom: 3px" align="left"><font style="font-size: 9pt" face="Verdana"> ${enlaces}</font></p><p>&nbsp;</td></tr>`;
const paginaLft = (extra = "") => latin1(`<html><body><div><table><tr><td>
<p><b><span ${P}>Texto Vigente:</span></b></p>
<p><b><span ${P}> Publicación Original:</span></b></p>
<p class="MsoNormal"><span ${P}>| DOF 01-04-1970 | <a href="lft/LFT_orig_01abr70_ima.pdf">Imagen</a> |</span></p>
<p class="MsoNormal"><i><span ${P}>Fe de erratas</span></i><span ${P}> | DOF 30-04-1970</span><span ${P}> | <a href="lft/LFT_orig_fe_30abr70_ima.pdf">Imagen</a> |</span></p>
<p><font color="#595843"><b><span>Decretos de Reforma:</span></b></font></p>
</td></tr></table></div><div align="center"><table border="0" width="95%">
${extra}
${filaDecreto("54", "<b>DECRETO</b> por el que se reforman y adicionan diversas disposiciones de la Ley Federal del Trabajo y de la Ley Federal del Derecho de Autor, en materia de derechos de las personas trabajadoras artistas intérpretes o ejecutantes.", '| <a target="_blank" href="lft/LFT_ref54_14may26.pdf">DOF 14-05-2026</a> | <a href="lft/LFT_ref54_14may26.doc">Word</a> | | <a target="_blank" href="../proceso/lxvi/054_DOF_14may26.pdf">Proceso Legislativo</a> |')}
${filaDecreto("02", "<b>DECRETO</b> por el que se reforman los Artículos 90, 97, 103, 110, 132 y adición del Artículo 103 Bis de la Ley Federal del Trabajo .", '| DOF 09-01-1974 | <a href="lft/LFT_ref02_09ene74_ima.pdf">Imagen</a> | Fe de erratas | DOF 10-01-1974 | <a href="lft/LFT_ref02_fe_10ene74_ima.pdf">Imagen</a> |')}
${filaDecreto("Orig", "LEY Federal del Trabajo.", '| DOF 01-04-1970 | <a href="lft/LFT_orig_01abr70_ima.pdf">Imagen</a> | Fe de erratas | DOF 30-04-1970 | <a href="lft/LFT_orig_fe_30abr70_ima.pdf">Imagen</a> |')}
</table></div><p>Sobre el carácter informativo de la compilación de leyes y reglamentos federales</p><a href="../pdf/LFT.pdf">texto</a></body></html>`);
const REFORMA_55 = "DECRETO por el que se reforma el artículo 132 de la Ley Federal del Trabajo, en materia de licencias de cuidados.";
const fila55 = filaDecreto("55", REFORMA_55.replace("DECRETO", "<b>DECRETO</b>"), '| <a target="_blank" href="lft/LFT_ref55_15dic26.pdf">DOF 15-12-2026</a> | <a href="lft/LFT_ref55_15dic26.doc">Word</a> |');
const PAGINA_CPEUM = latin1(`<html><body><table><tr><td>
<p><span ${P}>Exposición de Motivos del Proyecto de Constitución: | <a href="cpeum/Proy_CPEUM_expmot_01dic1916.pdf">Congreso Constituyente, 01-12-1916</a> |</span></p>
<p><b><span ${P}>Publicación Original:</span></b></p>
<p><span ${P}>| <a href="cpeum/CPEUM_orig_05feb1917.pdf">DOF 05-02-1917</a> | <a href="cpeum/CPEUM_orig_05feb1917_ima.pdf">Imagen</a> |</span></p>
<p><i><span ${P}>Fe de erratas</span></i><span ${P}> | <a href="cpeum/CPEUM_fe_orig_06feb17.pdf">DOF 06-02-1917</a> |</span></p>
</td></tr></table></body></html>`);
const filaCrono = (numero, titulo, fecha, archivo) => `<tr><td valign="top" style="width: 4%" align="center"><p><font face="Verdana" color="#595843" style="font-size: 9pt">${numero}</font></td>
<td valign="top" style="width: 77%"><p align="justify"><font face="Verdana" style="font-size: 9pt"><b>DECRETO</b> ${titulo}</font></p><p align="justify">&nbsp;</p></td>
<td valign="top" style="width: 13%"><p align="center"><font face="Verdana" style="font-size: 9pt">${fecha}</font></td>
<td valign="top" align="center" width="5%"><p align="center"><a target="_blank" href="dof/${archivo}"><font>PDF</font></a><p><a href="dof/${archivo.replace(".pdf", ".doc")}"><font>Word</font></a></td></tr>`;
const PAGINA_CRONO = latin1(`<html><body><table>
${filaCrono("285", "por el que se reforman y adicionan los artículos 82, 116 y 122 de la Constitución Política de los Estados Unidos Mexicanos, en materia de nacionalidad única.", "07/10/2026", "CPEUM_ref_285_07oct26.pdf")}
${filaCrono("284", "por el que se adiciona un inciso a la base VI del artículo 41 de la Constitución Política de los Estados Unidos Mexicanos.", "02/06/2026", "CPEUM_ref_284_02jun26.pdf")}
</table></body></html>`);

/** La Cámara de mentira: cada archivo con su ETag y su fecha de cambio; responde 304 al ETag vigente y HEAD sin cuerpo. */
function camara(m) {
  const s = { archivos: new Map(), falla: new Set(), pedidos: [], n: 0 };
  s.poner = (ruta, bytes, modificado = Date.now()) => { s.archivos.set(ruta, { bytes, modificado, etag: `"${(++s.n).toString(16)}-${bytes.length.toString(16)}"` }); };
  m.externo(LEYES_BASE, async (url, init = {}) => {
    const ruta = url.slice(LEYES_BASE.length), metodo = init.method ?? "GET", h = new Headers(init.headers);
    s.pedidos.push(`${metodo} ${ruta}${h.get("if-none-match") ? " (si cambió)" : ""}`);
    if (s.falla.has(ruta)) return new Response("error", { status: 500 });
    const a = s.archivos.get(ruta);
    if (!a) return new Response("<html>No encontrado</html>", { status: 404 });
    const cabeceras = { "content-type": ruta.endsWith(".pdf") ? "application/pdf" : ruta.endsWith(".zip") ? "application/zip" : "text/html; charset=ISO-8859-1", "content-length": String(a.bytes.length), etag: a.etag, "last-modified": new Date(a.modificado).toUTCString() };
    if (h.get("if-none-match") === a.etag) return new Response(null, { status: 304, headers: { etag: a.etag } });
    if (metodo === "HEAD") return new Response(null, { headers: cabeceras });
    let i = 0;
    const cuerpo = new ReadableStream({ pull(c) { if (i >= a.bytes.length) return c.close(); c.enqueue(a.bytes.slice(i, i + 1_024)); i += 1_024; } });
    return new Response(cuerpo, { headers: cabeceras });
  });
  return s;
}
// El .doc de cada ley, con la forma de los reales: encabezado, títulos, artículos y las notas de reforma de la Cámara.
const docLft = (conReforma55 = false) => [
  "LEY FEDERAL DEL TRABAJO", "TEXTO VIGENTE", `Última reforma publicada DOF ${conReforma55 ? "15-12-2026" : "14-05-2026"}`,
  "TITULO PRIMERO", "Principios Generales",
  "Artículo 1o.- La presente Ley es de observancia general en toda la República y rige las relaciones de trabajo.",
  "Artículo 132.- Son obligaciones de los patrones:", "I. Cumplir las disposiciones de las normas de trabajo;",
  "Fracción reformada DOF 14-05-2026",
  ...(conReforma55 ? ["XXXIV. Otorgar licencias de cuidados a las personas trabajadoras;", "Fracción adicionada DOF 15-12-2026"] : []),
  "Artículo reformado DOF 09-01-1974",
  "Artículo 133.- Queda prohibido a los patrones negarse a aceptar trabajadores por razón de origen étnico.",
  "TRANSITORIOS", "Artículo 1º.- Esta Ley entrará en vigor el día 1o. de mayo de 1970.",
];
const DOC_CPEUM = ["CONSTITUCIÓN POLÍTICA DE LOS ESTADOS UNIDOS MEXICANOS", "Última reforma publicada DOF 07-10-2026", "TÍTULO PRIMERO", "Capítulo I", "De los Derechos Humanos y sus Garantías", "Artículo 1o. En los Estados Unidos Mexicanos todas las personas gozarán de los derechos humanos.", "Párrafo reformado DOF 10-06-2011", "Artículo 82. Para ser Presidente se requiere ser ciudadano mexicano por nacimiento.", "Artículo reformado DOF 07-10-2026"];

/** La Cámara con la Constitución y la Ley Federal del Trabajo, como estaban el 15 de diciembre de 2026. */
function camaraCompleta(m) {
  const s = camara(m), antes = Date.parse("2026-10-09T01:47:49Z");
  s.poner("index.htm", lista(CPEUM, LFT), antes);
  s.poner("pdf/CPEUM.pdf", pdf(408, "cpeum"), antes); s.poner("pdf/LFT.pdf", pdf(370, "lft"), Date.parse("2026-05-18T23:36:36Z"));
  s.poner("ref/lft.htm", paginaLft(), antes); s.poner("ref/cpeum.htm", PAGINA_CPEUM, antes); s.poner("ref/cpeum_crono.htm", PAGINA_CRONO, antes);
  s.poner("doc/LFT.doc", wordDeMentira(docLft()), Date.parse("2026-05-18T23:33:00Z")); s.poner("doc/CPEUM.doc", wordDeMentira(DOC_CPEUM), antes);
  for (const r of ["lft/LFT_orig_01abr70_ima.pdf", "lft/LFT_orig_fe_30abr70_ima.pdf", "lft/LFT_ref54_14may26.pdf", "lft/LFT_ref02_09ene74_ima.pdf", "lft/LFT_ref02_fe_10ene74_ima.pdf", "cpeum/Proy_CPEUM_expmot_01dic1916.pdf", "cpeum/CPEUM_orig_05feb1917.pdf", "cpeum/CPEUM_orig_05feb1917_ima.pdf", "cpeum/CPEUM_fe_orig_06feb17.pdf", "dof/CPEUM_ref_285_07oct26.pdf", "dof/CPEUM_ref_284_02jun26.pdf"]) s.poner(`ref/${r}`, pdf(4, r), antes);
  return s;
}

// --- La lista de reglamentos, como la escribe la Cámara (regla.htm): la historia va en la misma celda del nombre -------------
const filaReglamento = ({ numero, nombre, historia = "", publicada, archivo, nota = "" }) => `
		<tr>
			<td ${TD} width="4%"><p align="center"><font size="2" color="#595843" face="Verdana">${numero}</font></td>
			<td ${TD} style="width: 67%">
				<p style="line-height:100%; margin-top:0; margin-bottom:3px">${nombre}</p>
				${nota}<p style="line-height:100%">&nbsp;</p>
				${historia}</td>
			<td ${TD} width="15%"><p align="center"><font size="2" face="Verdana">${publicada}</font></td>
			<td ${TD} width="6%"><p><a target="_blank" href="regley/${archivo}.pdf"><font>PDF</font></a></td>
			<td ${TD} width="6%"><p><a href="regley/${archivo}.doc"><font>WORD</font></a></td>
		</tr>`;
const REG_LFT = { numero: "01", nombre: "<b><font>REGLAMENTO</font></b> de los Artículos 121 y 122 de la Ley Federal del Trabajo", publicada: "05/06/2014", archivo: "Reg_Art121-122_LFT_050614",
  historia: '<p><font size="2" face="Verdana"><i>Original </i><a href="regley/Reg_Art121-122_LFT_050614_orig.doc">DOF 05/06/2014</a></font></p><p><font size="2" face="Verdana"><i>Reforma </i><a href="regley/Reg_Art121-122_LFT_ref01_15dic26.doc">DOF 15/12/2026</a></font></p>' };
const REG_ADUANA = { numero: "02", nombre: "<b><font>REGLAMENTO de la Ley Aduanera</font></b>", publicada: "20/04/2015", archivo: "Reg_LAdua", nota: '<p><font size="2" face="Verdana">Reglamento Abrogado</font></p>',
  historia: '<p><font size="2"><i>Cantidades</i> <a href="regley/Reg_LAdua_cant01_22dic17.doc">DOF 22/12/2017</a>, <a href="regley/Reg_LAdua_cant02_24dic20.doc"> 24/12/2020</a></font></p><p><font size="2"><i>Fe de E.</i> <a href="regley/Reg_LAdua_fe010294.doc">01/02/1994</a></font></p>' };
const listaReglamentos = (...r) => latin1(`<html><body><table><tr><td colspan="2"><b>TEXTO VIGENTE</b></td></tr>${r.map(filaReglamento).join("")}</table></body></html>`);

describe("lo que se entiende de la lista de la Cámara", () => {
  test("cada ley con su clave, su número, su nombre, sus fechas del DOF y su PDF; la cabecera no es una ley", () => {
    const l = interpretarLista(deLatin1(lista(CPEUM, LFT)));
    assert.deepEqual(l, [
      { clave: "cpeum", numero: 1, nombre: "CONSTITUCIÓN Política de los Estados Unidos Mexicanos", publicada: "1917-02-05", publicada_texto: "DOF 05/02/1917", ultima_reforma: "2026-10-07", ultima_reforma_texto: "DOF 07/10/2026", nota: null, archivo: "CPEUM.pdf" },
      { clave: "lft", numero: 173, nombre: "LEY Federal del Trabajo", publicada: "1970-04-01", publicada_texto: "DOF 01/04/1970", ultima_reforma: "2026-05-14", ultima_reforma_texto: "DOF 14/05/2026", nota: null, archivo: "LFT.pdf" },
    ]);
  });
  test("las notas de la Cámara: el nombre anterior, la invalidez, la abrogación; «Sin reforma» y una sentencia no son fechas", () => {
    const l = interpretarLista(deLatin1(lista(
      { numero: "083", clave: "lmin", nombre: "LEY de Minería", nota: '<p><font size="2">( Antes "Ley Minera" )</font></p>', publicada: "DOF 26/06/1992", ultima: "DOF 08/05/2023", archivo: "LMin.pdf" },
      { numero: "099", clave: "lsint", nombre: "LEY de Seguridad Interior", publicada: "DOF 21/12/2017 ( Declaratoria de Invalidez de la Ley DOF 30/05/2019 )", ultima: "DOF 30/05/2019 Sentencia SCJN", archivo: "LSInt_300519.pdf" },
      { numero: "005", clave: "cfpc", nombre: "CÓDIGO Federal de Procedimientos Civiles", publicada: "DOF 24/02/1943 ( Abrogado en un plazo que no exceda del 01/04/2027 )", ultima: "Notificación 17/06/2025 Sentencia SCJN", archivo: "CFPC.pdf" },
      { numero: "046", clave: "ledpde", nombre: "LEY de Economía Digital para Pagos Digitales y Electrónicos", publicada: "DOF 04/11/2026 Nueva Ley", ultima: "Sin reforma", archivo: "LEDPDE.pdf" },
      { numero: "314", clave: "oga", nombre: "ORDENANZA General de la Armada", publicada: "DOF 01 al 08/01/1912", ultima: "DOF 19/10/2000", archivo: "218.pdf" },
    )));
    const v = Object.fromEntries(l.map((x) => [x.clave, [x.publicada, x.publicada_texto, x.ultima_reforma, x.ultima_reforma_texto, x.nota]]));
    assert.deepEqual(v, {
      lmin: ["1992-06-26", "DOF 26/06/1992", "2023-05-08", "DOF 08/05/2023", 'Antes "Ley Minera"'],
      lsint: ["2017-12-21", "DOF 21/12/2017", "2019-05-30", "DOF 30/05/2019 Sentencia SCJN", "Declaratoria de Invalidez de la Ley DOF 30/05/2019"],
      cfpc: ["1943-02-24", "DOF 24/02/1943", null, "Notificación 17/06/2025 Sentencia SCJN", "Abrogado en un plazo que no exceda del 01/04/2027"],
      ledpde: ["2026-11-04", "DOF 04/11/2026", null, "Sin reforma", "Nueva Ley"],
      oga: [null, "DOF 01 al 08/01/1912", "2000-10-19", "DOF 19/10/2000", null],
    });
  });
  test("una lista sin leyes no es una lectura", () => assert.throws(() => interpretarLista("<html><body>Mantenimiento</body></html>"), /no trae ninguna ley/));
  test("fechas: las que existen, de la página o del nombre del archivo", () => {
    assert.deepEqual([fechaDof("DOF 14-05-2026"), fechaDof("DOF 31/02/2026"), fechaDof("Sin reforma")], ["2026-05-14", null, null]);
    assert.deepEqual([fechaDeArchivo("LFT_ref54_14may26.pdf", 2026), fechaDeArchivo("LFT_ref01_24abr72_ima.pdf", 2026), fechaDeArchivo("CPEUM_orig_05feb1917.pdf", 2026), fechaDeArchivo("124.pdf", 2026)], ["2026-05-14", "1972-04-24", "1917-02-05", null]);
    assert.equal(textoVisible("<b>LEY</b>&nbsp;Federal &amp; <i>del</i>\n  Trabajo"), "LEY Federal & del Trabajo");
  });
});

describe("lo que se entiende de la lista de reglamentos", () => {
  test("cada reglamento con su clave, su nombre (también partido en negritas), su texto en regley/ y su historia de la misma celda", () => {
    const r = interpretarReglamentos(deLatin1(listaReglamentos(REG_LFT, REG_ADUANA)), 2026);
    assert.deepEqual(r.map((x) => [x.clave, x.nombre, x.archivo, x.publicada, x.ultima_reforma, x.nota]), [
      ["reg_art121-122_lft_050614", "REGLAMENTO de los Artículos 121 y 122 de la Ley Federal del Trabajo", "regley/Reg_Art121-122_LFT_050614.pdf", "2014-06-05", "2026-12-15", null],
      ["reg_ladua", "REGLAMENTO de la Ley Aduanera", "regley/Reg_LAdua.pdf", "2015-04-20", "2020-12-24", "Reglamento Abrogado"],
    ]);
    assert.deepEqual(r[0].entradas.map((e) => [e.tipo, e.fecha, e.archivo]), [["original", "2014-06-05", "regley/Reg_Art121-122_LFT_050614_orig.doc"], ["reforma", "2026-12-15", "regley/Reg_Art121-122_LFT_ref01_15dic26.doc"]]);
    assert.deepEqual(r[1].entradas.map((e) => [e.tipo, e.fecha]), [["cantidades", "2017-12-22"], ["cantidades", "2020-12-24"], ["fe_de_erratas", "1994-02-01"]], "la fecha del texto del enlace, o la del nombre del archivo; el tipo, del nombre o de la etiqueta");
  });
  test("una lista sin reglamentos no es una lectura", () => assert.throws(() => interpretarReglamentos("<html><body>Mantenimiento</body></html>", 2026), /no trae ningún reglamento/));
});

describe("lo que se entiende de la historia de una ley", () => {
  test("cada entrada con su número, su tipo, su título, su fecha y sus documentos; la original no se repite y toma el título de su fila «Orig»", () => {
    const e = interpretarReformas([deLatin1(paginaLft())], "lft", 2026);
    assert.deepEqual(e.map((x) => [x.archivo, x.numero, x.tipo, x.fecha, x.documentos.length]), [
      ["lft/LFT_orig_01abr70_ima.pdf", "Orig", "original", "1970-04-01", 2],
      ["lft/LFT_ref54_14may26.pdf", "54", "reforma", "2026-05-14", 1],
      ["lft/LFT_ref02_09ene74_ima.pdf", "02", "reforma", "1974-01-09", 2],
    ]);
    assert.equal(e[0].titulo, "LEY Federal del Trabajo.");
    assert.equal(e[2].titulo, "DECRETO por el que se reforman los Artículos 90, 97, 103, 110, 132 y adición del Artículo 103 Bis de la Ley Federal del Trabajo.", "sin el espacio antes del punto que deja el HTML");
    assert.deepEqual(e[2].documentos, [
      { archivo: "lft/LFT_ref02_09ene74_ima.pdf", fecha: "1974-01-09", clase: "publicacion", imagen: true },
      { archivo: "lft/LFT_ref02_fe_10ene74_ima.pdf", fecha: "1974-01-10", clase: "fe_de_erratas", imagen: true },
    ]);
    assert.deepEqual(e[1].proceso_legislativo, [`${LEYES_BASE}proceso/lxvi/054_DOF_14may26.pdf`]);
  });
  test("la Constitución, en sus dos páginas: la original y su fe de erratas en una, los decretos con la fecha en su celda en la otra", () => {
    assert.deepEqual(paginasDeReformas("cpeum"), ["cpeum.htm", "cpeum_crono.htm"]);
    const e = interpretarReformas([deLatin1(PAGINA_CPEUM), deLatin1(PAGINA_CRONO)], "cpeum", 2026);
    assert.deepEqual(e.map((x) => [x.archivo, x.numero, x.tipo, x.fecha, x.documentos.map((d) => d.clase)]), [
      ["cpeum/Proy_CPEUM_expmot_01dic1916.pdf", null, "antecedente", "1916-12-01", ["publicacion", "publicacion", "publicacion", "fe_de_erratas"]],
      ["dof/CPEUM_ref_285_07oct26.pdf", "285", "reforma", "2026-10-07", ["publicacion"]],
      ["dof/CPEUM_ref_284_02jun26.pdf", "284", "reforma", "2026-06-02", ["publicacion"]],
    ]);
  });
  test("sentencias, actualizaciones de cantidades, tarifas y originales en ZIP tienen su tipo", () => {
    const html = `<table>${filaDecreto("", "Sentencia de la SCJN. SENTENCIA dictada por el Tribunal Pleno en la Acción de Inconstitucionalidad 308/2020.", '| <a href="cff/CFF_sent01_notifica_31may23.pdf">Notificación para efectos legales 31/05/2023</a> | <a href="cff/CFF_sent01_dof_04mar24.pdf">DOF 04/03/2024</a> |')}
${filaDecreto("", "Actualización de cantidades . ANEXOS 4, 5 y 6 de la Resolución Miscelánea Fiscal para 2026 .", '| <a href="cff/CFF_cant28_28dic25.pdf">DOF 28-12-2025</a> |')}
${filaDecreto("", "DECRETO por el que se modifica la Tarifa.", '| <a href="cff/CFF_tarifa16_13oct26.pdf">DOF 13-10-2026</a> |')}
${filaDecreto("Orig", "Código Fiscal de la Federación.", '| DOF 31-12-1981 | <a href="cff/CFF_orig_31dic81_ima.zip">Imagen</a> |')}</table>`;
    const e = interpretarReformas([html], "cff", 2026);
    assert.deepEqual(e.map((x) => [x.tipo, x.fecha, x.documentos.map((d) => `${d.clase}${d.imagen ? "+imagen" : ""}`)]), [
      ["sentencia", "2024-03-04", ["notificacion", "publicacion"]],
      ["cantidades", "2025-12-28", ["publicacion"]],
      ["tarifa", "2026-10-13", ["publicacion"]],
      ["original", "1981-12-31", ["publicacion+imagen"]],
    ]);
    assert.equal(e[0].fecha, "2024-03-04", "la fecha de la entrada es la de su publicación en el DOF, no la de la notificación");
  });
  test("una página sin documentos no es una historia: no se borra nada por una página que llegó a medias", () => {
    assert.throws(() => interpretarReformas(["<html><body><table><tr><td>En mantenimiento</td></tr></table></body></html>"], "lft", 2026), /no trae ningún documento/);
  });
  test("la nota del DOF que corresponde a una reforma: el mismo título, sin acentos ni signos; otro decreto del mismo día no", () => {
    const notas = [
      { codigo: 1, fecha: "2026-12-15", edicion: "MAT", titulo: "DECRETO por el que se reforman, adicionan y derogan diversas disposiciones de la Ley del Impuesto sobre la Renta.", pagina: 2 },
      { codigo: 2, fecha: "2026-12-15", edicion: "MAT", titulo: "DECRETO por el que se reforma el artículo 132 de la Ley Federal del Trabajo, en materia de licencias de cuidados", pagina: 12 },
    ];
    assert.equal(notaQueCorresponde(REFORMA_55, notas)?.codigo, 2);
    assert.equal(notaQueCorresponde("DECRETO por el que se reforman, adicionan y derogan diversas disposiciones de la Ley Federal de Derechos.", notas), null);
    assert.equal(notaQueCorresponde(null, notas), null);
  });
});

describe("la fuente completa: lista, textos, historia, latencia, pulso y rutas", () => {
  let mundo;
  afterEach(() => mundo?.desmontar());
  const INICIO = "2026-12-15T15:00:00.000Z";
  const filasDe = async (sql, ...args) => (await mundo.env.DB_PLATAFORMA.prepare(sql).bind(...args).all()).results;
  const leidas = async () => filasDe("SELECT leido_en, ok, items, nuevos, detalle FROM fuentes_lecturas WHERE dato = 'leyes-federales' ORDER BY leido_en");
  const custodios = [];
  afterEach(() => { custodios.length = 0; });
  /** Como en producción: cada minuto el pulso, la lectura (cada 5) y, unos segundos después, el custodio. */
  const correr = (n) => mundo.correr(n, [LEYES_FEDERALES], async (minuto) => { mundo.avanzar(5_000); custodios.push(await custodiarLeyes(mundo.env, minuto, { fetchImpl: mundo.interno })); });
  const binario = async (ruta) => { const r = await mundo.interno(`https://api.prueba${ruta}`); return { estado: r.status, bytes: new Uint8Array(await r.arrayBuffer()), sha: r.headers.get("x-sha256"), tipo: r.headers.get("content-type") }; };

  test("está en el catálogo: escalón 2, por evento, cada 5 minutos y con su toma", async () => {
    mundo = await montar(INICIO);
    const f = FUENTES.find((x) => x.ficha.dato === "leyes-federales");
    assert.equal(f, LEYES_FEDERALES);
    assert.deepEqual([f.ficha.escalon, f.ficha.fuente_tipo, f.ficha.cadencia_ms, f.ficha.ruta_toma, cabeEnElCupo(f.ficha)], [2, "evento", 300_000, "/api/v1/leyes", true]);
    assert.match(f.ficha.escalon_motivo, /carácter informativo/);
  });

  test("la primera lectura guarda la lista y anuncia todo; el custodio baja textos, historias y documentos, diez por minuto, tal cual", async () => {
    mundo = await montar(INICIO); const s = camaraCompleta(mundo);
    const [r] = await correr(1);
    assert.deepEqual([r.refrescos, r.observaciones, r.fallas], [1, 0, []]);
    assert.match((await leidas())[0].detalle, /^la lista cambió: 2 leyes, 2 nuevas \(cpeum, lft\); la Cámara respondió 404 al pedir la lista de reglamentos$/, "sin lista de reglamentos, las leyes se leen igual");
    assert.equal(custodios[0].split(" | ").length, 10, "diez pedidos por minuto, no más");
    assert.match(custodios[0], /^lft: texto guardado \(0\.0 MB, 370 páginas\) \| cpeum: texto guardado \(0\.0 MB, 408 páginas\) \| lft: 3 entradas en su historia, 3 nuevas; 5 documentos por bajar \| cpeum: 3 entradas en su historia, 3 nuevas; 6 documentos por bajar \| (?:[^|]+: guardado \([\d.]+ MB\)(?: \| )?){6}$/);
    const [t] = await filasDe("SELECT clave, archivo, bytes, paginas, ultima_reforma, modificado_en, latencia_s, primero, origen, clave_r2, sha256 FROM leyes_textos WHERE clave = 'lft'");
    const lft = s.archivos.get("pdf/LFT.pdf").bytes;
    assert.deepEqual({ ...t }, { clave: "lft", archivo: "LFT.pdf", bytes: lft.length, paginas: 370, ultima_reforma: "2026-05-14", modificado_en: "2026-05-18T23:36:36.000Z", latencia_s: null, primero: 1, origen: `${LEYES_BASE}pdf/LFT.pdf`, clave_r2: "leyes/diputados/pdf/lft/20260518T233636Z-LFT.pdf", sha256: await sha256(lft) });
    assert.equal(Buffer.compare(Buffer.from((await mundo.env.DATOS.get(t.clave_r2)).body), Buffer.from(lft)), 0, "byte a byte el de la Cámara");

    await correr(3);
    assert.equal((await filasDe("SELECT COUNT(*) AS n FROM leyes_documentos"))[0].n, 11);
    assert.equal((await filasDe("SELECT COUNT(*) AS n FROM leyes_pendientes"))[0].n, 0);
    const doc = await mundo.env.DATOS.get("leyes/diputados/ref/dof/CPEUM_ref_285_07oct26.pdf");
    assert.equal(Buffer.compare(Buffer.from(doc.body), Buffer.from(s.archivos.get("ref/dof/CPEUM_ref_285_07oct26.pdf").bytes)), 0);

    await correr(2); // la lectura de las 15:05: la lista no cambió; cuenta los dos textos que entraron, sin latencia
    const l = await leidas();
    assert.deepEqual([l.length, l[1].items, l[1].nuevos], [2, 2, 2]);
    assert.match(l[1].detalle, /^la lista no cambió \(2 leyes\); la Cámara respondió 404 al pedir la lista de reglamentos; 2 leyes por dividir en artículos; entraron 2 textos \(lft .*; cpeum .*\)$/);
    assert.ok(s.pedidos.includes("GET index.htm (si cambió)"), "la segunda vez pregunta si cambió");
    assert.deepEqual(s.pedidos.filter((p) => p.startsWith("HEAD")).sort(), ["HEAD pdf/CPEUM.pdf", "HEAD pdf/LFT.pdf", "HEAD ref/cpeum.htm", "HEAD ref/cpeum_crono.htm", "HEAD ref/lft.htm"], "la revisión por turno: solo cabeceras");
  });

  test("con el observatorio mirando, un texto nuevo entra con su latencia desde que la Cámara lo publicó, sin borrar el anterior, y se reporta al pulso como evento", async () => {
    mundo = await montar(INICIO); const s = camaraCompleta(mundo);
    await correr(7); // lee a las 15:00 y a las 15:05; todo queda en custodia
    const anterior = s.archivos.get("pdf/LFT.pdf").bytes;
    // La Cámara publica el texto con la reforma del 15 de diciembre a las 15:07 y actualiza su lista y la página de reformas.
    mundo.poner(Date.parse("2026-12-15T15:07:00Z"));
    s.poner("pdf/LFT.pdf", pdf(371, "lft-55"));
    s.poner("index.htm", lista(CPEUM, { ...LFT, ultima: "DOF 15/12/2026" }));
    s.poner("ref/lft.htm", paginaLft(fila55)); s.poner("ref/lft/LFT_ref55_15dic26.pdf", pdf(3, "55"));
    // El DOF de ese día, en custodia del observatorio: la nota del decreto empieza en la página 12 de la matutina.
    await mundo.env.DB_PLATAFORMA.batch([
      mundo.env.DB_PLATAFORMA.prepare("INSERT INTO dof_dias (fecha, primera_lectura, ultima_lectura, notas) VALUES ('2026-12-15', ?, ?, 2)").bind(INICIO, INICIO),
      mundo.env.DB_PLATAFORMA.prepare("INSERT INTO dof_notas (codigo, fecha, edicion, titulo, pagina, orden, visto_en) VALUES (5807601, '2026-12-15', 'MAT', 'DECRETO por el que se reforma el artículo 132 de la Ley Federal del Trabajo, en materia de licencias de cuidados.', 12, 3, ?), (5807602, '2026-12-15', 'MAT', 'ACUERDO por el que se da a conocer el calendario.', 40, 4, ?)").bind(INICIO, INICIO),
      mundo.env.DB_PLATAFORMA.prepare("INSERT INTO dof_ejemplares (fecha, edicion, archivo, clave_r2, bytes, sha256, paginas, firma_verificada, capturado_en, origen) VALUES ('2026-12-15', 'MAT', '15122026-MAT.pdf', 'dof/ejemplares/2026/12/15122026-MAT.pdf', 1, 'x', 80, 1, ?, 'https://dof.gob.mx/')").bind(INICIO),
    ]);
    await correr(9); // lee a las 15:10 (mirando) y a las 15:15
    const versiones = await filasDe("SELECT sha256, paginas, ultima_reforma, modificado_en, capturado_en, latencia_s, primero FROM leyes_textos WHERE clave = 'lft' ORDER BY capturado_en");
    assert.equal(versiones.length, 2, "el texto anterior se queda");
    const nueva = versiones[1];
    assert.deepEqual([nueva.paginas, nueva.ultima_reforma, nueva.modificado_en, nueva.primero], [371, "2026-12-15", "2026-12-15T15:07:00.000Z", 0]);
    assert.equal(nueva.latencia_s, Math.round((Date.parse(nueva.capturado_en) - Date.parse(nueva.modificado_en)) / 1000));
    assert.equal(nueva.latencia_s, 185, "15:07:00 → 15:10:05: la lectura de las 15:10 lo anunció y el custodio lo bajó ese minuto");
    const reportes = mundo.pedidos.filter((p) => p.metodo === "POST" && p.ruta === "/dpm/v1/resumenes" && p.cuerpo.resumenes[0].dato === "leyes-federales");
    const conEvento = reportes.filter((p) => p.cuerpo.resumenes[0].eventos);
    assert.equal(conEvento.length, 1, "la primera carga entró sin latencia: no es evento; el texto nuevo, sí, una sola vez");
    assert.deepEqual([conEvento[0].cuerpo.resumenes[0].eventos, conEvento[0].cuerpo.resumenes[0].latencia_fuente_max_ms, conEvento[0].cuerpo.resumenes[0].minuto, conEvento[0].estado], [1, 185_000, "2026-12-15T15:15:00.000Z", 200]);

    // Las rutas: la ficha con sus dos textos y su historia ligada al DOF firmado, en la página donde empieza el decreto.
    const f = await mundo.api("/api/v1/leyes/lft");
    assert.deepEqual([f.ley.ultima_reforma, f.ley.reformas, f.ley.entradas, f.textos.length, f.textos[0].paginas], ["2026-12-15", 3, 4, 2, 371]);
    const r55 = f.historia[0];
    assert.deepEqual([r55.numero, r55.tipo, r55.titulo, r55.fecha], ["55", "reforma", REFORMA_55, "2026-12-15"]);
    assert.deepEqual([r55.dof.en_custodia, r55.dof.nota.codigo, r55.dof.nota.url_ejemplar, r55.dof.nota.url_oficial, r55.dof.ejemplares[0].firma_verificada], [true, 5807601, "https://api.prueba/api/v1/dof/ejemplar/2026-12-15/MAT#page=12", "https://dof.gob.mx/nota_detalle.php?codigo=5807601&fecha=15/12/2026", true]);
    assert.equal(f.historia.at(-1).dof.en_custodia, false, "de 1970 el observatorio no tiene el DOF: solo el enlace al índice oficial de ese día");
    assert.equal(f.historia.at(-1).dof.url_indice_oficial, "https://dof.gob.mx/index.php?year=1970&month=04&day=01");
    // El texto vigente y el anterior, byte a byte.
    const hoy = await binario("/api/v1/leyes/lft/texto");
    assert.deepEqual([hoy.estado, hoy.tipo, Buffer.compare(Buffer.from(hoy.bytes), Buffer.from(s.archivos.get("pdf/LFT.pdf").bytes)), hoy.sha], [200, "application/pdf", 0, f.textos[0].sha256]);
    const antes = await binario(`/api/v1/leyes/lft/texto?version=${f.textos[1].sha256.slice(0, 16)}`);
    assert.equal(Buffer.compare(Buffer.from(antes.bytes), Buffer.from(anterior)), 0);
    // Un documento de la historia, y las reformas más recientes de todas las leyes.
    const d = await binario("/api/v1/leyes/lft/documentos/LFT_ref54_14may26.pdf");
    assert.deepEqual([d.estado, Buffer.compare(Buffer.from(d.bytes), Buffer.from(s.archivos.get("ref/lft/LFT_ref54_14may26.pdf").bytes))], [200, 0]);
    assert.equal((await binario("/api/v1/leyes/lft/documentos/..%2F..%2Fsecreto.pdf")).estado, 404);
    const rec = await mundo.api("/api/v1/leyes/reformas?limite=3&tipo=reforma");
    assert.deepEqual(rec.entradas.map((e) => [e.clave, e.fecha]), [["lft", "2026-12-15"], ["cpeum", "2026-10-07"], ["cpeum", "2026-06-02"]]);
    assert.equal(rec.entradas[0].ley, "LEY Federal del Trabajo");
    const cob = await mundo.api("/api/v1/leyes/cobertura");
    assert.deepEqual([cob.lista.leyes, cob.textos.leyes, cob.textos.versiones, cob.textos.con_latencia, cob.historia.entradas, cob.historia.en_custodia, cob.pendientes, cob.faltantes], [2, 2, 3, 1, 7, 12, {}, []]);
    const busca = await mundo.api("/api/v1/leyes?q=constitucion");
    assert.deepEqual(busca.leyes.map((x) => x.clave), ["cpeum"], "sin distinguir acentos ni mayúsculas");
  });

  test("cada ley, artículo por artículo: del .doc de la Cámara, con sus notas de reforma ligadas a su historia y a su DOF, y el buscador", async () => {
    mundo = await montar(INICIO); const s = camaraCompleta(mundo);
    await correr(8); // lee a las 15:00 y a las 15:05: textos e historias; la de las 15:05 anota las dos leyes por dividir
    assert.match(custodios.join(" | "), /lft: 3 artículos, 1 bloques de transitorios, 2 notas de reforma leídas/);
    assert.match(custodios.join(" | "), /cpeum: 2 artículos, 0 bloques de transitorios, 2 notas de reforma leídas/);
    const [l] = await filasDe("SELECT articulos_n, articulos_ultima_reforma, articulos_doc_sha FROM leyes WHERE clave = 'lft'");
    assert.deepEqual([l.articulos_n, l.articulos_ultima_reforma, l.articulos_doc_sha], [3, "2026-05-14", await sha256(s.archivos.get("doc/LFT.doc").bytes)]);
    // El .doc tal cual y el texto dividido completo, en R2.
    const claves = [...mundo.env.DATOS.objetos.keys()];
    assert.ok(claves.includes("leyes/diputados/doc/lft/20260518T233300Z-LFT.doc"));
    const json = JSON.parse(new TextDecoder().decode((await mundo.env.DATOS.get(claves.find((k) => k.startsWith("leyes/diputados/articulos/lft/")))).body));
    assert.deepEqual([json.articulos.length, json.transitorios[0].titulo, json.ultima_reforma], [3, "TRANSITORIOS", "2026-05-14"]);

    // Las rutas: los artículos de la ley, uno con su historia y su DOF, y la ficha con lo que tocó cada reforma.
    const arts = await mundo.api("/api/v1/leyes/lft/articulos");
    assert.deepEqual(arts.articulos.map((a) => [a.articulo, a.etiqueta, a.reformas, a.ultima_vez]), [["1", "Artículo 1o.", 0, null], ["132", "Artículo 132", 2, "2026-05-14"], ["133", "Artículo 133", 0, null]]);
    const a132 = await mundo.api("/api/v1/leyes/lft/articulos/132");
    assert.equal(a132.articulo.texto, "Son obligaciones de los patrones:\nI. Cumplir las disposiciones de las normas de trabajo;");
    assert.deepEqual(a132.articulo.notas, ["Fracción reformada DOF 14-05-2026", "Artículo reformado DOF 09-01-1974"]);
    assert.deepEqual(a132.reformas.map((r) => [r.fecha, r.que, r.entrada?.numero ?? null]), [["2026-05-14", ["fraccion reformado"], "54"], ["1974-01-09", ["articulo reformado"], "02"]]);
    assert.deepEqual([a132.anterior, a132.siguiente, a132.articulo.ubicacion], ["1", "133", ["TITULO PRIMERO Principios Generales"]]);
    const ficha = await mundo.api("/api/v1/leyes/lft");
    assert.deepEqual(ficha.articulos.n, 3);
    assert.deepEqual(ficha.historia.find((e) => e.numero === "54").articulos_tocados, [{ articulo: "132", etiqueta: "Artículo 132", que: ["fraccion reformado"] }]);
    assert.deepEqual(ficha.historia.find((e) => e.numero === "Orig").articulos_tocados, [], "la publicación original no «toca» artículos");
    // El buscador: sin acentos ni mayúsculas, todas las palabras, en todas las leyes o en una.
    const b = await mundo.api("/api/v1/leyes/buscar?q=ORIGEN%20etnico");
    assert.deepEqual(b.resultados.map((r) => [r.ley, r.articulo]), [["lft", "133"]]);
    assert.match(b.resultados[0].fragmento, /«origen» «étnico»/);
    assert.deepEqual((await mundo.api("/api/v1/leyes/buscar?q=derechos%20humanos")).resultados.map((r) => [r.ley, r.articulo, r.nombre]), [["cpeum", "1", "CONSTITUCIÓN Política de los Estados Unidos Mexicanos"]]);
    assert.equal((await mundo.api("/api/v1/leyes/buscar?q=derechos%20humanos&ley=lft")).resultados.length, 0);
    assert.equal((await mundo.interno("https://api.prueba/api/v1/leyes/buscar?q=%C2%BF%3F")).status, 422);
    assert.equal((await mundo.interno("https://api.prueba/api/v1/leyes/lft/articulos/999")).status, 404);

    // La Cámara publica el texto con la reforma del 15 de diciembre: el PDF, la lista y el .doc. Los artículos se reemplazan.
    mundo.poner(Date.parse("2026-12-15T15:12:00Z"));
    s.poner("pdf/LFT.pdf", pdf(371, "lft-55")); s.poner("index.htm", lista(CPEUM, { ...LFT, ultima: "DOF 15/12/2026" })); s.poner("doc/LFT.doc", wordDeMentira(docLft(true)));
    s.poner("ref/lft.htm", paginaLft(fila55)); s.poner("ref/lft/LFT_ref55_15dic26.pdf", pdf(3, "55"));
    await correr(10);
    const nuevo = await mundo.api("/api/v1/leyes/lft/articulos/132");
    assert.match(nuevo.articulo.texto, /XXXIV\. Otorgar licencias de cuidados/);
    assert.deepEqual(nuevo.reformas[0].fecha, "2026-12-15");
    assert.equal(nuevo.reformas[0].entrada.numero, "55");
    assert.deepEqual((await mundo.api("/api/v1/leyes/buscar?q=licencias%20cuidados")).resultados.map((r) => [r.ley, r.articulo]), [["lft", "132"]]);
    assert.equal((await filasDe("SELECT COUNT(*) AS n FROM leyes_articulos WHERE clave = 'lft'"))[0].n, 3, "se reemplazan, no se suman");
    assert.equal((await filasDe("SELECT COUNT(*) AS n FROM leyes_articulos_fts WHERE clave = 'lft'"))[0].n, 3);
    assert.equal((await filasDe("SELECT articulos_ultima_reforma AS u FROM leyes WHERE clave = 'lft'"))[0].u, "2026-12-15");
  });

  test("un texto que la Cámara cambia sin tocar su lista se encuentra en la revisión por turno; si es el mismo archivo, no suma versión", async () => {
    mundo = await montar(INICIO); const s = camaraCompleta(mundo);
    await correr(7);
    const objetos = mundo.env.DATOS.objetos.size;
    // Mismo contenido, otro ETag (la Cámara volvió a subir el mismo archivo).
    s.poner("pdf/CPEUM.pdf", s.archivos.get("pdf/CPEUM.pdf").bytes, Date.parse("2026-12-15T15:08:00Z"));
    await correr(5);
    assert.match(custodios.join(" | "), /cpeum: el texto es el mismo que ya estaba guardado/);
    assert.deepEqual([(await filasDe("SELECT COUNT(*) AS n FROM leyes_textos WHERE clave = 'cpeum'"))[0].n, mundo.env.DATOS.objetos.size], [1, objetos], "ni versión nueva ni archivo de más");
    // Otro contenido: versión nueva.
    s.poner("pdf/CPEUM.pdf", pdf(409, "cpeum-corregida"), Date.parse("2026-12-15T15:13:00Z"));
    await correr(5);
    assert.match((await leidas()).map((l) => l.detalle).join(" | "), /cpeum: su texto cambió/);
    assert.deepEqual((await filasDe("SELECT paginas FROM leyes_textos WHERE clave = 'cpeum' ORDER BY capturado_en")).map((x) => x.paginas), [408, 409]);
  });

  test("lo que no baja se reintenta con pausa y, al sexto intento, queda como faltante; lo que no es PDF no se guarda", async () => {
    mundo = await montar(INICIO); const s = camaraCompleta(mundo);
    s.falla.add("pdf/LFT.pdf"); s.poner("ref/lft/LFT_ref54_14may26.pdf", latin1(`<html>${" ".repeat(500)}</html>`));
    await correr(1);
    assert.match(custodios[0], /texto lft: falla 1, se reintenta 15:02 UTC \(la Cámara respondió 500 al bajar LFT\.pdf\)/);
    await correr(2 * 60);
    assert.deepEqual((await filasDe("SELECT tipo, ruta, intentos FROM leyes_faltantes ORDER BY tipo")).map((f) => [f.tipo, f.ruta, f.intentos]), [["documento", "lft/LFT_ref54_14may26.pdf", 6], ["texto", "lft", 6]]);
    assert.match((await filasDe("SELECT ultimo_error FROM leyes_faltantes WHERE tipo = 'documento'"))[0].ultimo_error, /no es un PDF/);
    assert.equal(await mundo.env.DATOS.head("leyes/diputados/ref/lft/LFT_ref54_14may26.pdf"), null, "nada guardado de lo que no era PDF");
    // Cuando la Cámara anuncia un texto nuevo de esa ley, se vuelve a intentar.
    s.falla.delete("pdf/LFT.pdf"); s.poner("index.htm", lista(CPEUM, { ...LFT, ultima: "DOF 15/12/2026" }));
    await correr(6);
    assert.deepEqual([(await filasDe("SELECT COUNT(*) AS n FROM leyes_faltantes WHERE tipo = 'texto'"))[0].n, (await filasDe("SELECT COUNT(*) AS n FROM leyes_textos WHERE clave = 'lft'"))[0].n], [0, 1]);
  });

  test("los reglamentos: su lista, su texto en regley/, su historia de la misma celda, sus artículos, su ley y su DOF; la lista de leyes no los da por retirados", async () => {
    mundo = await montar(INICIO); const s = camaraCompleta(mundo), antes = Date.parse("2026-10-09T01:47:49Z");
    s.poner("regla.htm", listaReglamentos(REG_LFT, REG_ADUANA), antes);
    for (const a of ["Reg_Art121-122_LFT_050614", "Reg_LAdua"]) {
      s.poner(`regley/${a}.pdf`, pdf(20, a), antes);
      s.poner(`regley/${a}.doc`, wordDeMentira([`REGLAMENTO ${a}`, "Última reforma publicada DOF 15-12-2026", "Artículo 1.- Este reglamento tiene por objeto regular el reparto de utilidades a los trabajadores.", "Artículo reformado DOF 15-12-2026", "Artículo 2.- Para los efectos de este reglamento se entiende por utilidad la renta gravable."]), antes);
    }
    for (const d of ["Reg_Art121-122_LFT_050614_orig.doc", "Reg_Art121-122_LFT_ref01_15dic26.doc", "Reg_LAdua_cant01_22dic17.doc", "Reg_LAdua_cant02_24dic20.doc", "Reg_LAdua_fe010294.doc"]) s.poner(`regley/${d}`, latin1(`\xd0\xcf\x11\xe0 ${d} ${"x".repeat(400)}`), antes);
    // El DOF del 15 de diciembre: la reforma del reglamento no trae título en la lista; se encuentra por su nombre.
    await mundo.env.DB_PLATAFORMA.batch([
      mundo.env.DB_PLATAFORMA.prepare("INSERT INTO dof_dias (fecha, primera_lectura, ultima_lectura, notas) VALUES ('2026-12-15', ?, ?, 2)").bind(INICIO, INICIO),
      mundo.env.DB_PLATAFORMA.prepare("INSERT INTO dof_notas (codigo, fecha, edicion, titulo, pagina, orden, visto_en) VALUES (5807701, '2026-12-15', 'MAT', 'ACUERDO por el que se da a conocer el calendario.', 3, 1, ?), (5807702, '2026-12-15', 'MAT', 'DECRETO por el que se reforma el Reglamento de los Artículos 121 y 122 de la Ley Federal del Trabajo.', 18, 2, ?)").bind(INICIO, INICIO),
      mundo.env.DB_PLATAFORMA.prepare("INSERT INTO dof_ejemplares (fecha, edicion, archivo, clave_r2, bytes, sha256, paginas, firma_verificada, capturado_en, origen) VALUES ('2026-12-15', 'MAT', '15122026-MAT.pdf', 'x', 1, 'x', 80, 1, ?, 'https://dof.gob.mx/')").bind(INICIO),
    ]);
    await correr(12);
    assert.match((await leidas())[0].detalle, /la de reglamentos cambió: 2, 2 nuevos, 5 documentos por bajar/);
    assert.deepEqual((await filasDe("SELECT clave, tipo, retirada_en FROM leyes ORDER BY tipo, clave")).map((x) => [x.clave, x.tipo, x.retirada_en]), [["cpeum", "ley", null], ["lft", "ley", null], ["reg_art121-122_lft_050614", "reglamento", null], ["reg_ladua", "reglamento", null]], "la lista de leyes no retira los reglamentos");
    const [t] = await filasDe("SELECT clave_r2, origen FROM leyes_textos WHERE clave = 'reg_ladua'");
    assert.deepEqual([t.origen, t.clave_r2.endsWith("-Reg_LAdua.pdf")], [`${LEYES_BASE}regley/Reg_LAdua.pdf`, true]);
    assert.equal((await filasDe("SELECT COUNT(*) AS n FROM leyes_documentos WHERE ruta LIKE 'regley/%'"))[0].n, 5);
    assert.ok(await mundo.env.DATOS.head("leyes/diputados/regley/Reg_LAdua_fe010294.doc"));
    // Las rutas: la lista de reglamentos, cada uno con su ley; la ley con sus reglamentos; la historia con su DOF por el nombre.
    const regs = await mundo.api("/api/v1/leyes?tipo=reglamento");
    assert.deepEqual(regs.leyes.map((x) => [x.clave, x.tipo, x.relacionadas.map((r) => r.clave)]), [["reg_art121-122_lft_050614", "reglamento", ["lft"]], ["reg_ladua", "reglamento", []]]);
    assert.deepEqual((await mundo.api("/api/v1/leyes")).leyes.map((x) => x.clave), ["cpeum", "lft"], "por omisión, solo leyes");
    assert.deepEqual((await mundo.api("/api/v1/leyes/lft")).ley.relacionadas, [{ clave: "reg_art121-122_lft_050614", nombre: "REGLAMENTO de los Artículos 121 y 122 de la Ley Federal del Trabajo", tipo: "reglamento" }]);
    const f = await mundo.api("/api/v1/leyes/reg_art121-122_lft_050614");
    assert.equal(f.ley.url_reformas_oficial, `${LEYES_BASE}regla.htm`);
    const ref = f.historia.find((e) => e.tipo === "reforma");
    assert.deepEqual([ref.fecha, ref.dof.nota?.codigo, ref.dof.nota?.url_ejemplar], ["2026-12-15", 5807702, "https://api.prueba/api/v1/dof/ejemplar/2026-12-15/MAT#page=18"]);
    assert.deepEqual(ref.articulos_tocados.map((a) => a.articulo), ["1"]);
    const b = await mundo.api("/api/v1/leyes/buscar?q=reparto%20utilidades");
    assert.deepEqual(b.resultados.map((r) => [r.ley, r.tipo]).sort(), [["reg_art121-122_lft_050614", "reglamento"], ["reg_ladua", "reglamento"]]);
    assert.deepEqual((await mundo.api("/api/v1/leyes/cobertura")).lista.reglamentos, 2);
  });

  test("lo que quedó faltante por una falla de la red se vuelve a intentar tres horas después; lo que la Cámara no tiene, no", async () => {
    mundo = await montar(INICIO); const s = camaraCompleta(mundo);
    await correr(7);
    const hace4h = "2026-12-15T11:00:00.000Z";
    await mundo.env.DB_PLATAFORMA.batch([
      mundo.env.DB_PLATAFORMA.prepare("DELETE FROM leyes_documentos WHERE ruta IN ('lft/LFT_ref54_14may26.pdf', 'lft/LFT_ref02_09ene74_ima.pdf')"),
      mundo.env.DB_PLATAFORMA.prepare("INSERT INTO leyes_faltantes (tipo, ruta, clave, intentos, ultimo_error, actualizado_en) VALUES ('documento', 'lft/LFT_ref54_14may26.pdf', 'lft', 6, 'la Cámara respondió 522 al bajar LFT_ref54_14may26.pdf', ?), ('documento', 'lft/LFT_ref02_09ene74_ima.pdf', 'lft', 6, 'la Cámara respondió 404 al bajar LFT_ref02_09ene74_ima.pdf', ?)").bind(hace4h, hace4h),
    ]);
    await correr(5);
    assert.match((await leidas()).map((l) => l.detalle).join(" | "), /1 faltantes por falla de red, otra vez por bajar/);
    assert.deepEqual((await filasDe("SELECT ruta FROM leyes_faltantes")).map((f) => f.ruta), ["lft/LFT_ref02_09ene74_ima.pdf"], "el 404 se queda");
    assert.equal((await filasDe("SELECT COUNT(*) AS n FROM leyes_documentos WHERE ruta = 'lft/LFT_ref54_14may26.pdf'"))[0].n, 1, "el del 522 ya se bajó");
  });

  test("si la lista no llega, la lectura falla y no se guarda nada; una ley que sale de la lista se queda, con su fecha de salida", async () => {
    mundo = await montar(INICIO); const s = camaraCompleta(mundo); s.falla.add("index.htm");
    const [r] = await correr(1);
    assert.deepEqual([r.refrescos, r.fallas.length, (await filasDe("SELECT COUNT(*) AS n FROM leyes"))[0].n], [0, 1, 0]);
    assert.match(r.fallas[0], /la Cámara respondió 500 al pedir la lista de leyes/);
    s.falla.delete("index.htm");
    await correr(5);
    s.poner("index.htm", lista(LFT));
    await correr(5);
    assert.deepEqual((await filasDe("SELECT clave, retirada_en FROM leyes ORDER BY clave")).map((x) => [x.clave, x.retirada_en]), [["cpeum", "2026-12-15T15:10:00.250Z"], ["lft", null]]);
    assert.deepEqual((await mundo.api("/api/v1/leyes")).leyes.map((x) => x.clave), ["lft"]);
    assert.deepEqual((await mundo.api("/api/v1/leyes?retiradas=1")).leyes.map((x) => x.clave), ["cpeum", "lft"]);
    assert.equal((await mundo.api("/api/v1/leyes/cpeum")).ley.retirada_en, "2026-12-15T15:10:00.250Z");
  });
});

// Pruebas de las leyes estatales (src/estatales/, src/leyes/docx.ts). La lista imita la del H. Congreso de Nuevo León (filas
// con título, última reforma, PDF y Word) y los Word son de mentira (.docx armado a mano). Nada sale a la red.
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { montar } from "./pulso.mjs";
import { docxDeMentira } from "./docx.mjs";
import { textoDeDocx, textoDeDocumentXml } from "../src/leyes/docx.ts";
import { FIN_DE_CELDA } from "../src/leyes/word.ts";
import { claveDeLey, leerListaNuevoLeon } from "../src/estatales/estados.ts";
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
    const turno = () => custodiarEstatales(mundo.env, new Date(mundo.ahora()), { fetchImpl: mundo.interno });
    assert.match(await turno(), /^lista nl: 7 leyes, 7 nuevas, 0 cambiadas, 0 retiradas; nl\/\w+: docx, 1 artículos; nl\/\w+: docx, \d+ artículos$/);
    for (let k = 0; k < 4; k++) await turno();
    const e = await mundo.api("/api/v1/estados");
    assert.deepEqual(e.estados.map((x) => [x.estado, x.leyes, x.con_articulos]), [["nl", 7, 7]]);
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
    // Seis horas después la lista cambia: la Ley de Hacienda tiene reforma nueva y una ley desaparece.
    mundo.avanzar?.(6 * 3_600_000 + 60_000);
    paginas[NL] = tabla([...LEYES.slice(0, 1), ["LEY DE HACIENDA DEL ESTADO DE NUEVO LEÓN", "2026-12-15", "LEY%20DE%20HACIENDA"], ...LEYES.slice(2, 5)].map((x) => fila(...x)));
    hacienda = docxDeMentira(["LEY DE HACIENDA DEL ESTADO DE NUEVO LEÓN.", "Artículo 1o.- Los impuestos se causarán conforme a esta Ley.", "Artículo 3o.- El impuesto sobre nóminas se causa al 3.5%."]);
    await mundo.env.DB_PLATAFORMA.prepare("UPDATE est_listas SET leida_en = '2026-12-15T00:00:00Z'").run();
    assert.match(await turno(), /^lista nl: 6 leyes, 0 nuevas, 1 cambiadas, 1 retiradas; nl\/ley_de_hacienda_del_estado_de_nuevo_leon: docx, 2 artículos$/);
    assert.equal((await mundo.api("/api/v1/estados/nl/leyes/ley_de_hacienda_del_estado_de_nuevo_leon/articulos/3")).articulo.texto, "El impuesto sobre nóminas se causa al 3.5%.");
    assert.equal((await mundo.api("/api/v1/estados/nl")).leyes.length, 6);
    assert.equal((await mundo.interno("https://api.prueba/api/v1/estados/zz")).status, 404);
  });
});

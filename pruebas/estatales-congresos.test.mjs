// Pruebas del lector común de los congresos estatales (src/estatales/tablas.ts y congresos.ts). Las páginas son trozos que
// imitan el marcado real de cada congreso (revisado el 16 de diciembre de 2026). Nada sale a la red.
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { montar } from "./pulso.mjs";
import { docxDeMentira } from "./docx.mjs";
import { fechasDe, leerBloques, leerTabla } from "../src/estatales/tablas.ts";
import { CONGRESOS, aLista, csvQroo, jsonSinaloa, jsonSonora, limpiarNayarit, listarCongreso } from "../src/estatales/congresos.ts";
import { ESTADOS } from "../src/estatales/estados.ts";
import { custodiarEstatales } from "../src/estatales/custodio.ts";

const congreso = (c) => CONGRESOS.find((x) => x.clave === c);

describe("el lector común de las listas de los congresos", () => {
  test("las fechas en las formas que usan los congresos", () => {
    assert.deepEqual(fechasDe("2026-05-31 y 2023/07/19"), ["2026-05-31", "2023-07-19"]);
    assert.deepEqual(fechasDe("Publicada 23/09/1917, reformada 7-9-2026"), ["1917-09-23", "2026-09-07"]);
    assert.deepEqual(fechasDe("04/Septiembre/2018 · 6 de marzo de 2026 · 08 julio 2026 · 12 Oct 2026"), ["2018-09-04", "2026-03-06", "2026-07-08", "2026-10-12"]);
    assert.deepEqual(fechasDe("Decreto 297 del año 2026; 31/02/2026 no es fecha"), []);
  });

  test("una tabla: el nombre, la fecha más reciente, el Word y el PDF (también en el visor de Office y en javascript:PDF)", () => {
    const html = `<table><tr><th>Nombre</th><th>Publicación</th><th>Última Reforma</th><th></th></tr>
      <tr><td class="content">CONSTITUCI&#xD3;N POL&#xCD;TICA DEL ESTADO DE AGUASCALIENTES</td><td>23/09/1917</td><td>07/09/2026</td>
        <td><a href="/agenda_legislativa/leyes/descargarPdf/2492" class="download pdf">PDF</a>
        <a href="https://view.officeapps.live.com/op/view.aspx?src=https://congresoags.gob.mx/agenda_legislativa/leyes/descargarDoc/2492">Word</a></td></tr>
      <tr><td>2</td><td><a href="javascript:PDF('leyes/LeyesPDF/LeyAguas.pdf');">Ley de Aguas del Estado</a></td><td>1-2-2020</td></tr>
      <tr><td>Ley sin archivo del Estado</td><td>2020-01-01</td></tr></table>`;
    const f = leerTabla(html, "https://congresoags.gob.mx/agenda_legislativa/leyes", { enlace: /descargar(?:Pdf|Doc)\/\d+/ });
    assert.deepEqual(f, [
      { nombre: "CONSTITUCIÓN POLÍTICA DEL ESTADO DE AGUASCALIENTES", doc: "https://congresoags.gob.mx/agenda_legislativa/leyes/descargarDoc/2492", pdf: "https://congresoags.gob.mx/agenda_legislativa/leyes/descargarPdf/2492", fecha: "2026-09-07" },
      { nombre: "Ley de Aguas del Estado", doc: null, pdf: "https://congresoags.gob.mx/agenda_legislativa/leyes/LeyesPDF/LeyAguas.pdf", fecha: "2020-02-01" },
    ]);
    // Sin fecha cuando la de la lista no es la de la última reforma.
    assert.equal(leerTabla(html, "https://x.gob.mx/", { sinFecha: true, enlace: /descargar/ })[0].fecha, null);
  });

  test("bloques: el título y debajo sus archivos, sin el historial de reformas; ligas sin extensión como PDF", () => {
    const chih = `<table><thead><tr><th colspan="2">LEY DE ADOPCIONES DEL ESTADO DE CHIHUAHUA </th></tr></thead><tbody><tr><td><b>Publicación: 05 de febrero de 2020</b></td>
      <td colspan="2"><a href="https://www.congresochihuahua2.gob.mx/biblioteca/reformas/historialReformas/159.pdf">Historial de Reformas</a>
      <a href="https://www.congresochihuahua2.gob.mx/biblioteca/leyes/archivosLeyesWord/1417.doc">Descargar</a>
      <a href="https://www.congresochihuahua2.gob.mx/biblioteca/leyes/archivosLeyes/1417.pdf">Descargar</a></td></tr></tbody></table>
      <table><thead><tr><th colspan="2">LEY DE AGUAS DEL ESTADO DE CHIHUAHUA</th></tr></thead><tbody><tr><td><a href="https://www.congresochihuahua2.gob.mx/biblioteca/leyes/archivosLeyes/20.pdf">PDF</a></td></tr></tbody></table>`;
    const f = leerBloques(chih, "https://www.congresochihuahua.gob.mx/biblioteca/leyes/", /<th colspan="2">([\s\S]*?)<\/th>/, { sinFecha: true });
    assert.deepEqual(f.map((x) => [x.nombre, x.doc?.slice(-8), x.pdf?.slice(-8), x.fecha]), [["LEY DE ADOPCIONES DEL ESTADO DE CHIHUAHUA", "1417.doc", "1417.pdf", null], ["LEY DE AGUAS DEL ESTADO DE CHIHUAHUA", undefined, "s/20.pdf", null]]);
    const camp = `<a href="https://legislacion.congresocam.gob.mx/~documents/x/constitucion/?layout=file" title="Constitucion.pdf"><span itemprop="name">Constitución Política del Estado de Campeche</span></a> <time datetime="2026-10-12 00:00:00">12 Oct 2026</time>`;
    const c = congreso("camp").paginas()[0];
    assert.deepEqual(aLista(c.leer(camp, c.url), c.tipo, c.url), [{ nombre: "Constitución Política del Estado de Campeche", tipo: "constitucion", ultima_reforma: "2026-10-12", url_doc: null, url_pdf: "https://legislacion.congresocam.gob.mx/~documents/x/constitucion/?layout=file", url_detalle: c.url }]);
  });

  test("Veracruz: la constitución en lista y las leyes en tabla; Yucatán: solo las vigentes", () => {
    const ver = `<li class="collection-header"><h5>Constitución Política del Estado de Veracruz</h5></li><div><li class="collection-item"><a style="color:#333" href="javascript:PDF('leyes/LeyesPDF/CONSTITUCION04122026.pdf');">Constitución Política del Estado de Veracruz de Ignacio de la Llave</a></li></div>
      <div class="hide-on-large-only"><li class="collection-item"><a href="leyes/LeyesPDF/CONSTITUCION04122026.pdf" target="_blank">Constitución Política del Estado de Veracruz de Ignacio de la Llave</a></li></div>
      <table><tr><td>1</td><td><a href="javascript:PDF('leyes/LeyesPDF/LeyRuido.pdf');">Ley Contra el Ruido en el Estado de Veracruz.</a></td><td>16/04/1968</td><td>08/07/2025</td></tr></table>`;
    const p = congreso("ver").paginas()[0];
    assert.deepEqual(aLista(p.leer(ver, p.url), p.tipo, p.url).map((x) => [x.tipo, x.nombre, x.ultima_reforma, x.url_pdf]), [
      ["constitucion", "Constitución Política del Estado de Veracruz de Ignacio de la Llave", null, "https://www.legisver.gob.mx/leyes/LeyesPDF/CONSTITUCION04122026.pdf"],
      ["ley", "Ley Contra el Ruido en el Estado de Veracruz.", "2025-07-08", "https://www.legisver.gob.mx/leyes/LeyesPDF/LeyRuido.pdf"],
    ]);
    const yuc = `<table><tr><td>LEY DE PESCA DE YUCATÁN</td><td>2019-07-31</td><td>Vigente</td><td><a href="/storage/a.pdf">p</a></td></tr><tr><td>LEY VIEJA DE YUCATÁN</td><td>2001-01-01</td><td>Abrogada</td><td><a href="/storage/b.pdf">p</a></td></tr></table>`;
    const y = congreso("yuc").paginas()[2];
    assert.deepEqual(y.leer(yuc, y.url).map((x) => x.nombre), ["LEY DE PESCA DE YUCATÁN"]);
  });

  test("Morelos: la constitución sin el decreto de erección y los códigos sin los de conducta o ética", () => {
    const tarjeta = (id, n, f) => `<h3 class="x" data-flux-heading>${n}</h3><h3 class="x" data-flux-heading>${n}</h3><p>Última reforma: ${f}</p><a href="https://marcojuridico.morelos.gob.mx/documentos/${id}/download">Descargar PDF</a><a href="https://marcojuridico.morelos.gob.mx/documentos/${id}/download-word">Word</a>`;
    const [c4, , , c3] = [0, 1, 2, 21].map((i) => congreso("mor").paginas()[i]);
    const constitucion = aLista(c4.leer(tarjeta(3, "CONSTITUCIÓN POLÍTICA DEL ESTADO LIBRE Y SOBERANO DE MORELOS", "27/01/2026") + tarjeta(2, "Decreto Erección", "29/04/1869"), c4.url), c4.tipo, c4.url);
    assert.deepEqual(constitucion.map((x) => [x.tipo, x.ultima_reforma, x.url_pdf, x.url_doc]), [["constitucion", "2026-01-27", "https://marcojuridico.morelos.gob.mx/documentos/3/download", "https://marcojuridico.morelos.gob.mx/documentos/3/download-word"]]);
    assert.deepEqual(c3.leer(tarjeta(9, "CÓDIGO DE CONDUCTA DEL FIDEICOMISO TURISMO MORELOS.", "01/01/2024") + tarjeta(8, "CÓDIGO PENAL PARA EL ESTADO DE MORELOS", "09/12/2026") + tarjeta(7, "CÓDIGO DE ÉTICA DEL INSTITUTO MORELENSE", "01/01/2024"), c3.url).map((x) => x.nombre), ["CÓDIGO PENAL PARA EL ESTADO DE MORELOS"]);
  });

  test("Estado de México: acordeones con la fecha partida en etiquetas y la Constitución con su última actualización", () => {
    const B = "https://legislacion.edomex.gob.mx";
    const ley = (id, n, pub, mod) => `<h2 class="accordion-header"><button class="accordion-button" style="x" type="button">${n}<br> </button></h2><div class="accordion-body"><p><a class="pdf" href="/sites/legislacion.edomex.gob.mx/files/files/pdf/ley/vig/leyvig${id}.pdf">PDF</a> <a class="doc" href="/sites/legislacion.edomex.gob.mx/files/files/pdf/ley/doc/leyvig${id}.DOC">WORD</a></p><p><strong>Fecha de publicación:</strong> <span>${pub.slice(0, 2)}</span><span>${pub.slice(2)}</span></p><p><strong>Fecha de última modificación:</strong> ${mod}</p></div>`;
    const [c, l] = congreso("mex").paginas();
    const leyes = aLista(l.leer(ley("139", "Ley de Acceso de las Mujeres a una Vida Libre de Violencia del Estado de México", "20-11-2008", "<span>14</span><span>-07-2025</span>") + ley("268", "Ley de Amnistía del Estado de México", "05-01-2021", "Sin reforma."), l.url), l.tipo, l.url);
    assert.deepEqual(leyes.map((x) => [x.nombre, x.ultima_reforma, x.url_doc]), [
      ["Ley de Acceso de las Mujeres a una Vida Libre de Violencia del Estado de México", "2025-07-14", `${B}/sites/legislacion.edomex.gob.mx/files/files/pdf/ley/doc/leyvig139.DOC`],
      ["Ley de Amnistía del Estado de México", "2021-01-05", `${B}/sites/legislacion.edomex.gob.mx/files/files/pdf/ley/doc/leyvig268.DOC`],
    ]);
    const constitucion = c.leer(`<p><a class="pdf" href="/sites/legislacion.edomex.gob.mx/files/files/pdf/ley/vig/leyvig001.pdf">PDF</a> <a class="doc" href="/sites/legislacion.edomex.gob.mx/files/files/pdf/ley/doc/leyvig001.DOC">WORD</a></p><p><strong>Última actualización: 17 de diciembre de 2025.</strong></p>`, c.url);
    assert.deepEqual(constitucion.map((x) => [x.fecha, x.pdf]), [["2025-12-17", `${B}/sites/legislacion.edomex.gob.mx/files/files/pdf/ley/vig/leyvig001.pdf`]]);
  });

  test("Guanajuato: el nombre de su liga (sin «En actualización»), el primer PDF (no el del periódico) y la Constitución más reciente", () => {
    const S3 = "https://congreso-gto.s3.amazonaws.com/uploads/reforma";
    const [c, l] = congreso("gto").paginas();
    const fila = `<tr><td>1</td><td width="400"><a href="/leyes/ley-x">Ley del Servicio Profesional de Carrera Policial del Estado y Municipios de Guanajuato</a><span><strong style="color: orange">En actualización</strong></span></td><td> Reforma </td><td><a href="${S3}/pdf/3512/L_15Nov2023.pdf">x</a></td><td><a href="${S3}/word/3512/L_15Nov2023.doc">x</a></td><td> 15/11/2023 </td><td><a href="${S3}/periodico_pdf/3512/PO_L.pdf">x</a></td><td><a href="/leyes/ley-x">(ver más)</a></td></tr>`;
    assert.deepEqual(l.leer(`<table>${fila}</table>`, l.url), [{ nombre: "Ley del Servicio Profesional de Carrera Policial del Estado y Municipios de Guanajuato", doc: `${S3}/word/3512/L_15Nov2023.doc`, pdf: `${S3}/pdf/3512/L_15Nov2023.pdf`, fecha: "2023-11-15" }]);
    const historial = [["145", "06/11/2026", "3744"], ["144", "04/08/2026", "3731"]].map(([n, f, id]) => `<tr><td>${n}</td><td>215</td><td>${f}</td><td>Reformado</td><td>Legislatura LXVI</td><td><a href="${S3}/pdf/${id}/C.pdf">PDF</a> <a href="${S3}/word/${id}/C.doc">Word</a></td></tr>`).join("");
    assert.deepEqual(c.leer(`<!-- <a href="${S3}/word/3595/viejo.doc">WORD</a> --><table class="table-data-constitucion"><tr><th>No.</th></tr>${historial}</table>`, c.url).map((x) => [x.nombre, x.fecha, x.doc]), [["Constitución Política para el Estado de Guanajuato", "2026-11-06", `${S3}/word/3744/C.doc`]]);
  });

  test("Baja California: las leyes de la página y, con su selector, la Constitución y los códigos", async () => {
    const fila = (n, arch, f) => `<tr valign="middle"><td>${n}</td><td><a href="../Documentos/ProcesoParlamentario/Leyes/TOMO_I/${arch}.PDF">p</a></td><td><a href="../Documentos/ProcesoParlamentario/Leyes/TOMO_I/${arch}.DOC">w</a></td><td>${f}</td><td>VIGENTE</td></tr>`;
    const pagina = (filas) => `<form method="post" action="./Leyes"><input type="hidden" name="__VIEWSTATE" id="__VIEWSTATE" value="/wE&#43;x=" /><input type="hidden" name="__EVENTVALIDATION" id="__EVENTVALIDATION" value="abc" /><table>${filas}</table></form>`;
    const pedidos = [];
    const l = await listarCongreso(congreso("bc"), async (url, latin1, cuerpo) => {
      pedidos.push(cuerpo ? Object.fromEntries(cuerpo) : null);
      const v = cuerpo?.get("ctl00$MainContent$ddl_legislatura");
      return pagina(v === "4" ? fila("CONSTITUCION POLITICA DEL ESTADO LIBRE Y SOBERANO DE BAJA CALIFORNIA", "20261127_CONSTBC", "2026/11/27") : v === "2" ? fila("CODIGO CIVIL PARA EL ESTADO DE BAJA CALIFORNIA", "20261113_CODCIVIL", "2026/11/13") : fila("LEY DE ADOPCIONES DEL ESTADO DE BAJA CALIFORNIA", "LEYADOPCIONES", "2024/01/05"));
    });
    assert.deepEqual(pedidos[1], { __VIEWSTATE: "/wE+x=", __EVENTVALIDATION: "abc", __EVENTTARGET: "ctl00$MainContent$ddl_legislatura", __EVENTARGUMENT: "", "ctl00$MainContent$ddl_legislatura": "4" });
    assert.deepEqual(l.map((x) => [x.tipo, x.ultima_reforma, x.url_doc]), [
      ["constitucion", "2026-11-27", "https://www.congresobc.gob.mx/Documentos/ProcesoParlamentario/Leyes/TOMO_I/20261127_CONSTBC.DOC"],
      ["codigo", "2026-11-13", "https://www.congresobc.gob.mx/Documentos/ProcesoParlamentario/Leyes/TOMO_I/20261113_CODCIVIL.DOC"],
      ["ley", "2024-01-05", "https://www.congresobc.gob.mx/Documentos/ProcesoParlamentario/Leyes/TOMO_I/LEYADOPCIONES.DOC"],
    ]);
  });

  test("los nombres al derecho: Nayarit y Tamaulipas", () => {
    assert.equal(limpiarNayarit("9. Asentamientos Humanos, Ordenamiento Territorial y Desarrollo Urbano para el Estado de Nayarit (Ley de). Vigente"), "Ley de Asentamientos Humanos, Ordenamiento Territorial y Desarrollo Urbano para el Estado de Nayarit");
    assert.equal(limpiarNayarit("Vigente. Código Penal para el Estado de Nayarit"), "Código Penal para el Estado de Nayarit");
    assert.equal(limpiarNayarit("12. Archivos del Estado de Nayarit. (Ley de)"), "Ley de Archivos del Estado de Nayarit");
    assert.equal(limpiarNayarit("Electoral del Estado de Nayarit (Ley)."), "Ley Electoral del Estado de Nayarit");
    assert.equal(limpiarNayarit("Arancelaria de los Abogados para el Estado de Nayarit. (Ley)."), "Ley Arancelaria de los Abogados para el Estado de Nayarit");
    const t = congreso("tamps");
    assert.equal(t.limpiar("Administración de Bienes Asegurados, Decomisados o Abandonados del Estado de Tamaulipas, Ley para la "), "Ley para la Administración de Bienes Asegurados, Decomisados o Abandonados del Estado de Tamaulipas");
    assert.equal(t.limpiar("Código Civil para el Estado de Tamaulipas"), "Código Civil para el Estado de Tamaulipas");
    assert.equal(congreso("oax").limpiar("Código Civil para el Estado de Oaxaca. (Reformada mediante Decreto Num. 1667, aprobado el 5 de agosto de 2026)"), "Código Civil para el Estado de Oaxaca");
  });

  test("Quintana Roo en CSV y Sonora en JSON: solo lo vigente, con su fecha y sus archivos", () => {
    const csv = 'Título,Estatus,URL,Fecha_ppo\nLey de la Comisión de los Derechos Humanos del Estado de Quintana Roo.,Vigente,https://documentos.congresoqroo.gob.mx/leyes/L14-Ley-de-la-Comisión.pdf,2024-10-09\n"Ley que crea, el Secretariado",Abrogada,https://documentos.congresoqroo.gob.mx/leyes/L194.pdf,2019-09-13\n';
    assert.deepEqual(csvQroo(csv, "https://www.congresoqroo.gob.mx/leyes/exportar/csv"), [{ nombre: "Ley de la Comisión de los Derechos Humanos del Estado de Quintana Roo", doc: null, pdf: "https://documentos.congresoqroo.gob.mx/leyes/L14-Ley-de-la-Comisi%C3%B3n.pdf", fecha: "2024-10-09" }]);
    const json = JSON.stringify({ paginacion: { total: 2 }, resultado: [
      { nombre: "Código Civil para el Estado de Sonora", abrogado: null, vigente: { fecha: "2026-03-23 07:00:00+00", archivos: { archivos: ["https://gestion.api.congresoson.gob.mx/assets/a.doc", "https://gestion.api.congresoson.gob.mx/assets/a.pdf", null] } } },
      { nombre: "Ley Abrogada de Sonora", abrogado: "2020-01-01", vigente: null },
    ] });
    assert.deepEqual(jsonSonora(json), [{ nombre: "Código Civil para el Estado de Sonora", tipo: "codigo", ultima_reforma: "2026-03-23", url_doc: "https://gestion.api.congresoson.gob.mx/assets/a.doc", url_pdf: "https://gestion.api.congresoson.gob.mx/assets/a.pdf", url_detalle: "https://congresoson.gob.mx/leyes" }]);
  });

  test("Sinaloa: su servicio con POST, la fecha dd/mm/aaaa y los archivos en el puerto 3001", async () => {
    const pedidos = [];
    const l = await listarCongreso(congreso("sin"), async (url, latin1, cuerpo) => { pedidos.push([url, cuerpo]); return JSON.stringify(JSON.parse(cuerpo).id_tipoley === 1 ? [{ id: 1, ley: "Código Civil", fecha: "11/03/2022", id_tipoley: 1, nb_extword: "docx", pdf: true, word: true }, { id: 9, ley: "Constitución Política del Estado de Sinaloa", fecha: "27/09/2026", id_tipoley: 1, nb_extword: null, pdf: true, word: false }] : []); });
    assert.deepEqual(pedidos, [["https://gaceta.congresosinaloa.gob.mx/api/obtenerLeyes", '{"id_tipoley":1}'], ["https://gaceta.congresosinaloa.gob.mx/api/obtenerLeyes", '{"id_tipoley":2}']]);
    assert.deepEqual(l.map((x) => [x.nombre, x.tipo, x.ultima_reforma, x.url_doc, x.url_pdf]), [
      ["Código Civil", "codigo", "2022-03-11", "https://gaceta.congresosinaloa.gob.mx:3001/pdfs/leyes/Leyword_1.docx", "https://gaceta.congresosinaloa.gob.mx:3001/pdfs/leyes/Ley_1.pdf"],
      ["Constitución Política del Estado de Sinaloa", "constitucion", "2026-09-27", null, "https://gaceta.congresosinaloa.gob.mx:3001/pdfs/leyes/Ley_9.pdf"],
    ]);
    assert.deepEqual(jsonSinaloa('{"error":401}'), []);
  });

  test("una página que falla tumba la lista completa (no se lee a medias)", async () => {
    const c = congreso("gro");
    await assert.rejects(listarCongreso(c, async (url) => { if (url.includes("codigos")) throw new Error("congresogro.gob.mx respondió 500"); return "<table></table>"; }), /respondió 500/);
    assert.equal(ESTADOS.length, 29);
    assert.equal(new Set(ESTADOS.map((e) => e.clave)).size, 29);
  });
});

describe("un congreso con el lector común en el observatorio", () => {
  let mundo;
  afterEach(() => mundo?.desmontar());
  test("Durango: la lista, una ley repetida (se queda la más reciente) y una lista que llega incompleta no retira nada", async () => {
    mundo = await montar("2026-12-16T00:00:00.000Z");
    const DGO = "https://congresodurango.gob.mx/trabajo-legislativo/legislacion-estatal/";
    const fila = (n, fecha, arch) => `<tr><td>${n}</td><td>${fecha}</td><td><a href="/Archivos/legislacion/${arch}.docx">Word</a><a href="/Archivos/legislacion/${arch}.pdf">PDF</a></td></tr>`;
    const leyes = Array.from({ length: 24 }, (_, i) => fila(`Ley número ${i + 1} del Estado de Durango`, "2020-01-01", `L${i + 1}`));
    let pagina = `<table>${fila("Constitución Política del Estado Libre y Soberano de Durango", "2026-06-07", "CONSTITUCION")}${fila("Ley número 1 del Estado de Durango", "2026-11-30", "L1-NUEVA")}${leyes.join("")}</table>`;
    mundo.externo("https://congresodurango.gob.mx/", async (url) => url === DGO ? new Response(pagina) : url.endsWith(".docx") ? new Response(docxDeMentira(["LEY", "Artículo 1.- Texto."])) : new Response("no", { status: 404 }));
    const db = mundo.env.DB_PLATAFORMA;
    for (const e of ESTADOS.filter((x) => x.clave !== "dgo")) await db.prepare("INSERT INTO est_listas (estado, leida_en, leyes, error) VALUES (?, ?, 0, NULL)").bind(e.clave, "2026-12-16T00:00:00.000Z").run();
    const turno = () => custodiarEstatales(mundo.env, new Date(mundo.ahora()), { fetchImpl: mundo.interno, porTurno: 2, aLaVez: 1 });
    assert.match(await turno(), /^lista dgo: 25 leyes, 25 nuevas, 0 cambiadas, 0 retiradas; dgo\/\w+: docx, 1 artículos; dgo\/\w+: docx, 1 artículos$/);
    const uno = await db.prepare("SELECT ultima_reforma, url_doc FROM est_leyes WHERE estado = 'dgo' AND clave = 'ley_numero_1_del_estado_de_durango'").first();
    assert.deepEqual(uno, { ultima_reforma: "2026-11-30", url_doc: "https://congresodurango.gob.mx/Archivos/legislacion/L1-NUEVA.docx" });
    // La página llega cortada: solo la constitución y nueve leyes. No se retira ninguna y queda el error a la vista.
    pagina = `<table>${fila("Constitución Política del Estado Libre y Soberano de Durango", "2026-06-07", "CONSTITUCION")}${leyes.slice(0, 9).join("")}</table>`;
    await db.prepare("UPDATE est_listas SET leida_en = '2026-12-15T00:00:00Z' WHERE estado = 'dgo'").run();
    assert.match(await turno(), /^lista dgo: la lista de Durango trae 10 leyes y faltan 15 de las 25 guardadas/);
    assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM est_leyes WHERE estado = 'dgo' AND retirada_en IS NOT NULL").first()).n, 0);
    const e = (await mundo.api("/api/v1/estados")).estados.find((x) => x.estado === "dgo");
    assert.match(e.lista_error, /faltan 15 de las 25/);
    // Una hora después se reintenta (no seis): la página ya llega completa y el error se borra.
    pagina = `<table>${fila("Constitución Política del Estado Libre y Soberano de Durango", "2026-06-07", "CONSTITUCION")}${leyes.join("")}</table>`;
    await db.prepare("UPDATE est_listas SET leida_en = ? WHERE estado = 'dgo'").bind(new Date(new Date(mundo.ahora()).getTime() - 3_600_001).toISOString()).run();
    assert.match(await turno(), /^lista dgo: 25 leyes, 0 nuevas, 1 cambiadas, 0 retiradas/);
    assert.equal((await mundo.api("/api/v1/estados")).estados.find((x) => x.estado === "dgo").lista_error, null);
  });

  test("dos minutos que se enciman leen leyes distintas (cada una se reserva al elegirla)", async () => {
    mundo = await montar("2026-12-16T00:00:00.000Z");
    const DGO = "https://congresodurango.gob.mx/trabajo-legislativo/legislacion-estatal/";
    const fila = (n, arch) => `<tr><td>${n}</td><td>2026-01-01</td><td><a href="/Archivos/legislacion/${arch}.docx">Word</a></td></tr>`;
    const pagina = `<table>${Array.from({ length: 12 }, (_, i) => fila(`Ley número ${i + 1} del Estado de Durango`, `L${i + 1}`)).join("")}</table>`;
    mundo.externo("https://congresodurango.gob.mx/", async (url) => url === DGO ? new Response(pagina) : new Response(docxDeMentira(["LEY", "Artículo 1.- Texto."])));
    const db = mundo.env.DB_PLATAFORMA;
    for (const e of ESTADOS.filter((x) => x.clave !== "dgo")) await db.prepare("INSERT INTO est_listas (estado, leida_en, leyes, error) VALUES (?, ?, 0, NULL)").bind(e.clave, "2026-12-16T00:00:00.000Z").run();
    const turno = () => custodiarEstatales(mundo.env, new Date(mundo.ahora()), { fetchImpl: mundo.interno, porTurno: 3, aLaVez: 1 });
    assert.match(await turno(), /^lista dgo: 12 leyes/);
    const [a, b] = await Promise.all([turno(), turno()]);
    const leidas = [a, b].flatMap((r) => r.split("; ").map((x) => x.split(":")[0]));
    assert.equal(new Set(leidas).size, leidas.length, "ninguna ley se lee dos veces");
    assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM est_leyes WHERE estado = 'dgo' AND leido_en IS NOT NULL").first()).n, 9);
  });
});

// Pruebas de la Resolución Miscelánea Fiscal (src/rmf/). El PDF es de mentira, con el formato de los del DOF (encabezado de
// página, encabezados de título y capítulo, título de regla, número, texto y fundamento); los textos imitan los de la Miscelánea
// para 2026 y su Cuarta Resolución de Modificaciones. Nada sale a la red.
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { montar } from "./pulso.mjs";
import { pdfDeMentira, pagina } from "./pdf.mjs";
import { dividirEnReglas, esCompleto, instrucciones, leerModificacion, textoDePdf } from "../src/rmf/textos.ts";
import { clasificar } from "../src/rmf/documentos.ts";
import { custodiarRmf, pdfsDe } from "../src/rmf/custodio.ts";
import { NOTA_BASE } from "../src/indicadores/notas.ts";
import { plano } from "../src/lib/plano.ts";

const ENC = "2 DIARIO OFICIAL Domingo 28 de diciembre de 2025";
const PDF = pdfDeMentira([
  pagina([
    ["RESOLUCIÓN MISCELÁNEA FISCAL PARA 2026"],
    ["Contenido"], ["Título 2. Código Fiscal de la Federación"], ["Transitorios"],
    ["Título 2. Código Fiscal de la Federación"],
    ["Capítulo 2.7. De los Comprobantes Fiscales Digitales por Internet o Factura", "Electrónica"],
    ["Almacenamiento de CFDI"],
    ["2.7.1.1. Para los efectos de los artículos 28, fracción I, apartado A y 30 del CFF, los", "contribuyentes que expidan y reciban CFDI, deberán almacenarlos en su formato XML."],
    ["Lo establecido en la presente regla no será aplicable a quienes usen el sistema de la regla 2.8.1.4."],
    ["CFF 28, 30, RMF 2.8.1.4."],
    ["Generación del CFDI"],
    ["2.7.1.2. Para los efectos del artículo 29, primer y segundo párrafos del CFF, los CFDI que", "generen los contribuyentes deberán cumplir con el Anexo 20 y"],
  ], { encabezado: ENC }),
  pagina([
    ["con las especificaciones técnicas que publique el SAT."],
    ["CFF 29"],
    ["Aviso para llevar a cabo una fusión posterior"],
    ["2.1.9. Para los efectos del artículo 14-B del CFF, las sociedades que vayan a fusionarse presentarán un aviso."],
    ["CFF 14-B, LISR 24"],
    ["Transitorios"],
    ["Primero. La presente Resolución entrará en vigor el 1 de enero de 2026."],
  ], { encabezado: "Domingo 28 de diciembre de 2025 DIARIO OFICIAL 3" }),
]);

const MODIFICACION = [
  "CUARTA Resolución de Modificaciones a la Resolución Miscelánea Fiscal para 2026.",
  "PRIMERO. Se reforman las reglas 2.7.1.1., segundo párrafo y 2.7.1.2.; se adicionan las reglas 2.7.1.49. y 2.7.1.50. a 2.7.1.51., y se deroga la regla 2.1.9. de la Resolución Miscelánea Fiscal para 2026, para quedar de la siguiente manera:",
  "Almacenamiento de CFDI", "2.7.1.1. ...", "Lo establecido en la presente regla no será aplicable a los contribuyentes del RESICO.", "CFF 28, 30",
  "Generación del CFDI", "2.7.1.2. Para los efectos del artículo 29 del CFF, los CFDI deberán cumplir con el Anexo 20.", "CFF 29",
  "Aviso para llevar a cabo una fusión posterior", "2.1.9. (Se deroga)",
  "CFDI de pagos en parcialidades", "2.7.1.49. Los contribuyentes que reciban pagos en parcialidades emitirán un CFDI por cada pago.", "CFF 29",
  "CFDI de anticipos", "2.7.1.50. Los anticipos se amparan con un CFDI de ingreso.", "CFF 29",
  "CFDI globales", "2.7.1.51. ...", "I. ...", "II. Los CFDI globales se emitirán por periodo mensual.", "CFF 29",
  "SEGUNDO. Se dan a conocer las modificaciones de los Anexos 1 y 2.",
];

describe("el texto de la Miscelánea, regla por regla", () => {
  test("del PDF: párrafos por la distancia entre renglones, sin el encabezado del DOF, y un párrafo que sigue en la otra página", async () => {
    const { paginas, parrafos } = await textoDePdf(PDF);
    assert.equal(paginas, 2);
    assert.ok(!parrafos.some((p) => /DIARIO OFICIAL/.test(p)));
    assert.ok(parrafos.includes("Capítulo 2.7. De los Comprobantes Fiscales Digitales por Internet o Factura Electrónica"));
    assert.ok(parrafos.includes("2.7.1.2. Para los efectos del artículo 29, primer y segundo párrafos del CFF, los CFDI que generen los contribuyentes deberán cumplir con el Anexo 20 y con las especificaciones técnicas que publique el SAT."));
    const { reglas, transitorios } = dividirEnReglas(parrafos);
    assert.deepEqual(reglas.map((r) => [r.regla, r.titulo]), [["2.7.1.1", "Almacenamiento de CFDI"], ["2.7.1.2", "Generación del CFDI"], ["2.1.9", "Aviso para llevar a cabo una fusión posterior"]]);
    assert.deepEqual(reglas[0].ubicacion, ["Título 2. Código Fiscal de la Federación", "Capítulo 2.7. De los Comprobantes Fiscales Digitales por Internet o Factura Electrónica"]);
    assert.equal(reglas[0].texto, "Para los efectos de los artículos 28, fracción I, apartado A y 30 del CFF, los contribuyentes que expidan y reciban CFDI, deberán almacenarlos en su formato XML.\nLo establecido en la presente regla no será aplicable a quienes usen el sistema de la regla 2.8.1.4.\nCFF 28, 30, RMF 2.8.1.4.");
    assert.match(transitorios, /^Transitorios\nPrimero\. La presente Resolución/);
  });
  test("una resolución que trae sus anexos en el mismo PDF: se lee hasta los transitorios", async () => {
    const conAnexos = pdfDeMentira([
      pagina([["Título 1. Disposiciones generales"], ["Lugar y forma para presentar documentación"], ["1.1. Para los efectos del artículo 32 del RISAT, los documentos se presentan en la ADSC."], ["RISAT 32"]]),
      pagina([["Transitorios"], ["Primero. La presente Resolución entrará en vigor el 1 de enero de 2024."]]),
      pagina([["ANEXO 19"], ["Cantidades actualizadas"], ["1.2. Esta página es del anexo y no se lee."]]),
    ]);
    const t = await textoDePdf(conAnexos, { hastaTransitorios: true });
    assert.deepEqual([t.paginas, t.leidas], [3, 2]);
    assert.ok(!t.parrafos.some((p) => /anexo y no se lee/.test(p)));
    assert.deepEqual(dividirEnReglas(t.parrafos).reglas.map((r) => [r.regla, r.titulo]), [["1.1", "Lugar y forma para presentar documentación"]]);
    assert.equal((await textoDePdf(conAnexos)).leidas, 3);
  });
  test("una modificación: qué reglas reforma, adiciona (con rangos) y deroga, y el texto que publica de cada una", () => {
    assert.deepEqual(instrucciones(MODIFICACION[1]), { reformadas: ["2.7.1.1", "2.7.1.2"], adicionadas: ["2.7.1.49", "2.7.1.50", "2.7.1.51"], derogadas: ["2.1.9"] });
    assert.deepEqual(instrucciones("PRIMERO. Se reforma el Capítulo 11.4. que comprende las reglas 11.4.1. a 11.4.3., para quedar de la siguiente manera: 2.1.1."), { reformadas: ["11.4.1", "11.4.2", "11.4.3"], adicionadas: [], derogadas: [] });
    const m = leerModificacion(MODIFICACION);
    assert.deepEqual(m.fragmentos.map((f) => [f.regla, f.titulo, esCompleto(f.texto)]), [["2.7.1.1", "Almacenamiento de CFDI", false], ["2.7.1.2", "Generación del CFDI", true], ["2.1.9", "Aviso para llevar a cabo una fusión posterior", true], ["2.7.1.49", "CFDI de pagos en parcialidades", true], ["2.7.1.50", "CFDI de anticipos", true], ["2.7.1.51", "CFDI globales", false]]);
    assert.equal(m.fragmentos[0].texto, "...\nLo establecido en la presente regla no será aplicable a los contribuyentes del RESICO.\nCFF 28, 30");
  });
  test("qué es cada publicación, por su título", () => {
    const c = (t) => clasificar(plano(t));
    assert.deepEqual(c("Resolución Miscelánea Fiscal para 2026."), { ejercicio: 2026, tipo: "resolucion", numero: null });
    assert.deepEqual(c("Décima Resolución de Modificaciones a la Resolución Miscelánea Fiscal para 2023."), { ejercicio: 2023, tipo: "modificacion", numero: 10 });
    assert.deepEqual(c("Décima Primera Resolución de Modificaciones a la Resolución Miscelánea Fiscal para 2019."), { ejercicio: 2019, tipo: "modificacion", numero: 11 });
    assert.deepEqual(c("Anexos 1, 2, 7 de la Cuarta Resolución de Modificaciones a la Resolución Miscelánea Fiscal para 2026, publicada el 30 de octubre de 2026."), { ejercicio: 2026, tipo: "anexo", numero: null });
    assert.deepEqual(c("Aclaración a la Novena Modificación al Anexo 15 de la Resolución Miscelánea Fiscal para 2022."), { ejercicio: 2022, tipo: "aclaracion", numero: null });
    assert.deepEqual(pdfsDe('<a href="https://dof.gob.mx/2025/SHCP/SHCP_281225_01.pdf" target="_blank">'), ["https://dof.gob.mx/2025/SHCP/SHCP_281225_01.pdf"]);
    // Hasta 2021, una dirección relativa del mismo DOF.
    assert.deepEqual(pdfsDe('<a href="/2021/SHCP/SHCP_ANEXOSRM_110120.pdf" target="_self"><u><strong>Para visualizar los "Anexos 3, 5, 7…"'), ["https://dof.gob.mx/2021/SHCP/SHCP_ANEXOSRM_110120.pdf"]);
  });
});

describe("la Miscelánea en el observatorio: custodio y rutas", () => {
  let mundo;
  afterEach(() => mundo?.desmontar());
  test("anota las publicaciones del índice del DOF, guarda el PDF tal cual, divide las reglas, registra cada modificación y las da en sus rutas", async () => {
    mundo = await montar("2026-12-15T15:00:00.000Z");
    const db = mundo.env.DB_PLATAFORMA, T = "2026-12-15T15:00:00Z";
    const nota = (codigo, fecha, titulo, pagina) => db.prepare("INSERT INTO dof_notas (codigo, fecha, edicion, seccion, poder, organo, titulo, titulo_plano, pagina, visto_en) VALUES (?, ?, 'MAT', 'UNICA', 'PODER EJECUTIVO', 'SECRETARIA DE HACIENDA Y CREDITO PUBLICO', ?, ?, ?, ?)").bind(codigo, fecha, titulo, plano(titulo), pagina, T);
    await db.batch([
      nota(5777217, "2025-12-28", "Resolución Miscelánea Fiscal para 2026.", 2),
      nota(5802597, "2026-10-30", "Cuarta Resolución de Modificaciones a la Resolución Miscelánea Fiscal para 2026.", 4),
      nota(5803159, "2026-11-06", "Anexos 1 y 2 de la Cuarta Resolución de Modificaciones a la Resolución Miscelánea Fiscal para 2026, publicada el 30 de octubre de 2026.", 6),
      nota(1, "2026-11-06", "Acuerdo por el que se da a conocer el tipo de cambio.", 1),
    ]);
    const URL_PDF = "https://dof.gob.mx/2025/SHCP/SHCP_281225_01.pdf";
    mundo.externo(NOTA_BASE, async (url) => {
      const c = Number(url.slice(NOTA_BASE.length));
      const html = c === 5777217 ? `<a href="${URL_PDF}" target="_blank"><u><strong>Para visualizar la "RESOLUCIÓN Miscelánea Fiscal para 2026", es necesario descargar el archivo.</strong></u></a>`
        : c === 5802597 ? MODIFICACION.map((p) => `<p>${p}</p>`).join("") : "";
      return Response.json({ messageCode: 200, response: "OK", Nota: { codNota: c, titulo: "x", cadenaContenido: html } });
    });
    mundo.externo(URL_PDF, async () => new Response(PDF, { headers: { "content-type": "application/pdf", "content-length": String(PDF.length) } }));
    const turno = () => custodiarRmf(mundo.env, new Date(mundo.ahora()), { fetchImpl: mundo.interno });
    // De la más reciente a la más antigua: el anexo (sin texto ni PDF), la modificación y la resolución.
    // Borrar de un buscador lo recorre entero: se cuenta cuántas veces se prepara ese borrado.
    let borrados = 0;
    { const base = mundo.env.DB_PLATAFORMA, preparar = base.prepare.bind(base); base.prepare = (sql) => { if (/DELETE FROM rmf_fts\b/.test(sql)) borrados++; return preparar(sql); }; }
    assert.equal(await turno(), "5803159 (anexo 2026): sin texto");
    assert.equal(await turno(), "5802597 (modificacion 4 2026): html, 6 reglas");
    assert.equal(await turno(), "5777217 (resolucion 2026): pdf, 1 PDF, 3 reglas");
    assert.equal(await turno(), "nada");
    assert.equal(borrados, 0, "una publicación que se lee por primera vez no recorre el buscador para borrar");
    {
      // Si una publicación se vuelve a leer, sí borra lo suyo, una vez, y no queda repetida en el buscador.
      const cuantas = async () => (await mundo.env.DB_PLATAFORMA.prepare("SELECT COUNT(*) AS n FROM rmf_fts").first()).n, antes = await cuantas();
      await mundo.env.DB_PLATAFORMA.prepare("UPDATE rmf_documentos SET estado = 'pendiente' WHERE nota = 5802597").run();
      assert.equal(await turno(), "5802597 (modificacion 4 2026): html, 6 reglas");
      await mundo.env.DB_PLATAFORMA.prepare("UPDATE rmf_documentos SET estado = 'pendiente' WHERE nota = 5777217").run();
      assert.equal(await turno(), "5777217 (resolucion 2026): pdf, 1 PDF, 3 reglas");
      assert.equal(borrados, 2); assert.ok(antes > 0); assert.equal(await cuantas(), antes);
    }

    const ej = await mundo.api("/api/v1/rmf");
    assert.deepEqual(ej.ejercicios.map((e) => [e.ejercicio, e.publicaciones, e.modificaciones, e.anexos, e.reglas]), [[2026, 3, 1, 1, 5]]);
    const a = await mundo.api("/api/v1/rmf/2026");
    assert.deepEqual(a.documentos.map((d) => [d.tipo, d.estado, d.archivos.length]), [["resolucion", "listo", 1], ["modificacion", "listo", 0], ["anexo", "sin_texto", 0]]);
    assert.equal(a.documentos[0].archivos[0].url_oficial, URL_PDF);
    const pdf = await mundo.interno(a.documentos[0].archivos[0].url.replace("https://api.prueba", "https://api.prueba"));
    assert.equal(pdf.status, 200);
    assert.deepEqual(new Uint8Array(await pdf.arrayBuffer()), PDF);
    assert.equal(pdf.headers.get("x-sha256"), a.documentos[0].archivos[0].sha256);

    const rs = await mundo.api("/api/v1/rmf/2026/reglas");
    assert.deepEqual(rs.reglas.map((r) => [r.regla, r.origen, r.cambios, r.derogada]), [["2.7.1.1", "resolucion", 1, false], ["2.7.1.2", "resolucion", 1, false], ["2.1.9", "resolucion", 1, true], ["2.7.1.49", "adicionada", 1, false], ["2.7.1.50", "adicionada", 1, false]]);
    const r = await mundo.api("/api/v1/rmf/2026/reglas/2.7.1.1");
    assert.equal(r.regla.titulo, "Almacenamiento de CFDI");
    assert.match(r.regla.texto, /^Para los efectos de los artículos 28/);
    assert.deepEqual(r.cambios.map((x) => [x.fecha, x.accion, x.completo, x.publicacion.numero]), [["2026-10-30", "reformada", false, 4]]);
    assert.equal(r.cambios[0].publicacion.url_oficial, "https://dof.gob.mx/nota_detalle.php?codigo=5802597&fecha=30/10/2026");
    assert.equal(r.siguiente, "2.7.1.2");
    // Una regla adicionada con «…» (2.7.1.51) no tiene texto de la resolución: se da con lo que publicó la modificación.
    const n = await mundo.api("/api/v1/rmf/2026/reglas/2.7.1.51");
    assert.deepEqual([n.regla.texto, n.regla.titulo, n.cambios[0].accion], [null, "CFDI globales", "adicionada"]);
    assert.equal((await mundo.interno("https://api.prueba/api/v1/rmf/2026/reglas/9.9.9")).status, 404);

    const b = await mundo.api("/api/v1/rmf/buscar?q=resico");
    assert.deepEqual(b.resultados.map((x) => [x.regla, x.de_modificacion]), [["2.7.1.1", true]]);
    const b2 = await mundo.api("/api/v1/rmf/buscar?q=almacenarlos%20xml&anio=2026");
    assert.deepEqual(b2.resultados.map((x) => [x.regla, x.de_modificacion, x.titulo]), [["2.7.1.1", false, "Almacenamiento de CFDI"]]);
  });

  test("más de cincuenta reglas halladas: salen todas, cada una con su título (la base admite a lo más 100 variables por consulta)", async () => {
    mundo = await montar("2026-12-16T00:00:00.000Z");
    const db = mundo.env.DB_PLATAFORMA, n = 70, s = [];
    for (let i = 1; i <= n; i++) {
      const regla = `2.7.1.${i}`, texto = `Para los efectos del artículo 29 del CFF, los contribuyentes podrán expedir comprobantes por la venta de aguacate. Caso ${i}.`;
      s.push(db.prepare("INSERT INTO rmf_reglas (ejercicio, regla, orden, numero, titulo, ubicacion, texto, origen, nota) VALUES (2031, ?, ?, ?, ?, '[]', ?, 'resolucion', 6300000)").bind(regla, i, `${regla}.`, `Comprobantes, caso ${i}`, texto));
      s.push(db.prepare("INSERT INTO rmf_fts (texto, ejercicio, regla, nota) VALUES (?, 2031, ?, 6300000)").bind(texto, regla));
    }
    await db.batch(s);
    const b = await mundo.api("/api/v1/rmf/buscar?q=aguacate&anio=2031&limite=100");
    assert.equal(b.resultados.length, n);
    assert.ok(b.resultados.every((r) => r.ejercicio === 2031 && r.titulo === `Comprobantes, caso ${r.regla.split(".").pop()}` && r.de_modificacion === false), "cada regla, con su título");
  });
});

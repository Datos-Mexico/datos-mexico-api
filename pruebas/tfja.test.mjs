// Pruebas de las tesis del TFJA (src/tfja/): los párrafos imitan la Revista del TFJA (noviembre de 2025): jurisprudencia con
// su materia después de la clave, precedente y criterio aislado con su materia (y su sala) antes, una clave sola en una
// lista de precedentes que no es tesis, cabezas y pies de página, guiones de fin de renglón y las partes que no se leen.
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { montar } from "./pulso.mjs";
import { pdfDeMentira, pagina } from "./pdf.mjs";
import { clavesDelIndice, leerTesis, limpiar } from "../src/tfja/textos.ts";
import { custodiarTfja, revistasDePagina } from "../src/tfja/custodio.ts";

const REVISTA = [
  "Contenido:", "Primera Parte: Jurisprudencias de Sala Superior.......... 5", "Cuarta Parte: Acuerdos Jurisdiccionales.......... 154",
  "Revista Núm. 46, Noviembre 2025 7", "PRIMERA SECCIÓN",
  "JURISPRUDENCIA NÚM. IX-J-1aS-34",
  "CÓDIGO FISCAL DE LA FEDERACIÓN",
  "INCIDENTE DE INCOMPETENCIA POR RAZÓN DE TERRI- TORIO. SE ACTUALIZA EL SUPUESTO DE DUDA.- Por regla general, el domicilio fiscal se presume, con la informa-",
  "8Tribunal Federal de Justicia Administrativa",
  "ción proporcionada por la propia actora.",
  "(Tesis de jurisprudencia aprobada por acuerdo G/S1-4/2025)",
  "PRECEDENTES:",
  "IX-P-1aS-21 Incidente de Incompetencia por Territorio Núm. 235/20- 18-01-1/148/21-S1-03-06.- Resuelto por la Primera Sec- ción de la Sala Superior.",
  "SEGUNDA PARTE Precedentes de Sala Superior PLENO Precedente",
  "LEY FEDERAL DE PROCEDIMIENTO CONTENCIOSO ADMINISTRATIVO",
  "IX-P-SS-486",
  "LEY FEDERAL DE PROTECCIÓN AL CONSUMIDOR. LA NORMA OFICIAL MEXICANA NO CONTRAVIENE EL PRINCIPIO DE SUBORDINACIÓN JERÁRQUICA.- La norma deriva de una cláusula habilitante.",
  "PRECEDENTES:",
  "IX-P-SS-385",
  "Juicio Contencioso Administrativo Núm. 1355/22-09-01-4.- Resuelto por el Pleno Jurisdiccional de la Sala Superior del Tribunal Federal de Justicia PLENO Precedente",
  "REITERACIÓN QUE SE PUBLICA:",
  "IX-P-SS-486 Juicio Contencioso Administrativo Núm. 1353/22-09-01-5.- Resuelto por el Pleno Jurisdiccional. 142Tribunal Federal de Justicia Administrativa",
  "C O N S I D E R A N D O :",
  "TERCERO.- […] A juicio de este Pleno, la norma oficial mexicana 56 Precedente Pleno",
  "es válida y así se resuelve.",
  "Revista Núm. 46, Noviembre 2025 35",
  "DÉCIMO PRIMERA SALA REGIONAL METROPOLITANA",
  "INSTITUTO DE SEGURIDAD SOCIAL PARA LAS FUERZAS ARMADAS MEXICANAS",
  "IX-CASR-11ME-3",
  "DERECHO DE LA PERSONA MILITAR A QUE SE ACUMULEN LOS AÑOS DE SERVICIO.- En términos de la ley, se acumulan.",
  "Cumplimiento de Ejecutoria dictado en el Juicio Contencioso Administrativo Núm. 20754/23-17-11-5.- Resuelto por la Décimo Primera Sala Regional Metropolitana.",
  "SALAS REGIONALES Criterio Aislado",
  "CUARTA PARTE Acuerdos Jurisdiccionales PRIMERA SECCIÓN Acuerdos",
  "IX-P-SS-999",
  "ESTO NO ES UNA TESIS DE ESTE NÚMERO.- Es un acuerdo.",
  "Índice Alfabético de Jurisprudencias de Sala Superior",
  "INCIDENTE de incompetencia por razón de territorio. IX-J-1aS-34 …… 7",
  "Índice Alfabético de Precedentes de Sala Superior",
  "LEY Federal de Protección al Consumidor. IX-P-SS-486 …… 32",
  "Índice Alfabético de Criterios Aislados de Salas Regionales",
  "DERECHO de la persona militar. IX-CASR-11ME-3 …… 149",
  "Índice de Acuerdos Jurisdiccionales",
  "SE FIJA la jurisprudencia Núm. IX-J-2aS-85 …… 163",
];

describe("las tesis de la Revista del TFJA", () => {
  test("sin cabezas ni pies de página, con lo que la página partió vuelto a unir", () => {
    const l = limpiar(["Revista Núm. 46, Noviembre 2025 7", "un texto con la informa-", "8Tribunal Federal de Justicia Administrativa", "ción que sigue.", "Juicio Núm. 1.- Resuelto por el Pleno PLENO Precedente"]);
    assert.deepEqual(l, ["un texto con la información que sigue.", "Juicio Núm. 1.- Resuelto por el Pleno"]);
  });

  test("jurisprudencia, precedente y criterio aislado: clave, órgano, materia, rubro, texto y datos; ni listas ni acuerdos", () => {
    const t = leerTesis(REVISTA);
    assert.deepEqual(t.map((x) => [x.clave, x.tipo, x.organo]), [
      ["IX-J-1aS-34", "jurisprudencia", "Primera Sección de la Sala Superior"],
      ["IX-P-SS-486", "precedente", "Pleno de la Sala Superior"],
      ["IX-CASR-11ME-3", "criterio_aislado", "Décimo Primera Sala Regional Metropolitana"],
    ]);
    const [j, p, c] = t;
    assert.equal(j.materia, "CÓDIGO FISCAL DE LA FEDERACIÓN");
    assert.equal(j.rubro, "INCIDENTE DE INCOMPETENCIA POR RAZÓN DE TERRITORIO. SE ACTUALIZA EL SUPUESTO DE DUDA.");
    assert.equal(j.texto, "Por regla general, el domicilio fiscal se presume, con la información proporcionada por la propia actora.");
    assert.match(j.datos, /^\(Tesis de jurisprudencia aprobada por acuerdo G\/S1-4\/2025\)\nPRECEDENTES:\nIX-P-1aS-21 Incidente de Incompetencia por Territorio Núm\. 235\/20- 18-01-1\/148\/21-S1-03-06\.- Resuelto por la Primera Sección/);
    assert.equal(p.materia, "LEY FEDERAL DE PROCEDIMIENTO CONTENCIOSO ADMINISTRATIVO");
    assert.match(p.datos, /REITERACIÓN QUE SE PUBLICA:\nIX-P-SS-486 Juicio/);
    assert.doesNotMatch(p.datos, /DÉCIMO PRIMERA SALA/, "los encabezados de la tesis siguiente no son datos de esta");
    assert.doesNotMatch(p.datos, /142Tribunal|C O N S I D E R A N D O/);
    assert.equal(p.sentencia, "C O N S I D E R A N D O :\nTERCERO.- […] A juicio de este Pleno, la norma oficial mexicana es válida y así se resuelve.");
    assert.equal(j.sentencia, null);
    assert.equal(c.materia, "INSTITUTO DE SEGURIDAD SOCIAL PARA LAS FUERZAS ARMADAS MEXICANAS");
    assert.match(c.datos, /^Cumplimiento de Ejecutoria dictado/);
    assert.deepEqual([...clavesDelIndice(REVISTA)].sort(), ["IX-CASR-11ME-3", "IX-J-1aS-34", "IX-P-SS-486"]);
  });

  test("los números de una página de época", () => {
    const html = `<a href="/media/media/biblioteca/revistas/2025/Rev_TFJA_Nov_2025.pdf">Nov</a><a href="/media/media/biblioteca/revistas/2025/Rev_TFJA_Nov_2025.pdf">Nov</a><a href="/media/media/biblioteca/revistas/2025/Rev_TFJA_Jun-Jul_2025.pdf">Jun-Jul</a><a href="/media/otro.pdf">x</a>`;
    assert.deepEqual(revistasDePagina(html), [
      { url: "https://www.tfja.gob.mx/media/media/biblioteca/revistas/2025/Rev_TFJA_Nov_2025.pdf", anio: 2025, mes: 11 },
      { url: "https://www.tfja.gob.mx/media/media/biblioteca/revistas/2025/Rev_TFJA_Jun-Jul_2025.pdf", anio: 2025, mes: 6 },
    ]);
  });
});

describe("las tesis del TFJA en el observatorio", () => {
  let mundo;
  afterEach(() => mundo?.desmontar());
  test("lee la lista, baja un número (sin guardar su PDF), coteja con su índice y las da en sus rutas, con buscador", async () => {
    mundo = await montar("2026-12-16T00:00:00.000Z");
    // Cada párrafo en renglones de a lo más 80 letras, como en la Revista (el PDF de prueba no parte renglones solo).
    const renglones = (x) => x.match(/.{1,80}(?:\s|$)/g).map((r) => r.trim());
    const PDF = pdfDeMentira([pagina(REVISTA.slice(0, 20).map(renglones)), pagina(REVISTA.slice(20).map(renglones))]);
    const pagEpoca = (anios) => anios.map((a) => `<a href="/media/media/biblioteca/revistas/${a}/Rev_TFJA_Nov_${a}.pdf">x</a>`).join("");
    mundo.externo("https://www.tfja.gob.mx/", async (url) => url.endsWith("/ix-epoca/") ? new Response(pagEpoca([2025, 2024, 2023])) : url.endsWith("/viii-epoca/") ? new Response(pagEpoca([2020, 2019, 2018])) : url.endsWith("Nov_2025.pdf") ? new Response(PDF) : new Response("no", { status: 404 }));
    const turno = () => custodiarTfja(mundo.env, new Date(mundo.ahora()), { fetchImpl: mundo.interno });
    assert.equal(await turno(), "lista IX: 3 números");
    assert.equal(await turno(), "lista VIII: 3 números");
    // Borrar de un buscador lo recorre entero: se cuenta cuántas veces se prepara ese borrado.
    let borrados = 0;
    { const base = mundo.env.DB_PLATAFORMA, preparar = base.prepare.bind(base); base.prepare = (sql) => { if (/DELETE FROM tfja_fts\b/.test(sql)) borrados++; return preparar(sql); }; }
    assert.equal(await turno(), "2025-11: 3 tesis (índice: 3)");
    assert.equal(borrados, 0, "un número que se lee por primera vez no recorre el buscador para borrar");
    {
      // Si el número se vuelve a leer, sí borra lo suyo, una vez, y sus tesis no quedan repetidas en el buscador.
      const cuantas = async () => (await mundo.env.DB_PLATAFORMA.prepare("SELECT COUNT(*) AS n FROM tfja_fts").first()).n;
      assert.equal(await cuantas(), 3);
      await mundo.env.DB_PLATAFORMA.prepare("UPDATE tfja_revistas SET estado = 'pendiente' WHERE estado = 'listo'").run();
      assert.equal(await turno(), "2025-11: 3 tesis (índice: 3)");
      assert.equal(borrados, 1); assert.equal(await cuantas(), 3);
    }
    const r = await mundo.api("/api/v1/tfja");
    assert.deepEqual([r.tesis, r.revistas.leidas, r.revistas.con_diferencias, r.mas_reciente], [{ jurisprudencia: 1, precedente: 1, criterio_aislado: 1 }, 1, 0, { anio: 2025, mes: 11 }]);
    const l = await mundo.api("/api/v1/tfja/tesis?tipo=precedente");
    assert.deepEqual(l.tesis.map((x) => [x.clave, x.revista.nombre]), [["IX-P-SS-486", "Revista del TFJA, noviembre de 2025"]]);
    const b = await mundo.api("/api/v1/tfja/tesis?q=territorio");
    assert.deepEqual(b.tesis.map((x) => x.clave), ["IX-J-1aS-34"]);
    const t = await mundo.api("/api/v1/tfja/tesis/IX-CASR-11ME-3");
    assert.equal(t.tesis.revista.url_oficial, "https://www.tfja.gob.mx/media/media/biblioteca/revistas/2025/Rev_TFJA_Nov_2025.pdf");
    assert.match(t.tesis.texto, /se acumulan/);
    assert.equal((await mundo.interno("https://api.prueba/api/v1/tfja/tesis/IX-P-SS-1")).status, 404);
    const revs = await mundo.api("/api/v1/tfja/revistas");
    assert.deepEqual(revs.revistas.map((x) => [x.anio, x.estado]), [[2025, "listo"], [2024, "pendiente"], [2023, "pendiente"], [2020, "pendiente"], [2019, "pendiente"], [2018, "pendiente"]]);
    assert.ok(revs.revistas[0].sha256);
    assert.equal((await mundo.env.DATOS.list?.({ prefix: "tfja" }))?.objects?.length ?? 0, 0, "el PDF de la Revista no se guarda");
  });
});

// Pruebas de los avisos de reforma (src/avisos/). Los títulos son de notas reales del DOF (octubre a diciembre de 2026) y los
// nombres, los de la lista de la Cámara.
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { montar } from "./pulso.mjs";
import { avisarReformas, avisosDeTitulo, prepararNombres } from "../src/avisos/avisos.ts";
import { plano } from "../src/lib/plano.ts";

const LEYES = [
  ["lisr", "LEY del Impuesto sobre la Renta"],
  ["lfd", "LEY Federal de Derechos"],
  ["ladua", "LEY Aduanera"],
  ["reg_ladua", "REGLAMENTO de la Ley Aduanera"],
  ["cpf", "CÓDIGO Penal Federal"],
  ["lfppi", "LEY Federal de Protección a la Propiedad Industrial"],
  ["lgt", "LEY General de Turismo"],
  ["lie", "LEY de Inversión Extranjera"],
  ["lamp", "LEY de Amparo, Reglamentaria de los artículos 103 y 107 de la Constitución Política de los Estados Unidos Mexicanos"],
  ["cpeum", "CONSTITUCIÓN Política de los Estados Unidos Mexicanos"],
  ["lfaf", "LEY Federal de Armas de Fuego y Explosivos"],
].map(([clave, nombre]) => ({ clave, nombre }));
const N = prepararNombres(LEYES);
const de = (t) => avisosDeTitulo(t, N).map((a) => [a.clave, a.tipo]);

describe("qué leyes nombra el título de una nota del DOF", () => {
  test("una reforma, varias leyes en un decreto, sin acentos ni mayúsculas", () => {
    assert.deepEqual(de("Decreto por el que se reforman, adicionan y derogan diversas disposiciones de la Ley del Impuesto sobre la Renta y se expiden disposiciones de vigencia transitoria."), [["lisr", "reforma"]]);
    assert.deepEqual(de("Decreto por el que se reforman, adicionan y derogan diversas disposiciones del Código Penal Federal y de la Ley Federal de Protección a la Propiedad Industrial."), [["cpf", "reforma"], ["lfppi", "reforma"]]);
    assert.deepEqual(de("DECRETO por el que se adicionan las fracciones X Bis y X Ter al artículo 58 de la Ley General de Turismo."), [["lgt", "reforma"]]);
  });
  test("dos entradas con el mismo nombre: el aviso va a la que no lleva año", () => {
    const M = prepararNombres([{ clave: "reg_lfafe_1972", nombre: "REGLAMENTO de la Ley Federal de Armas de Fuego y Explosivos" }, { clave: "reg_lfafe", nombre: "REGLAMENTO de la Ley Federal de Armas de Fuego y Explosivos" }, { clave: "lfaf", nombre: "LEY Federal de Armas de Fuego y Explosivos" }]);
    assert.deepEqual(avisosDeTitulo("Decreto por el que se reforma el Reglamento de la Ley Federal de Armas de Fuego y Explosivos.", M).map((a) => a.clave), ["reg_lfafe"]);
  });
  test("el nombre más largo gana: el reglamento, no la ley que lleva dentro", () => {
    assert.deepEqual(de("Decreto por el que se reforman diversas disposiciones del Reglamento de la Ley Aduanera."), [["reg_ladua", "reforma"]]);
    assert.deepEqual(de("Decreto por el que se reforman y adicionan diversas disposiciones de la Ley Aduanera."), [["ladua", "reforma"]]);
    // Expide el reglamento de una ley: no es una reforma de la ley; si la biblioteca aún no tiene el reglamento, aviso nuevo.
    assert.deepEqual(avisosDeTitulo("Decreto por el que se expide el Reglamento de la Ley Federal de Armas de Fuego y Explosivos.", N), [{ clave: "", nombre: "Reglamento de la Ley Federal de Armas de Fuego y Explosivos", tipo: "expide" }]);
    assert.deepEqual(de("Decreto por el que se expide la Ley de Inversión Extranjera y se reforma la Ley Aduanera."), [["lie", "expide"], ["ladua", "reforma"]]);
  });
  test("expide, abroga, fe de erratas, sentencia; la forma corta de un nombre largo; una ley que aún no está", () => {
    assert.deepEqual(de("Decreto por el que se expide la Ley de Inversión Extranjera."), [["lie", "expide"]]);
    assert.deepEqual(de("Decreto por el que se abroga la Ley de Inversión Extranjera."), [["lie", "abroga"]]);
    assert.deepEqual(de("Fe de erratas al Decreto por el que se reforman diversas disposiciones de la Ley Federal de Derechos, publicado el 13 de noviembre de 2026."), [["lfd", "fe_de_erratas"]]);
    assert.deepEqual(de("Decreto por el que se reforman diversas disposiciones de la Ley de Amparo, en materia de suspensión."), [["lamp", "reforma"]]);
    assert.deepEqual(de("Decreto por el que se reforma el artículo 4o. de la Constitución Política de los Estados Unidos Mexicanos, en materia de vivienda."), [["cpeum", "reforma"]]);
    assert.deepEqual(avisosDeTitulo("Decreto por el que se expide la Ley de Economía Digital para Pagos Digitales y Electrónicos.", N), [{ clave: "", nombre: "Ley de Economía Digital para Pagos Digitales y Electrónicos", tipo: "expide" }]);
    assert.deepEqual(avisosDeTitulo("Decreto por el que se expide la Ley General de Aguas y, se reforman, adicionan y derogan diversas disposiciones de la Ley de Inversión Extranjera.", N), [{ clave: "lie", nombre: "LEY de Inversión Extranjera", tipo: "reforma" }, { clave: "", nombre: "Ley General de Aguas", tipo: "expide" }]);
    // Un reglamento interior no es de la biblioteca: no hay aviso de «nuevo».
    assert.deepEqual(de("Decreto por el que se expide el Reglamento Interior de la Secretaría de Marina."), []);
  });
  test("lo que no es aviso: otro tipo de nota, o un decreto que no nombra ninguna ley", () => {
    assert.deepEqual(de("Acuerdo por el que se emiten los Lineamientos de la Ley Aduanera."), []);
    assert.deepEqual(de("Decreto por el que se expropia por causa de utilidad pública la superficie de 21-28-90 hectáreas del ejido \"San Mateo Oxtotitlán\"."), []);
    assert.deepEqual(de("Decreto por el que se declara el 14 de noviembre de cada año como: \"Día de la Infantería de Marina\"."), []);
    // Citan una ley sin cambiarla.
    assert.deepEqual(de("Decreto por el que se aprueba el Informe que presenta el Ejecutivo Federal de las actividades desarrolladas por la Guardia Nacional, de conformidad con la Constitución Política de los Estados Unidos Mexicanos."), []);
    assert.deepEqual(de("Decreto por el que se otorgan estímulos fiscales en materia de la Ley del Impuesto sobre la Renta."), []);
    // El viejo estilo «Decreto que reforma…» y el de la Constitución «se declaran reformadas…».
    assert.deepEqual(de("DECRETO que reforma y adiciona diversas disposiciones de la Ley Aduanera."), [["ladua", "reforma"]]);
    assert.deepEqual(de("DECRETO por el que se declaran reformadas y adicionadas diversas disposiciones de la Constitución Política de los Estados Unidos Mexicanos."), [["cpeum", "reforma"]]);
    // «Ley Aduanera» no está dentro de «Ley Aduaneras» (palabra completa).
    assert.deepEqual(de("Decreto por el que se reforma la Ley Aduaneras del Sur."), []);
  });
});

describe("los avisos, cada minuto, y sus canales", () => {
  let mundo;
  afterEach(() => mundo?.desmontar());

  test("revisa las notas que llegaron, avisa, no repite, y los da en JSON y en Atom; el canal de una búsqueda del DOF", async () => {
    mundo = await montar("2026-12-15T15:00:00.000Z");
    const db = mundo.env.DB_PLATAFORMA;
    await db.batch(LEYES.map((l) => db.prepare("INSERT INTO leyes (clave, nombre, archivo, vista_en, cambiada_en, tipo) VALUES (?, ?, ?, '2026-12-15T00:00:00Z', '2026-12-15T00:00:00Z', ?)").bind(l.clave, l.nombre, `${l.clave}.pdf`, l.clave.startsWith("reg_") ? "reglamento" : "ley")));
    const nota = (codigo, fecha, titulo, visto) => db.prepare("INSERT INTO dof_notas (codigo, fecha, edicion, seccion, poder, organo, titulo, titulo_plano, pagina, visto_en) VALUES (?, ?, 'MAT', 'PRIMERA', 'PODER EJECUTIVO', 'PRESIDENCIA DE LA REPUBLICA', ?, ?, 2, ?)").bind(codigo, fecha, titulo, plano(titulo), visto);
    await db.batch([
      nota(5803001, "2026-11-13", "Decreto por el que se reforman, adicionan y derogan diversas disposiciones de la Ley Federal de Derechos.", "2026-11-13T12:05:00Z"),
      nota(5803002, "2026-11-13", "Decreto por el que se reforman, adicionan y derogan diversas disposiciones del Código Penal Federal y de la Ley Federal de Protección a la Propiedad Industrial.", "2026-11-13T12:05:00Z"),
      nota(5803003, "2026-11-13", "Acuerdo por el que se da a conocer el tipo de cambio.", "2026-11-13T12:05:00Z"),
    ]);
    assert.equal(await avisarReformas(mundo.env, new Date(mundo.ahora()), { porTurno: 2 }), "2 notas revisadas, 2 decretos y afines, 3 avisos");
    assert.equal(await avisarReformas(mundo.env, new Date(mundo.ahora())), "1 notas revisadas, 0 decretos y afines, 0 avisos");
    assert.equal(await avisarReformas(mundo.env, new Date(mundo.ahora())), "nada");
    // Llega una nota nueva (la lectura del día) y una vieja (el relleno): las dos se revisan.
    await db.batch([
      nota(5807001, "2026-12-14", "Decreto por el que se reforman diversas disposiciones del Reglamento de la Ley Aduanera.", "2026-12-15T14:00:00Z"),
      nota(4000001, "2016-06-10", "DECRETO por el que se reforman diversas disposiciones de la Ley Aduanera.", "2026-12-15T14:00:00Z"),
    ]);
    assert.equal(await avisarReformas(mundo.env, new Date(mundo.ahora())), "2 notas revisadas, 2 decretos y afines, 2 avisos");

    const j = await mundo.api("/api/v1/avisos");
    assert.deepEqual(j.avisos.map((a) => [a.fecha, a.ley?.clave, a.tipo]), [["2026-12-14", "reg_ladua", "reforma"], ["2026-11-13", "cpf", "reforma"], ["2026-11-13", "lfppi", "reforma"], ["2026-11-13", "lfd", "reforma"], ["2016-06-10", "ladua", "reforma"]]);
    assert.equal(j.avisos[0].nota.url_oficial, "https://dof.gob.mx/nota_detalle.php?codigo=5807001&fecha=14/12/2026");
    assert.equal(j.avisos[0].ley.url_sitio, "https://datosmexico.org/leyes?ley=reg_ladua");
    assert.equal(j.canal, "https://api.prueba/api/v1/avisos.xml");
    const una = await mundo.api("/api/v1/avisos?ley=ladua,reg_ladua");
    assert.deepEqual(una.avisos.map((a) => a.ley.clave), ["reg_ladua", "ladua"]);

    const r = await mundo.interno("https://api.prueba/api/v1/avisos.xml?ley=lfd");
    assert.equal(r.status, 200);
    assert.match(r.headers.get("content-type"), /^application\/atom\+xml/);
    const x = await r.text();
    assert.match(x, /<title>Avisos del DOF: LEY Federal de Derechos<\/title>/);
    assert.match(x, /<entry>\s*<id>tag:datosmexico\.org,2026:dof:5803001:lfd<\/id>\s*<title>LEY Federal de Derechos: reforma \(DOF 13-11-2026\)<\/title>\s*<updated>2026-11-13T12:00:00-06:00<\/updated>/);
    assert.match(x, /href="https:\/\/dof\.gob\.mx\/nota_detalle\.php\?codigo=5803001&amp;fecha=13\/11\/2026"/);
    assert.equal((x.match(/<entry>/g) ?? []).length, 1);

    const d = await (await mundo.interno("https://api.prueba/api/v1/dof/notas.xml?q=codigo%20penal")).text();
    assert.match(d, /<title>DOF: codigo penal<\/title>/);
    assert.equal((d.match(/<entry>/g) ?? []).length, 1);
    assert.match(d, /<id>tag:datosmexico\.org,2026:dof:5803002<\/id>/);
  });
});

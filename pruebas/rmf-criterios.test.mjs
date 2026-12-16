// Pruebas de los criterios del SAT de la Miscelánea (src/rmf/criterios.ts): el Anexo 7 (normativos) y el Anexo 3 (no
// vinculativos). Los párrafos imitan los del DOF de 2026 (la compilación de enero en PDF y las modificaciones de octubre y
// noviembre en HTML). Nada sale a la red.
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { montar } from "./pulso.mjs";
import { armarCriterios, leerCriterios, traeCriterios } from "../src/rmf/criterios.ts";
import { armarCriteriosPendientes, custodiarRmf } from "../src/rmf/custodio.ts";
import { NOTA_BASE } from "../src/indicadores/notas.ts";
import { wordDeMentira } from "./word.mjs";
import { plano } from "../src/lib/plano.ts";

const COMPILACION = [
  "ANEXOS 3 y 7 de la Resolución Miscelánea Fiscal para 2026, publicada el 28 de diciembre de 2025.",
  "ANEXO 3 DE LA RESOLUCIÓN MISCELÁNEA FISCAL PARA 2026",
  "Compilación de criterios sobre prácticas fiscales indebidas",
  "Contenido", "A. Vigentes", "I. Criterios del CFF", "1/CFF/PI Entrega o puesta a disposición del CFDI.", "B. Derogados", "I. Criterios de la Ley del ISR", "10/ISR/NV Inversiones de donatarias.",
  "A. Vigentes", "I. Criterios del CFF",
  "1/CFF/PI Entrega o puesta a disposición del CFDI.",
  "El artículo 29 del CFF establece la obligación de expedir CFDI.",
  "Por lo anterior, se considera que realizan una práctica fiscal indebida:",
  "I. Los contribuyentes que no expidan el CFDI.",
  "Origen Primer antecedente", "Quinta Resolución de Modificaciones a la RMF para 2014",
  "B. Derogados", "Los siguientes criterios continuarán surtiendo efectos respecto de las situaciones jurídicas o de hecho que en su momento regularon:",
  "I. Criterios de la Ley del ISR",
  "10/ISR/NV Inversiones de donatarias.", "Texto del derogado.", "Origen Primer antecedente", "RMF 2015", "Derogación", "RMF 2017",
  "ANEXO 7 DE LA RESOLUCIÓN MISCELÁNEA FISCAL PARA 2026",
  "Compilación de criterios normativos fiscales",
  "Contenido", "A. Vigentes:", "I. Criterios del CFF", "1/CFF/N Crédito fiscal. Es firme.", "7/CFF/N Devoluciones menores.", "B. Derogados:", "7/CFF/N Actualización de contribuciones.",
  "A. Vigentes", "I. Criterios del CFF",
  "1/CFF/N Crédito fiscal. Es firme cuando han transcurrido los términos legales para su impugnación.",
  "Atendiendo a los efectos previstos en diversos artículos del CFF, un crédito fiscal es firme cuando ha sido consentido.",
  "Origen Primer antecedente", "2008 Oficio 600-04-02-2008-75872.",
  "7/CFF/N Aplicación de las cantidades pagadas en devoluciones en cantidades menores.",
  "Cuando la autoridad devuelva una cantidad menor, se aplica primero a la actualización.",
  "Origen Primer antecedente", "IV/95 Boletín de Normatividad 1 22/IVA/N Cálculo de la proporción de acreditamiento.",
  "Las actividades exentas a título gratuito no se consideran, según el criterio normativo 7/CFF/N Aplicación.",
  "Origen Primer antecedente", "1996 Oficio 325-A-VII-10960.",
  "B. Criterios normativos derogados.",
  "Los siguientes criterios continuarán surtiendo efectos respecto de las situaciones jurídicas o de hecho que en su momento regularon:",
  "I. Criterios del CFF",
  "7/CFF/N Actualización de contribuciones, aprovechamientos y compensación de saldos a favor del contribuyente.",
  "El artículo 17-A del CFF establece que el monto de las contribuciones se actualizará.",
  "Origen Primer antecedente", "RMF 2001", "Motivo de la derogación", "Se deroga por la reforma al artículo 17-A.",
  "Atentamente.", "Ciudad de México, a 17 de diciembre de 2025.",
  "ANEXO 10 DE LA RESOLUCIÓN MISCELÁNEA FISCAL PARA 2026", "1/CFF/N Esto ya no es del Anexo 7.",
];
const MODIFICACION = [
  "TERCERA Resolución de Modificaciones a la Resolución Miscelánea Fiscal para 2026 y Anexo 7.",
  "Se da a conocer la Primera Modificación al Anexo 7 de la RMF para 2026.",
  "PRIMERA MODIFICACIÓN AL ANEXO 7 DE LA RESOLUCIÓN MISCELÁNEA FISCAL PARA 2026",
  "Compilación de criterios normativos fiscales", "...", "Contenido", "A. Vigentes:", "I. ...", "II. Criterios de la Ley del ISR", "1/ISR/N a ...", "60/ISR/N Empacadores de aguacate.", "III. a VI. ...", "B. ...",
  "A. Vigentes", "I. ...", "II. Criterios de la Ley del ISR", "...",
  "60/ISR/N Empacadores de exportación de aguacate. Deben cumplir con los requisitos fitosanitarios.",
  "El artículo 27 de la Ley del ISR señala los requisitos de las deducciones.",
  "1/CFF/N Crédito fiscal. Es firme (texto nuevo).", "Texto cambiado del crédito fiscal.",
  "III. a VI. ...", "B. ...", "Atentamente.",
];

describe("los criterios del SAT en los anexos de la Miscelánea", () => {
  test("la compilación: cuerpo tras el contenido, vigentes y derogados, origen aparte, número reutilizado y criterio pegado", () => {
    const [a3, a7] = leerCriterios(COMPILACION);
    assert.deepEqual([a3.anexo, a3.ejercicio, a3.modificacion, a7.anexo], [3, 2026, false, 7]);
    assert.deepEqual(a3.criterios.map((c) => [c.clave, c.estado, c.tipo]), [["1/CFF/PI", "vigente", "PI"], ["10/ISR/NV", "derogado", "NV"]]);
    assert.equal(a3.criterios[0].texto, "El artículo 29 del CFF establece la obligación de expedir CFDI.\nPor lo anterior, se considera que realizan una práctica fiscal indebida:\nI. Los contribuyentes que no expidan el CFDI.");
    assert.equal(a3.criterios[1].origen, "Origen Primer antecedente\nRMF 2015\nDerogación\nRMF 2017");
    assert.deepEqual(a7.criterios.map((c) => [c.clave, c.estado, c.leyes.join("+")]), [["1/CFF/N", "vigente", "CFF"], ["7/CFF/N", "vigente", "CFF"], ["22/IVA/N", "vigente", "IVA"], ["7/CFF/N", "derogado", "CFF"]]);
    assert.equal(a7.criterios[1].origen, "Origen Primer antecedente\nIV/95 Boletín de Normatividad 1");
    assert.match(a7.criterios[2].texto, /según el criterio normativo 7\/CFF\/N Aplicación\.$/);
    assert.match(a7.criterios[3].origen, /Motivo de la derogación\nSe deroga por la reforma al artículo 17-A\.$/);
  });

  test("una modificación: solo los criterios que trae con texto (no lo que va con «…»)", () => {
    const [m] = leerCriterios(MODIFICACION);
    assert.deepEqual([m.anexo, m.ejercicio, m.modificacion], [7, 2026, true]);
    assert.deepEqual(m.criterios.map((c) => [c.clave, c.texto]), [["60/ISR/N", "El artículo 27 de la Ley del ISR señala los requisitos de las deducciones."], ["1/CFF/N", "Texto cambiado del crédito fiscal."]]);
  });

  test("el año armado: la compilación y luego cada modificación (adicionado, modificado), en el orden del anexo", () => {
    const { criterios, cambios } = armarCriterios([
      { nota: 2, fecha: "2026-10-02", ejercicio: 2026, parrafos: MODIFICACION },
      { nota: 1, fecha: "2026-01-09", ejercicio: 2026, parrafos: COMPILACION },
    ]);
    assert.deepEqual(criterios.map((c) => `${c.clave} ${c.estado} ${c.nota}`), ["1/CFF/N vigente 2", "7/CFF/N vigente 1", "60/ISR/N vigente 2", "22/IVA/N vigente 1", "7/CFF/N derogado 1", "1/CFF/PI vigente 1", "10/ISR/NV derogado 1"]);
    assert.equal(criterios[0].origen, "Origen Primer antecedente\n2008 Oficio 600-04-02-2008-75872.", "el origen se conserva si la modificación no lo trae");
    assert.deepEqual(cambios.map((c) => [c.clave, c.accion]), [["60/ISR/N", "adicionado"], ["1/CFF/N", "modificado"]]);
  });

  test("el formato hasta 2022: apartados por letra («A. Criterios del CFF») y «Modificación al Anexo 7» sin ordinal", () => {
    const viejo = ["Anexo 7 de la Resolución Miscelánea Fiscal para 2022", "CRITERIOS NORMATIVOS", "Contenido", "APARTADOS:", "A. Criterios del CFF", "1/CFF/N Crédito fiscal.", "B. Criterios de la Ley del ISR", "1/ISR/N Ingresos por mantenimiento.",
      "A. Criterios del CFF", "1/CFF/N Crédito fiscal. Es firme.", "Un crédito fiscal es firme cuando ha sido consentido.", "Origen", "Primer antecedente", "2008",
      "B. Criterios de la Ley del ISR", "1/ISR/N Ingresos por mantenimiento.", "Texto del ISR.", "Atentamente."];
    const [a] = leerCriterios(viejo);
    assert.deepEqual([a.anexo, a.ejercicio, a.modificacion], [7, 2022, false]);
    assert.deepEqual(a.criterios.map((c) => [c.clave, c.texto, c.origen]), [["1/CFF/N", "Un crédito fiscal es firme cuando ha sido consentido.", "Origen\nPrimer antecedente\n2008"], ["1/ISR/N", "Texto del ISR.", null]]);
    const [m] = leerCriterios(["Modificación al Anexo 7 de la Resolución Miscelánea Fiscal para 2022", "A. Criterios del CFF", "...", "B. Criterios de la Ley del ISR", "...", "A. Criterios del CFF", "...", "B. Criterios de la Ley del ISR", "68/ISR/N Donativos a organizaciones extranjeras.", "Texto nuevo.", "Atentamente."]);
    assert.deepEqual([m.ejercicio, m.modificacion, m.criterios.map((c) => c.clave)], [2022, true, ["68/ISR/N"]]);
  });

  test("qué títulos traen los anexos 3 o 7", () => {
    assert.ok(traeCriterios("Anexos 3, 7, 10, 11, 12, 13, 14, 16 y 29 de la Resolución Miscelánea Fiscal para 2026"));
    assert.ok(traeCriterios("Tercera Resolución de Modificaciones a la Resolución Miscelánea Fiscal para 2026 y Anexo 7."));
    assert.ok(traeCriterios("Anexos 1, 2, 7, 11, 14, 15 y 29 de la Cuarta Resolución de Modificaciones"));
    assert.ok(!traeCriterios("Anexos 17, 21, 22, 23, 24, 27, 28 y 30 de la Resolución Miscelánea Fiscal para 2026, publicada el 7 de enero"));
    assert.ok(!traeCriterios("Anexo 1 de la Primera Resolución de Modificaciones a la Resolución Miscelánea Fiscal para 2026"));
  });
});

describe("los criterios en el observatorio", () => {
  let mundo;
  afterEach(() => mundo?.desmontar());
  test("una nota demasiado grande para el SIDOF («tamanioExcesivo»): se lee su Word y de ahí salen los criterios", async () => {
    mundo = await montar("2026-12-16T00:00:00.000Z");
    const db = mundo.env.DB_PLATAFORMA, titulo = "Anexos 3, 7, 14, 22 y 29 de la Resolución Miscelánea Fiscal para 2025, publicada el 30 de diciembre de 2024.";
    await db.prepare("INSERT INTO dof_notas (codigo, fecha, edicion, seccion, poder, organo, titulo, titulo_plano, pagina, visto_en) VALUES (5746628, '2025-01-03', 'MAT', 'UNICA', 'PODER EJECUTIVO', 'SECRETARIA DE HACIENDA Y CREDITO PUBLICO', ?, ?, 4, '2026-12-16T00:00:00Z')").bind(titulo, plano(titulo)).run();
    const WORD = wordDeMentira(COMPILACION.map((p) => p.replace(/2026/g, "2025")));
    mundo.externo(NOTA_BASE, async () => Response.json({ messageCode: 200, response: "OK", Nota: { codNota: 5746628, titulo, existeDoc: "S" }, tamanioExcesivo: true }));
    mundo.externo("https://sidof.segob.gob.mx/dof/sidof/documentos/doc/", async () => new Response(WORD, { headers: { "content-type": "application/msword" } }));
    const turno = () => custodiarRmf(mundo.env, new Date(mundo.ahora()), { fetchImpl: mundo.interno });
    // Borrar de un buscador lo recorre entero: se cuenta cuántas veces se prepara ese borrado.
    let borrados = 0;
    { const base = mundo.env.DB_PLATAFORMA, preparar = base.prepare.bind(base); base.prepare = (sql) => { if (/DELETE FROM rmf_criterios_fts\b/.test(sql)) borrados++; return preparar(sql); }; }
    assert.equal(await turno(), "5746628 (anexo 2025): doc, 1 Word");
    assert.equal(await turno(), "criterios 2025: 6 (0 cambios) de 1 publicaciones");
    assert.equal(borrados, 0, "un año que se arma por primera vez no recorre el buscador para borrar");
    assert.equal((await mundo.env.DB_PLATAFORMA.prepare("SELECT COUNT(*) AS n FROM rmf_criterios_fts WHERE ejercicio = 2025").first()).n, 6);
    const a = await mundo.api("/api/v1/rmf/2025");
    assert.deepEqual(a.documentos[0].archivos.map((x) => [x.formato, x.url_oficial]), [["doc", "https://sidof.segob.gob.mx/dof/sidof/documentos/doc/5746628"]]);
    const w = await mundo.interno(a.documentos[0].archivos[0].url);
    assert.deepEqual([w.headers.get("content-type"), new Uint8Array(await w.arrayBuffer()).length], ["application/msword", WORD.length]);
    assert.equal((await mundo.api("/api/v1/rmf/2025/criterios?anexo=3")).total, 2);
  });
  test("se arman del texto guardado, una vez por cambio de publicaciones, y se consultan con filtros y buscador", async () => {
    mundo = await montar("2026-12-16T00:00:00.000Z");
    const db = mundo.env.DB_PLATAFORMA;
    const poner = async (nota, fecha, titulo, parrafos) => {
      await mundo.env.DATOS.put(`rmf/texto/${nota}.json`, JSON.stringify({ nota, titulo, fecha, fuente: "html", archivos: [], parrafos }));
      await db.prepare("INSERT INTO rmf_documentos (nota, ejercicio, tipo, numero, fecha, titulo, estado, fuente, archivos, texto_r2, parrafos, reglas, leido_en) VALUES (?, 2026, 'anexo', NULL, ?, ?, 'listo', 'html', '[]', ?, ?, 0, ?)").bind(nota, fecha, titulo, `rmf/texto/${nota}.json`, parrafos.length, `${fecha}T12:00:00Z`).run();
    };
    await poner(5778060, "2026-01-09", "Anexos 3, 7, 10, 11, 12, 13, 14, 16 y 29 de la Resolución Miscelánea Fiscal para 2026", COMPILACION);
    assert.equal(await armarCriteriosPendientes(mundo.env), "criterios 2026: 6 (0 cambios) de 1 publicaciones");
    assert.equal(await armarCriteriosPendientes(mundo.env), null, "sin publicaciones nuevas no se vuelve a armar");
    await poner(5800260, "2026-10-02", "Tercera Resolución de Modificaciones a la Resolución Miscelánea Fiscal para 2026 y Anexo 7.", MODIFICACION);
    assert.equal(await armarCriteriosPendientes(mundo.env), "criterios 2026: 7 (2 cambios) de 2 publicaciones");

    const l = await mundo.api("/api/v1/rmf/2026/criterios?anexo=7&estado=vigente");
    assert.deepEqual(l.criterios.map((c) => c.id), ["1-cff-n", "7-cff-n", "60-isr-n", "22-iva-n"]);
    assert.deepEqual(l.cambios.map((c) => [c.id, c.accion]), [["1-cff-n", "modificado"], ["60-isr-n", "adicionado"]]);
    assert.deepEqual((await mundo.api("/api/v1/rmf/2026/criterios?ley=isr")).criterios.map((c) => c.clave), ["60/ISR/N", "10/ISR/NV"]);
    const b = await mundo.api("/api/v1/rmf/2026/criterios?q=aguacate");
    assert.deepEqual(b.criterios.map((c) => [c.clave, /«aguacate»/i.test(c.fragmento)]), [["60/ISR/N", true]]);

    const c = await mundo.api("/api/v1/rmf/2026/criterios/7-cff-n");
    assert.deepEqual([c.criterio.clave, c.criterio.estado, c.criterio.otro_estado?.endsWith("/criterios/7-cff-n?estado=derogado"), c.anterior?.endsWith("/1-cff-n"), c.siguiente?.endsWith("/60-isr-n")], ["7/CFF/N", "vigente", true, true, true]);
    const d = await mundo.api("/api/v1/rmf/2026/criterios/7-cff-n?estado=derogado");
    assert.match(d.criterio.texto, /artículo 17-A/);
    const m = await mundo.api("/api/v1/rmf/2026/criterios/1-cff-n");
    assert.deepEqual([m.criterio.texto, m.criterio.publicacion.nota, m.cambios.map((k) => k.accion)], ["Texto cambiado del crédito fiscal.", 5800260, ["modificado"]]);
    assert.equal((await mundo.interno("https://api.prueba/api/v1/rmf/2026/criterios/99-cff-n")).status, 404);
    assert.equal((await mundo.interno("https://api.prueba/api/v1/rmf/2019/criterios")).status, 404);
  });

  test("una palabra que está en más de cien criterios: el buscador los da todos, no una lista vacía", async () => {
    mundo = await montar("2026-12-16T00:00:00.000Z");
    const db = mundo.env.DB_PLATAFORMA, n = 130, s = [];
    for (let i = 1; i <= n; i++) {
      const clave = `${i}/ISR/N`, texto = `Criterio ${i}. La deducción de inversiones procede en los términos de la ley.`;
      s.push(db.prepare("INSERT INTO rmf_criterios (ejercicio, clave, estado, anexo, orden, numero, leyes, tipo, titulo, texto, origen, nota, fecha) VALUES (2031, ?, 'vigente', 7, ?, ?, ?, 'N', ?, ?, NULL, 6100000, '2031-01-10')").bind(clave, i, i, JSON.stringify(["ISR"]), `Deducción de inversiones, caso ${i}.`, texto));
      s.push(db.prepare("INSERT INTO rmf_criterios_fts (texto, ejercicio, clave, estado) VALUES (?, 2031, ?, 'vigente')").bind(texto, clave));
    }
    await db.batch(s);
    const b = await mundo.api("/api/v1/rmf/2031/criterios?q=deduccion");
    assert.equal(b.total, n); assert.equal(b.criterios.length, n);
    assert.equal((await mundo.api("/api/v1/rmf/2031/criterios?q=deduccion&anexo=7&estado=vigente")).total, n, "con otros filtros a la vez");
  });
});

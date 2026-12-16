// Pruebas de las sentencias de la Suprema Corte publicadas en el DOF (src/sentencias/). Los textos siguen la forma de las
// sentencias reales (Controversia Constitucional 22/2026, Acción de Inconstitucionalidad 67/2025). Nada sale a la red.
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { montar } from "./pulso.mjs";
import { leerSentencia, leerTitulo, leyesQueNombra } from "../src/sentencias/textos.ts";
import { custodiarSentencias } from "../src/sentencias/custodio.ts";
import { prepararNombres } from "../src/avisos/avisos.ts";
import { NOTA_BASE } from "../src/indicadores/notas.ts";
import { plano } from "../src/lib/plano.ts";

const AI = [
  "SENTENCIA dictada por el Tribunal Pleno de la Suprema Corte de Justicia de la Nación en la Acción de Inconstitucionalidad 67/2025.",
  "ACCIÓN DE INCONSTITUCIONALIDAD 67/2025", "PROMOVENTE: COMISIÓN NACIONAL DE LOS DERECHOS HUMANOS", "PONENTE: MINISTRA LORETTA ORTIZ AHLF",
  "Ciudad de México. El Tribunal Pleno de la Suprema Corte de Justicia de la Nación, en la sesión correspondiente, emite la siguiente sentencia.",
  "I. ANTECEDENTES", "1. La Comisión promovió la acción contra la Ley de Vivienda del Estado de Tlaxcala y el Código Penal para el Estado de Tlaxcala.",
  "Por lo expuesto y fundado, se resuelve:",
  "PRIMERO. Es procedente y parcialmente fundada la presente acción de inconstitucionalidad.",
  "SEGUNDO. Se reconoce la validez del artículo 4 de la Ley de Vivienda del Estado de Tlaxcala.",
  "TERCERO. Se declara la invalidez del artículo 249 del Código Penal para el Estado Libre y Soberano de Tlaxcala, con efectos retroactivos a la entrada en vigor de la Ley General en Materia de Desaparición Forzada de Personas, Desaparición Cometida por Particulares y del Sistema Nacional de Búsqueda de Personas.",
  "CUARTO. Publíquese esta resolución en el Diario Oficial de la Federación.",
  "Notifíquese; conforme a derecho y, en su oportunidad, archívese el expediente como asunto concluido.",
  "Así lo resolvió el Pleno de la Suprema Corte de Justicia de la Nación, por unanimidad de nueve votos.",
  "VOTO CONCURRENTE QUE FORMULA LA MINISTRA SARA IRENE HERRERÍAS GUERRA", "PRIMERO. En el voto se expone…",
];
const LEYES = prepararNombres([
  { clave: "lviv", nombre: "LEY de Vivienda" },
  { clave: "lgmdfp", nombre: "LEY General en Materia de Desaparición Forzada de Personas, Desaparición Cometida por Particulares y del Sistema Nacional de Búsqueda de Personas" },
  { clave: "cpf", nombre: "CÓDIGO Penal Federal" },
]);

describe("lo que se lee de una sentencia", () => {
  test("del título: instancia, tipo de asunto y expediente", () => {
    assert.deepEqual(leerTitulo("Sentencia dictada por el Tribunal Pleno de la Suprema Corte de Justicia de la Nación en la Controversia Constitucional 22/2026."), { instancia: "Pleno", tipo: "controversia constitucional", expediente: "22/2026", anio_expediente: 2026 });
    assert.deepEqual(leerTitulo("Sentencia dictada por la Segunda Sala de la Suprema Corte de Justicia de la Nación en la Controversia Constitucional 315/2024."), { instancia: "Segunda Sala", tipo: "controversia constitucional", expediente: "315/2024", anio_expediente: 2024 });
    assert.equal(leerTitulo("Sentencia dictada por el Tribunal Pleno en la Declaratoria General de Inconstitucionalidad 1/2024.").tipo, "declaratoria general de inconstitucionalidad");
  });
  test("del texto: encabezado, puntos resolutivos (sin los del voto), votación; y las leyes federales que nombran, no las del estado", () => {
    const s = leerSentencia(AI);
    assert.deepEqual([s.promovente, s.demandados, s.ponente], ["COMISIÓN NACIONAL DE LOS DERECHOS HUMANOS", null, "MINISTRA LORETTA ORTIZ AHLF"]);
    assert.deepEqual(s.resolutivos.map((r) => r.slice(0, 8)), ["PRIMERO.", "SEGUNDO.", "TERCERO.", "CUARTO. "]);
    assert.equal(s.votacion, "Así lo resolvió el Pleno de la Suprema Corte de Justicia de la Nación, por unanimidad de nueve votos.");
    assert.equal(s.invalida, true);
    assert.deepEqual(leyesQueNombra(plano(s.resolutivos.join(" ")), LEYES), ["lgmdfp"]);
    assert.equal(leerSentencia(AI.filter((p) => !p.startsWith("TERCERO"))).invalida, false);
    // En las controversias, quien promueve es la parte actora.
    assert.equal(leerSentencia(["CONTROVERSIA CONSTITUCIONAL 30/2025", "ACTOR: MUNICIPIO DE SAN PEDRO, ESTADO DE OAXACA", "DEMANDADOS: PODERES LEGISLATIVO Y EJECUTIVO DEL ESTADO DE OAXACA"]).promovente, "MUNICIPIO DE SAN PEDRO, ESTADO DE OAXACA");
  });
});

describe("las sentencias en el observatorio", () => {
  let mundo;
  afterEach(() => mundo?.desmontar());
  test("anota las del índice del DOF, lee su texto, y las da con filtros, buscador, ficha y texto", async () => {
    mundo = await montar("2026-12-15T15:00:00.000Z");
    const db = mundo.env.DB_PLATAFORMA, T = "2026-12-15T15:00:00Z";
    await db.batch([
      db.prepare("INSERT INTO leyes (clave, nombre, archivo, vista_en, cambiada_en) VALUES ('lgmdfp', ?, 'LGMDFP.pdf', ?, ?), ('lviv', 'LEY de Vivienda', 'LViv.pdf', ?, ?)").bind("LEY General en Materia de Desaparición Forzada de Personas, Desaparición Cometida por Particulares y del Sistema Nacional de Búsqueda de Personas", T, T, T, T),
      ...[[5807553, "2026-12-14", AI[0]], [5807637, "2026-12-15", "Sentencia dictada por el Tribunal Pleno de la Suprema Corte de Justicia de la Nación en la Controversia Constitucional 22/2026."], [5807000, "2026-12-01", "Saldos de los fideicomisos en los que la Suprema Corte participa."]]
        .map(([c, f, t]) => db.prepare("INSERT INTO dof_notas (codigo, fecha, edicion, seccion, poder, organo, titulo, titulo_plano, pagina, visto_en) VALUES (?, ?, 'MAT', 'PRIMERA', 'PODER JUDICIAL', 'SUPREMA CORTE DE JUSTICIA DE LA NACION', ?, ?, 10, ?)").bind(c, f, t, plano(t), T)),
    ]);
    mundo.externo(NOTA_BASE, async (url) => {
      const c = Number(url.slice(NOTA_BASE.length));
      const html = c === 5807553 ? AI.map((p) => `<p>${p}</p>`).join("") : "<p>Para visualizar es necesario descargar.</p>";
      return Response.json({ messageCode: 200, response: "OK", Nota: { codNota: c, titulo: "x", cadenaContenido: html } });
    });
    // Borrar de un buscador lo recorre entero: se cuenta cuántas veces se prepara ese borrado.
    let borrados = 0;
    { const base = mundo.env.DB_PLATAFORMA, preparar = base.prepare.bind(base); base.prepare = (sql) => { if (/DELETE FROM scjn_fts\b/.test(sql)) borrados++; return preparar(sql); }; }
    assert.equal(await custodiarSentencias(mundo.env, new Date(mundo.ahora()), { fetchImpl: mundo.interno }), "5807637: sin texto; 5807553: 4 resolutivos, lgmdfp");
    assert.equal(await custodiarSentencias(mundo.env, new Date(mundo.ahora()), { fetchImpl: mundo.interno }), "nada");
    assert.equal(borrados, 0, "una sentencia que se lee por primera vez no recorre el buscador para borrar");
    {
      // Si se vuelve a leer, sí borra lo suyo, una vez, y no queda repetida en el buscador.
      const cuantas = async () => (await mundo.env.DB_PLATAFORMA.prepare("SELECT COUNT(*) AS n FROM scjn_fts WHERE nota = 5807553").first()).n, antes = await cuantas();
      await mundo.env.DB_PLATAFORMA.prepare("UPDATE scjn_sentencias SET estado = 'pendiente' WHERE nota = 5807553").run();
      assert.equal(await custodiarSentencias(mundo.env, new Date(mundo.ahora()), { fetchImpl: mundo.interno }), "5807553: 4 resolutivos, lgmdfp");
      assert.equal(borrados, 1); assert.ok(antes > 0); assert.equal(await cuantas(), antes);
    }
    const l = await mundo.api("/api/v1/sentencias");
    assert.deepEqual(l.sentencias.map((s) => [s.nota, s.tipo, s.expediente, s.estado, s.invalida]), [[5807637, "controversia constitucional", "22/2026", "sin_texto", null], [5807553, "accion de inconstitucionalidad", "67/2025", "listo", true]]);
    assert.deepEqual((await mundo.api("/api/v1/sentencias?ley=lgmdfp")).sentencias.map((s) => s.nota), [5807553]);
    assert.deepEqual((await mundo.api("/api/v1/sentencias?invalida=1&tipo=accion%20de%20inconstitucionalidad")).sentencias.map((s) => s.nota), [5807553]);
    const b = await mundo.api("/api/v1/sentencias?q=codigo%20penal%20tlaxcala");
    assert.deepEqual(b.sentencias.map((s) => s.nota), [5807553]);
    assert.match(b.sentencias[0].fragmento, /«Código» «Penal»/);
    const f = await mundo.api("/api/v1/sentencias/5807553");
    assert.equal(f.sentencia.resolutivos.length, 4);
    assert.equal(f.sentencia.url_oficial, "https://dof.gob.mx/nota_detalle.php?codigo=5807553&fecha=14/12/2026");
    const t = await mundo.api("/api/v1/sentencias/5807553/texto");
    assert.equal(t.parrafos.length, AI.length);
    assert.equal((await mundo.interno("https://api.prueba/api/v1/sentencias/1")).status, 404);
  });

  test("una palabra que está en más de cien sentencias: el buscador las da todas (la base admite a lo más 100 variables por consulta)", async () => {
    mundo = await montar("2026-12-15T15:00:00.000Z");
    const db = mundo.env.DB_PLATAFORMA, n = 130, s = [];
    for (let i = 0; i < n; i++) {
      const nota = 6000000 + i, fecha = new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10);
      s.push(db.prepare("INSERT INTO scjn_sentencias (nota, fecha, titulo, tipo, expediente, estado) VALUES (?, ?, ?, 'controversia constitucional', ?, 'listo')").bind(nota, fecha, `SENTENCIA dictada en la Controversia Constitucional ${i + 1}/2026.`, `${i + 1}/2026`));
      s.push(db.prepare("INSERT INTO scjn_fts (texto, nota) VALUES (?, ?)").bind(`El municipio actor reclama la invasión de su hacienda municipal. Asunto ${i + 1}.`, nota));
    }
    await db.batch(s);
    // Armar un fragmento recorre el texto entero de su sentencia: el orden se pide sin fragmentos y se arman solo los de las
    // sentencias que se entregan. Se cuenta de cuántas se piden.
    const armados = [];
    { const preparar = db.prepare.bind(db); db.prepare = (sql) => { const st = preparar(sql); if (!/snippet\(scjn_fts/.test(sql)) return st; assert.doesNotMatch(sql, /ORDER BY|LIMIT/, "los fragmentos no se piden junto con el orden"); const atar = st.bind.bind(st); st.bind = (...p) => { armados.push(JSON.parse(p[1]).length); return atar(...p); }; return st; }; }
    const b = await mundo.api("/api/v1/sentencias?q=hacienda%20municipal&limite=200");
    assert.equal(b.total, n); assert.equal(b.sentencias.length, n);
    assert.ok(b.sentencias.every((x) => /«hacienda»/i.test(x.fragmento)));
    const c = await mundo.api("/api/v1/sentencias?q=hacienda&tipo=controversia%20constitucional&limite=5");
    assert.equal(c.total, n, "con otro filtro a la vez"); assert.equal(c.sentencias.length, 5); assert.ok(c.sentencias.every((x) => /«hacienda»/i.test(x.fragmento)));
    assert.deepEqual(armados, [n, 5], "fragmentos armados: los de las sentencias entregadas, no los de todas las halladas");
  });
});

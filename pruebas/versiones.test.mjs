// Pruebas de las versiones de cada artículo (src/leyes/textos.ts, src/leyes/versiones.ts) y de la comparación palabra por
// palabra (src/lib/diff.ts). El texto es el del artículo 123 de la Ley Federal del Trabajo antes y después de una reforma
// imaginada para la prueba.
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { montar } from "./pulso.mjs";
import { comparar, cuenta } from "../src/lib/diff.ts";
import { reemplazarArticulos } from "../src/leyes/textos.ts";

const unir = (trozos) => ({ antes: trozos.filter((t) => t[0] !== "+").map((t) => t[1]).join(""), despues: trozos.filter((t) => t[0] !== "-").map((t) => t[1]).join("") });

describe("qué cambió entre dos textos", () => {
  test("palabra por palabra dentro de un párrafo; los párrafos iguales, enteros; reconstruye los dos textos", () => {
    const a = "La jornada máxima será de ocho horas.\nEl salario se pagará cada semana.\nSin cambios aquí.";
    const b = "La jornada máxima será de siete horas.\nEl salario se pagará cada semana.\nSin cambios aquí.\nPárrafo adicionado.";
    const d = comparar(a, b);
    assert.deepEqual(d, [["=", "La jornada máxima será de "], ["-", "ocho"], ["+", "siete"], ["=", " horas.\nEl salario se pagará cada semana.\nSin cambios aquí.\n"], ["+", "Párrafo adicionado."]]);
    assert.deepEqual(unir(d), { antes: a + "\n", despues: b });
    assert.deepEqual(cuenta(d), { quitadas: 1, agregadas: 3 });
  });
  test("texto nuevo o eliminado: todo agregado o todo quitado; iguales salvo espacios: sin cambios", () => {
    assert.deepEqual(comparar("", "Artículo nuevo."), [["+", "Artículo nuevo."]]);
    assert.deepEqual(comparar("Texto que se va.", ""), [["-", "Texto que se va."]]);
    assert.ok(comparar("Uno  dos\tTres.", "Uno dos Tres.").every((t) => t[0] === "="));
  });
});

describe("las versiones de cada artículo, al dividir una ley otra vez", () => {
  let mundo;
  afterEach(() => mundo?.desmontar());
  const art = (clave, orden, texto) => ({ orden, clave, numero: clave, etiqueta: `Artículo ${clave}`, ubicacion: [], texto, notas: [], eventos: [] });
  const ley = (articulos) => ({ encabezado: "", articulos, transitorios: [] });

  test("la primera vez no hay versión anterior; luego, cada artículo modificado, nuevo o eliminado queda con su antes y después", async () => {
    mundo = await montar("2026-12-15T15:00:00.000Z");
    const db = mundo.env.DB_PLATAFORMA;
    await db.prepare("INSERT INTO leyes (clave, nombre, archivo, vista_en, cambiada_en) VALUES ('lft', 'LEY Federal del Trabajo', 'LFT.pdf', '2026-12-15T00:00:00Z', '2026-12-15T00:00:00Z')").run();
    const v1 = ley([art("61", 1, "La duración máxima de la jornada será: ocho horas la diurna, siete la nocturna y siete horas y media la mixta."), art("62", 2, "Sin cambios."), art("63", 3, "Durante la jornada continua de trabajo se concederá al trabajador un descanso de media hora, por lo menos.")]);
    // Borrar de un buscador lo recorre entero: se cuenta cuántas veces se prepara ese borrado.
    let borrados = 0;
    { const base = mundo.env.DB_PLATAFORMA, preparar = base.prepare.bind(base); base.prepare = (sql) => { if (/DELETE FROM leyes_articulos_fts\b/.test(sql)) borrados++; return preparar(sql); }; }
    assert.equal(await reemplazarArticulos(db, "lft", "a".repeat(64), v1, { anterior: null, nueva: "2026-05-14", ahora: "2026-12-15T15:00:00Z" }), null);
    assert.equal(borrados, 0, "una ley que se guarda por primera vez no recorre el buscador para borrar");
    const v2 = ley([art("61", 1, "La duración máxima de la jornada será: siete horas la diurna, seis la nocturna y seis horas y media la mixta."), art("62", 2, "Sin  cambios."), art("61-bis", 3, "Las horas de la jornada se registrarán por medios electrónicos.")]);
    assert.deepEqual(await reemplazarArticulos(db, "lft", "b".repeat(64), v2, { anterior: "2026-05-14", nueva: "2027-01-10", ahora: "2027-01-11T10:00:00Z" }), { modificados: 1, nuevos: 1, eliminados: 1 });
    // Si el .doc es el mismo, no hay cambio que registrar.
    assert.equal(borrados, 1, "la ley que cambió sí borra lo suyo del buscador");
    assert.equal(await reemplazarArticulos(db, "lft", "b".repeat(64), v2, { anterior: "2027-01-10", nueva: "2027-01-10", ahora: "2027-01-11T11:00:00Z" }), null);
    assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM leyes_articulos_fts WHERE clave = 'lft'").first()).n, v2.articulos.length, "sin duplicados en el buscador");

    const c = await mundo.api("/api/v1/leyes/lft/cambios");
    assert.equal(c.cambios.length, 1);
    assert.deepEqual([c.cambios[0].ultima_reforma_anterior, c.cambios[0].ultima_reforma_nueva, c.cambios[0].modificados, c.cambios[0].nuevos, c.cambios[0].eliminados], ["2026-05-14", "2027-01-10", 1, 1, 1]);
    assert.deepEqual(c.cambios[0].articulos.map((a) => [a.articulo, a.cambio]).sort(), [["61", "modificado"], ["61-bis", "nuevo"], ["63", "eliminado"]]);

    const v = await mundo.api("/api/v1/leyes/lft/articulos/61/versiones");
    assert.equal(v.versiones.length, 1);
    assert.deepEqual(v.versiones[0].diferencias.filter((t) => t[0] !== "="), [["-", "ocho"], ["+", "siete"], ["-", "siete"], ["+", "seis"], ["-", "siete"], ["+", "seis"]]);
    assert.deepEqual(v.versiones[0].palabras, { quitadas: 3, agregadas: 3 });
    assert.equal((await mundo.api("/api/v1/leyes/lft/articulos/62/versiones")).versiones.length, 0);
    assert.equal((await mundo.api("/api/v1/leyes/lft/articulos/63/versiones")).versiones[0].cambio, "eliminado");
    // El artículo vigente dice cuántas versiones tiene.
    assert.equal((await mundo.api("/api/v1/leyes/lft/articulos/61")).versiones, 1);
    const r = await mundo.api("/api/v1/leyes/cambios");
    assert.deepEqual([r.cambios[0].ley.clave, r.cambios[0].ley.url_sitio], ["lft", "https://datosmexico.org/leyes?ley=lft"]);
  });
});

describe("un artículo reformado más de cien veces", () => {
  let mundo;
  afterEach(() => mundo?.desmontar());
  test("su ficha sale con todas sus reformas (la base admite a lo más 100 variables por consulta)", async () => {
    mundo = await montar("2026-12-15T15:00:00.000Z");
    const db = mundo.env.DB_PLATAFORMA, n = 120, dia = (i) => new Date(Date.UTC(1950, 0, 1 + i * 200)).toISOString().slice(0, 10), s = [];
    s.push(db.prepare("INSERT INTO leyes (clave, nombre, archivo, vista_en, cambiada_en) VALUES ('cpeum', 'CONSTITUCIÓN Política de los Estados Unidos Mexicanos', 'CPEUM.pdf', '2026-12-15T00:00:00Z', '2026-12-15T00:00:00Z')"));
    const eventos = Array.from({ length: n }, (_, i) => ({ que: "Fracción", accion: "reformada", fecha: dia(i) }));
    s.push(db.prepare("INSERT INTO leyes_articulos (clave, articulo, orden, numero, etiqueta, ubicacion, texto, truncado, notas, eventos, doc_sha) VALUES ('cpeum', '73', 73, '73', 'Artículo 73', '[]', 'El Congreso tiene facultad:', 0, '[]', ?, ?)").bind(JSON.stringify(eventos), "a".repeat(64)));
    for (let i = 0; i < n; i++) s.push(db.prepare("INSERT INTO leyes_reformas (clave, archivo, numero, tipo, titulo, fecha, documentos, vista_en, actualizada_en) VALUES ('cpeum', ?, ?, 'reforma', ?, ?, '[]', '2026-12-15T00:00:00Z', '2026-12-15T00:00:00Z')").bind(`cpeum/CPEUM_ref${i + 1}.pdf`, String(i + 1), `DECRETO por el que se reforma el artículo 73 (${i + 1}).`, dia(i)));
    await db.batch(s);
    const a = await mundo.api("/api/v1/leyes/cpeum/articulos/73");
    assert.equal(a.reformas.length, n);
    assert.ok(a.reformas.every((r) => r.entrada?.fecha === r.fecha && r.entrada.tipo === "reforma"), "cada reforma, con la publicación de su fecha");
  });
});

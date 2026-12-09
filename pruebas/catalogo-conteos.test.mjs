// Las cuentas del catálogo se guardan: contar las filas de cada base es recorrerla entera, y no se repite en cada consulta.
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { montar } from "./pulso.mjs";
import { conteos, vigenciaMs } from "../src/catalogo/conteos.ts";

const HORA = 3_600_000;

/** Una base de mentira: dos tablas, y lleva la cuenta de cuántas veces le pidieron contar. */
function base(filasPorTabla) {
  const b = { cuentas: 0, filas: filasPorTabla };
  b.prepare = (sql) => ({ bind: () => ({
    all: async () => ({ results: /sqlite_master/.test(sql) ? [{ name: "personas" }, { name: "viviendas" }, { name: "mv_resumen" }] : /table_info/.test(sql) ? [{ name: "a" }, { name: "b" }, { name: "c" }] : [] }),
    first: async () => { if (/count\(\*\)/.test(sql)) { b.cuentas++; return { n: b.filas }; } return { corte: "2026-09" }; },
  }) });
  return b;
}
const conjunto = (clave, binding) => ({ clave, nombre: clave, fuente: "", fuente_url: "", licencia: "", descripcion: "", binding, prefijo_api: "", periodicidad: "", sql_corte: "SELECT 1 AS corte", unidad_corte: "", tablas_excluidas: /^mv_/ });

describe("las cuentas del catálogo, guardadas", () => {
  let mundo;
  afterEach(() => mundo?.desmontar());
  async function armar() {
    mundo = await montar("2026-12-09T03:00:00.000Z");
    mundo.env.DB_UNO = base(1_000); mundo.env.DB_DOS = base(5_000_000);
    const conjuntos = [conjunto("uno", "DB_UNO"), conjunto("dos", "DB_DOS")], despues = [];
    const pedir = () => conteos(mundo.env, conjuntos, mundo.ahora(), (p) => despues.push(p));
    return { conjuntos, despues, pedir };
  }

  test("la primera vez se cuenta y se guarda; después se responde de lo guardado, sin volver a contar", async () => {
    const { pedir, despues } = await armar();
    const a = await pedir();
    assert.deepEqual([mundo.env.DB_UNO.cuentas, mundo.env.DB_DOS.cuentas], [2, 2], "dos tablas por base: la vista mv_ queda fuera");
    assert.deepEqual(a.get("dos"), { tablas: [{ nombre: "personas", filas: 5_000_000, columnas: 3 }, { nombre: "viviendas", filas: 5_000_000, columnas: 3 }], corte: "2026-09", contado_en: "2026-12-09T03:00:00.000Z" });
    mundo.avanzar(3 * HORA);
    const b = await pedir();
    assert.deepEqual([mundo.env.DB_UNO.cuentas, mundo.env.DB_DOS.cuentas, despues.length], [2, 2, 0], "tres horas después: ni una cuenta más");
    assert.deepEqual(b.get("dos"), a.get("dos"));
  });

  test("vencido, responde con lo guardado y vuelve a contar después de responder: un conjunto por consulta, y una sola vez aunque lleguen dos a la vez", async () => {
    const { pedir, despues } = await armar();
    await pedir();
    mundo.avanzar(25 * HORA);
    mundo.env.DB_UNO.filas = 1_007; mundo.env.DB_DOS.filas = 5_000_123;
    const [a, b] = await Promise.all([pedir(), pedir()]);
    assert.equal(a.get("dos").tablas[0].filas, 5_000_000, "la respuesta no espera al recuento");
    assert.equal(b.get("dos").contado_en, "2026-12-09T03:00:00.000Z", "y dice de cuándo es lo que trae");
    assert.equal(despues.length, 1, "dos consultas a la vez, un solo recuento");
    await Promise.all(despues);
    assert.deepEqual([mundo.env.DB_UNO.cuentas, mundo.env.DB_DOS.cuentas], [4, 2], "y de un solo conjunto: nunca todo de golpe");
    const c = await pedir();
    assert.equal(c.get("uno").tablas[0].filas, 1_007, "la siguiente ya trae la cuenta nueva del primero");
    assert.equal(despues.length, 2, "y aparta el que sigue");
    await Promise.all(despues);
    const d = await pedir();
    assert.deepEqual([d.get("dos").tablas[0].filas, d.get("dos").contado_en > "2026-12-10", despues.length], [5_000_123, true, 2], "con las dos al día, no se cuenta nada más");
  });

  test("lo que cambia cada minuto se vuelve a contar a los diez minutos; lo demás, al día", () => {
    assert.deepEqual([vigenciaMs({ binding: "DB_PLATAFORMA" }), vigenciaMs({ binding: "DB_DENUE" })], [600_000, 24 * HORA]);
  });

  test("un recuento que no terminó se suelta a los cinco minutos y otro lo retoma", async () => {
    mundo = await montar("2026-12-09T03:00:00.000Z");
    mundo.env.DB_DOS = base(5_000_000);
    const despues = [], pedir = () => conteos(mundo.env, [conjunto("dos", "DB_DOS")], mundo.ahora(), (p) => despues.push(p));
    await pedir();
    mundo.avanzar(25 * HORA);
    const buena = mundo.env.DB_DOS.prepare;
    mundo.env.DB_DOS.prepare = () => { throw new Error("la base no respondió"); };
    await pedir(); await Promise.all(despues);
    mundo.env.DB_DOS.prepare = buena;
    assert.equal(despues.length, 1);
    mundo.avanzar(60_000); await pedir();
    assert.equal(despues.length, 1, "al minuto sigue apartado: nadie lo cuenta dos veces");
    mundo.avanzar(5 * 60_000); await pedir(); await Promise.all(despues);
    assert.equal(despues.length, 2, "pasados cinco minutos, se retoma");
    assert.ok((await pedir()).get("dos").contado_en > "2026-12-10");
  });
});

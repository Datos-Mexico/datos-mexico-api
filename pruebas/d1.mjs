// Una base D1 de mentira para las pruebas, sobre el SQLite que trae Node (D1 es SQLite): mismas consultas, mismo dialecto.
// Cubre lo que usa el código del Worker: prepare().bind().run() / all() / first(), y batch() como transacción.
import { DatabaseSync } from "node:sqlite";

export function d1(...esquemas) {
  const db = new DatabaseSync(":memory:");
  for (const sql of esquemas) db.exec(sql);
  const valor = (v) => (typeof v === "boolean" ? Number(v) : v === undefined ? null : v);
  const sentencia = (sql, params = []) => ({
    // D1 admite a lo más 100 variables por consulta; el SQLite de Node, miles. Sin este tope una consulta con más de cien
    // pasaba las pruebas y fallaba en producción («too many SQL variables»): la búsqueda de sentencias, 16-dic-2026.
    bind: (...p) => { if (p.length > 100) throw new Error(`D1_ERROR: too many SQL variables (${p.length}): SQLITE_ERROR`); return sentencia(sql, p.map(valor)); },
    run: async () => { const r = db.prepare(sql).run(...params); return { success: true, results: [], meta: { changes: Number(r.changes) } }; },
    all: async () => ({ success: true, results: db.prepare(sql).all(...params).map((f) => ({ ...f })) }),
    first: async (col) => { const f = db.prepare(sql).get(...params); return f === undefined ? null : col ? f[col] : { ...f }; },
    ejecutar: () => { const s = db.prepare(sql); if (/^\s*(select|with)\b/i.test(sql)) return { success: true, results: s.all(...params).map((f) => ({ ...f })) }; const r = s.run(...params); return { success: true, results: [], meta: { changes: Number(r.changes) } }; },
  });
  return {
    prepare: (sql) => sentencia(sql),
    batch: async (sentencias) => { db.exec("BEGIN"); try { const out = sentencias.map((s) => s.ejecutar()); db.exec("COMMIT"); return out; } catch (e) { db.exec("ROLLBACK"); throw e; } },
    exec: async (sql) => { db.exec(sql); return { count: 1 }; },
    sqlite: db,
  };
}

// El custodio de los ejemplares del día: baja los que la lectura del DOF anotó como pendientes (src/dof/fuente.ts), fuera del
// minuto de la lectura. El DOF entrega a unos 0.5 MB/s (el matutino del 14 de diciembre de 2026, 6.1 MB, tardó 11 s desde la
// red de Cloudflare), así que un ejemplar de 30 MB tarda un minuto y no cabe en la lectura.
//
// Corre cada minuto desde el disparador. Toma un pendiente a la vez, lo aparta diez minutos para que otro disparo no lo baje
// también, y sigue con el siguiente mientras le quede tiempo. Si falla, lo reintenta con pausa (2, 4, 8… hasta 60 minutos);
// tras ocho intentos lo pasa a `dof_faltantes`. La latencia que se guarda es la del ejemplar: firma → custodia, solo si la
// lectura que lo anunció venía mirando.
import type { Env } from "../index";
import { fila } from "../lib/db";
import { capturarEjemplar, describirCaptura, type Edicion } from "./fuente";

const PLAZO_MS = 10 * 60_000;
const INTENTOS = 8;
const mensaje = (x: unknown) => String(x instanceof Error ? x.message : x).slice(0, 200);

/** Un turno del custodio. Nunca lanza: devuelve qué hizo, para el registro. */
export async function custodiarPendientes(env: Env, ahora: Date, o: { fetchImpl?: typeof fetch } = {}): Promise<string> {
  const db = env.DB_PLATAFORMA, inicio = Date.now(), hechos: string[] = [];
  const control = new AbortController();
  const reloj = setTimeout(() => control.abort(new Error("el custodio pasó de su plazo")), PLAZO_MS - 30_000);
  const ctx = { fetch: o.fetchImpl ?? ((a: RequestInfo | URL, b?: RequestInit) => fetch(a, b)), signal: control.signal };
  try {
    while (Date.now() - inicio < PLAZO_MS / 2) {
      const t = new Date(Date.now()).toISOString();
      let p: { fecha: string; edicion: Edicion; intentos: number; mirando: number } | null;
      try { p = await fila(db, "SELECT fecha, edicion, intentos, mirando FROM dof_pendientes WHERE (reintentar_en IS NULL OR reintentar_en <= ?) AND (ocupado_hasta IS NULL OR ocupado_hasta < ?) ORDER BY fecha DESC, edicion LIMIT 1", [t, t]); }
      catch { return "nada"; } // sin la tabla
      if (!p) break;
      const tomado = await db.prepare("UPDATE dof_pendientes SET ocupado_hasta = ? WHERE fecha = ? AND edicion = ? AND (ocupado_hasta IS NULL OR ocupado_hasta < ?)").bind(new Date(Date.now() + PLAZO_MS).toISOString(), p.fecha, p.edicion, t).run();
      if (!tomado.meta.changes) continue;
      const ya = await fila<{ n: number }>(db, "SELECT COUNT(*) AS n FROM dof_ejemplares WHERE fecha = ? AND edicion = ?", [p.fecha, p.edicion]);
      if (ya?.n) { await db.prepare("DELETE FROM dof_pendientes WHERE fecha = ? AND edicion = ?").bind(p.fecha, p.edicion).run(); continue; }
      try {
        const c = await capturarEjemplar(env, ctx, p.fecha, p.edicion, p.mirando === 1);
        await db.prepare("DELETE FROM dof_pendientes WHERE fecha = ? AND edicion = ?").bind(p.fecha, p.edicion).run();
        hechos.push(describirCaptura(c));
      } catch (x) {
        const intentos = p.intentos + 1, error = mensaje(x), ahoraT = new Date(Date.now()).toISOString();
        if (intentos >= INTENTOS) {
          await db.batch([
            db.prepare("INSERT INTO dof_faltantes (fecha, edicion, intentos, ultimo_error, actualizado_en) VALUES (?, ?, ?, ?, ?) ON CONFLICT (fecha, edicion) DO UPDATE SET intentos = excluded.intentos, ultimo_error = excluded.ultimo_error, actualizado_en = excluded.actualizado_en").bind(p.fecha, p.edicion, intentos, error, ahoraT),
            db.prepare("DELETE FROM dof_pendientes WHERE fecha = ? AND edicion = ?").bind(p.fecha, p.edicion),
          ]);
          hechos.push(`${p.fecha} ${p.edicion}: faltante tras ${intentos} intentos (${error})`);
        } else {
          const reintentar = new Date(Date.now() + Math.min(60, 2 ** intentos) * 60_000).toISOString();
          await db.prepare("UPDATE dof_pendientes SET intentos = ?, ultimo_error = ?, reintentar_en = ?, ocupado_hasta = NULL WHERE fecha = ? AND edicion = ?").bind(intentos, error, reintentar, p.fecha, p.edicion).run();
          hechos.push(`${p.fecha} ${p.edicion}: falla ${intentos}, se reintenta ${reintentar.slice(11, 16)} UTC (${error})`);
        }
        if (control.signal.aborted) break;
      }
    }
  } finally { clearTimeout(reloj); }
  return hechos.join(" | ") || "nada";
}

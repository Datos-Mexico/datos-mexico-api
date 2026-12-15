// El relleno del histórico del Diario Oficial de la Federación: lo que el DOF publicó antes de que el observatorio empezara a
// leerlo (src/dof/fuente.ts). Se baja día por día, del más reciente al más antiguo, con las mismas piezas de la lectura diaria:
// el índice del SIDOF y el ejemplar completo de cada edición, guardado sin cambios y con su firma comprobada.
//
// El ritmo. Un turno por minuto (o cada `cada_min` minutos), desde el disparador de cada minuto. En un turno se recorren hasta
// treinta días y se bajan días con ejemplares mientras el turno lleve menos de 40 segundos: siempre un pedido a la vez, así
// que el servidor del DOF nunca recibe dos descargas juntas del relleno. Los días sin publicación pasan sin costo. (Hasta el
// 15 de diciembre de 2026 era un día con ejemplares por turno: unos seis días para llegar a 2003.)
//
// Las fallas. Si el índice no llega, el día no se salta: se espera (5, 10, 20, 40 y luego 60 minutos) y se vuelve a
// intentar. Si un ejemplar no se puede bajar en tres turnos, se anota en `dof_faltantes` y se sigue con el día anterior.
//
// El control es una fila de `dof_relleno`: se arranca insertándola y se detiene con `activo = 0`. Un turno en curso la aparta
// (`ocupado_hasta`) para que dos disparos seguidos no bajen lo mismo. Lo rellenado no se reporta al pulso: no es un refresco,
// es historia; y sus ejemplares no llevan latencia, porque el observatorio no estaba mirando cuando se publicaron.
import type { Env } from "../index";
import { fila } from "../lib/db";
import { capturarEjemplar, ejemplaresPendientes, guardarIndices, pedirIndice, type Capturado, type Edicion } from "./fuente";

const DIAS_POR_TURNO = 30;
const TIEMPO_POR_TURNO_MS = 40_000; // no se empieza otro día con ejemplares pasado este tiempo del turno
const PLAZO_TURNO_MS = 10 * 60_000;
const INTENTOS = 3;

type Estado = { siguiente: string; hasta: string; activo: number; cada_min: number; dias: number; ejemplares: number; bytes: number; fallas_seguidas: number; reanudar_en: string | null };
export const diaAnterior = (f: string) => new Date(Date.parse(`${f}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
const pausa = (ahoraMs: number, fallas: number) => new Date(ahoraMs + Math.min(60, 5 * 2 ** Math.max(0, fallas - 1)) * 60_000).toISOString();
const mensaje = (x: unknown) => String(x instanceof Error ? x.message : x).slice(0, 200);

/** Un turno del relleno. Nunca lanza: devuelve qué hizo, para el registro. */
export async function rellenarDof(env: Env, ahora: Date, o: { fetchImpl?: typeof fetch } = {}): Promise<string> {
  const db = env.DB_PLATAFORMA, t = ahora.toISOString();
  let e: Estado | null;
  try { e = await fila<Estado>(db, "SELECT siguiente, hasta, activo, cada_min, dias, ejemplares, bytes, fallas_seguidas, reanudar_en FROM dof_relleno WHERE id = 1"); }
  catch { return "nada"; } // sin la tabla: el relleno no existe en esta base
  if (!e || !e.activo) return "nada";
  if (e.siguiente < e.hasta) {
    await db.prepare("UPDATE dof_relleno SET activo = 0, terminado_en = ?, actualizado_en = ? WHERE id = 1").bind(t, t).run();
    return `terminado: ${e.dias} días, ${e.ejemplares} ejemplares`;
  }
  if (Math.floor(ahora.getTime() / 60_000) % Math.max(1, e.cada_min) !== 0) return "nada";
  if (e.reanudar_en && t < e.reanudar_en) return "nada";
  const tomado = await db.prepare("UPDATE dof_relleno SET ocupado_hasta = ? WHERE id = 1 AND (ocupado_hasta IS NULL OR ocupado_hasta < ?)").bind(new Date(ahora.getTime() + PLAZO_TURNO_MS).toISOString(), t).run();
  if (!tomado.meta.changes) return "otro turno sigue en curso";

  const control = new AbortController(), inicio = Date.now();
  const reloj = setTimeout(() => control.abort(new Error("el turno pasó de su plazo")), PLAZO_TURNO_MS - 30_000);
  const ctx = { fetch: o.fetchImpl ?? ((a: RequestInfo | URL, b?: RequestInit) => fetch(a, b)), signal: control.signal };
  let { siguiente, dias, ejemplares, bytes, fallas_seguidas: fallas } = e;
  let error: string | null = null, reanudar: string | null = null;
  const hechos: string[] = [];
  try {
    for (let n = 0; n < DIAS_POR_TURNO && siguiente >= e.hasta; n++) {
      const fecha = siguiente;
      let indice;
      try { indice = await pedirIndice(ctx, fecha); }
      catch (x) { fallas++; error = `${fecha}: ${mensaje(x)}`; reanudar = pausa(Date.now(), fallas); hechos.push(`${fecha}: el índice no llegó, se espera`); break; }
      await guardarIndices(db, [indice], new Date(Date.now()).toISOString());
      const pendientes = await ejemplaresPendientes(db, indice);
      const capturados: Capturado[] = [], errores: { ed: Edicion; msg: string }[] = [];
      for (const ed of pendientes) {
        try { capturados.push(await capturarEjemplar(env, ctx, fecha, ed, false)); }
        catch (x) { if (control.signal.aborted) throw x; errores.push({ ed, msg: mensaje(x) }); }
      }
      ejemplares += capturados.length; bytes += capturados.reduce((s, c) => s + c.bytes, 0);
      const resumen = `${fecha}: ${indice.notas.length} notas${indice.otraFecha.length ? ` (${indice.otraFecha.length} con otra fecha en el SIDOF: ${indice.otraFecha.slice(0, 3).join(", ")})` : ""}${capturados.length ? `; ${capturados.map((c) => `${c.edicion} ${(c.bytes / 1e6).toFixed(1)} MB${c.firma?.verificada ? ", firma verificada" : c.firma ? ", firma sin verificar" : ", sin firma"}`).join("; ")}` : ""}`;
      if (errores.length) {
        fallas++; error = `${fecha}: ${errores.map((x) => x.msg).join("; ")}`.slice(0, 300);
        if (fallas < INTENTOS) { reanudar = pausa(Date.now(), fallas); hechos.push(`${resumen}; ${errores.length} ejemplares fallaron, se reintenta`); break; }
        await db.batch(errores.map((x) => db.prepare("INSERT INTO dof_faltantes (fecha, edicion, intentos, ultimo_error, actualizado_en) VALUES (?, ?, ?, ?, ?) ON CONFLICT (fecha, edicion) DO UPDATE SET intentos = excluded.intentos, ultimo_error = excluded.ultimo_error, actualizado_en = excluded.actualizado_en").bind(fecha, x.ed, fallas, x.msg, t)));
        hechos.push(`${resumen}; ${errores.length} ejemplares quedan como faltantes tras ${fallas} intentos`);
      } else hechos.push(resumen);
      fallas = 0; reanudar = null;
      siguiente = diaAnterior(fecha); dias++;
      if (pendientes.length && Date.now() - inicio >= TIEMPO_POR_TURNO_MS) break; // otro día con ejemplares, solo si queda tiempo
    }
  } catch (x) {
    fallas++; error = `${siguiente}: ${mensaje(x)}`; reanudar = pausa(Date.now(), fallas); hechos.push(`falla: ${mensaje(x)}`);
  } finally {
    clearTimeout(reloj);
    await db.prepare("UPDATE dof_relleno SET siguiente = ?, dias = ?, ejemplares = ?, bytes = ?, fallas_seguidas = ?, ultimo_error = COALESCE(?, ultimo_error), reanudar_en = ?, ocupado_hasta = NULL, actualizado_en = ? WHERE id = 1")
      .bind(siguiente, dias, ejemplares, bytes, fallas, error, reanudar, new Date(Date.now()).toISOString()).run();
  }
  return hechos.join(" | ") || "sin cambios";
}

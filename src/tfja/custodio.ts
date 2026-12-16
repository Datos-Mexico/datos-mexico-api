// El custodio de las tesis del TFJA: una vez al día, la lista de números de cada época (las páginas de tfja.gob.mx, cuyo
// robots.txt no las cierra); cada minuto, un número pendiente: se baja su PDF, se anota su huella (el PDF no se guarda: lleva
// aviso de derechos) y se leen sus tesis (src/tfja/textos.ts), cotejadas con el índice de la propia Revista.
import type { Env } from "../index";
import { filas, hay } from "../lib/db";
import { textoDePdf } from "../rmf/textos";
import { clavesDelIndice, leerTesis } from "./textos";

export const TFJA = "https://www.tfja.gob.mx";
export const EPOCAS: { epoca: string; pagina: string }[] = [
  { epoca: "IX", pagina: `${TFJA}/nuevo-portal/servicios/ix-epoca/` },
  { epoca: "VIII", pagina: `${TFJA}/nuevo-portal/servicios/viii-epoca/` },
];
const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const LISTA_CADA_MS = 24 * 3_600_000, TURNO_MS = 200_000, PRESTAMO_MS = 300_000, INTENTOS = 6, MAXIMO = 60 * 1024 * 1024;
const CABECERAS = { "user-agent": "observatorio datosmexico.org (tesis del TFJA)" };
const hex = (b: ArrayBuffer) => Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, "0")).join("");

/** Los PDF de una página de época: «/media/media/biblioteca/revistas/2025/Rev_TFJA_Nov_2025.pdf». */
export function revistasDePagina(html: string): { url: string; anio: number; mes: number }[] {
  const out = new Map<string, { url: string; anio: number; mes: number }>();
  for (const m of html.matchAll(/href="(\/media\/media\/biblioteca\/revistas\/\d{4}\/Rev_TFJA_([A-Za-z]{3})[A-Za-z-]*_(\d{4})[^"]*\.pdf)"/g)) {
    const mes = MESES.indexOf(m[2].toLowerCase()) + 1;
    if (mes > 0) out.set(m[1], { url: `${TFJA}${encodeURI(decodeURI(m[1]))}`, anio: Number(m[3]), mes });
  }
  return [...out.values()];
}

export async function custodiarTfja(env: Env, ahora: Date, o: { fetchImpl?: typeof fetch } = {}): Promise<string> {
  const db = env.DB_PLATAFORMA, T = ahora.toISOString();
  try {
    await db.prepare("INSERT OR IGNORE INTO tfja_turno (id, hasta) VALUES (1, NULL)").run();
    const p = await db.prepare("UPDATE tfja_turno SET hasta = ? WHERE id = 1 AND (hasta IS NULL OR hasta < ?)").bind(new Date(ahora.getTime() + PRESTAMO_MS).toISOString(), T).run();
    if (!p.meta?.changes) return "ocupado";
  } catch { return "nada"; } // sin las tablas
  const f = o.fetchImpl ?? ((a: RequestInfo | URL, b?: RequestInit) => fetch(a, b));
  const signal = AbortSignal.timeout(TURNO_MS);
  try {
    // La lista de una época, una vez al día.
    const leidas = new Map((await filas<{ epoca: string; leida_en: string }>(db, "SELECT epoca, leida_en FROM tfja_listas")).map((x) => [x.epoca, x.leida_en]));
    const vencida = EPOCAS.find((e) => !leidas.has(e.epoca) || Date.parse(leidas.get(e.epoca)!) < ahora.getTime() - LISTA_CADA_MS);
    if (vencida) {
      try {
        const r = await f(vencida.pagina, { signal, headers: CABECERAS, cache: "no-store" });
        if (!r.ok) { await r.body?.cancel(); throw new Error(`tfja.gob.mx respondió ${r.status}`); }
        const rs = revistasDePagina(await r.text());
        if (rs.length < 3) throw new Error(`la página de la época ${vencida.epoca} trae ${rs.length} números`);
        const s = rs.map((x) => db.prepare("INSERT OR IGNORE INTO tfja_revistas (url, epoca, anio, mes, vista_en) VALUES (?, ?, ?, ?, ?)").bind(x.url, vencida.epoca, x.anio, x.mes, T));
        s.push(db.prepare("INSERT INTO tfja_listas (epoca, leida_en, revistas, error) VALUES (?, ?, ?, NULL) ON CONFLICT (epoca) DO UPDATE SET leida_en = excluded.leida_en, revistas = excluded.revistas, error = NULL").bind(vencida.epoca, T, rs.length));
        for (let k = 0; k < s.length; k += 100) await db.batch(s.slice(k, k + 100));
        return `lista ${vencida.epoca}: ${rs.length} números`;
      } catch (x) {
        const msg = String(x instanceof Error ? x.message : x).slice(0, 300);
        await db.prepare("INSERT INTO tfja_listas (epoca, leida_en, revistas, error) VALUES (?, ?, 0, ?) ON CONFLICT (epoca) DO UPDATE SET leida_en = excluded.leida_en, error = excluded.error").bind(vencida.epoca, T, msg).run();
        return `lista ${vencida.epoca}: ${msg}`;
      }
    }
    // Un número pendiente, del más reciente al más antiguo. El intento se anota antes de leer.
    const [n] = await filas<{ url: string; anio: number; mes: number; intentos: number }>(db, "SELECT url, anio, mes, intentos FROM tfja_revistas WHERE (estado = 'pendiente' OR (estado = 'error' AND intentos < ? AND reintentar_en <= ?)) ORDER BY anio DESC, mes DESC LIMIT 1", [INTENTOS, T]);
    if (!n) return "nada";
    await db.prepare("UPDATE tfja_revistas SET estado = 'error', error = 'el turno se cortó leyendo este número', intentos = intentos + 1, reintentar_en = ? WHERE url = ?").bind(new Date(Date.now() + Math.min(60, 2 ** (n.intentos + 1)) * 60_000).toISOString(), n.url).run();
    try {
      const r = await f(n.url, { signal, headers: CABECERAS, cache: "no-store" });
      if (!r.ok) { await r.body?.cancel(); throw new Error(`tfja.gob.mx respondió ${r.status}`); }
      const largo = Number(r.headers.get("content-length"));
      if (Number.isFinite(largo) && largo > MAXIMO) { await r.body?.cancel(); throw new Error(`el PDF pesa ${largo} bytes`); }
      const crudo = await r.arrayBuffer();
      const sha = hex(await crypto.subtle.digest("SHA-256", crudo));
      const t = await textoDePdf(new Uint8Array(crudo));
      const tesis = leerTesis(t.parrafos), indice = clavesDelIndice(t.parrafos);
      // Borrar del buscador recorre el buscador entero (ver `hay` en lib/db.ts): solo si este número ya tenía tesis guardadas.
      const yaLeido = await hay(db, "SELECT 1 FROM tfja_tesis WHERE revista = ? LIMIT 1", [n.url]);
      const s: D1PreparedStatement[] = [...(yaLeido ? [db.prepare("DELETE FROM tfja_fts WHERE clave IN (SELECT clave FROM tfja_tesis WHERE revista = ?)").bind(n.url)] : []), db.prepare("DELETE FROM tfja_tesis WHERE revista = ?").bind(n.url)];
      for (const x of tesis) {
        s.push(db.prepare("INSERT OR IGNORE INTO tfja_tesis (clave, tipo, epoca, organo, materia, rubro, texto, datos, sentencia, revista, anio, mes, orden) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").bind(x.clave, x.tipo, x.epoca, x.organo, x.materia, x.rubro, x.texto.slice(0, 200_000), x.datos.slice(0, 200_000), x.sentencia?.slice(0, 600_000) ?? null, n.url, n.anio, n.mes, x.orden));
        s.push(db.prepare("INSERT INTO tfja_fts (texto, clave) SELECT ?, ? WHERE EXISTS (SELECT 1 FROM tfja_tesis WHERE clave = ? AND revista = ?)").bind(`${x.clave}\n${x.materia ?? ""}\n${x.rubro}\n${x.texto}`.slice(0, 200_000), x.clave, x.clave, n.url));
      }
      s.push(db.prepare("UPDATE tfja_revistas SET estado = 'listo', sha256 = ?, bytes = ?, paginas = ?, tesis = ?, indice = ?, leida_en = ?, error = NULL, reintentar_en = NULL WHERE url = ?").bind(sha, crudo.byteLength, t.paginas, tesis.length, indice.size, T, n.url));
      for (let k = 0; k < s.length; k += 50) await db.batch(s.slice(k, k + 50));
      return `${n.anio}-${String(n.mes).padStart(2, "0")}: ${tesis.length} tesis (índice: ${indice.size})`;
    } catch (x) {
      const msg = String(x instanceof Error ? x.message : x).slice(0, 300);
      await db.prepare("UPDATE tfja_revistas SET error = ? WHERE url = ?").bind(msg, n.url).run();
      return `${n.anio}-${n.mes}: ${msg}`;
    }
  } finally {
    await db.prepare("UPDATE tfja_turno SET hasta = NULL WHERE id = 1").run().catch(() => {});
  }
}

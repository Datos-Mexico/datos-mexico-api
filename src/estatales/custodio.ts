// El custodio de las leyes estatales: cada minuto, (1) la lista de un estado si tiene más de 6 horas sin leerse, y (2) hasta dos
// leyes pendientes: se baja su Word (o su PDF si no hay Word), se guarda tal cual en R2 con su huella y se divide en artículos
// con el mismo divisor de las leyes federales (src/leyes/articulos.ts).
import type { Env } from "../index";
import { fila, filas } from "../lib/db";
import { textoDeWord } from "../leyes/word";
import { textoDeDocx } from "../leyes/docx";
import { dividirEnArticulos } from "../leyes/articulos";
import { textoDePdf } from "../rmf/textos";
import { ESTADOS, claveDeLey, estadoPorClave, type FilaDeLista } from "./estados";

const LISTA_CADA_MS = 6 * 3_600_000, REINTENTO_LISTA_MS = 3_600_000, REVISAR_CADA_MS = 30 * 86_400_000, POR_TURNO = 16, A_LA_VEZ = 4, LEER_HASTA_MS = 45_000, POR_LEY_MS = 120_000, TURNO_MS = 200_000, PRESTAMO_MS = 300_000, INTENTOS = 6;
const MAXIMO = 80 * 1024 * 1024, MAXIMO_TEXTO = 800_000, LOTE_JSON = 900_000;
const CABECERAS = { "user-agent": "observatorio datosmexico.org (leyes estatales vigentes)" };
const hex = (b: ArrayBuffer) => Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, "0")).join("");

/** Lee la lista de un estado y la compara con la guardada: altas, cambios (fecha o archivos) y bajas. */
export async function leerLista(env: Env, estado: string, f: typeof fetch, signal: AbortSignal, ahora: string): Promise<string> {
  const db = env.DB_PLATAFORMA, e = estadoPorClave(estado)!;
  const filasLista = await e.listar(f, signal);
  if (filasLista.length < 5) throw new Error(`la lista de ${e.nombre} trae ${filasLista.length} leyes: no parece la lista completa`);
  const guardadas = new Map((await filas<{ clave: string; ultima_reforma: string | null; url_doc: string | null; url_pdf: string | null; retirada_en: string | null }>(db, "SELECT clave, ultima_reforma, url_doc, url_pdf, retirada_en FROM est_leyes WHERE estado = ?", [estado])).map((x) => [x.clave, x]));
  const s: D1PreparedStatement[] = [];
  // Una ley que la lista trae dos veces (dos versiones del mismo nombre): se queda la de reforma más reciente.
  const porClave = new Map<string, FilaDeLista>();
  for (const l of filasLista) { const k = claveDeLey(l.nombre), g = porClave.get(k); if (!g || (l.ultima_reforma ?? "") > (g.ultima_reforma ?? "")) porClave.set(k, l); }
  const vistas = new Set(porClave.keys());
  const activas = [...guardadas.values()].filter((g) => !g.retirada_en).length;
  const faltan = [...guardadas.entries()].filter(([c, g]) => !vistas.has(c) && !g.retirada_en).length;
  // Una lista que de pronto trae muchas menos leyes es una página que cambió o falló, no un congreso que derogó la cuarta parte.
  if (activas >= 20 && faltan > Math.max(10, activas * 0.25)) throw new Error(`la lista de ${e.nombre} trae ${vistas.size} leyes y faltan ${faltan} de las ${activas} guardadas: no se retira ninguna hasta revisarla`);
  let altas = 0, cambios = 0;
  for (const [clave, l] of porClave) {
    const g = guardadas.get(clave);
    if (!g) { altas++; s.push(db.prepare("INSERT INTO est_leyes (estado, clave, nombre, tipo, ultima_reforma, url_doc, url_pdf, url_detalle, vista_en, cambiada_en, pendiente) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)").bind(estado, clave, l.nombre, l.tipo, l.ultima_reforma, l.url_doc, l.url_pdf, l.url_detalle, ahora, ahora)); continue; }
    if (g.ultima_reforma !== l.ultima_reforma || g.url_doc !== l.url_doc || g.url_pdf !== l.url_pdf || g.retirada_en) {
      cambios++;
      s.push(db.prepare("UPDATE est_leyes SET nombre = ?, tipo = ?, ultima_reforma = ?, url_doc = ?, url_pdf = ?, url_detalle = ?, cambiada_en = ?, retirada_en = NULL, pendiente = 1, intentos = 0, reintentar_en = NULL WHERE estado = ? AND clave = ?").bind(l.nombre, l.tipo, l.ultima_reforma, l.url_doc, l.url_pdf, l.url_detalle, ahora, estado, clave));
    }
  }
  const bajas = [...guardadas.entries()].filter(([c, g]) => !vistas.has(c) && !g.retirada_en).map(([c]) => c);
  for (const c of bajas) s.push(db.prepare("UPDATE est_leyes SET retirada_en = ? WHERE estado = ? AND clave = ?").bind(ahora, estado, c));
  // Cada 30 días se vuelve a bajar cada ley (si el archivo es el mismo, solo se anota): así se ve una reforma aunque el congreso
  // cambie el archivo sin cambiar su liga ni su fecha en la lista.
  s.push(db.prepare("UPDATE est_leyes SET pendiente = 1 WHERE estado = ? AND pendiente = 0 AND retirada_en IS NULL AND leido_en < ?").bind(estado, new Date(Date.parse(ahora) - REVISAR_CADA_MS).toISOString()));
  s.push(db.prepare("INSERT INTO est_listas (estado, leida_en, leyes, error) VALUES (?, ?, ?, NULL) ON CONFLICT (estado) DO UPDATE SET leida_en = excluded.leida_en, leyes = excluded.leyes, error = NULL").bind(estado, ahora, vistas.size));
  for (let k = 0; k < s.length; k += 100) await db.batch(s.slice(k, k + 100));
  return `lista ${estado}: ${vistas.size} leyes, ${altas} nuevas, ${cambios} cambiadas, ${bajas.length} retiradas`;
}

/** El texto de un archivo, según lo que es de verdad (no según su extensión). */
export async function textoDeArchivo(bytes: Uint8Array): Promise<{ formato: "doc" | "docx" | "pdf"; texto: string }> {
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) return { formato: "docx", texto: await textoDeDocx(bytes) };
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0) return { formato: "doc", texto: textoDeWord(bytes) };
  if (bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46) return { formato: "pdf", texto: (await textoDePdf(bytes)).parrafos.join("\n") };
  throw new Error("el archivo no es Word ni PDF");
}

type Pendiente = { estado: string; clave: string; nombre: string; url_doc: string | null; url_pdf: string | null; archivo_sha: string | null; intentos: number };

export async function leerLey(env: Env, l: Pendiente, f: typeof fetch, signal: AbortSignal): Promise<string> {
  const db = env.DB_PLATAFORMA, ahora = new Date(Date.now()).toISOString();
  const url = l.url_doc ?? l.url_pdf;
  if (!url) { await db.prepare("UPDATE est_leyes SET pendiente = 0, leido_en = ?, error = 'sin archivo en la lista' WHERE estado = ? AND clave = ?").bind(ahora, l.estado, l.clave).run(); return `${l.estado}/${l.clave}: sin archivo`; }
  const r = await f(url, { signal, headers: CABECERAS, cache: "no-store" });
  if (!r.ok) { await r.body?.cancel(); throw new Error(`${new URL(url).host} respondió ${r.status}`); }
  const largo = Number(r.headers.get("content-length"));
  if (Number.isFinite(largo) && largo > MAXIMO) { await r.body?.cancel(); throw new Error(`el archivo pesa ${largo} bytes`); }
  const crudo = await r.arrayBuffer();
  const sha = hex(await crypto.subtle.digest("SHA-256", crudo));
  if (sha === l.archivo_sha) {
    await db.prepare("UPDATE est_leyes SET pendiente = 0, leido_en = ?, error = NULL, intentos = 0 WHERE estado = ? AND clave = ?").bind(ahora, l.estado, l.clave).run();
    return `${l.estado}/${l.clave}: el mismo archivo`;
  }
  const bytes = new Uint8Array(crudo);
  const { formato, texto } = await textoDeArchivo(bytes);
  const nombre = decodeURIComponent(url.slice(url.lastIndexOf("/") + 1).split("?")[0]);
  const r2 = `estatales/${l.estado}/${l.clave}/${sha.slice(0, 16)}-${nombre}`;
  await env.DATOS.put(r2, bytes, { customMetadata: { origen: url, sha256: sha } });
  const ley = dividirEnArticulos(texto);
  // Lo que esta ley tenía en el buscador solo se borra si tenía algo. `est_fts` no tiene índice por estado y clave (son
  // columnas UNINDEXED de FTS5): ese DELETE recorre el buscador entero. Con cientos de miles de artículos y seis leyes nuevas
  // por minuto, saturaba la base: el 16 de diciembre de 2026 leyó 105 millones de filas en una hora, D1 respondió «DB is
  // overloaded» y durante esos segundos toda lectura de la API dio 500. Una ley que se lee por primera vez no tiene nada que
  // borrar (sus artículos y su parte del buscador se escriben juntos, en este mismo lote); el recorrido queda para cuando
  // cambia una ley ya guardada, que es raro.
  const yaGuardada = (await db.prepare("SELECT 1 AS hay FROM est_articulos WHERE estado = ? AND clave = ? LIMIT 1").bind(l.estado, l.clave).first()) !== null;
  const s: D1PreparedStatement[] = [db.prepare("DELETE FROM est_articulos WHERE estado = ? AND clave = ?").bind(l.estado, l.clave)];
  if (yaGuardada) s.push(db.prepare("DELETE FROM est_fts WHERE estado = ? AND clave = ?").bind(l.estado, l.clave));
  const enLotes = <T,>(xs: T[], tam: (x: T) => number, sentencia: (json: string) => D1PreparedStatement) => {
    let lote: T[] = [], t = 0;
    const cerrar = () => { if (lote.length) s.push(sentencia(JSON.stringify(lote))); lote = []; t = 0; };
    for (const x of xs) { if (t + tam(x) > LOTE_JSON) cerrar(); lote.push(x); t += tam(x) + 200; }
    cerrar();
  };
  const arts = ley.articulos.map((a) => [a.clave, a.orden, a.etiqueta, JSON.stringify(a.ubicacion), a.texto.slice(0, MAXIMO_TEXTO)] as const);
  enLotes(arts, (x) => x[4].length, (json) => db.prepare("INSERT OR REPLACE INTO est_articulos (estado, clave, articulo, orden, etiqueta, ubicacion, texto) SELECT ?, ?, json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]'), json_extract(value, '$[3]'), json_extract(value, '$[4]') FROM json_each(?)").bind(l.estado, l.clave, json));
  enLotes(arts, (x) => x[4].length, (json) => db.prepare("INSERT INTO est_fts (texto, estado, clave, articulo) SELECT json_extract(value, '$[4]'), ?, ?, json_extract(value, '$[0]') FROM json_each(?)").bind(l.estado, l.clave, json));
  s.push(db.prepare("UPDATE est_leyes SET pendiente = 0, archivo_sha = ?, archivo_r2 = ?, archivo_formato = ?, articulos_n = ?, leido_en = ?, error = NULL, intentos = 0, reintentar_en = NULL WHERE estado = ? AND clave = ?").bind(sha, r2, formato, ley.articulos.length, ahora, l.estado, l.clave));
  await db.batch(s);
  return `${l.estado}/${l.clave}: ${formato}, ${ley.articulos.length} artículos`;
}

/** Un turno. Nunca lanza. La lista de un estado se lee con el turno (una a la vez); las leyes, cada minuto las suyas, sin
 *  esperar a que termine el minuto anterior: cada una queda reservada al elegirla (su reintento, en el futuro). */
export async function custodiarEstatales(env: Env, ahora: Date, o: { fetchImpl?: typeof fetch; porTurno?: number; aLaVez?: number } = {}): Promise<string> {
  const db = env.DB_PLATAFORMA, T = ahora.toISOString();
  try { await db.prepare("INSERT OR IGNORE INTO est_turno (id, hasta) VALUES (1, NULL)").run(); } catch { return "nada"; } // sin las tablas
  const f = o.fetchImpl ?? ((a: RequestInfo | URL, b?: RequestInit) => fetch(a, b));
  const signal = AbortSignal.timeout(TURNO_MS), hechas: string[] = [];
  // La lista de un estado vencida, con el turno. Una lista que falló se reintenta en una hora; una leída bien, cada 6 horas.
  const turno = await db.prepare("UPDATE est_turno SET hasta = ? WHERE id = 1 AND (hasta IS NULL OR hasta < ?)").bind(new Date(ahora.getTime() + PRESTAMO_MS).toISOString(), T).run().catch(() => null);
  if (turno?.meta?.changes) {
    try {
      const leidas = new Map((await filas<{ estado: string; leida_en: string; error: string | null }>(db, "SELECT estado, leida_en, error FROM est_listas")).map((x) => [x.estado, x]));
      const vencido = ESTADOS.find((e) => { const l = leidas.get(e.clave); return !l || Date.parse(l.leida_en) < ahora.getTime() - (l.error ? REINTENTO_LISTA_MS : LISTA_CADA_MS); });
      if (vencido) {
        try { hechas.push(await leerLista(env, vencido.clave, f, signal, T)); }
        catch (x) {
          const msg = String(x instanceof Error ? x.message : x).slice(0, 300);
          await db.prepare("INSERT INTO est_listas (estado, leida_en, leyes, error) VALUES (?, ?, 0, ?) ON CONFLICT (estado) DO UPDATE SET leida_en = excluded.leida_en, error = excluded.error").bind(vencido.clave, T, msg).run();
          hechas.push(`lista ${vencido.clave}: ${msg}`);
        }
      }
    } catch (x) { hechas.push(`lista: ${String(x instanceof Error ? x.message : x).slice(0, 200)}`); }
    finally { await db.prepare("UPDATE est_turno SET hasta = NULL WHERE id = 1").run().catch(() => {}); }
  }
  try {
    // Por turnos entre estados: primero la ley más reciente de cada estado, en un orden al azar; así ningún estado espera a
    // que otro termine y ningún sitio recibe dos descargas seguidas.
    const pendientes = await filas<Pendiente>(db, "SELECT estado, clave, nombre, url_doc, url_pdf, archivo_sha, intentos FROM (SELECT estado, clave, nombre, url_doc, url_pdf, archivo_sha, intentos, ROW_NUMBER() OVER (PARTITION BY estado ORDER BY cambiada_en DESC, clave) AS n FROM est_leyes WHERE pendiente = 1 AND retirada_en IS NULL AND intentos < ? AND (reintentar_en IS NULL OR reintentar_en <= ?)) ORDER BY n, random() LIMIT ?", [INTENTOS, T, o.porTurno ?? POR_TURNO]);
    if (!pendientes.length) return hechas.length ? hechas.join("; ") : "nada";
    // Se reservan todas al elegirlas: el intento queda anotado y su reintento en el futuro, así el minuto siguiente no las
    // toma, y si el turno se corta a la mitad (un archivo que tarda o pesa demasiado) esa ley espera y las demás siguen.
    const reintento = (l: Pendiente) => new Date(Date.now() + Math.min(60, 2 ** (l.intentos + 1)) * 60_000).toISOString();
    await db.batch(pendientes.map((l) => db.prepare("UPDATE est_leyes SET intentos = intentos + 1, reintentar_en = ?, error = 'el turno se cortó leyendo esta ley' WHERE estado = ? AND clave = ?").bind(reintento(l), l.estado, l.clave)));
    // Cuatro a la vez (casi todo el tiempo es esperar la descarga), cada una con a lo más dos minutos, sin empezar una nueva
    // pasados 45 segundos; las que no alcanzaron a empezar se liberan para el minuto siguiente.
    const inicio = Date.now();
    let siguiente = 0;
    const lector = async () => {
      while (siguiente < pendientes.length && Date.now() - inicio <= LEER_HASTA_MS && !signal.aborted) {
        const l = pendientes[siguiente++];
        try { hechas.push(await leerLey(env, l, f, AbortSignal.any([signal, AbortSignal.timeout(POR_LEY_MS)]))); }
        catch (x) {
          const msg = String(x instanceof Error ? x.message : x).slice(0, 300);
          await db.prepare("UPDATE est_leyes SET error = ? WHERE estado = ? AND clave = ?").bind(msg, l.estado, l.clave).run();
          hechas.push(`${l.estado}/${l.clave}: ${msg}`);
        }
      }
    };
    await Promise.all(Array.from({ length: Math.max(1, o.aLaVez ?? A_LA_VEZ) }, lector));
    const sinEmpezar = pendientes.slice(siguiente);
    if (sinEmpezar.length) await db.batch(sinEmpezar.map((l) => db.prepare("UPDATE est_leyes SET intentos = MAX(0, intentos - 1), reintentar_en = NULL, error = NULL WHERE estado = ? AND clave = ?").bind(l.estado, l.clave)));
  } catch (x) { hechas.push(`leyes: ${String(x instanceof Error ? x.message : x).slice(0, 200)}`); }
  return hechas.length ? hechas.join("; ") : "nada";
}

export const leyDe = (db: D1Database, estado: string, clave: string) => fila<{ nombre: string }>(db, "SELECT nombre FROM est_leyes WHERE estado = ? AND clave = ?", [estado, clave]);

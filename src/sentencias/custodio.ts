// El custodio de las sentencias de la Suprema Corte publicadas en el DOF: cada minuto, hasta tres pendientes, de la más
// reciente a la más antigua. Las notas salen del índice del DOF que guarda el observatorio (dof_notas; índice parcial
// dof_notas_scjn). De cada una se pide su texto al SIDOF (y, si el DOF la publicó como PDF aparte en dof.gob.mx, ese PDF); se
// guarda en R2 tal cual, en párrafos, y se leen su encabezado, sus puntos resolutivos, la votación y las leyes federales que
// nombran sus resolutivos.
import type { Env } from "../index";
import { fila, filas, hay } from "../lib/db";
import { plano } from "../lib/plano";
import { pedirNota, textoDeNota } from "../indicadores/notas";
import { prepararNombres } from "../avisos/avisos";
import { pdfsDe } from "../rmf/custodio";
import { textoDePdf } from "../rmf/textos";
import { leerSentencia, leerTitulo, leyesQueNombra } from "./textos";

const POR_TURNO = 3, TURNO_MS = 200_000, PRESTAMO_MS = 300_000, INTENTOS = 6, TROZO = 800_000;
export const CONDICION = "organo = 'SUPREMA CORTE DE JUSTICIA DE LA NACION' AND (titulo_plano LIKE 'sentencia%' OR titulo_plano LIKE 'version publica%' OR titulo_plano LIKE 'declaratoria%')";
const CABECERAS = { "user-agent": "observatorio datosmexico.org (sentencias de la SCJN publicadas en el DOF)" };

export async function descubrir(db: D1Database): Promise<number> {
  const nuevas = await filas<{ codigo: number; fecha: string; titulo: string }>(db, `SELECT n.codigo, n.fecha, n.titulo FROM dof_notas n LEFT JOIN scjn_sentencias s ON s.nota = n.codigo WHERE n.${CONDICION} AND s.nota IS NULL LIMIT 500`);
  if (!nuevas.length) return 0;
  await db.batch(nuevas.map((n) => { const e = leerTitulo(n.titulo); return db.prepare("INSERT OR IGNORE INTO scjn_sentencias (nota, fecha, titulo, instancia, tipo, expediente, anio_expediente, estado) VALUES (?, ?, ?, ?, ?, ?, ?, 'pendiente')").bind(n.codigo, n.fecha, n.titulo, e.instancia, e.tipo, e.expediente, e.anio_expediente); }));
  return nuevas.length;
}

type Pendiente = { nota: number; fecha: string; titulo: string; intentos: number };

export async function leerUna(env: Env, s: Pendiente, f: typeof fetch, signal: AbortSignal, nombres: { clave: string; plano: string }[]): Promise<string> {
  const db = env.DB_PLATAFORMA, ahora = new Date(Date.now()).toISOString();
  const nota = await pedirNota(f, s.nota, signal);
  let parrafos = textoDeNota(nota.html);
  // Una sentencia publicada como PDF aparte en dof.gob.mx: su nota solo trae la liga.
  const pdfs = parrafos.join(" ").length < 2000 ? pdfsDe(nota.html) : [];
  for (const url of pdfs) {
    const r = await f(url, { signal, headers: CABECERAS, cache: "no-store" });
    if (!r.ok) { await r.body?.cancel(); throw new Error(`dof.gob.mx respondió ${r.status} al pedir ${url.slice(url.lastIndexOf("/") + 1)}`); }
    const crudo = await r.arrayBuffer();
    await env.DATOS.put(`scjn/dof/${s.nota}/${url.slice(url.lastIndexOf("/") + 1)}`, crudo, { httpMetadata: { contentType: "application/pdf" }, customMetadata: { origen: url } });
    parrafos = [...parrafos, ...(await textoDePdf(new Uint8Array(crudo))).parrafos];
  }
  if (parrafos.join(" ").length < 500) {
    await db.prepare("UPDATE scjn_sentencias SET estado = 'sin_texto', leido_en = ?, error = NULL, reintentar_en = NULL WHERE nota = ?").bind(ahora, s.nota).run();
    return `${s.nota}: sin texto`;
  }
  const lectura = leerSentencia(parrafos);
  const texto = parrafos.join("\n");
  const r2 = `scjn/sentencias/${s.nota}.json`;
  await env.DATOS.put(r2, JSON.stringify({ nota: s.nota, fecha: s.fecha, titulo: s.titulo, parrafos }), { httpMetadata: { contentType: "application/json" } });
  const leyes = leyesQueNombra(plano(lectura.resolutivos.join(" ")), nombres);
  // Borrar del buscador recorre el buscador entero (ver `hay` en lib/db.ts): solo si esta sentencia ya se había leído. Su
  // texto en el almacén (`texto_r2`) se anota en el mismo lote que su parte del buscador.
  const yaLeida = await hay(db, "SELECT 1 FROM scjn_sentencias WHERE nota = ? AND texto_r2 IS NOT NULL", [s.nota]);
  const st: D1PreparedStatement[] = [
    ...(yaLeida ? [db.prepare("DELETE FROM scjn_fts WHERE nota = ?").bind(s.nota)] : []),
    db.prepare("DELETE FROM scjn_sentencias_leyes WHERE nota = ?").bind(s.nota),
    ...leyes.map((c) => db.prepare("INSERT OR IGNORE INTO scjn_sentencias_leyes (nota, clave) VALUES (?, ?)").bind(s.nota, c)),
  ];
  for (let k = 0; k < texto.length; k += TROZO) st.push(db.prepare("INSERT INTO scjn_fts (texto, nota) VALUES (?, ?)").bind(`${s.titulo}\n${texto.slice(k, k + TROZO)}`, s.nota));
  st.push(db.prepare("UPDATE scjn_sentencias SET promovente = ?, demandados = ?, ponente = ?, resolutivos = ?, votacion = ?, invalida = ?, estado = 'listo', texto_r2 = ?, caracteres = ?, leido_en = ?, error = NULL, reintentar_en = NULL WHERE nota = ?")
    .bind(lectura.promovente, lectura.demandados, lectura.ponente, JSON.stringify(lectura.resolutivos), lectura.votacion, lectura.invalida ? 1 : 0, r2, texto.length, ahora, s.nota));
  await db.batch(st);
  return `${s.nota}: ${lectura.resolutivos.length} resolutivos${leyes.length ? `, ${leyes.join(" ")}` : ""}`;
}

/** Un turno: anota las sentencias nuevas del índice y lee hasta tres pendientes. Nunca lanza. */
export async function custodiarSentencias(env: Env, ahora: Date, o: { fetchImpl?: typeof fetch } = {}): Promise<string> {
  const db = env.DB_PLATAFORMA, T = ahora.toISOString();
  try {
    await db.prepare("INSERT OR IGNORE INTO scjn_turno (id, hasta) VALUES (1, NULL)").run();
    const p = await db.prepare("UPDATE scjn_turno SET hasta = ? WHERE id = 1 AND (hasta IS NULL OR hasta < ?)").bind(new Date(ahora.getTime() + PRESTAMO_MS).toISOString(), T).run();
    if (!p.meta?.changes) return "ocupado";
  } catch { return "nada"; } // sin las tablas
  const hechas: string[] = [];
  try {
    const nuevas = await descubrir(db);
    const pendientes = await filas<Pendiente>(db, "SELECT nota, fecha, titulo, intentos FROM scjn_sentencias WHERE estado = 'pendiente' OR (estado = 'error' AND intentos < ? AND reintentar_en <= ?) ORDER BY fecha DESC, nota DESC LIMIT ?", [INTENTOS, T, POR_TURNO]);
    if (!pendientes.length) return nuevas ? `${nuevas} sentencias nuevas anotadas` : "nada";
    const nombres = prepararNombres(await filas<{ clave: string; nombre: string }>(db, "SELECT clave, nombre FROM leyes WHERE retirada_en IS NULL"));
    const signal = AbortSignal.timeout(TURNO_MS), f = o.fetchImpl ?? ((a: RequestInfo | URL, b?: RequestInit) => fetch(a, b));
    for (const s of pendientes) {
      // Se anota el intento antes de leer: si el turno se corta a la mitad, esta sentencia espera su reintento y las demás siguen.
      await db.prepare("UPDATE scjn_sentencias SET estado = 'error', error = 'el turno se cortó leyendo esta sentencia', intentos = intentos + 1, reintentar_en = ? WHERE nota = ?").bind(new Date(Date.now() + Math.min(60, 2 ** (s.intentos + 1)) * 60_000).toISOString(), s.nota).run();
      try { hechas.push(await leerUna(env, s, f, signal, nombres)); }
      catch (x) {
        const msg = String(x instanceof Error ? x.message : x).slice(0, 300);
        await db.prepare("UPDATE scjn_sentencias SET error = ? WHERE nota = ?").bind(msg, s.nota).run();
        hechas.push(`${s.nota}: ${msg}`);
        if (signal.aborted) break;
      }
    }
    return hechas.join("; ");
  } finally {
    await db.prepare("UPDATE scjn_turno SET hasta = NULL WHERE id = 1").run().catch(() => {});
  }
}

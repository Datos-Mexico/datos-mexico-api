// El Diario Oficial de la Federación, tal como lo publica la Secretaría de Gobernación. Primera fuente de la biblioteca de
// documentos oficiales del observatorio.
//
// Qué se guarda. Dos cosas, las dos del propio DOF:
//   1. El índice de cada día: todas las notas de cada edición (matutina, vespertina y extraordinaria), con su código, su
//      título, el poder y la dependencia que la publica, y la página del ejemplar donde empieza. Sale del servicio SIDOF de la
//      Secretaría de Gobernación (sidof.segob.gob.mx), que lo entrega en JSON.
//   2. El ejemplar completo de cada edición: el PDF que el DOF publica con su firma electrónica. Se guarda tal cual, sin tocar
//      un byte, con su huella SHA-256; así cualquiera puede comprobar que la copia del observatorio es la del DOF y validar la
//      firma con un lector de PDF.
//
// La firma. De cada ejemplar se leen el instante en que se firmó y el rango de bytes que cubre la firma, y se compara la huella
// que la firma guarda (el atributo messageDigest) con la del archivo: si coinciden, el archivo no cambió desde que se firmó.
// Eso no valida el certificado de quien firma: esa comprobación completa la hace cualquier lector de PDF.
//
// Lo que no se lee. Las páginas de cada nota (dof.gob.mx/nota_detalle.php): el sitio del DOF pide en su robots.txt que no las
// recorran los robots. Se enlazan para las personas, no se leen.
//
// Escalón 2 de la jerarquía de fuentes: lo publica la autoridad que lo produce. Los textos del DOF son textos legislativos,
// reglamentarios, administrativos o judiciales: la Ley Federal del Derecho de Autor (art. 14, fr. VIII) los deja fuera de la
// protección del derecho de autor y pide que quien los publique se apegue al texto oficial.
//
// La latencia se mide, no se supone. El evento es la firma del ejemplar; el observatorio mide cuánto tardó en tenerlo en
// custodia. Solo se mide si el observatorio estaba mirando: con una lectura correcta en los diez minutos anteriores. La primera
// vez, o tras una caída, el ejemplar entra sin latencia.
import type { Env } from "../index";
import type { Contexto, Fuente, Lectura } from "../fuentes/molde";
import { ultimaVerificacion } from "../fuentes/molde";
import { fila } from "../lib/db";
import { AnalizadorPdf, type Firma } from "./pdf";
import { plano } from "../lib/plano";

export const SIDOF_BASE = "https://sidof.segob.gob.mx/dof/sidof/notas/";
export const DOF_BASE = "https://dof.gob.mx/";
export const ATRIBUCION = "Diario Oficial de la Federación, Secretaría de Gobernación (dof.gob.mx)";
export const AVISO = "Textos oficiales tal como los publica el Diario Oficial de la Federación. El ejemplar completo de cada edición se guarda sin cambios, con la firma electrónica del DOF: su huella SHA-256 permite comprobar que es el mismo archivo. Lo único que tiene validez legal es lo publicado por el DOF.";
// La cabecera va en ASCII: workerd avisa que los acentos en una cabecera no son compatibles con el estándar.
const CABECERAS = { "user-agent": "observatorio datosmexico.org (DOF: indice del dia y ejemplar completo; cada 5 min)" };
const SIN_COPIA = { cache: "no-store" } as const;
const MX_MS = 6 * 3_600_000;          // la Ciudad de México está en UTC−6 todo el año desde octubre de 2022
const MIRANDO_MS = 10 * 60_000;       // con una lectura correcta en estos minutos, el observatorio estaba mirando
const FILAS_POR_SENTENCIA = 200;
const MAXIMO_BYTES = 400 * 1024 * 1024; // un ejemplar de más de 400 MB no se entiende: el más grande visto pesa 86.7 MB

/** Las tres ediciones del DOF, con la llave que usa el servicio SIDOF para sus notas. */
export const EDICIONES = [
  { edicion: "MAT", nombre: "matutina", llave: "NotasMatutinas" },
  { edicion: "VES", nombre: "vespertina", llave: "NotasVespertinas" },
  { edicion: "EXT", nombre: "extraordinaria", llave: "NotasExtraordinarias" },
] as const;
export type Edicion = (typeof EDICIONES)[number]["edicion"];
export const esEdicion = (v: string): v is Edicion => EDICIONES.some((e) => e.edicion === v);
export const nombreEdicion = (e: Edicion) => EDICIONES.find((x) => x.edicion === e)!.nombre;

/** La fecha (AAAA-MM-DD) en la Ciudad de México de un instante. */
export const fechaMx = (ms: number) => new Date(ms - MX_MS).toISOString().slice(0, 10);
const partes = (fecha: string) => { const [a, m, d] = fecha.split("-"); return { a, m, d }; };
export const urlSidof = (fecha: string) => { const { a, m, d } = partes(fecha); return `${SIDOF_BASE}${d}-${m}-${a}`; };
export const archivoEjemplar = (fecha: string, ed: Edicion) => { const { a, m, d } = partes(fecha); return `${d}${m}${a}-${ed}.pdf`; };
export const urlEjemplar = (fecha: string, ed: Edicion) => `${DOF_BASE}abrirPDF.php?archivo=${archivoEjemplar(fecha, ed)}&anio=${partes(fecha).a}&repo=`;
export const urlNota = (codigo: number, fecha: string) => { const { a, m, d } = partes(fecha); return `${DOF_BASE}nota_detalle.php?codigo=${codigo}&fecha=${d}/${m}/${a}`; };
export const urlIndice = (fecha: string) => { const { a, m, d } = partes(fecha); return `${DOF_BASE}index.php?year=${a}&month=${m}&day=${d}`; };
export const claveR2 = (fecha: string, ed: Edicion) => { const { a, m } = partes(fecha); return `dof/ejemplares/${a}/${m}/${archivoEjemplar(fecha, ed)}`; };

/** Los avisos judiciales y generales (edictos, convocatorias, balances) van al final del índice, aparte de las publicaciones. */
export const esAviso = (n: { poder: string | null; tipo: string | null }) => (n.poder ?? "").startsWith("AVISOS") || n.tipo === "AVISO";

export type Nota = { codigo: number; fecha: string; edicion: Edicion; seccion: string | null; poder: string | null; organo: string | null; titulo: string; tipo: string | null; estado: number | null; pagina: number | null; orden: number | null };
/** `otraFecha`: las notas del índice que dicen ser de otro día (se guardan en el día y la edición donde el índice las pone). */
export type Indice = { fecha: string; notas: Nota[]; ejemplares: Edicion[]; encabezados: number; otraFecha: number[] };

const texto = (v: unknown): string | null => (typeof v === "string" && v.trim() && v.trim() !== "null" ? v.trim().replace(/\s+/g, " ") : null);
const numero = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : null);

/** Lee la respuesta del servicio SIDOF para un día. Lanza si no es la esperada: un índice que no se entiende no es un refresco. */
export function interpretarIndice(json: unknown, fecha: string): Indice {
  const d = json as Record<string, unknown> | null;
  if (!d || typeof d !== "object" || d.messageCode !== 200) throw new Error(`SIDOF: la respuesta para ${fecha} no trae messageCode 200`);
  const notas: Nota[] = [];
  let encabezados = 0, entradas = 0;
  const otraFecha: number[] = [];
  for (const { edicion, llave } of EDICIONES) {
    const lista = d[llave];
    if (!Array.isArray(lista)) throw new Error(`SIDOF: la respuesta para ${fecha} no trae ${llave}`);
    for (const n of lista as Record<string, unknown>[]) {
      entradas++;
      const codigo = numero(n?.codNota), titulo = texto(n?.titulo);
      if (codigo === null || !Number.isInteger(codigo) || codigo <= 0) throw new Error(`SIDOF: una entrada del índice de ${fecha} llegó sin código`);
      // El índice trae una entrada sin título antes de las notas de cada dependencia: es su encabezado, no una publicación
      // (en el del 14 de diciembre de 2026, 16 de 73 entradas; las otras 57 eran 31 publicaciones y 26 avisos).
      if (!titulo) { encabezados++; continue; }
      // Una nota suelta puede decir otro día: la 5795472 viene en la página 246 del matutino del 4 de agosto de 2026 y dice ser
      // del 3, en cuyo índice no está. Se guarda donde el índice la pone. Si son la mayoría, el índice no es el del día pedido.
      const f = texto(n.fecha);
      if (f && f !== `${fecha.slice(8, 10)}-${fecha.slice(5, 7)}-${fecha.slice(0, 4)}`) otraFecha.push(codigo);
      const pagina = numero(n.pagina);
      notas.push({ codigo, fecha, edicion, seccion: texto(n.codSeccion), poder: texto(n.nombreCodOrgaUno), organo: texto(n.codOrgaDos), titulo, tipo: texto(n.tipoNota), estado: numero(n.estado), pagina: pagina !== null && pagina > 0 ? Math.trunc(pagina) : null, orden: numero(n.orden) });
    }
  }
  // `imagenesDiario` dice qué ediciones tienen ejemplar completo en PDF: [{"MAT": true}, {"VES": true}].
  const imagenes = Array.isArray(d.imagenesDiario) ? (d.imagenesDiario as Record<string, unknown>[]) : [];
  const ejemplares = EDICIONES.map((e) => e.edicion).filter((ed) => imagenes.some((x) => x && x[ed] === true));
  // Si ninguna entrada trae título, la respuesta cambió de forma: no se da por buena.
  if (entradas > 0 && notas.length === 0) throw new Error(`SIDOF: ninguna de las ${entradas} entradas del índice de ${fecha} trae título`);
  if (otraFecha.length * 2 > notas.length) throw new Error(`SIDOF: ${otraFecha.length} de las ${notas.length} notas del índice de ${fecha} dicen ser de otro día`);
  return { fecha, notas, ejemplares, encabezados, otraFecha };
}

const enMinutos = (s: number) => (s >= 3600 ? `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min` : s >= 60 ? `${Math.round(s / 60)} min` : `${s} s`);

export async function pedirIndice(ctx: Contexto, fecha: string): Promise<Indice> {
  const r = await ctx.fetch(urlSidof(fecha), { signal: ctx.signal, headers: CABECERAS, ...SIN_COPIA });
  if (!r.ok) throw new Error(`SIDOF respondió ${r.status} al pedir el índice del ${fecha}`);
  let json: unknown;
  try { json = await r.json(); } catch { throw new Error(`SIDOF: el índice del ${fecha} no llegó en JSON`); }
  return interpretarIndice(json, fecha);
}

/** Guarda las notas que no se tenían (de a doscientas por sentencia; las que ya estaban se ignoran y no cuestan escrituras) y
 *  anota que se leyó cada día. Devuelve cuántas notas nuevas entraron. */
export async function guardarIndices(db: D1Database, indices: Indice[], visto: string): Promise<number> {
  const todas = indices.flatMap((i) => i.notas), sentencias: D1PreparedStatement[] = [];
  for (let k = 0; k < todas.length; k += FILAS_POR_SENTENCIA) {
    const filasJson = todas.slice(k, k + FILAS_POR_SENTENCIA).map((n) => [n.codigo, n.fecha, n.edicion, n.seccion, n.poder, n.organo, n.titulo, n.tipo, n.estado, n.pagina, n.orden, plano(n.titulo)]);
    sentencias.push(db.prepare("INSERT OR IGNORE INTO dof_notas (codigo, fecha, edicion, seccion, poder, organo, titulo, tipo, estado, pagina, orden, titulo_plano, visto_en) SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]'), json_extract(value, '$[3]'), json_extract(value, '$[4]'), json_extract(value, '$[5]'), json_extract(value, '$[6]'), json_extract(value, '$[7]'), json_extract(value, '$[8]'), json_extract(value, '$[9]'), json_extract(value, '$[10]'), json_extract(value, '$[11]'), ? FROM json_each(?)").bind(visto, JSON.stringify(filasJson)));
  }
  for (const i of indices) sentencias.push(db.prepare("INSERT INTO dof_dias (fecha, primera_lectura, ultima_lectura, notas) VALUES (?, ?, ?, ?) ON CONFLICT (fecha) DO UPDATE SET ultima_lectura = excluded.ultima_lectura, notas = excluded.notas").bind(i.fecha, visto, visto, i.notas.length));
  if (sentencias.length) await db.batch(sentencias);
  return (await fila<{ n: number }>(db, "SELECT COUNT(*) AS n FROM dof_notas WHERE visto_en = ?", [visto]))?.n ?? 0;
}

/** Completa el título en plano de las notas guardadas antes de esa columna, unas cuantas por vez (las encuentra por un índice
 *  parcial: cuando ya no falta ninguna, preguntar no lee la tabla). Devuelve cuántas completó; nunca lanza. */
export async function completarTitulosPlanos(db: D1Database, limite = 2_000): Promise<number> {
  try {
    const faltan = (await db.prepare("SELECT codigo, titulo FROM dof_notas WHERE titulo_plano IS NULL LIMIT ?").bind(limite).all<{ codigo: number; titulo: string }>()).results ?? [];
    const sentencias: D1PreparedStatement[] = [];
    for (let k = 0; k < faltan.length; k += FILAS_POR_SENTENCIA) {
      const pares = JSON.stringify(faltan.slice(k, k + FILAS_POR_SENTENCIA).map((n) => [n.codigo, plano(n.titulo)]));
      sentencias.push(db.prepare("UPDATE dof_notas SET titulo_plano = (SELECT json_extract(value, '$[1]') FROM json_each(?) WHERE json_extract(value, '$[0]') = dof_notas.codigo) WHERE codigo IN (SELECT json_extract(value, '$[0]') FROM json_each(?))").bind(pares, pares));
    }
    if (sentencias.length) await db.batch(sentencias);
    return faltan.length;
  } catch { return 0; } // sin la columna todavía
}

/** Las ediciones de un índice que el DOF publicó en PDF y el observatorio todavía no guarda, sin las que ya quedaron como
 *  faltantes: esas no se vuelven a intentar solas. */
export async function ejemplaresPendientes(db: D1Database, i: Indice): Promise<Edicion[]> {
  if (!i.ejemplares.length) return [];
  const ya = new Set((await db.prepare("SELECT edicion FROM dof_ejemplares WHERE fecha = ? UNION SELECT edicion FROM dof_faltantes WHERE fecha = ?").bind(i.fecha, i.fecha).all<{ edicion: string }>()).results.map((r) => r.edicion));
  return i.ejemplares.filter((ed) => !ya.has(ed));
}

/** La dirección exacta del ejemplar completo, como la da el propio DOF: su página `nota_to_pdf.php` (la que usa el botón «Ver
 *  ejemplar completo en PDF» del índice) responde con la dirección de `abrirPDF.php`. No se arma a mano porque cambia: los
 *  ejemplares viejos pasan a otra carpeta (`repo=repositorio/`; el del 2 de enero de 2025 ya estaba ahí y el del 15 de
 *  diciembre de 2025 todavía no, vistos el 15 de diciembre de 2026). `null` si el DOF no da dirección para esa edición. */
export async function resolverEjemplar(ctx: Contexto, fecha: string, ed: Edicion): Promise<string | null> {
  const { a, m, d } = partes(fecha);
  const r = await ctx.fetch(`${DOF_BASE}nota_to_pdf.php?fecha=${d}/${m}/${a}&edicion=${ed}`, { signal: ctx.signal, headers: CABECERAS, ...SIN_COPIA });
  if (!r.ok) throw new Error(`el DOF respondió ${r.status} al pedir la dirección de ${archivoEjemplar(fecha, ed)}`);
  const x = /abrirPDF\.php\?archivo=([\w.-]+\.pdf)&anio=(\d{4})&repo=([\w./-]*)/.exec(await r.text());
  if (!x || x[1] !== archivoEjemplar(fecha, ed)) return null;
  return `${DOF_BASE}abrirPDF.php?archivo=${x[1]}&anio=${x[2]}&repo=${x[3]}`;
}

export type Capturado = { fecha: string; edicion: Edicion; bytes: number; firma: Firma | null; latencia_s: number | null };

/** Baja un ejemplar completo del DOF y lo guarda sin cambios, por partes: cada parte va a R2 mientras se calculan su huella,
 *  sus páginas y la comprobación de su firma, sin tener nunca el archivo entero en memoria. Lanza si lo que llega no es un PDF
 *  o llega incompleto; en ese caso no queda nada guardado. */
export async function capturarEjemplar(env: Env, ctx: Contexto, fecha: string, ed: Edicion, mirando: boolean): Promise<Capturado> {
  const url = await resolverEjemplar(ctx, fecha, ed);
  if (!url) throw new Error(`el DOF no da dirección para el ejemplar ${archivoEjemplar(fecha, ed)}`);
  const r = await ctx.fetch(url, { signal: ctx.signal, headers: CABECERAS, ...SIN_COPIA });
  if (!r.ok || !r.body) throw new Error(`el DOF respondió ${r.status} al bajar ${archivoEjemplar(fecha, ed)}`);
  const total = Number(r.headers.get("content-length"));
  if (!Number.isInteger(total) || total < 1_024 || total > MAXIMO_BYTES) { await r.body.cancel(); throw new Error(`el DOF no entregó un PDF para ${archivoEjemplar(fecha, ed)} (longitud ${r.headers.get("content-length") ?? "sin declarar"})`); }
  const clave = claveR2(fecha, ed), analizador = new AnalizadorPdf();
  // R2 recibe un flujo de longitud conocida (FixedLengthStream, de Workers). Fuera de Workers (las pruebas) basta un flujo
  // de paso: el almacén de prueba lo lee entero.
  const Fija = (globalThis as unknown as { FixedLengthStream?: new (n: number) => TransformStream<Uint8Array, Uint8Array> }).FixedLengthStream;
  const tubo = Fija ? new Fija(total) : new TransformStream<Uint8Array, Uint8Array>();
  const escritor = tubo.writable.getWriter(), lector = r.body.getReader();
  const guardado = env.DATOS.put(clave, tubo.readable, { httpMetadata: { contentType: "application/pdf" }, customMetadata: { origen: url, fecha, edicion: ed } });
  try {
    for (;;) {
      const { done, value } = await lector.read();
      if (done) break;
      analizador.agregar(value);
      await escritor.write(value);
    }
    if (analizador.bytes !== total) throw new Error(`llegaron ${analizador.bytes} de ${total} bytes`);
    await escritor.close();
    await guardado;
  } catch (e) {
    await escritor.abort(e).catch(() => {}); await guardado.catch(() => {}); await lector.cancel().catch(() => {});
    await env.DATOS.delete(clave).catch(() => {});
    throw new Error(`${archivoEjemplar(fecha, ed)}: ${String(e instanceof Error ? e.message : e).slice(0, 140)}`);
  }
  const { bytes, sha256, paginas, firma } = await analizador.terminar();
  const capturado = Date.now(), capturadoEn = new Date(capturado).toISOString();
  const firmadoMs = firma?.firmado_en ? Date.parse(firma.firmado_en) : NaN;
  const latencia = mirando && Number.isFinite(firmadoMs) ? Math.max(0, Math.round((capturado - firmadoMs) / 1000)) : null;
  await env.DB_PLATAFORMA.prepare("INSERT OR REPLACE INTO dof_ejemplares (fecha, edicion, archivo, clave_r2, bytes, sha256, paginas, firmado_en, firma_lugar, firma_motivo, firma_cubre_todo, firma_algoritmo, firma_verificada, capturado_en, latencia_s, origen) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(fecha, ed, archivoEjemplar(fecha, ed), clave, bytes, sha256, paginas, firma?.firmado_en ?? null, firma?.lugar ?? null, firma?.motivo ?? null, firma ? (firma.cubre_todo ? 1 : 0) : null, firma?.algoritmo ?? null, firma?.verificada === null || !firma ? null : firma.verificada ? 1 : 0, capturadoEn, latencia, url).run();
  return { fecha, edicion: ed, bytes, firma, latencia_s: latencia };
}

/** Cómo se cuenta un ejemplar guardado en el detalle de una lectura. */
export const describirCaptura = (c: Capturado) => `ejemplar ${c.fecha} ${c.edicion} guardado (${(c.bytes / 1e6).toFixed(1)} MB${c.firma?.firmado_en ? `, firmado ${c.firma.firmado_en.slice(11, 19)} UTC` : ", sin firma legible"}${c.firma?.verificada === false ? ", LA FIRMA NO CORRESPONDE AL ARCHIVO" : c.firma?.verificada ? ", firma verificada" : ""}${c.latencia_s !== null ? `, latencia ${enMinutos(c.latencia_s)}` : ""})`;

/** Una lectura: el índice del día (y el de ayer durante la primera hora del día) y las notas que no se tenían. Los ejemplares
 *  completos que el DOF ya publicó y el observatorio no guarda se anotan como pendientes: los baja el custodio
 *  (src/dof/custodio.ts) fuera de la lectura, porque el DOF entrega a unos 0.5 MB/s y un ejemplar de 30 MB no cabe en el
 *  minuto de una lectura. La lectura reporta como eventos los ejemplares que entraron en custodia desde la lectura anterior,
 *  con su latencia entre la firma y la custodia. */
export async function leerDof(env: Env, instante: Date, ctx: Contexto): Promise<Lectura> {
  const db = env.DB_PLATAFORMA, visto = instante.toISOString(), ahora = instante.getTime();
  const hoy = fechaMx(ahora), horaMx = new Date(ahora - MX_MS).getUTCHours();
  // Durante la primera hora del día también se mira el de ayer: una vespertina o una extraordinaria publicada cerca de la
  // medianoche no se pierde.
  const fechas = horaMx < 1 ? [fechaMx(ahora - 86_400_000), hoy] : [hoy];
  const ultima = await ultimaVerificacion(env, LA_FICHA.dato);
  // Mirando: la lectura anterior fue hace poco. Un ejemplar que se anuncia así se vio llegar, y su latencia se puede medir.
  const mirando = ultima !== null && ahora - Date.parse(ultima) <= MIRANDO_MS;
  const indices: Indice[] = [];
  for (const f of fechas) indices.push(await pedirIndice(ctx, f));

  const todas = indices.flatMap((i) => i.notas);
  const nuevas = await guardarIndices(db, indices, visto);
  const anunciados: string[] = [];
  for (const i of indices) for (const ed of await ejemplaresPendientes(db, i)) {
    const r = await db.prepare("INSERT OR IGNORE INTO dof_pendientes (fecha, edicion, anunciado_en, mirando) VALUES (?, ?, ?, ?)").bind(i.fecha, ed, visto, mirando ? 1 : 0).run();
    if (r.meta?.changes) anunciados.push(`${i.fecha} ${ed}`);
  }
  // Lo que el custodio guardó desde la lectura anterior: los eventos de esta lectura. Solo de ayer y de hoy, los días que lee
  // la lectura: lo que baja el relleno del histórico es historia y no cuenta como observación de este dato.
  const entraron = ultima ? await db.prepare("SELECT fecha, edicion, bytes, firmado_en, firma_verificada, latencia_s FROM dof_ejemplares WHERE capturado_en > ? AND capturado_en <= ? AND fecha >= ? ORDER BY capturado_en").bind(ultima, visto, fechaMx(ahora - 86_400_000)).all<{ fecha: string; edicion: string; bytes: number; firmado_en: string | null; firma_verificada: number | null; latencia_s: number | null }>() : { results: [] };
  const medidos = entraron.results.filter((e) => e.latencia_s !== null);
  const peor = medidos.length ? Math.max(...medidos.map((e) => e.latencia_s!)) : null;
  const detalle = [
    `${indices.map((i) => `${i.fecha}: ${i.notas.length} notas${i.ejemplares.length ? ` (${i.ejemplares.join(", ")})` : ""}`).join("; ")}, ${nuevas} nuevas`,
    ...(anunciados.length ? [`ejemplares por bajar: ${anunciados.join(", ")}${mirando ? "" : " (sin latencia: el observatorio no estaba mirando)"}`] : []),
    ...entraron.results.map((e) => `entró ${e.fecha} ${e.edicion} (${(e.bytes / 1e6).toFixed(1)} MB${e.firma_verificada ? ", firma verificada" : ""}${e.latencia_s !== null ? `, latencia ${enMinutos(e.latencia_s)}` : ""})`),
  ].join("; ");
  return {
    items: todas.length, nuevos: nuevas + entraron.results.length,
    ...(medidos.length && peor !== null ? { evento: { n: medidos.length, latencia_max_ms: peor * 1000 } } : {}),
    detalle,
  };
}

const LA_FICHA = {
  dato: "dof-diario",
  nombre: "Diario Oficial de la Federación: índice del día y ejemplar completo firmado",
  fuente: "Diario Oficial de la Federación, Secretaría de Gobernación: servicio SIDOF (índice) y ejemplar completo en PDF con firma electrónica",
  fuente_url: "https://dof.gob.mx/",
  escalon: 2 as const,
  escalon_motivo: "El DOF es el órgano del Gobierno federal que publica las leyes, decretos, reglamentos, acuerdos y demás actos oficiales: es la publicación oficial misma, y el ejemplar lleva su firma electrónica. No hay escalón más alto para un texto oficial: el observatorio no lo produce ni lo puede derivar.",
  licencia: "Textos oficiales. La Ley Federal del Derecho de Autor (art. 14, fr. VIII) deja fuera de la protección del derecho de autor los textos legislativos, reglamentarios, administrativos y judiciales, y pide que quien los publique se apegue al texto oficial. El sitio del DOF pide a los robots no recorrer las páginas de cada nota: el observatorio no las lee.",
  licencia_url: "https://www.diputados.gob.mx/LeyesBiblio/pdf/LFDA.pdf",
  atribucion: ATRIBUCION,
  fuente_tipo: "evento" as const,
  reloj_fuente_ms: null,
  // El DOF no declara a qué hora publica cada edición. La matutina del 14 de diciembre de 2026 se firmó a las 00:02:28 de la
  // Ciudad de México y la vespertina del 11 a las 17:48:17. Se declaran 15 minutos entre la firma y la entrega mientras no haya
  // medición; con eventos en la ventana, el pulso usa la latencia medida y corrige al alza.
  latencia_fuente_ms: 15 * 60_000,
  // Cada 5 minutos: 288 pedidos de unos 30 KB al día al servicio SIDOF. Los ejemplares los baja el custodio, aparte.
  cadencia_ms: 300_000,
  cupo_diario: null,
  declara_minuto: 41,
  ruta_comprobacion: "/api/v1/fuentes/dof-diario/comprobacion",
  ruta_toma: "/api/v1/dof/hoy",
};

export const DOF_DIARIO: Fuente = { ficha: LA_FICHA, lector: leerDof };

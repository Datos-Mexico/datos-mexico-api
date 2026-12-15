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
const EJEMPLARES_POR_LECTURA = 2;     // a lo más se bajan dos ejemplares por lectura: cada uno pesa de 2 a 20 MB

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
export type Indice = { fecha: string; notas: Nota[]; ejemplares: Edicion[]; encabezados: number };

const texto = (v: unknown): string | null => (typeof v === "string" && v.trim() && v.trim() !== "null" ? v.trim().replace(/\s+/g, " ") : null);
const numero = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : null);

/** Lee la respuesta del servicio SIDOF para un día. Lanza si no es la esperada: un índice que no se entiende no es un refresco. */
export function interpretarIndice(json: unknown, fecha: string): Indice {
  const d = json as Record<string, unknown> | null;
  if (!d || typeof d !== "object" || d.messageCode !== 200) throw new Error(`SIDOF: la respuesta para ${fecha} no trae messageCode 200`);
  const notas: Nota[] = [];
  let encabezados = 0, entradas = 0;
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
      const f = texto(n.fecha);
      if (f && f !== `${fecha.slice(8, 10)}-${fecha.slice(5, 7)}-${fecha.slice(0, 4)}`) throw new Error(`SIDOF: la nota ${codigo} dice ser del ${f} y se pidió el ${fecha}`);
      const pagina = numero(n.pagina);
      notas.push({ codigo, fecha, edicion, seccion: texto(n.codSeccion), poder: texto(n.nombreCodOrgaUno), organo: texto(n.codOrgaDos), titulo, tipo: texto(n.tipoNota), estado: numero(n.estado), pagina: pagina !== null && pagina > 0 ? Math.trunc(pagina) : null, orden: numero(n.orden) });
    }
  }
  // `imagenesDiario` dice qué ediciones tienen ejemplar completo en PDF: [{"MAT": true}, {"VES": true}].
  const imagenes = Array.isArray(d.imagenesDiario) ? (d.imagenesDiario as Record<string, unknown>[]) : [];
  const ejemplares = EDICIONES.map((e) => e.edicion).filter((ed) => imagenes.some((x) => x && x[ed] === true));
  // Si ninguna entrada trae título, la respuesta cambió de forma: no se da por buena.
  if (entradas > 0 && notas.length === 0) throw new Error(`SIDOF: ninguna de las ${entradas} entradas del índice de ${fecha} trae título`);
  return { fecha, notas, ejemplares, encabezados };
}

/** Los bytes como texto, uno a uno (ISO-8859-1). No se usa `TextDecoder("latin1")`: el estándar lo trata como windows-1252 y
 *  cambia los bytes 0x80 a 0x9F. */
export function latin1(b: Uint8Array): string {
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000) as unknown as number[]);
  return s;
}

export type Firma = { firmado_en: string | null; lugar: string | null; motivo: string | null; cubre_todo: boolean; algoritmo: string | null; verificada: boolean | null };

/** Lo que se comprueba de la firma electrónica de un PDF: cuándo se firmó, dónde y por qué (lo que declara la firma), si cubre
 *  todo el archivo salvo ella misma, y si la firma es válida para este archivo con la llave pública del certificado que trae.
 *  No se valida la cadena del certificado hasta su autoridad: eso lo hace cualquier lector de PDF. `null` en lo que no se pudo
 *  leer; `null` como resultado si el archivo no trae firma. */
export async function leerFirma(bytes: Uint8Array, s: string = latin1(bytes)): Promise<Firma | null> {
  const i = s.lastIndexOf("/ByteRange");
  if (i < 0) return null;
  const rango = /\/ByteRange\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\]/.exec(s.slice(i, i + 120));
  if (!rango) return null;
  const [a, b, c, d] = rango.slice(1).map(Number);
  const cubreTodo = a === 0 && c + d === bytes.length && c > b;
  // El diccionario de la firma rodea al rango: su instante (/M), su lugar (/Location) y su motivo (/Reason). En los ejemplares
  // del DOF van antes del contenido de la firma; se busca también después, por si otro archivo los pone ahí.
  const ventana = s.slice(Math.max(0, i - 4_000), Math.min(s.length, Math.max(i, c) + 4_000));
  let firmadoEn: string | null = null;
  const m = [...ventana.matchAll(/\/M\s*\(D:(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})([Z+\-])?(\d{2})?'?(\d{2})?'?\)/g)].shift();
  if (m) {
    const [, an, me, di, h, mi, se, signo, oh, om] = m;
    const desfase = signo && signo !== "Z" ? (signo === "-" ? -1 : 1) * (Number(oh ?? 0) * 60 + Number(om ?? 0)) : 0;
    const t = Date.UTC(+an, +me - 1, +di, +h, +mi, +se) - desfase * 60_000;
    if (Number.isFinite(t)) firmadoEn = new Date(t).toISOString();
  }
  // La firma misma: el contenido PKCS#7 que ocupa el hueco del rango.
  let algoritmo: string | null = null, verificada: boolean | null = null;
  if (cubreTodo) {
    const hex = s.slice(b, c).replace(/[<>\s]/g, "");
    if (/^[0-9a-fA-F]+$/.test(hex) && hex.length % 2 === 0) {
      const der = new Uint8Array(hex.length / 2);
      for (let k = 0; k < der.length; k++) der[k] = parseInt(hex.slice(2 * k, 2 * k + 2), 16);
      const firmado = new Uint8Array(b + d);
      firmado.set(bytes.subarray(0, b), 0); firmado.set(bytes.subarray(c, c + d), b);
      try { ({ algoritmo, verificada } = await verificarPkcs7(der, firmado)); } catch { /* una firma que no se entiende queda sin verificar */ }
    }
  }
  return { firmado_en: firmadoEn, lugar: cadenaPdf(ventana, "Location"), motivo: cadenaPdf(ventana, "Reason"), cubre_todo: cubreTodo, algoritmo, verificada };
}

/** El valor de una cadena literal de PDF (`/Clave(texto)`), en PDFDocEncoding o en UTF-16 con marca de orden. */
function cadenaPdf(dic: string, clave: string): string | null {
  const m = new RegExp(`/${clave}\\s*\\(((?:\\\\.|[^\\\\)])*)\\)`).exec(dic);
  if (!m) return null;
  const crudo = m[1].replace(/\\([nrtbf()\\])/g, (_, x) => ({ n: "\n", r: "\r", t: "\t", b: "\b", f: "\f" } as Record<string, string>)[x] ?? x);
  if (crudo.startsWith("\u00fe\u00ff")) {
    const u = crudo.slice(2); let t = "";
    for (let k = 0; k + 1 < u.length; k += 2) t += String.fromCharCode((u.charCodeAt(k) << 8) | u.charCodeAt(k + 1));
    return t.trim() || null;
  }
  return crudo.trim() || null;
}

// Lectura mínima de DER: lo justo para recorrer una firma PKCS#7 (RFC 5652). Sin longitudes indefinidas.
type Tlv = { tag: number; inicio: number; contenido: number; fin: number };
function tlv(der: Uint8Array, i: number): Tlv {
  if (i + 2 > der.length) throw new Error("DER: se acabó el contenido");
  const tag = der[i]; let j = i + 1, largo = der[j++];
  if (largo & 0x80) {
    const n = largo & 0x7f;
    if (n === 0 || n > 4) throw new Error("DER: longitud no soportada");
    largo = 0; for (let k = 0; k < n; k++) largo = largo * 256 + der[j++];
  }
  if (j + largo > der.length) throw new Error("DER: la longitud pasa del contenido");
  return { tag, inicio: i, contenido: j, fin: j + largo };
}
function hijos(der: Uint8Array, t: Tlv): Tlv[] {
  const out: Tlv[] = [];
  for (let i = t.contenido; i < t.fin;) { const h = tlv(der, i); out.push(h); i = h.fin; }
  return out;
}
const bytesDe = (der: Uint8Array, t: Tlv) => der.subarray(t.contenido, t.fin);
const iguales = (x: Uint8Array, y: Uint8Array) => x.length === y.length && x.every((v, k) => v === y[k]);
const OID_HASH: [number[], string][] = [[[0x2b, 0x0e, 0x03, 0x02, 0x1a], "SHA-1"], [[0x60, 0x86, 0x48, 0x01, 0x65, 0x03, 0x04, 0x02, 0x01], "SHA-256"], [[0x60, 0x86, 0x48, 0x01, 0x65, 0x03, 0x04, 0x02, 0x02], "SHA-384"], [[0x60, 0x86, 0x48, 0x01, 0x65, 0x03, 0x04, 0x02, 0x03], "SHA-512"]];
const RSA = [0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01]; // 1.2.840.113549.1.1.* : rsaEncryption y sus variantes con hash
const MESSAGE_DIGEST = [0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x09, 0x04];

/** Verifica una firma PKCS#7 desprendida (adbe.pkcs7.detached) sobre `contenido`, con la llave pública del certificado del
 *  firmante que viene dentro. Solo RSA. Si la firma trae atributos firmados, se comprueba además que su huella sea la del
 *  contenido. Lanza si la estructura no se entiende. */
async function verificarPkcs7(der: Uint8Array, contenido: Uint8Array): Promise<{ algoritmo: string | null; verificada: boolean | null }> {
  const ci = hijos(der, tlv(der, 0));
  const sd = hijos(der, hijos(der, ci[1])[0]);
  const certificados = sd.find((t) => t.tag === 0xa0);
  const firmantes = sd[sd.length - 1];
  if (!certificados || firmantes.tag !== 0x31) return { algoritmo: null, verificada: null };
  const si = hijos(der, hijos(der, firmantes)[0]);
  const serie = bytesDe(der, hijos(der, si[1])[1]);
  const hashOid = bytesDe(der, hijos(der, si[2])[0]);
  const hash = OID_HASH.find(([o]) => iguales(hashOid, new Uint8Array(o)))?.[1];
  const atributos = si[3].tag === 0xa0 ? si[3] : null;
  const algFirma = bytesDe(der, hijos(der, si[atributos ? 4 : 3])[0]);
  const valor = bytesDe(der, si[atributos ? 5 : 4]);
  if (!hash || algFirma.length !== 9 || !iguales(algFirma.subarray(0, 8), new Uint8Array(RSA))) return { algoritmo: hash ?? null, verificada: null };
  // El certificado del firmante: el que tiene su número de serie; si hay uno solo, ese.
  const certs = hijos(der, certificados);
  let spki: Uint8Array | null = null;
  for (const cert of certs) {
    const tbs = hijos(der, hijos(der, cert)[0]);
    const o = tbs[0].tag === 0xa0 ? 1 : 0;
    if (certs.length === 1 || iguales(bytesDe(der, tbs[o]), serie)) { spki = der.slice(tbs[o + 5].inicio, tbs[o + 5].fin); break; }
  }
  if (!spki) return { algoritmo: `RSA con ${hash}`, verificada: null };
  let firmado = contenido;
  if (atributos) {
    // Con atributos firmados, lo firmado son los atributos (con su etiqueta de SET) y uno de ellos es la huella del contenido.
    const huella = new Uint8Array(await crypto.subtle.digest(hash, contenido));
    const md = hijos(der, atributos).map((a) => hijos(der, a)).find((a) => iguales(bytesDe(der, a[0]), new Uint8Array(MESSAGE_DIGEST)));
    if (!md || !iguales(bytesDe(der, hijos(der, md[1])[0]), huella)) return { algoritmo: `RSA con ${hash}`, verificada: false };
    firmado = der.slice(atributos.inicio, atributos.fin); firmado[0] = 0x31;
  }
  const llave = await crypto.subtle.importKey("spki", spki, { name: "RSASSA-PKCS1-v1_5", hash }, false, ["verify"]);
  return { algoritmo: `RSA con ${hash}`, verificada: await crypto.subtle.verify("RSASSA-PKCS1-v1_5", llave, valor, firmado) };
}

/** Cuántas páginas tiene un PDF según su árbol de páginas; `null` si no se puede leer sin descomprimir. */
export function contarPaginas(bytes: Uint8Array, s: string = latin1(bytes)): number | null {
  let max: number | null = null;
  for (const m of s.matchAll(/\/Type\s*\/Pages\b/g)) {
    const inicio = s.lastIndexOf("<<", m.index), fin = s.indexOf(">>", m.index);
    const dic = s.slice(inicio < 0 ? m.index : inicio, fin < 0 ? m.index + 200 : fin);
    const c = /\/Count\s+(\d+)/.exec(dic);
    if (c) max = Math.max(max ?? 0, Number(c[1]));
  }
  return max;
}

const hexDe = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
const enMinutos = (s: number) => (s >= 3600 ? `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min` : s >= 60 ? `${Math.round(s / 60)} min` : `${s} s`);

async function pedirIndice(ctx: Contexto, fecha: string): Promise<Indice> {
  const r = await ctx.fetch(urlSidof(fecha), { signal: ctx.signal, headers: CABECERAS, ...SIN_COPIA });
  if (!r.ok) throw new Error(`SIDOF respondió ${r.status} al pedir el índice del ${fecha}`);
  let json: unknown;
  try { json = await r.json(); } catch { throw new Error(`SIDOF: el índice del ${fecha} no llegó en JSON`); }
  return interpretarIndice(json, fecha);
}

type Capturado = { fecha: string; edicion: Edicion; bytes: number; firma: Firma | null; latencia_s: number | null };

/** Baja un ejemplar completo del DOF, lo guarda sin cambios y anota su huella y su firma. Lanza si lo que llega no es un PDF. */
async function capturarEjemplar(env: Env, ctx: Contexto, fecha: string, ed: Edicion, mirando: boolean): Promise<Capturado> {
  const r = await ctx.fetch(urlEjemplar(fecha, ed), { signal: ctx.signal, headers: CABECERAS, ...SIN_COPIA });
  if (!r.ok) throw new Error(`el DOF respondió ${r.status} al bajar ${archivoEjemplar(fecha, ed)}`);
  const buf = await r.arrayBuffer(), bytes = new Uint8Array(buf);
  if (bytes.length < 1_024 || latin1(bytes.subarray(0, 5)) !== "%PDF-") throw new Error(`el DOF no entregó un PDF para ${archivoEjemplar(fecha, ed)} (${bytes.length} bytes)`);
  const sha256 = hexDe(await crypto.subtle.digest("SHA-256", buf));
  const texto = latin1(bytes), firma = await leerFirma(bytes, texto), paginas = contarPaginas(bytes, texto);
  const capturado = Date.now(), capturadoEn = new Date(capturado).toISOString();
  const firmadoMs = firma?.firmado_en ? Date.parse(firma.firmado_en) : NaN;
  const latencia = mirando && Number.isFinite(firmadoMs) ? Math.max(0, Math.round((capturado - firmadoMs) / 1000)) : null;
  await env.DATOS.put(claveR2(fecha, ed), buf, { httpMetadata: { contentType: "application/pdf" }, customMetadata: { sha256, origen: urlEjemplar(fecha, ed), capturado_en: capturadoEn, ...(firma?.firmado_en ? { firmado_en: firma.firmado_en } : {}) } });
  await env.DB_PLATAFORMA.prepare("INSERT OR REPLACE INTO dof_ejemplares (fecha, edicion, archivo, clave_r2, bytes, sha256, paginas, firmado_en, firma_lugar, firma_motivo, firma_cubre_todo, firma_algoritmo, firma_verificada, capturado_en, latencia_s, origen) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(fecha, ed, archivoEjemplar(fecha, ed), claveR2(fecha, ed), bytes.length, sha256, paginas, firma?.firmado_en ?? null, firma?.lugar ?? null, firma?.motivo ?? null, firma ? (firma.cubre_todo ? 1 : 0) : null, firma?.algoritmo ?? null, firma?.verificada === null || !firma ? null : firma.verificada ? 1 : 0, capturadoEn, latencia, urlEjemplar(fecha, ed)).run();
  return { fecha, edicion: ed, bytes: bytes.length, firma, latencia_s: latencia };
}

/** Una lectura: el índice del día (y el de ayer durante la primera hora del día), las notas que no se tenían y los ejemplares
 *  completos que el DOF ya publicó y el observatorio todavía no guarda. */
export async function leerDof(env: Env, instante: Date, ctx: Contexto): Promise<Lectura> {
  const db = env.DB_PLATAFORMA, visto = instante.toISOString(), ahora = instante.getTime();
  const hoy = fechaMx(ahora), horaMx = new Date(ahora - MX_MS).getUTCHours();
  // Durante la primera hora del día también se mira el de ayer: una vespertina o una extraordinaria publicada cerca de la
  // medianoche no se pierde.
  const fechas = horaMx < 1 ? [fechaMx(ahora - 86_400_000), hoy] : [hoy];
  const ultima = await ultimaVerificacion(env, LA_FICHA.dato);
  const mirando = ultima !== null && ahora - Date.parse(ultima) <= MIRANDO_MS;
  const indices: Indice[] = [];
  for (const f of fechas) indices.push(await pedirIndice(ctx, f));

  // Las notas nuevas, de a doscientas por sentencia; las que ya estaban se ignoran y no cuestan escrituras.
  const todas = indices.flatMap((i) => i.notas), sentencias: D1PreparedStatement[] = [];
  for (let k = 0; k < todas.length; k += FILAS_POR_SENTENCIA) {
    const filasJson = todas.slice(k, k + FILAS_POR_SENTENCIA).map((n) => [n.codigo, n.fecha, n.edicion, n.seccion, n.poder, n.organo, n.titulo, n.tipo, n.estado, n.pagina, n.orden]);
    sentencias.push(db.prepare("INSERT OR IGNORE INTO dof_notas (codigo, fecha, edicion, seccion, poder, organo, titulo, tipo, estado, pagina, orden, visto_en) SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]'), json_extract(value, '$[3]'), json_extract(value, '$[4]'), json_extract(value, '$[5]'), json_extract(value, '$[6]'), json_extract(value, '$[7]'), json_extract(value, '$[8]'), json_extract(value, '$[9]'), json_extract(value, '$[10]'), ? FROM json_each(?)").bind(visto, JSON.stringify(filasJson)));
  }
  for (const i of indices) sentencias.push(db.prepare("INSERT INTO dof_dias (fecha, primera_lectura, ultima_lectura, notas) VALUES (?, ?, ?, ?) ON CONFLICT (fecha) DO UPDATE SET ultima_lectura = excluded.ultima_lectura, notas = excluded.notas").bind(i.fecha, visto, visto, i.notas.length));
  if (sentencias.length) await db.batch(sentencias);
  const nuevas = (await fila<{ n: number }>(db, "SELECT COUNT(*) AS n FROM dof_notas WHERE visto_en = ?", [visto]))?.n ?? 0;

  // Los ejemplares que el DOF ya publicó y no están en custodia.
  const pendientes: { fecha: string; ed: Edicion }[] = [];
  for (const i of indices) for (const ed of i.ejemplares) {
    const ya = await fila<{ n: number }>(db, "SELECT COUNT(*) AS n FROM dof_ejemplares WHERE fecha = ? AND edicion = ?", [i.fecha, ed]);
    if (!ya?.n) pendientes.push({ fecha: i.fecha, ed });
  }
  const capturados: Capturado[] = [], fallas: string[] = [];
  for (const p of pendientes.slice(0, EJEMPLARES_POR_LECTURA)) {
    try { capturados.push(await capturarEjemplar(env, ctx, p.fecha, p.ed, mirando)); }
    catch (e) { if (ctx.signal.aborted) throw e; fallas.push(String(e instanceof Error ? e.message : e).slice(0, 160)); }
  }
  const medidos = capturados.filter((c) => c.latencia_s !== null);
  const peor = medidos.length ? Math.max(...medidos.map((c) => c.latencia_s!)) : null;
  const detalle = [
    `${indices.map((i) => `${i.fecha}: ${i.notas.length} notas${i.ejemplares.length ? ` (${i.ejemplares.join(", ")})` : ""}`).join("; ")}, ${nuevas} nuevas`,
    ...capturados.map((c) => `ejemplar ${c.fecha} ${c.edicion} guardado (${(c.bytes / 1e6).toFixed(1)} MB${c.firma?.firmado_en ? `, firmado ${c.firma.firmado_en.slice(11, 19)} UTC` : ", sin firma legible"}${c.firma?.verificada === false ? ", LA FIRMA NO CORRESPONDE AL ARCHIVO" : c.firma?.verificada ? ", firma verificada" : ""}${c.latencia_s !== null ? `, latencia ${enMinutos(c.latencia_s)}` : ", sin latencia: el observatorio no estaba mirando"})`),
    ...(pendientes.length > EJEMPLARES_POR_LECTURA ? [`${pendientes.length - EJEMPLARES_POR_LECTURA} ejemplares quedan para la siguiente lectura`] : []),
    ...fallas.map((f) => `falla: ${f}`),
  ].join("; ");
  return {
    items: todas.length, nuevos: nuevas + capturados.length,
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
  // Cada 5 minutos: 288 pedidos de unos 30 KB al día al servicio SIDOF, y un ejemplar por edición publicada.
  cadencia_ms: 300_000,
  cupo_diario: null,
  declara_minuto: 41,
  ruta_comprobacion: "/api/v1/fuentes/dof-diario/comprobacion",
  ruta_toma: "/api/v1/dof/hoy",
  // Un ejemplar grande pesa unos 20 MB; la lectura sigue teniendo que terminar dentro de su minuto.
  plazo_ms: 50_000,
};

export const DOF_DIARIO: Fuente = { ficha: LA_FICHA, lector: leerDof };

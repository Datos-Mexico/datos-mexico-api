// Lo que el observatorio comprueba de un PDF firmado, leyéndolo por partes: su huella SHA-256, cuántas páginas tiene y su
// firma electrónica. Por partes porque un ejemplar del DOF puede pesar más que la memoria de un Worker (el matutino del 28 de
// diciembre de 2016 pesa 86.7 MB): ningún paso necesita el archivo entero en memoria.
//
// La firma. Un PDF firmado guarda la firma en un hueco del archivo y dice, con /ByteRange, qué bytes cubre: todo menos el
// hueco. La huella de esos bytes se calcula mientras pasan, con un retraso de COLA_BYTES: el diccionario de la firma y su
// contenido están al final del archivo, así que cuando aparece ya se sabe dónde empieza y termina el hueco. Luego la firma
// (PKCS#7, RFC 5652) se verifica con la llave pública del certificado que trae: la operación RSA se hace aquí, con BigInt,
// sobre la huella ya calculada, porque WebCrypto pide los datos completos. No se valida la cadena del certificado hasta su
// autoridad: eso lo hace cualquier lector de PDF.
import { createHash } from "node:crypto";

/** El diccionario de la firma y su contenido caben en los últimos 2 MB: en los ejemplares del DOF ocupan unos 18 KB al final. */
const COLA_BYTES = 2 * 1024 * 1024;
/** Lo que se conserva de una parte a la siguiente para que un diccionario de páginas partido en dos no se pierda. */
const SOLAPE = 8 * 1024;

/** Los bytes como texto, uno a uno (ISO-8859-1). No se usa `TextDecoder("latin1")`: el estándar lo trata como windows-1252 y
 *  cambia los bytes 0x80 a 0x9F. */
export function latin1(b: Uint8Array): string {
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000) as unknown as number[]);
  return s;
}
export const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
const iguales = (x: Uint8Array, y: Uint8Array) => x.length === y.length && x.every((v, k) => v === y[k]);

export type Firma = { firmado_en: string | null; lugar: string | null; motivo: string | null; cubre_todo: boolean; algoritmo: string | null; verificada: boolean | null };
export type Analisis = { bytes: number; sha256: string; paginas: number | null; firma: Firma | null };
type Algoritmo = "SHA-1" | "SHA-256";
const NODE: Record<Algoritmo, "sha1" | "sha256"> = { "SHA-1": "sha1", "SHA-256": "sha256" };

/** Recibe un PDF por partes, en orden, y al terminar dice su huella, sus páginas y su firma. Lanza en cuanto lo que llega no
 *  empieza como un PDF. */
export class AnalizadorPdf {
  private n = 0;
  private cabeza = "";
  private readonly huella = createHash("sha256");
  // La huella de lo firmado va con retraso: cada parte entra cuando ya hay COLA_BYTES detrás de ella.
  private readonly diferidas: Record<Algoritmo, ReturnType<typeof createHash>> = { "SHA-1": createHash("sha1"), "SHA-256": createHash("sha256") };
  private cola: Uint8Array[] = [];
  private enCola = 0;
  private resto = "";
  private paginas: number | null = null;

  get bytes() { return this.n; }

  agregar(parte: Uint8Array): void {
    if (parte.length === 0) return;
    if (this.cabeza.length < 5) {
      this.cabeza += latin1(parte.subarray(0, 5 - this.cabeza.length));
      if (this.cabeza.length >= 5 && this.cabeza !== "%PDF-") throw new Error(`no es un PDF: empieza con «${this.cabeza.replace(/[^\x20-\x7e]/g, "?")}»`);
    }
    this.n += parte.length;
    this.huella.update(parte);
    const texto = this.resto + latin1(parte);
    this.contarPaginas(texto);
    this.resto = texto.slice(-SOLAPE);
    this.cola.push(parte); this.enCola += parte.length;
    while (this.cola.length > 1 && this.enCola - this.cola[0].length >= COLA_BYTES) {
      const vieja = this.cola.shift()!; this.enCola -= vieja.length;
      for (const h of Object.values(this.diferidas)) h.update(vieja);
    }
  }

  /** El árbol de páginas: el /Count más grande de un diccionario /Type /Pages. Sin leer lo comprimido: si el árbol va dentro
   *  de un flujo de objetos, las páginas quedan sin contar. */
  private contarPaginas(s: string): void {
    for (const m of s.matchAll(/\/Type\s*\/Pages\b/g)) {
      const inicio = s.lastIndexOf("<<", m.index), fin = s.indexOf(">>", m.index);
      if (inicio < 0 || fin < 0) continue;
      const c = /\/Count\s+(\d+)/.exec(s.slice(inicio, fin));
      if (c) this.paginas = Math.max(this.paginas ?? 0, Number(c[1]));
    }
  }

  async terminar(): Promise<Analisis> {
    if (this.cabeza !== "%PDF-") throw new Error("no es un PDF: llegó vacío o casi vacío");
    const cola = new Uint8Array(this.enCola);
    let k = 0; for (const p of this.cola) { cola.set(p, k); k += p.length; }
    return { bytes: this.n, sha256: hex(this.huella.digest()), paginas: this.paginas, firma: await this.firma(cola, this.n - cola.length) };
  }

  private async firma(cola: Uint8Array, inicioCola: number): Promise<Firma | null> {
    const s = latin1(cola);
    const i = s.lastIndexOf("/ByteRange");
    if (i < 0) return null;
    const rango = /\/ByteRange\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\]/.exec(s.slice(i, i + 120));
    if (!rango) return null;
    const [a, b, c, d] = rango.slice(1).map(Number);
    const cubreTodo = a === 0 && c + d === this.n && c > b;
    // El diccionario de la firma rodea al rango: su instante (/M), su lugar (/Location) y su motivo (/Reason). En los
    // ejemplares del DOF van antes del contenido de la firma; se busca también después, por si otro archivo los pone ahí.
    const ventana = s.slice(Math.max(0, i - 4_000), Math.min(s.length, Math.max(i, c - inicioCola) + 4_000));
    let firmadoEn: string | null = null;
    const m = /\/M\s*\(D:(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})([Z+\-])?(\d{2})?'?(\d{2})?'?\)/.exec(ventana);
    if (m) {
      const [, an, me, di, h, mi, se, signo, oh, om] = m;
      const desfase = signo && signo !== "Z" ? (signo === "-" ? -1 : 1) * (Number(oh ?? 0) * 60 + Number(om ?? 0)) : 0;
      const t = Date.UTC(+an, +me - 1, +di, +h, +mi, +se) - desfase * 60_000;
      if (Number.isFinite(t)) firmadoEn = new Date(t).toISOString();
    }
    const base = { firmado_en: firmadoEn, lugar: cadenaPdf(ventana, "Location"), motivo: cadenaPdf(ventana, "Reason"), cubre_todo: cubreTodo };
    // Para verificar, el hueco tiene que caer en la cola: lo de antes ya entró a las huellas diferidas.
    if (!cubreTodo || b < inicioCola) return { ...base, algoritmo: null, verificada: null };
    const contenido = s.slice(b - inicioCola, c - inicioCola).replace(/[<>\s]/g, "");
    if (!/^[0-9a-fA-F]+$/.test(contenido) || contenido.length % 2) return { ...base, algoritmo: null, verificada: null };
    const der = new Uint8Array(contenido.length / 2);
    for (let j = 0; j < der.length; j++) der[j] = parseInt(contenido.slice(2 * j, 2 * j + 2), 16);
    for (const h of Object.values(this.diferidas)) { h.update(cola.subarray(0, b - inicioCola)); h.update(cola.subarray(c - inicioCola)); }
    try {
      const p = leerPkcs7(der);
      if (!p) return { ...base, algoritmo: null, verificada: null };
      const nombre = `RSA con ${p.hash}`;
      if (!p.llave) return { ...base, algoritmo: nombre, verificada: null };
      const huellaContenido = new Uint8Array(this.diferidas[p.hash].digest());
      let firmado = huellaContenido;
      if (p.atributos) {
        // Con atributos firmados, lo firmado son los atributos y uno de ellos es la huella del contenido.
        if (!p.huellaEnAtributos || !iguales(p.huellaEnAtributos, huellaContenido)) return { ...base, algoritmo: nombre, verificada: false };
        firmado = new Uint8Array(createHash(NODE[p.hash]).update(p.atributos).digest());
      }
      return { ...base, algoritmo: nombre, verificada: verificarRsa(p.llave, p.valor, p.hash, firmado) };
    } catch {
      return { ...base, algoritmo: null, verificada: null }; // una firma que no se entiende queda sin verificar
    }
  }
}

/** Analiza un PDF que ya está entero en memoria (las pruebas y los archivos chicos). */
export async function analizarPdf(bytes: Uint8Array, parte = 1 << 20): Promise<Analisis> {
  const a = new AnalizadorPdf();
  for (let i = 0; i < bytes.length; i += parte) a.agregar(bytes.subarray(i, i + parte));
  return a.terminar();
}

/** El valor de una cadena literal de PDF (`/Clave(texto)`), en PDFDocEncoding o en UTF-16 con marca de orden. */
function cadenaPdf(dic: string, clave: string): string | null {
  const m = new RegExp(`/${clave}\\s*\\(((?:\\\\.|[^\\\\)])*)\\)`).exec(dic);
  if (!m) return null;
  const crudo = m[1].replace(/\\([nrtbf()\\])/g, (_, x) => ({ n: "\n", r: "\r", t: "\t", b: "\b", f: "\f" } as Record<string, string>)[x] ?? x);
  if (crudo.startsWith("þÿ")) {
    const u = crudo.slice(2); let t = "";
    for (let k = 0; k + 1 < u.length; k += 2) t += String.fromCharCode((u.charCodeAt(k) << 8) | u.charCodeAt(k + 1));
    return t.trim() || null;
  }
  return crudo.trim() || null;
}

// --- Lectura mínima de DER: lo justo para recorrer una firma PKCS#7. Sin longitudes indefinidas. -------------------------------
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
const OID_HASH: [number[], Algoritmo][] = [[[0x2b, 0x0e, 0x03, 0x02, 0x1a], "SHA-1"], [[0x60, 0x86, 0x48, 0x01, 0x65, 0x03, 0x04, 0x02, 0x01], "SHA-256"]];
const oidDe = (h: Algoritmo) => new Uint8Array(OID_HASH.find(([, n]) => n === h)![0]);
const RSA = new Uint8Array([0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01]); // 1.2.840.113549.1.1.*: rsaEncryption y sus variantes
const MESSAGE_DIGEST = new Uint8Array([0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x09, 0x04]);

type LlaveRsa = { n: bigint; e: bigint; largo: number };
type Pkcs7 = { hash: Algoritmo; llave: LlaveRsa | null; valor: Uint8Array; atributos: Uint8Array | null; huellaEnAtributos: Uint8Array | null };

/** Lo necesario de una firma PKCS#7 desprendida: el algoritmo de huella, la llave RSA del certificado del firmante, el valor de
 *  la firma y, si los hay, los atributos firmados. `null` si no es una firma RSA con SHA-1 o SHA-256. */
function leerPkcs7(der: Uint8Array): Pkcs7 | null {
  const ci = hijos(der, tlv(der, 0));
  const sd = hijos(der, hijos(der, ci[1])[0]);
  const certificados = sd.find((t) => t.tag === 0xa0);
  const firmantes = sd[sd.length - 1];
  if (firmantes.tag !== 0x31) return null;
  const si = hijos(der, hijos(der, firmantes)[0]);
  const serie = bytesDe(der, hijos(der, si[1])[1]);
  const hash = OID_HASH.find(([o]) => iguales(bytesDe(der, hijos(der, si[2])[0]), new Uint8Array(o)))?.[1];
  const conAtributos = si[3].tag === 0xa0;
  const algFirma = bytesDe(der, hijos(der, si[conAtributos ? 4 : 3])[0]);
  if (!hash || algFirma.length !== 9 || !iguales(algFirma.subarray(0, 8), RSA)) return null;
  const valor = bytesDe(der, si[conAtributos ? 5 : 4]).slice();
  let atributos: Uint8Array | null = null, huellaEnAtributos: Uint8Array | null = null;
  if (conAtributos) {
    atributos = der.slice(si[3].inicio, si[3].fin); atributos[0] = 0x31; // se firman con la etiqueta de SET, no la del contexto
    const md = hijos(der, si[3]).map((x) => hijos(der, x)).find((x) => iguales(bytesDe(der, x[0]), MESSAGE_DIGEST));
    huellaEnAtributos = md ? bytesDe(der, hijos(der, md[1])[0]).slice() : null;
  }
  // El certificado del firmante: el que tiene su número de serie; si hay uno solo, ese.
  let llave: LlaveRsa | null = null;
  const certs = certificados ? hijos(der, certificados) : [];
  for (const cert of certs) {
    const tbs = hijos(der, hijos(der, cert)[0]);
    const o = tbs[0].tag === 0xa0 ? 1 : 0;
    if (certs.length === 1 || iguales(bytesDe(der, tbs[o]), serie)) { llave = llaveDeSpki(der, tbs[o + 5]); break; }
  }
  return { hash, llave, valor, atributos, huellaEnAtributos };
}

/** La llave pública RSA (módulo y exponente) de un SubjectPublicKeyInfo. */
function llaveDeSpki(der: Uint8Array, spki: Tlv): LlaveRsa | null {
  const [alg, bits] = hijos(der, spki);
  if (!iguales(bytesDe(der, hijos(der, alg)[0]), new Uint8Array([...RSA, 0x01])) || bits.tag !== 0x03) return null;
  const clave = tlv(der, bits.contenido + 1); // el primer byte de la cadena de bits dice cuántos bits sobran: 0
  const [n, e] = hijos(der, clave);
  const nb = bytesDe(der, n), eb = bytesDe(der, e);
  const sinCeros = nb[0] === 0 ? nb.subarray(1) : nb;
  return { n: aEntero(nb), e: aEntero(eb), largo: sinCeros.length };
}
const aEntero = (u: Uint8Array) => u.reduce((acc, x) => (acc << 8n) | BigInt(x), 0n);
function potencia(b: bigint, e: bigint, m: bigint): bigint {
  let r = 1n; b %= m;
  while (e > 0n) { if (e & 1n) r = (r * b) % m; e >>= 1n; b = (b * b) % m; }
  return r;
}

/** RSASSA-PKCS1-v1_5 (RFC 8017 §8.2.2) sobre una huella ya calculada: s^e mod n debe ser 00 01 FF…FF 00 y la huella con su
 *  algoritmo. */
function verificarRsa(llave: LlaveRsa, firma: Uint8Array, hash: Algoritmo, huella: Uint8Array): boolean {
  if (firma.length !== llave.largo) return false;
  const s = aEntero(firma);
  if (s >= llave.n) return false;
  let m = potencia(s, llave.e, llave.n);
  const em = new Uint8Array(llave.largo);
  for (let i = em.length - 1; i >= 0; i--) { em[i] = Number(m & 0xffn); m >>= 8n; }
  if (em[0] !== 0 || em[1] !== 1) return false;
  let i = 2; while (i < em.length && em[i] === 0xff) i++;
  if (i - 2 < 8 || em[i] !== 0) return false;
  const info = em.subarray(i + 1);
  try {
    const t = tlv(info, 0);
    if (t.fin !== info.length) return false;
    const [alg, valor] = hijos(info, t);
    return iguales(bytesDe(info, hijos(info, alg)[0]), oidDe(hash)) && valor.tag === 0x04 && iguales(bytesDe(info, valor), huella);
  } catch { return false; }
}

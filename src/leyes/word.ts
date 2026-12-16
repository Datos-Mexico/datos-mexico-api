// El texto de un documento de Word 97-2003 (.doc), como los que publica la Cámara de Diputados junto al PDF de cada ley. Solo
// el texto principal, en párrafos: sin encabezados ni pies de página (están en otra parte del archivo), sin números de
// página, sin los códigos de los campos (se queda su resultado) y sin imágenes.
//
// Un .doc es un archivo compuesto (Compound File Binary, [MS-CFB]): un pequeño sistema de archivos con sus sectores, su tabla
// de asignación y su directorio. Adentro, el flujo «WordDocument» empieza con la FIB ([MS-DOC] §2.5), que dice cuántos
// caracteres tiene el texto principal (ccpText) y dónde está, en el flujo de tabla («0Table» o «1Table»), la tabla de piezas
// (CLX): la lista de tramos de texto, cada uno en 8 bits (Windows-1252) o en 16 bits (UTF-16).
//
// Lo que no se entiende no se adivina: un archivo cifrado, sin firma de Word o con una tabla de piezas que no cuadra lanza.

const FIN_DE_CADENA = 0xfffffffe;
const LIBRE = 0xffffffff;

/** Lee los flujos de un archivo compuesto. */
export class Compuesto {
  private readonly v: DataView;
  private readonly sector: number;
  private readonly fat: Uint32Array;
  readonly entradas: { nombre: string; tipo: number; inicio: number; tam: number; izq: number; der: number; hijo: number }[] = [];
  private readonly miniFat: Uint32Array;
  private readonly miniFlujo: Uint8Array;
  private readonly corte: number;

  constructor(private readonly b: Uint8Array) {
    if (b.length < 512 || b[0] !== 0xd0 || b[1] !== 0xcf || b[2] !== 0x11 || b[3] !== 0xe0) throw new Error("no es un documento de Word 97-2003 (no es un archivo compuesto)");
    this.v = new DataView(b.buffer, b.byteOffset, b.byteLength);
    this.sector = 1 << this.v.getUint16(0x1e, true);
    this.corte = this.v.getUint32(0x38, true);
    // La tabla de asignación: sus sectores los lista el DIFAT (109 en la cabecera y el resto en cadena).
    const sectoresFat: number[] = [];
    for (let i = 0; i < 109; i++) { const s = this.v.getUint32(0x4c + i * 4, true); if (s !== LIBRE && s !== FIN_DE_CADENA) sectoresFat.push(s); }
    let difat = this.v.getUint32(0x44, true), vueltas = 0;
    const porSector = this.sector / 4;
    while (difat !== FIN_DE_CADENA && difat !== LIBRE && vueltas++ < 10_000) {
      const base = this.desplazamiento(difat);
      for (let i = 0; i < porSector - 1; i++) { const s = this.v.getUint32(base + i * 4, true); if (s !== LIBRE && s !== FIN_DE_CADENA) sectoresFat.push(s); }
      difat = this.v.getUint32(base + (porSector - 1) * 4, true);
    }
    this.fat = new Uint32Array(sectoresFat.length * porSector);
    sectoresFat.forEach((s, k) => { const base = this.desplazamiento(s); for (let i = 0; i < porSector; i++) this.fat[k * porSector + i] = this.v.getUint32(base + i * 4, true); });
    // El directorio: entradas de 128 bytes.
    const dir = this.cadena(this.v.getUint32(0x30, true));
    const dv = new DataView(dir.buffer, dir.byteOffset, dir.byteLength);
    for (let o = 0; o + 128 <= dir.length; o += 128) {
      const largo = dv.getUint16(o + 0x40, true);
      let nombre = "";
      for (let i = 0; i + 2 < largo && i < 64; i += 2) nombre += String.fromCharCode(dv.getUint16(o + i, true));
      this.entradas.push({ nombre, tipo: dir[o + 0x42], inicio: dv.getUint32(o + 0x74, true), tam: dv.getUint32(o + 0x78, true), izq: dv.getUint32(o + 0x44, true), der: dv.getUint32(o + 0x48, true), hijo: dv.getUint32(o + 0x4c, true) });
    }
    const raiz = this.entradas.find((e) => e.tipo === 5);
    this.miniFlujo = raiz && raiz.inicio !== FIN_DE_CADENA ? this.cadena(raiz.inicio) : new Uint8Array(0);
    const mf = this.v.getUint32(0x3c, true);
    const miniFat = mf === FIN_DE_CADENA ? new Uint8Array(0) : this.cadena(mf);
    this.miniFat = new Uint32Array(miniFat.buffer.slice(miniFat.byteOffset, miniFat.byteOffset + (miniFat.byteLength & ~3)));
  }

  private desplazamiento(s: number) { const o = (s + 1) * this.sector; if (o + this.sector > this.b.length) throw new Error("el archivo compuesto está incompleto"); return o; }

  private cadena(inicio: number, tam?: number): Uint8Array {
    const partes: number[] = [];
    for (let s = inicio, vueltas = 0; s !== FIN_DE_CADENA && s !== LIBRE; s = this.fat[s], vueltas++) {
      if (s >= this.fat.length || vueltas > this.fat.length) throw new Error("la tabla de asignación del archivo no cuadra");
      partes.push(s);
    }
    const out = new Uint8Array(partes.length * this.sector);
    partes.forEach((s, i) => out.set(this.b.subarray(this.desplazamiento(s), this.desplazamiento(s) + this.sector), i * this.sector));
    return tam === undefined ? out : out.subarray(0, tam);
  }

  private miniCadena(inicio: number, tam: number): Uint8Array {
    const out = new Uint8Array(tam);
    let o = 0;
    for (let s = inicio, vueltas = 0; s !== FIN_DE_CADENA && o < tam; s = this.miniFat[s], vueltas++) {
      if (s >= this.miniFat.length || vueltas > this.miniFat.length) throw new Error("la tabla de asignación pequeña no cuadra");
      const parte = this.miniFlujo.subarray(s * 64, s * 64 + 64);
      out.set(parte.subarray(0, Math.min(64, tam - o)), o); o += 64;
    }
    return out;
  }

  /** Las entradas que cuelgan directo de la raíz (el directorio es un árbol): un documento incrustado trae flujos con los
   *  mismos nombres («WordDocument», «1Table») dentro de su propio almacén, y esos no son los del documento. */
  private deLaRaiz() {
    const raiz = this.entradas.find((e) => e.tipo === 5);
    const out: typeof this.entradas = [], vistos = new Set<number>();
    const recorrer = (i: number) => {
      if (i === LIBRE || i >= this.entradas.length || vistos.has(i)) return;
      vistos.add(i);
      const e = this.entradas[i];
      recorrer(e.izq); out.push(e); recorrer(e.der);
    };
    if (raiz) recorrer(raiz.hijo);
    return out;
  }

  flujo(nombre: string): Uint8Array | null {
    const e = this.deLaRaiz().find((x) => x.tipo === 2 && x.nombre === nombre);
    if (!e) return null;
    return e.tam < this.corte ? this.miniCadena(e.inicio, e.tam) : this.cadena(e.inicio, e.tam);
  }
}

// Windows-1252 a mano: Node no lo decodifica como el estándar (deja 0x80 a 0x9F como controles, y las comillas tipográficas
// se pierden). Del 0x80 al 0x9F, la tabla de la codificación; el resto es igual a ISO-8859-1.
const ALTOS = "\u20ac\u0081\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0160\u2039\u0152\u008d\u017d\u008f\u0090\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153\u009d\u017e\u0178";
export const cp1252 = { decode: (b: Uint8Array) => { let s = ""; for (const x of b) s += x >= 0x80 && x <= 0x9f ? ALTOS[x - 0x80] : String.fromCharCode(x); return s; } };

/** El texto principal de un .doc, con un párrafo por renglón. Lanza si el archivo no es un Word 97-2003 que se entienda. */
export function textoDeWord(bytes: Uint8Array): string {
  const c = new Compuesto(bytes);
  const doc = c.flujo("WordDocument");
  if (!doc || doc.length < 0x1aa) throw new Error("no es un documento de Word: le falta el flujo WordDocument");
  const v = new DataView(doc.buffer, doc.byteOffset, doc.byteLength);
  if (v.getUint16(0, true) !== 0xa5ec) throw new Error("no es un documento de Word: la FIB no empieza como debe");
  const banderas = v.getUint16(0x0a, true);
  if (banderas & 0x0100) throw new Error("el documento de Word está cifrado");
  const tabla = c.flujo(banderas & 0x0200 ? "1Table" : "0Table");
  if (!tabla) throw new Error("al documento de Word le falta su flujo de tabla");
  const ccpText = v.getInt32(0x4c, true);
  const fcClx = v.getUint32(0x1a2, true), lcbClx = v.getUint32(0x1a6, true);
  if (ccpText <= 0 || !lcbClx || fcClx + lcbClx > tabla.length) throw new Error("la tabla de piezas del documento de Word no cuadra");
  const t = new DataView(tabla.buffer, tabla.byteOffset, tabla.byteLength);
  // El CLX: primero, quizá, propiedades de formato (0x01, que se saltan); luego la tabla de piezas (0x02).
  let o = fcClx;
  while (o < fcClx + lcbClx && tabla[o] === 0x01) o += 3 + t.getUint16(o + 1, true);
  if (tabla[o] !== 0x02) throw new Error("el documento de Word no trae su tabla de piezas");
  const lcb = t.getUint32(o + 1, true), base = o + 5;
  const n = (lcb - 4) / 12;
  if (!Number.isInteger(n) || n < 1) throw new Error("la tabla de piezas del documento de Word no cuadra");
  let crudo = "";
  for (let i = 0; i < n && crudo.length < ccpText; i++) {
    const cp0 = t.getUint32(base + i * 4, true), cp1 = t.getUint32(base + (i + 1) * 4, true);
    const fcBruto = t.getUint32(base + (n + 1) * 4 + i * 8 + 2, true);
    const comprimido = (fcBruto & 0x40000000) !== 0;
    const cuantos = Math.min(cp1, ccpText) - cp0;
    if (cuantos <= 0) continue;
    if (comprimido) {
      const fc = (fcBruto & 0x3fffffff) / 2;
      crudo += cp1252.decode(doc.subarray(fc, fc + cuantos));
    } else {
      const fc = fcBruto & 0x3fffffff;
      const u = doc.subarray(fc, fc + cuantos * 2);
      for (let k = 0; k + 1 < u.length; k += 0x8000) crudo += String.fromCharCode(...new Uint16Array(u.buffer.slice(u.byteOffset + k, u.byteOffset + Math.min(u.length & ~1, k + 0x8000))));
    }
  }
  return limpiar(crudo.slice(0, ccpText));
}

// Los caracteres de la fuente Symbol que aparecen en las leyes (en campos SYMBOL: «símbolo 97 \\f "Symbol"»).
const SYMBOL: Record<number, string> = { 65: "Α", 66: "Β", 68: "Δ", 71: "Γ", 76: "Λ", 80: "Π", 83: "Σ", 87: "Ω", 97: "α", 98: "β", 99: "χ", 100: "δ", 101: "ε", 102: "φ", 103: "γ", 104: "η", 105: "ι", 107: "κ", 108: "λ", 109: "μ", 110: "ν", 112: "π", 113: "θ", 114: "ρ", 115: "σ", 116: "τ", 119: "ω", 120: "ξ", 121: "ψ", 122: "ζ", 163: "≤", 165: "∞", 171: "↔", 172: "←", 173: "↑", 174: "→", 175: "↓", 176: "°", 177: "±", 179: "≥", 180: "×", 181: "∝", 183: "•", 184: "÷", 185: "≠", 186: "≡", 187: "≈", 214: "√", 229: "∑", 242: "∫" };

/** Marca el renglón que termina una celda de tabla: una celda que dice «Artículo 2o.-A.» es una cita, no un artículo. */
export const FIN_DE_CELDA = "\u2063";

/** Los caracteres de control de Word, a texto: cada fin de párrafo, un renglón; de cada campo, solo su resultado. Un campo
 *  SYMBOL sin resultado deja su carácter. */
export function limpiar(crudo: string): string {
  let out = "";
  const campos: { codigo: string; enResultado: boolean; conResultado: boolean }[] = [];
  for (const ch of crudo) {
    const k = ch.charCodeAt(0);
    if (k === 0x13) { campos.push({ codigo: "", enResultado: false, conResultado: false }); continue; }
    if (k === 0x14) { if (campos.length) campos[campos.length - 1].enResultado = true; continue; }
    if (k === 0x15) {
      const c = campos.pop();
      const simbolo = c && !c.conResultado ? /^\s*(?:SYMBOL|s[íi]mbolo)\s+(\d+)/i.exec(c.codigo) : null;
      if (simbolo && !campos.some((x) => !x.enResultado)) out += SYMBOL[Number(simbolo[1])] ?? "";
      continue;
    }
    const abierto = campos.find((x) => !x.enResultado);
    if (abierto) { abierto.codigo += ch; continue; } // el código de un campo no es texto
    if (campos.length) campos[campos.length - 1].conResultado = true;
    if (k === 0x0d || k === 0x0b || k === 0x0c) out += "\n";
    else if (k === 0x07) out += `${FIN_DE_CELDA}\n`; // fin de celda: cada celda en su renglón, marcada (src/leyes/articulos.ts la quita)
    else if (k === 0x09) out += "\t";
    else if (k === 0x1e) out += "-";
    else if (k === 0xa0) out += " ";
    else if (k < 0x20 || k === 0x1f) continue; // imágenes, marcas de notas, guiones opcionales
    else out += ch;
  }
  return out.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n");
}

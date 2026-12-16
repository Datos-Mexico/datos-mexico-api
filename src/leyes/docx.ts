// El texto de un documento de Word moderno (.docx): un ZIP con el texto en word/document.xml (Office Open XML). Algunos
// congresos estatales publican sus leyes así. Se lee el ZIP a mano (directorio central, entradas guardadas o comprimidas con
// deflate, que se abre con DecompressionStream) y del XML se toma el texto de cada párrafo, en el mismo formato que el lector
// de .doc (src/leyes/word.ts): un párrafo por renglón y cada fin de celda de tabla marcado, para que el divisor de artículos
// (src/leyes/articulos.ts) los trate igual.
import { FIN_DE_CELDA } from "./word";

const u16 = (b: Uint8Array, o: number) => b[o] | (b[o + 1] << 8);
const u32 = (b: Uint8Array, o: number) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;

/** Un archivo de un ZIP, por su nombre. `null` si no está. */
export async function archivoDeZip(zip: Uint8Array, nombre: string): Promise<Uint8Array | null> {
  // El fin del directorio central está en los últimos 64 KB (más el comentario).
  let fin = -1;
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 65_557); i--) if (u32(zip, i) === 0x06054b50) { fin = i; break; }
  if (fin < 0) throw new Error("no es un ZIP: no trae el fin del directorio central");
  const entradas = u16(zip, fin + 10);
  let p = u32(zip, fin + 16);
  for (let k = 0; k < entradas; k++) {
    if (u32(zip, p) !== 0x02014b50) throw new Error("el directorio central del ZIP no cuadra");
    const metodo = u16(zip, p + 10), comprimido = u32(zip, p + 20), largoNombre = u16(zip, p + 28), extra = u16(zip, p + 30), comentario = u16(zip, p + 32), local = u32(zip, p + 42);
    const n = new TextDecoder().decode(zip.subarray(p + 46, p + 46 + largoNombre));
    if (n === nombre) {
      if (u32(zip, local) !== 0x04034b50) throw new Error("la entrada local del ZIP no cuadra");
      const inicio = local + 30 + u16(zip, local + 26) + u16(zip, local + 28);
      const datos = zip.subarray(inicio, inicio + comprimido);
      if (metodo === 0) return datos.slice();
      if (metodo !== 8) throw new Error(`el ZIP usa un método de compresión que no se lee (${metodo})`);
      const flujo = new Blob([datos]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
      return new Uint8Array(await new Response(flujo).arrayBuffer());
    }
    p += 46 + largoNombre + extra + comentario;
  }
  return null;
}

const ENTIDADES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const desescapar = (s: string) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => e[0] === "#" ? String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENTIDADES[e] ?? m);

/** El texto de word/document.xml: un párrafo por renglón; tabuladores y saltos de línea como tales; el texto borrado (control
 *  de cambios) y el código de los campos, fuera; cada celda de tabla termina en su marca. */
export function textoDeDocumentXml(xml: string): string {
  const out: string[] = [];
  let parrafo = "", enCampo = 0;
  // Se recorren las etiquetas en orden: lo que importa son <w:t>, <w:tab/>, <w:br/>, </w:p>, </w:tc> y los campos.
  const re = /<w:(t|delText|instrText)(?:\s[^>]*)?>([\s\S]*?)<\/w:\1>|<w:(tab|br|cr)\b[^>]*\/>|<\/w:(p|tc)>|<w:fldChar\b[^>]*w:fldCharType="(begin|separate|end)"[^>]*\/>/g;
  for (const m of xml.matchAll(re)) {
    if (m[1] === "t") { if (!enCampo) parrafo += desescapar(m[2]); }
    else if (m[3] === "tab") parrafo += "\t";
    else if (m[3] === "br" || m[3] === "cr") parrafo += "\n";
    else if (m[4] === "p") { out.push(parrafo); parrafo = ""; }
    else if (m[4] === "tc") { if (out.length) out[out.length - 1] += FIN_DE_CELDA; }
    else if (m[5] === "begin") enCampo++;
    else if (m[5] === "separate" || m[5] === "end") enCampo = Math.max(0, enCampo - 1);
  }
  if (parrafo) out.push(parrafo);
  return out.join("\n");
}

export async function textoDeDocx(bytes: Uint8Array): Promise<string> {
  const xml = await archivoDeZip(bytes, "word/document.xml");
  if (!xml) throw new Error("el .docx no trae word/document.xml");
  return textoDeDocumentXml(new TextDecoder().decode(xml));
}

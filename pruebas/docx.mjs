// Un .docx de mentira para las pruebas: un ZIP con word/document.xml (comprimido con deflate, como los de Word) y otro archivo.
import { deflateRawSync } from "node:zlib";

function crc32(b) { let c, crc = 0xffffffff; for (let n = 0; n < b.length; n++) { c = (crc ^ b[n]) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crc = (crc >>> 8) ^ c; } return (crc ^ 0xffffffff) >>> 0; }
export function zip(archivos) {
  const locales = [], centrales = [];
  let offset = 0;
  for (const [nombre, contenido, comprimir] of archivos) {
    const datos = Buffer.from(contenido, "utf8"), n = Buffer.from(nombre, "utf8");
    const guardado = comprimir ? deflateRawSync(datos) : datos;
    const l = Buffer.alloc(30); l.writeUInt32LE(0x04034b50, 0); l.writeUInt16LE(20, 4); l.writeUInt16LE(comprimir ? 8 : 0, 8); l.writeUInt32LE(crc32(datos), 14); l.writeUInt32LE(guardado.length, 18); l.writeUInt32LE(datos.length, 22); l.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(comprimir ? 8 : 0, 10); c.writeUInt32LE(crc32(datos), 16); c.writeUInt32LE(guardado.length, 20); c.writeUInt32LE(datos.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(offset, 42);
    locales.push(l, n, guardado); centrales.push(c, n);
    offset += 30 + n.length + guardado.length;
  }
  const dir = Buffer.concat(centrales);
  const fin = Buffer.alloc(22); fin.writeUInt32LE(0x06054b50, 0); fin.writeUInt16LE(archivos.length, 8); fin.writeUInt16LE(archivos.length, 10); fin.writeUInt32LE(dir.length, 12); fin.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locales, dir, fin]));
}
const esc = (t) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
/** `parrafos`: texto de cada párrafo; un elemento que es lista son las celdas de una fila de tabla. */
export function docxDeMentira(parrafos) {
  const cuerpo = parrafos.map((p) => Array.isArray(p)
    ? `<w:tbl><w:tr>${p.map((c) => `<w:tc><w:p><w:r><w:t>${esc(c)}</w:t></w:r></w:p></w:tc>`).join("")}</w:tr></w:tbl>`
    : `<w:p><w:pPr><w:jc w:val="both"/></w:pPr><w:r><w:t xml:space="preserve">${esc(p)}</w:t></w:r></w:p>`).join("");
  const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${cuerpo}</w:body></w:document>`;
  return zip([["[Content_Types].xml", "<Types/>", false], ["word/document.xml", xml, true]]);
}

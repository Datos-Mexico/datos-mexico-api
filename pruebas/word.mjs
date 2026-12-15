// Un documento de Word 97-2003 (.doc) de mentira para las pruebas de src/leyes/word.ts: un archivo compuesto ([MS-CFB]) con
// su flujo WordDocument (la FIB y el texto) y su flujo 1Table (la tabla de piezas), como los que publica la Cámara. El texto
// va en dos piezas: la primera en 8 bits (Windows-1252) y la segunda en 16 bits (UTF-16), las dos formas que usa Word. Y,
// como en los archivos reales, un almacén «ObjectPool» con otro «WordDocument» adentro: un documento incrustado que no es el
// texto de la ley.

const SECTOR = 512, LIBRE = 0xffffffff, FIN = 0xfffffffe, SECT_FAT = 0xfffffffd;
const CP1252 = { "€": 0x80, "‚": 0x82, "„": 0x84, "…": 0x85, "‘": 0x91, "’": 0x92, "“": 0x93, "”": 0x94, "•": 0x95, "–": 0x96, "—": 0x97 };

function bytesCp1252(t) {
  const out = new Uint8Array(t.length);
  for (let i = 0; i < t.length; i++) { const ch = t[i], k = ch.charCodeAt(0); out[i] = CP1252[ch] ?? (k < 256 ? k : 0x3f); }
  return out;
}
const relleno = (b, tam) => { const out = new Uint8Array(Math.ceil(Math.max(tam, b.length) / SECTOR) * SECTOR); out.set(b); return out; };

/** `parrafos`: el texto, un párrafo por elemento (puede llevar los caracteres de control de Word: \x13 \x14 \x15, \x07). */
export function wordDeMentira(parrafos) {
  const texto = parrafos.join("\r") + "\r";
  const corte = Math.floor(texto.length / 2);
  const parteA = texto.slice(0, corte), parteB = texto.slice(corte);
  // WordDocument: la FIB y, desde el byte 2048, la pieza en 8 bits y, después, la de 16 bits.
  const inicioA = 2048, inicioB = inicioA + parteA.length + 16;
  const doc = new Uint8Array(Math.max(4096, inicioB + parteB.length * 2 + 16));
  const dv = new DataView(doc.buffer);
  dv.setUint16(0, 0xa5ec, true);
  dv.setUint16(0x0a, 0x0200, true);              // fWhichTblStm: el flujo de tabla es 1Table
  dv.setInt32(0x4c, texto.length, true);         // ccpText
  doc.set(bytesCp1252(parteA), inicioA);
  for (let i = 0; i < parteB.length; i++) dv.setUint16(inicioB + i * 2, parteB.charCodeAt(i), true);
  // 1Table: el CLX con dos piezas (CP 0, corte, fin).
  const tabla = new Uint8Array(4096), tv = new DataView(tabla.buffer);
  const lcb = 3 * 4 + 2 * 8;
  tabla[0] = 0x02; tv.setUint32(1, lcb, true);
  tv.setUint32(5, 0, true); tv.setUint32(9, corte, true); tv.setUint32(13, texto.length, true);
  tv.setUint32(17 + 2, ((inicioA * 2) | 0x40000000) >>> 0, true); // pieza comprimida: fc × 2 con el bit 30
  tv.setUint32(25 + 2, inicioB, true);
  dv.setUint32(0x1a2, 0, true); dv.setUint32(0x1a6, 1 + 4 + lcb, true);
  // El señuelo: otro WordDocument, dentro de un almacén. Si el lector lo tomara, no encontraría la tabla.
  const senuelo = new Uint8Array(4096); new DataView(senuelo.buffer).setUint16(0, 0xa5ec, true);

  const flujos = [relleno(doc, 4096), relleno(tabla, 4096), senuelo];
  // Sectores: 0 FAT, 1–2 directorio, luego cada flujo.
  let siguiente = 3;
  const inicios = flujos.map((f) => { const s = siguiente; siguiente += f.length / SECTOR; return s; });
  const total = siguiente;
  const fat = new Uint32Array(SECTOR / 4).fill(LIBRE);
  fat[0] = SECT_FAT; fat[1] = 2; fat[2] = FIN;
  flujos.forEach((f, k) => { const n = f.length / SECTOR; for (let i = 0; i < n; i++) fat[inicios[k] + i] = i === n - 1 ? FIN : inicios[k] + i + 1; });
  if (total > SECTOR / 4) throw new Error("el documento de mentira es demasiado grande para una sola FAT");

  const dir = new Uint8Array(2 * SECTOR), dd = new DataView(dir.buffer);
  const entrada = (i, nombre, tipo, { izq = LIBRE, der = LIBRE, hijo = LIBRE, inicio = FIN, tam = 0 } = {}) => {
    const o = i * 128;
    for (let k = 0; k < nombre.length; k++) dd.setUint16(o + k * 2, nombre.charCodeAt(k), true);
    dd.setUint16(o + 0x40, (nombre.length + 1) * 2, true);
    dir[o + 0x42] = tipo; dir[o + 0x43] = 1;
    dd.setUint32(o + 0x44, izq, true); dd.setUint32(o + 0x48, der, true); dd.setUint32(o + 0x4c, hijo, true);
    dd.setUint32(o + 0x74, inicio, true); dd.setUint32(o + 0x78, tam, true);
  };
  for (let i = 0; i < 8; i++) { const o = i * 128; dd.setUint32(o + 0x44, LIBRE, true); dd.setUint32(o + 0x48, LIBRE, true); dd.setUint32(o + 0x4c, LIBRE, true); }
  entrada(0, "Root Entry", 5, { hijo: 1 });
  entrada(1, "WordDocument", 2, { der: 2, inicio: inicios[0], tam: flujos[0].length });
  entrada(2, "1Table", 2, { der: 3, inicio: inicios[1], tam: flujos[1].length });
  entrada(3, "ObjectPool", 1, { hijo: 4 });
  entrada(4, "WordDocument", 2, { inicio: inicios[2], tam: flujos[2].length });

  const cab = new Uint8Array(SECTOR), cv = new DataView(cab.buffer);
  cab.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
  cv.setUint16(0x18, 0x3e, true); cv.setUint16(0x1a, 3, true); cv.setUint16(0x1c, 0xfffe, true);
  cv.setUint16(0x1e, 9, true); cv.setUint16(0x20, 6, true);
  cv.setUint32(0x2c, 1, true); cv.setUint32(0x30, 1, true); cv.setUint32(0x38, 4096, true);
  cv.setUint32(0x3c, FIN, true); cv.setUint32(0x44, FIN, true);
  for (let i = 0; i < 109; i++) cv.setUint32(0x4c + i * 4, i === 0 ? 0 : LIBRE, true);

  const out = new Uint8Array((total + 1) * SECTOR);
  out.set(cab, 0);
  out.set(new Uint8Array(fat.buffer), SECTOR);
  out.set(dir, 2 * SECTOR);
  flujos.forEach((f, k) => out.set(f, (inicios[k] + 1) * SECTOR));
  return out;
}

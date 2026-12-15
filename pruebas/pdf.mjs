// Un PDF de mentira para las pruebas de src/rmf/textos.ts: páginas con renglones de texto en Helvetica, cada uno en la altura que
// se le pide (así se prueba que los párrafos se arman por la distancia entre renglones, como en los PDF del DOF).
const CP1252 = { "“": 0x93, "”": 0x94, "–": 0x96, "—": 0x97, "…": 0x85 };
const literal = (t) => {
  let out = "";
  for (const ch of t) { const k = CP1252[ch] ?? ch.charCodeAt(0); out += k > 126 || k < 32 ? `\\${k.toString(8).padStart(3, "0")}` : ch === "(" || ch === ")" || ch === "\\" ? `\\${ch}` : ch; }
  return `(${out})`;
};
/** `paginas`: [[{ y, texto, x? }]]. Letra de 9 puntos. */
export function pdfDeMentira(paginas) {
  const objetos = [];
  const agregar = (s) => { objetos.push(s); return objetos.length; };
  const fuente = agregar("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  const raiz = objetos.length + 1, arbol = raiz + 1;
  objetos.push(null, null);
  const kids = [];
  for (const renglones of paginas) {
    const contenido = renglones.map((r) => `BT /F1 9 Tf ${r.x ?? 72} ${r.y} Td ${literal(r.texto)} Tj ET`).join("\n");
    const flujo = agregar(`<< /Length ${Buffer.byteLength(contenido, "latin1")} >>\nstream\n${contenido}\nendstream`);
    kids.push(agregar(`<< /Type /Page /Parent ${arbol} 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${fuente} 0 R >> >> /Contents ${flujo} 0 R >>`));
  }
  objetos[raiz - 1] = `<< /Type /Catalog /Pages ${arbol} 0 R >>`;
  objetos[arbol - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] /Count ${kids.length} >>`;
  let pdf = "%PDF-1.4\n";
  const offsets = [];
  objetos.forEach((o, i) => { offsets.push(Buffer.byteLength(pdf, "latin1")); pdf += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = Buffer.byteLength(pdf, "latin1");
  pdf += `xref\n0 ${objetos.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objetos.length + 1} /Root ${raiz} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(pdf, "latin1"));
}

/** Renglones de arriba abajo: `bloques` es una lista de párrafos, cada uno una lista de renglones; entre renglones de un párrafo
 *  van 11 puntos y entre párrafos, 17. */
export function pagina(bloques, { desde = 740, encabezado = null } = {}) {
  const out = [];
  let y = desde;
  if (encabezado) { out.push({ y: 760, texto: encabezado }); }
  for (const b of bloques) { for (const t of b) { out.push({ y, texto: t }); y -= 11; } y -= 6; }
  return out;
}

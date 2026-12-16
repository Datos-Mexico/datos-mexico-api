// Un lector común para los congresos que publican sus leyes en una tabla HTML: cada fila con el nombre de la ley, sus archivos
// (Word o PDF) y, si la hay, la fecha de su última reforma. Cada estado dice qué páginas leer y, si hace falta, cómo sacar el
// nombre o qué filas dejar fuera (src/estatales/estados.ts).
import { textoVisible } from "../leyes/diputados";

const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const mes = (t: string) => { const k = t.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace("setiembre", "septiembre"); const i = MESES.findIndex((m) => m === k || (k.length >= 3 && m.startsWith(k))); return i < 0 ? 0 : i + 1; };
const iso = (a: number, m: number, d: number) => {
  if (a < 1800 || a > 2100 || m < 1 || m > 12 || d < 1) return null;
  const f = new Date(Date.UTC(a, m - 1, d));
  return f.getUTCMonth() === m - 1 && f.getUTCDate() === d ? f.toISOString().slice(0, 10) : null; // sin 31 de febrero
};

/** Todas las fechas de un texto, en AAAA-MM-DD: «2026-05-31», «31-05-2026», «31/05/2026», «04/Septiembre/2018», «6 de marzo
 *  de 2026», «08 julio 2026», «22 de Junio de 2026». */
export function fechasDe(texto: string): string[] {
  const out: (string | null)[] = [];
  for (const m of texto.matchAll(/\b(\d{4})[-/](\d{2})[-/](\d{2})\b/g)) out.push(iso(+m[1], +m[2], +m[3]));
  for (const m of texto.matchAll(/\b(\d{1,2})[/-](\d{1,2})[/-](\d{4})\b/g)) out.push(iso(+m[3], +m[2], +m[1]));
  for (const m of texto.matchAll(/\b(\d{1,2})\s*(?:\/|de\s+|\s)\s*([A-Za-zÁÉÍÓÚáéíóú]{3,10})\.?\s*(?:\/|de(?:l)?\s+|,?\s)\s*(\d{4})\b/g)) out.push(iso(+m[3], mes(m[2]), +m[1]));
  return out.filter((x): x is string => !!x);
}
/** La fecha más reciente de una fila (la última reforma va después de la publicación). */
export const fechaMasReciente = (texto: string) => fechasDe(texto).sort().at(-1) ?? null;

export type Opciones = {
  /** El nombre de la ley en la fila; por omisión, la celda más larga con letras (que no sea una fecha ni un «Descargar»). */
  nombre?: (celdas: string[], fila: string) => string | null;
  /** Filas que no entran (derogadas, encabezados). */
  descartar?: (celdas: string[], fila: string) => boolean;
  /** Enlaces que cuentan como archivo además de .pdf, .doc y .docx (por ejemplo «ley&cual=372&tipo=doc»). */
  enlace?: RegExp;
  /** La fecha de la lista no es la de la última reforma (es la de publicación): no se toma. */
  sinFecha?: boolean;
  /** Un enlace que no dice si es Word o PDF (por ejemplo «?layout=file») se toma como PDF; al bajarlo se ve qué es. */
  desconocidoComoPdf?: boolean;
};
export type Fila = { nombre: string; doc: string | null; pdf: string | null; fecha: string | null };

/** Los archivos de una fila o un bloque: el primer Word y el primer PDF (no el historial de reformas). Las ligas pueden venir en
 *  href, en «javascript:PDF('…')», en «goToUrl('…')» o dentro del visor de Office («view.aspx?src=…»). */
function archivosDe(html: string, base: string, o: Opciones): { doc: string | null; pdf: string | null } {
  const crudas = [...html.matchAll(/href\s*=\s*"([^"]+)"|href\s*=\s*'([^']+)'|goToUrl\(\s*'([^']+)'/gi)].map((m) => (m[1] ?? m[2] ?? m[3]).trim().replace(/&amp;/g, "&"))
    .map((h) => h.replace(/^javascript:PDF\('([^']+)'\);?$/i, "$1"))
    .map((h) => { const v = /view\.aspx\?src=([^&]+)/i.exec(h); return v ? decodeURIComponent(v[1]) : h; })
    .filter((h) => !/historial/i.test(h));
  const absoluta = (h: string) => { try { return new URL(h, base).toString(); } catch { return null; } };
  const esDoc = (h: string) => /\.docx?(?:[?#].*)?$|tipo=doc\b|descargarDoc|download-word/i.test(h);
  const esPdf = (h: string) => /\.pdf(?:[?#].*)?$|tipo=pdf\b|descargarPdf|\/download$/i.test(h);
  const extra = (h: string) => (o.enlace?.test(h) ?? false);
  const doc = crudas.filter(esDoc).map(absoluta).find(Boolean) ?? null;
  const pdf = crudas.filter((h) => esPdf(h) || (o.desconocidoComoPdf && extra(h) && !esDoc(h))).map(absoluta).find(Boolean) ?? null;
  return { doc, pdf };
}

const RUIDO = /^(?:descargar|pdf|\.?pdf|\.?docx?|word|ver|consultar|historial|\d+|[ivxlc]+)$/i;

export function leerTabla(html: string, base: string, o: Opciones = {}): Fila[] {
  const out: Fila[] = [];
  const sinComentarios = html.replace(/<!--[\s\S]*?-->/g, "");
  for (const trozo of sinComentarios.split(/<tr[\s>]/i).slice(1)) {
    const fila = trozo.split(/<\/tr>/i)[0];
    const celdas = [...fila.matchAll(/<t[dh][^>]*>([\s\S]*?)(?=<\/t[dh]>|<t[dh][\s>]|$)/gi)].map((m) => textoVisible(m[1])).filter((c) => c !== "");
    if (!celdas.length || o.descartar?.(celdas, fila)) continue;
    const { doc, pdf } = archivosDe(fila, base, o);
    if (!doc && !pdf) continue;
    const nombre = o.nombre ? o.nombre(celdas, fila) : celdas.filter((c) => /[a-záéíóúñ]{3}/i.test(c) && !RUIDO.test(c) && !fechasDe(c).length || c.length > 40).sort((a, b) => b.length - a.length)[0] ?? null;
    if (!nombre || nombre.length < 8) continue;
    out.push({ nombre: nombre.replace(/\s+/g, " ").trim(), doc, pdf, fecha: o.sinFecha ? null : fechaMasReciente(celdas.join(" ")) });
  }
  return out;
}

/** Para los congresos que publican cada ley como un bloque (un título y debajo sus archivos y su fecha), no como fila de tabla:
 *  `nombre` encuentra cada título (su grupo 1 es el nombre); el bloque va de ese título al siguiente. */
export function leerBloques(html: string, base: string, nombre: RegExp, o: Omit<Opciones, "nombre"> = {}): Fila[] {
  const out: Fila[] = [];
  const limpio = html.replace(/<!--[\s\S]*?-->/g, "");
  const marcas = [...limpio.matchAll(new RegExp(nombre.source, nombre.flags.includes("g") ? nombre.flags : `${nombre.flags}g`))];
  for (let k = 0; k < marcas.length; k++) {
    const m = marcas[k], fin = k + 1 < marcas.length ? marcas[k + 1].index! : limpio.length;
    const bloque = limpio.slice(m.index!, fin);
    const n = textoVisible(m[1]).replace(/\s+/g, " ").trim();
    if (!n || n.length < 8 || o.descartar?.([n], bloque)) continue;
    const { doc, pdf } = archivosDe(bloque, base, o);
    if (!doc && !pdf) continue;
    out.push({ nombre: n, doc, pdf, fecha: o.sinFecha ? null : fechaMasReciente(textoVisible(bloque)) });
  }
  return out;
}

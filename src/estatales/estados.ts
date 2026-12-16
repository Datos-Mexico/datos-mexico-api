// Las fuentes de las leyes de cada estado: la lista que publica su congreso, con el Word y el PDF de cada ley. Cada estado tiene
// su lector de lista; el resto (bajar, guardar, dividir en artículos) es común (src/estatales/custodio.ts).
import { textoVisible } from "../leyes/diputados";
import { plano } from "../lib/plano";
import { cp1252 } from "../leyes/word";
import { CONGRESOS, listarCongreso } from "./congresos";

export type FilaDeLista = { nombre: string; tipo: "constitucion" | "ley" | "codigo" | "reglamento"; ultima_reforma: string | null; url_doc: string | null; url_pdf: string | null; url_detalle: string | null };
export type Estado = { clave: string; nombre: string; congreso: string; fuente_url: string; listar: (f: typeof fetch, signal: AbortSignal) => Promise<FilaDeLista[]> };

const CABECERAS = { "user-agent": "observatorio datosmexico.org (leyes estatales vigentes; una lista cada 6 horas)" };
/** La clave de una ley: su nombre sin acentos ni signos. Si es muy largo, sus primeras 80 letras y una huella del nombre
 *  completo (dos leyes de ingresos de un mismo municipio solo se distinguen por el año, al final). */
export const claveDeLey = (nombre: string) => {
  const p = plano(nombre).replace(/ /g, "_");
  if (p.length <= 90) return p;
  let h = 0x811c9dc5;
  for (let i = 0; i < p.length; i++) { h ^= p.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return `${p.slice(0, 80)}_${h.toString(16).padStart(8, "0")}`;
};
const tipoDe = (nombre: string): FilaDeLista["tipo"] => /^constituci[oó]n/i.test(nombre) ? "constitucion" : /^c[oó]digo/i.test(nombre) ? "codigo" : /^reglamento/i.test(nombre) ? "reglamento" : "ley";

async function pagina(f: typeof fetch, url: string, signal: AbortSignal, latin1 = false, cuerpo?: string | URLSearchParams): Promise<string> {
  const r = await f(url, cuerpo === undefined ? { signal, headers: CABECERAS, cache: "no-store" } : { method: "POST", body: cuerpo, signal, headers: typeof cuerpo === "string" ? { ...CABECERAS, "content-type": "application/json" } : CABECERAS, cache: "no-store" });
  if (!r.ok) { await r.body?.cancel(); throw new Error(`${new URL(url).host} respondió ${r.status}`); }
  // Las páginas que se declaran ISO-8859-1 se leen como Windows-1252 (lo que hacen los navegadores).
  return latin1 ? cp1252.decode(new Uint8Array(await r.arrayBuffer())) : r.text();
}

const fechaDma = (t: string) => { const m = /(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(t); return m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : null; };

/** Jalisco: la Biblioteca Virtual del Congreso publica en una página todo su «Listado Completo» por secciones (Códigos,
 *  Constitución, Ingresos, Leyes, Reglamentos), cada ley con su Word, su PDF y la fecha de su última modificación
 *  (dd/mm/aaaa). Sin robots.txt. */
export function leerListaJalisco(html: string, base: string): FilaDeLista[] {
  const secciones = [...html.matchAll(/<a name="([^"]+)" id="[^"]*"><\/a><strong>/g)].map((m) => ({ en: m.index!, nombre: textoVisible(m[1]) }));
  const tipoDeSeccion = (s: string): FilaDeLista["tipo"] => /^c[oó]digos/i.test(s) ? "codigo" : /^constituci/i.test(s) ? "constitucion" : /^reglamentos/i.test(s) ? "reglamento" : "ley";
  const out: FilaDeLista[] = [];
  for (const m of html.matchAll(/<tr>\s*<td class="leyreg"[^>]*>([\s\S]*?)<\/td>([\s\S]*?)<\/tr>/g)) {
    const nombre = textoVisible(m[1]);
    if (!nombre || /^\*+$/.test(nombre)) continue;
    const resto = m[2];
    const doc = /href="([^"]+\.docx?)"/i.exec(resto)?.[1], pdf = /href="([^"]+\.pdf)"/i.exec(resto)?.[1];
    const celdas = [...resto.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((x) => textoVisible(x[1]));
    const seccion = secciones.filter((s) => s.en < m.index!).at(-1)?.nombre ?? "Leyes";
    out.push({ nombre, tipo: tipoDeSeccion(seccion), ultima_reforma: fechaDma(celdas[4] ?? "") ?? celdas.map(fechaDma).find(Boolean) ?? null, url_doc: doc ? new URL(doc, base).toString() : null, url_pdf: pdf ? new URL(pdf, base).toString() : null, url_detalle: base });
  }
  return out;
}

const JALISCO = "https://congresoweb.congresojal.gob.mx/BibliotecaVirtual/busquedasleyes/Listado'2.cfm";

/** Nuevo León: el H. Congreso publica sus leyes, códigos y reglamentos en tablas (título, última reforma, PDF y Word).
 *  robots.txt: «Allow: /». */
export function leerListaNuevoLeon(html: string, tipoPagina: "ley" | "codigo" | "reglamento"): FilaDeLista[] {
  const out: FilaDeLista[] = [];
  for (const tr of html.split(/<tr[\s>]/).slice(1)) {
    const fila = tr.split("</tr>")[0];
    const m = /<h5>\s*<a href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/.exec(fila);
    if (!m) continue;
    const nombre = textoVisible(m[2]);
    const fecha = /<span style="display: none">(\d{4}-\d{2}-\d{2})<\/span>/.exec(fila)?.[1] ?? null;
    const pdf = /href="([^"]+?\.pdf)(?:\?[^"]*)?"/i.exec(fila)?.[1] ?? null;
    const doc = /href="([^"]+?\.docx?)(?:\?[^"]*)?"/i.exec(fila)?.[1] ?? null;
    if (!nombre) continue;
    out.push({ nombre, tipo: tipoPagina === "ley" ? tipoDe(nombre) : tipoPagina, ultima_reforma: fecha, url_doc: doc, url_pdf: pdf, url_detalle: m[1] });
  }
  return out;
}

const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
/** «02 de septiembre de 2026» → 2026-09-02. */
const fechaLarga = (t: string) => { const m = /(\d{1,2})\s+de\s+([a-záéíóú]+)\s+de(?:l)?\s+(\d{4})/i.exec(t); const mes = m ? MESES.indexOf(m[2].toLowerCase().replace("setiembre", "septiembre")) + 1 : 0; return m && mes ? `${m[3]}-${String(mes).padStart(2, "0")}-${m[1].padStart(2, "0")}` : null; };

/** Ciudad de México: el Congreso publica su «Marco Legal de la CDMX» en una página, cada ley como PDF («archivo-<huella>.pdf»,
 *  que lleva a /media/documentos/) con su título y su última reforma: «LEY DE CULTURA CÍVICA DE LA CIUDAD DE MÉXICO - Última
 *  reforma publicada en la GOCDMX el 01 de marzo de 2023». La Consejería Jurídica guarda sus leyes en /images/, que su
 *  robots.txt cierra; por eso se usa el Congreso. */
export function leerListaCdmx(html: string, base: string): FilaDeLista[] {
  const out: FilaDeLista[] = [];
  for (const m of html.matchAll(/<a href="(archivo-[0-9a-f]+\.(?:pdf|docx?))"[^>]*>[\s\S]*?<strong>([\s\S]*?)<\/strong>/g)) {
    const titulo = textoVisible(m[2]);
    const [nombre, ...resto] = titulo.split(/\s+-\s+(?=(?:[ÚU]ltima reforma|Publicad[ao]|Reforma|Texto))/i);
    if (!nombre) continue;
    const url = new URL(m[1], base).toString();
    out.push({ nombre: nombre.trim(), tipo: tipoDe(nombre), ultima_reforma: fechaLarga(resto.join(" ")), url_doc: /\.docx?$/i.test(url) ? url : null, url_pdf: /\.pdf$/i.test(url) ? url : null, url_detalle: base });
  }
  return out;
}

const CDMX = "https://www.congresocdmx.gob.mx/marco-legal-cdmx-107-2.html";
const NL = "https://www.hcnl.gob.mx/trabajo_legislativo/leyes/";
export const ESTADOS: Estado[] = [
  {
    clave: "nl", nombre: "Nuevo León", congreso: "H. Congreso del Estado de Nuevo León", fuente_url: NL,
    listar: async (f, signal) => {
      const [leyes, codigos, reglamentos] = await Promise.all([pagina(f, NL, signal), pagina(f, `${NL}codigos.php`, signal), pagina(f, `${NL}reglamentos.php`, signal)]);
      return [...leerListaNuevoLeon(leyes, "ley"), ...leerListaNuevoLeon(codigos, "codigo"), ...leerListaNuevoLeon(reglamentos, "reglamento")];
    },
  },
  {
    clave: "jal", nombre: "Jalisco", congreso: "H. Congreso del Estado de Jalisco", fuente_url: JALISCO,
    listar: async (f, signal) => leerListaJalisco(await pagina(f, JALISCO, signal, true), JALISCO),
  },
  {
    clave: "cdmx", nombre: "Ciudad de México", congreso: "Congreso de la Ciudad de México", fuente_url: CDMX,
    listar: async (f, signal) => leerListaCdmx(await pagina(f, CDMX, signal), CDMX),
  },
  // Los demás congresos, con el lector común de tablas y bloques (src/estatales/congresos.ts).
  ...CONGRESOS.map((c): Estado => ({ clave: c.clave, nombre: c.nombre, congreso: c.congreso, fuente_url: c.fuente_url, listar: (f, signal) => listarCongreso(c, (url, latin1, cuerpo) => pagina(f, url, signal, latin1, cuerpo)) })),
];
export const estadoPorClave = (c: string) => ESTADOS.find((e) => e.clave === c);

// Las fuentes de las leyes de cada estado: la lista que publica su congreso, con el Word y el PDF de cada ley. Cada estado tiene
// su lector de lista; el resto (bajar, guardar, dividir en artículos) es común (src/estatales/custodio.ts).
import { textoVisible } from "../leyes/diputados";
import { plano } from "../lib/plano";

export type FilaDeLista = { nombre: string; tipo: "constitucion" | "ley" | "codigo" | "reglamento"; ultima_reforma: string | null; url_doc: string | null; url_pdf: string | null; url_detalle: string | null };
export type Estado = { clave: string; nombre: string; congreso: string; fuente_url: string; listar: (f: typeof fetch, signal: AbortSignal) => Promise<FilaDeLista[]> };

const CABECERAS = { "user-agent": "observatorio datosmexico.org (leyes estatales vigentes; una lista cada 6 horas)" };
export const claveDeLey = (nombre: string) => plano(nombre).replace(/ /g, "_").slice(0, 90);
const tipoDe = (nombre: string): FilaDeLista["tipo"] => /^constituci[oó]n/i.test(nombre) ? "constitucion" : /^c[oó]digo/i.test(nombre) ? "codigo" : /^reglamento/i.test(nombre) ? "reglamento" : "ley";

async function pagina(f: typeof fetch, url: string, signal: AbortSignal): Promise<string> {
  const r = await f(url, { signal, headers: CABECERAS, cache: "no-store" });
  if (!r.ok) { await r.body?.cancel(); throw new Error(`${new URL(url).host} respondió ${r.status}`); }
  return r.text();
}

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
    clave: "cdmx", nombre: "Ciudad de México", congreso: "Congreso de la Ciudad de México", fuente_url: CDMX,
    listar: async (f, signal) => leerListaCdmx(await pagina(f, CDMX, signal), CDMX),
  },
];
export const estadoPorClave = (c: string) => ESTADOS.find((e) => e.clave === c);

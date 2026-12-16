// Las fuentes de las leyes de cada estado, con el lector común (src/estatales/tablas.ts). Cada una: las páginas de su lista y,
// si hace falta, cómo sacar el nombre o qué filas dejar fuera. Revisadas el 16 de diciembre de 2026 (robots.txt de cada sitio
// incluido). No están: San Luis Potosí (protección contra robots), Colima (su sitio no responde), Coahuila (su lista se arma con
// formularios que su servidor rechaza fuera del navegador) y Colima (su página de leyes no trae la lista).
import { textoVisible } from "../leyes/diputados";
import { fechaMasReciente, leerBloques, leerTabla, type Fila, type Opciones } from "./tablas";
import type { FilaDeLista } from "./estados";

type Tipo = FilaDeLista["tipo"];
/** `cuerpo`: la página es un servicio que se consulta con POST y ese JSON (el mismo que manda la página del congreso). */
export type Pagina = { url: string; tipo?: Tipo; latin1?: boolean; cuerpo?: string; leer: (html: string, url: string) => Fila[] };
/** Lee una página: GET, o POST con `cuerpo` (texto JSON o campos de formulario). */
export type Leer = (url: string, latin1?: boolean, cuerpo?: string | URLSearchParams) => Promise<string>;
/** `listar`: para el congreso cuya lista no son páginas sueltas (Baja California: su selector manda el estado de la página). */
export type Congreso = { clave: string; nombre: string; congreso: string; fuente_url: string; paginas: () => Pagina[]; limpiar?: (nombre: string) => string; json?: (texto: string) => FilaDeLista[]; listar?: (leer: Leer) => Promise<FilaDeLista[]> };

const tipoDe = (nombre: string, porPagina?: Tipo): Tipo => /^constituci[oó]n/i.test(nombre) ? "constitucion" : /^c[oó]digo/i.test(nombre) ? "codigo" : /^reglamento/i.test(nombre) ? "reglamento" : porPagina === "constitucion" ? "ley" : porPagina ?? "ley";
export const aLista = (filas: Fila[], tipo?: Tipo, url?: string, limpiar?: (n: string) => string): FilaDeLista[] =>
  filas.map((f) => { const nombre = limpiar ? limpiar(f.nombre) : f.nombre; return { nombre, tipo: tipoDe(nombre, tipo), ultima_reforma: f.fecha, url_doc: f.doc, url_pdf: f.pdf, url_detalle: url ?? null }; });

/** Lee todas las páginas de la lista de un congreso, una tras otra (sin cargar su sitio). Si una página falla, falla toda la
 *  lectura: una lista a medias haría parecer retiradas las leyes que faltan. */
export async function listarCongreso(c: Congreso, leer: Leer): Promise<FilaDeLista[]> {
  if (c.listar) return c.listar(leer);
  const out: FilaDeLista[] = [];
  for (const p of c.paginas()) {
    const t = await leer(p.url, p.latin1, p.cuerpo);
    out.push(...(c.json ? c.json(t) : aLista(p.leer(t, p.url), p.tipo, p.url, c.limpiar)));
  }
  return out;
}

/** «Código Civil para el Estado de Oaxaca. (Reformada mediante Decreto Num. 1667…)» → sin la nota de reforma, que cambia. */
const sinNotaDeReforma = (n: string) => n.replace(/\s*\((?:reformad|[úu]ltima|ref\.|adicionad|actualizad)[^)]*\)?\.?\s*$/i, "").replace(/\s*\.$/, "").trim();
/** Tamaulipas escribe «Adopciones para el Estado de Tamaulipas, Ley de»: se pone como se cita. */
const alDerecho = (n: string) => { const m = /^(.+?),\s*((?:Ley|C[oó]digo|Reglamento|Estatuto)(?:\s+[A-Za-zÁÉÍÓÚáéíóú]+)*?(?:\s+(?:de|del|para|sobre|que|en)(?:\s+(?:la|el|los|las))?)?)\s*$/.exec(n.trim()); return m ? `${m[2]} ${m[1]}`.replace(/\s+/g, " ") : n; };
/** Nayarit: «9. Asentamientos Humanos … para el Estado de Nayarit (Ley de). Vigente» → «Ley de Asentamientos Humanos …». */
export const limpiarNayarit = (n: string) => n.replace(/^\d+\.\s*/, "").replace(/^vigente\.?\s*/i, "").replace(/\.?\s*vigente\.?\s*$/i, "").trim()
  .replace(/^(.+?)\.?\s*\(((?:Ley|C[oó]digo|Reglamento|Estatuto)(?:(?:\s+[A-Za-zÁÉÍÓÚáéíóú]+)*?\s+(?:de|del|para|sobre|que)(?:\s+(?:la|el|los|las))?)?)\)\.?$/i, "$2 $1");
const tabla = (o: Opciones = {}) => (html: string, url: string) => leerTabla(html, url, o);
const bloques = (re: RegExp, o: Omit<Opciones, "nombre"> = {}) => (html: string, url: string) => leerBloques(html, url, re, o);
/** Una liga suelta en la página (fuera de la tabla), para la constitución. */
const unaLiga = (re: RegExp, nombre: string) => (html: string, url: string): Fila[] => { const h = re.exec(html)?.[1]; if (!h) return []; const u = new URL(h.replace(/&amp;/g, "&"), url).toString(); return [{ nombre, doc: /\.docx?$/i.test(u) ? u : null, pdf: /\.pdf$/i.test(u) ? u : null, fecha: null }]; };
const BC = "https://www.congresobc.gob.mx/TrabajoLegislativo/Leyes";
async function listarBajaCalifornia(leer: Leer): Promise<FilaDeLista[]> {
  const o: Opciones = { descartar: (c, f) => /diputados\.gob\.mx/i.test(f) };
  const html = await leer(BC);
  const campos = new URLSearchParams();
  for (const m of html.matchAll(/<input type="hidden"[^>]*>/g)) { const n = /name="([^"]+)"/.exec(m[0])?.[1], v = /value="([^"]*)"/.exec(m[0])?.[1]; if (n?.startsWith("__")) campos.set(n, (v ?? "").replace(/&amp;/g, "&").replace(/&#43;/g, "+").replace(/&#47;/g, "/").replace(/&#61;/g, "=")); }
  if (!campos.get("__VIEWSTATE")) throw new Error("la página del Congreso de Baja California no trae su estado (__VIEWSTATE)");
  const opcion = async (valor: string, tipo: Tipo) => {
    const c = new URLSearchParams(campos);
    c.set("__EVENTTARGET", "ctl00$MainContent$ddl_legislatura"); c.set("__EVENTARGUMENT", ""); c.set("ctl00$MainContent$ddl_legislatura", valor);
    return aLista(leerTabla(await leer(BC, false, c), BC, o), tipo, BC);
  };
  const constitucion = await opcion("4", "constitucion"), codigos = await opcion("2", "codigo");
  if (!constitucion.length || !codigos.length) throw new Error("el selector del Congreso de Baja California no dio la Constitución o los códigos");
  return [...constitucion, ...codigos, ...aLista(leerTabla(html, BC, o), undefined, BC)];
}
/** El nombre de la ley es el texto de la primera liga de la fila. */
const primeraLiga = (c: string[], fila: string) => { const m = /<a [^>]*>([\s\S]*?)<\/a>/i.exec(fila); return m ? textoVisible(m[1]) : null; };
/** Veracruz: «<li class="collection-item"><a href="javascript:PDF('leyes/LeyesPDF/….pdf');">Nombre</a>» (la versión de pantalla
 *  grande; la de pantalla chica repite la misma liga). */
const LISTA_VERACRUZ = /<li class="collection-item"><a [^>]*href="javascript:PDF\('[^']+'\);?"[^>]*>([\s\S]*?)<\/a>/;
/** Morelos: el título de cada documento (se repite en la tarjeta; los bloques sin archivo se saltan). */
const MORELOS = /<h3[^>]*data-flux-heading[^>]*>([\s\S]*?)<\/h3>/;
/** Estado de México: el nombre va en el botón de cada acordeón. */
const EDOMEX = /<button class="accordion-button"[^>]*>([\s\S]*?)<\/button>/;
/** «<p>14</p><p>-07-2025</p>» → «14-07-2025». */
export const fechasJuntas = (html: string) => html.replace(/\b(\d{1,2})(?:\s|&nbsp;|<[^>]+>)*(-\d{1,2}-\d{4})\b/g, "$1$2");
/** La Constitución mexiquense: su página trae el PDF, el Word y «Última actualización: 17 de diciembre de 2025». */
function constitucionMexiquense(html: string, url: string): Fila[] {
  const liga = (re: RegExp) => { const h = re.exec(html)?.[1]; return h ? new URL(h, url).toString() : null; };
  const doc = liga(/href="([^"]+\.docx?)"/i), pdf = liga(/href="([^"]+\.pdf)"/i);
  if (!doc && !pdf) return [];
  return [{ nombre: "Constitución Política del Estado Libre y Soberano de México", doc, pdf, fecha: fechaMasReciente(textoVisible(/[ÚU]ltima actualizaci[oó]n[\s\S]{0,120}/i.exec(html)?.[0] ?? "")) }];
}
const rango = (n: number) => Array.from({ length: n }, (_, i) => i);

export const CONGRESOS: Congreso[] = [
  { clave: "ags", nombre: "Aguascalientes", congreso: "H. Congreso del Estado de Aguascalientes", fuente_url: "https://congresoags.gob.mx/agenda_legislativa/leyes",
    paginas: () => [{ url: "https://congresoags.gob.mx/agenda_legislativa/leyes", leer: tabla({ enlace: /descargar(?:Pdf|Doc)\/\d+/ }) }] },
  // Baja California: la página abre en «Leyes vigentes»; la Constitución y los códigos salen al elegirlos en su selector, que
  // vuelve a mandar la página con su estado (ASP.NET: __VIEWSTATE y __EVENTVALIDATION). Sin galleta de sesión.
  { clave: "bc", nombre: "Baja California", congreso: "H. Congreso del Estado de Baja California", fuente_url: BC,
    paginas: () => [], listar: listarBajaCalifornia },
  { clave: "bcs", nombre: "Baja California Sur", congreso: "H. Congreso del Estado de Baja California Sur", fuente_url: "https://www.cbcs.gob.mx/index.php/trabajos-legislativos/leyes",
    paginas: () => [{ url: "https://www.cbcs.gob.mx/index.php/trabajos-legislativos/leyes", leer: tabla({ sinFecha: true }) }] },
  { clave: "camp", nombre: "Campeche", congreso: "H. Congreso del Estado de Campeche", fuente_url: "https://legislacion.congresocam.gob.mx/leyes-estatales/por-materia/",
    paginas: () => [{ url: "https://legislacion.congresocam.gob.mx/leyes-estatales/por-materia/", leer: bloques(/<a [^>]*href="[^"]*[?&]layout=file"[^>]*>\s*<span itemprop="name">([\s\S]*?)<\/span>/, { enlace: /[?&]layout=file/, desconocidoComoPdf: true }) }] },
  { clave: "chis", nombre: "Chiapas", congreso: "H. Congreso del Estado de Chiapas", fuente_url: "https://web.congresochiapas.gob.mx/trabajo-legislativo/legislacion-vigente",
    paginas: () => [{ url: "https://web.congresochiapas.gob.mx/trabajo-legislativo/legislacion-vigente", leer: tabla() }] },
  { clave: "chih", nombre: "Chihuahua", congreso: "H. Congreso del Estado de Chihuahua", fuente_url: "https://www.congresochihuahua.gob.mx/biblioteca/leyes/",
    paginas: () => [
      { url: "https://www.congresochihuahua.gob.mx/biblioteca/constitucion/", tipo: "constitucion", leer: unaLiga(/href="([^"]*constitucion[^"]*actual[^"]*\.docx?)"/i, "Constitución Política del Estado de Chihuahua") },
      { url: "https://www.congresochihuahua.gob.mx/biblioteca/codigos/", tipo: "codigo", leer: bloques(/<h4>\s*<b>([\s\S]*?)<\/b>\s*<\/h4>/, { sinFecha: true }) },
      ...rango(40).map((i) => ({ url: `https://www.congresochihuahua.gob.mx/biblioteca/leyes/index.php?pag=${i + 1}&palabra=`, leer: bloques(/<th colspan="2">([\s\S]*?)<\/th>/, { sinFecha: true }) })),
    ] },
  { clave: "dgo", nombre: "Durango", congreso: "H. Congreso del Estado de Durango", fuente_url: "https://congresodurango.gob.mx/trabajo-legislativo/legislacion-estatal/",
    paginas: () => [{ url: "https://congresodurango.gob.mx/trabajo-legislativo/legislacion-estatal/", leer: tabla() }] },
  // Guanajuato: el robots.txt del Congreso cierra /uploads de su propio servidor; los archivos que su lista liga están en otro
  // servidor (congreso-gto.s3.amazonaws.com) que no pone restricción. La Constitución: la fila más reciente de su historial.
  { clave: "gto", nombre: "Guanajuato", congreso: "H. Congreso del Estado de Guanajuato", fuente_url: "https://www.congresogto.gob.mx/leyes",
    paginas: () => [
      { url: "https://www.congresogto.gob.mx/constitucion-politica-del-estado-de-guanajuato", tipo: "constitucion", leer: (h, u) => leerTabla(h, u, { nombre: () => "Constitución Política para el Estado de Guanajuato" }).slice(0, 1) },
      { url: "https://www.congresogto.gob.mx/leyes", leer: tabla({ nombre: primeraLiga }) },
      { url: "https://www.congresogto.gob.mx/codigos", tipo: "codigo", leer: tabla({ nombre: primeraLiga }) },
    ] },
  { clave: "gro", nombre: "Guerrero", congreso: "H. Congreso del Estado de Guerrero", fuente_url: "https://congresogro.gob.mx/legislacion/leyes-ordinarias.php",
    paginas: () => [
      { url: "https://congresogro.gob.mx/legislacion/leyes-organicas.php", leer: (h, u) => [...unaLiga(/href="([^"]*CONSTITUCION[^"]*\.pdf)"/i, "Constitución Política del Estado Libre y Soberano de Guerrero")(h, u), ...leerTabla(h, u, { sinFecha: true })] },
      { url: "https://congresogro.gob.mx/legislacion/leyes-ordinarias.php", leer: tabla({ sinFecha: true }) },
      { url: "https://congresogro.gob.mx/legislacion/codigos.php", tipo: "codigo", leer: tabla({ sinFecha: true }) },
    ] },
  { clave: "hgo", nombre: "Hidalgo", congreso: "H. Congreso del Estado de Hidalgo", fuente_url: "https://congresohidalgo.gob.mx/acervo/public/leyes",
    paginas: () => [{ url: "https://congresohidalgo.gob.mx/acervo/public/leyes", leer: tabla() }] },
  // Estado de México: Legistel, el portal de legislación del Gobierno del Estado (Drupal; su robots.txt solo cierra lo de Drupal).
  // Cada ley es un acordeón con su PDF, su Word y «Fecha de última modificación: 14-07-2025» (el día va en otra etiqueta).
  { clave: "mex", nombre: "Estado de México", congreso: "Legistel (Gobierno del Estado de México)", fuente_url: "https://legislacion.edomex.gob.mx/leyes/vigentes",
    paginas: () => [
      { url: "https://legislacion.edomex.gob.mx/constitucion_local", tipo: "constitucion", leer: constitucionMexiquense },
      { url: "https://legislacion.edomex.gob.mx/leyes/vigentes", leer: (h, u) => leerBloques(fechasJuntas(h), u, EDOMEX) },
      { url: "https://legislacion.edomex.gob.mx/codigos/vigentes", tipo: "codigo", leer: (h, u) => leerBloques(fechasJuntas(h), u, EDOMEX) },
    ] },
  { clave: "mich", nombre: "Michoacán", congreso: "H. Congreso del Estado de Michoacán", fuente_url: "http://congresomich.gob.mx/leyes/",
    paginas: () => [1, 2, 3].map((n) => ({ url: n === 1 ? "http://congresomich.gob.mx/leyes/" : `http://congresomich.gob.mx/leyes/page/${n}/`, leer: bloques(/<h3 class="ptb_post_title[^"]*"[^>]*>([\s\S]*?)<\/h3>/) })) },
  // Morelos: el Marco Jurídico de la Consejería Jurídica del Gobierno del Estado (el sitio del Congreso no liga sus leyes). Su
  // lista se pagina de 10 en 10 y repite unas leyes entre páginas y esconde otras: se lee lo que muestra (136 de 142 leyes).
  { clave: "mor", nombre: "Morelos", congreso: "Marco Jurídico (Consejería Jurídica del Gobierno del Estado de Morelos)", fuente_url: "https://marcojuridico.morelos.gob.mx/categorias/6",
    paginas: () => [
      { url: "https://marcojuridico.morelos.gob.mx/categorias/4", tipo: "constitucion", leer: bloques(MORELOS, { descartar: (c) => !/^constituci[oó]n/i.test(c[0]) }) },
      ...rango(20).map((i) => ({ url: `https://marcojuridico.morelos.gob.mx/categorias/6?page=${i + 1}`, leer: bloques(MORELOS) })),
      ...rango(15).map((i) => ({ url: `https://marcojuridico.morelos.gob.mx/categorias/3?page=${i + 1}`, tipo: "codigo" as Tipo, leer: bloques(MORELOS, { descartar: (c) => !/^c[oó]digo/i.test(c[0]) || /^c[oó]digo de (?:conducta|[ée]tica)/i.test(c[0]) }) })),
    ] },
  { clave: "nay", nombre: "Nayarit", congreso: "H. Congreso del Estado de Nayarit", fuente_url: "https://congresonayarit.gob.mx/legislacion-estatal/",
    paginas: () => [{ url: "https://congresonayarit.gob.mx/legislacion-estatal/", leer: bloques(/<span class="kt-blocks-accordion-title">([\s\S]*?)<\/span>/, { sinFecha: true, descartar: (c) => /abrogad/i.test(c[0]) }) }],
    limpiar: limpiarNayarit },
  { clave: "oax", nombre: "Oaxaca", congreso: "H. Congreso del Estado de Oaxaca", fuente_url: "https://www.congresooaxaca.gob.mx/legislaciones/legislacion_estatal.html",
    paginas: () => [{ url: "https://www.congresooaxaca.gob.mx/legislaciones/legislacion_estatal.html", leer: tabla() }], limpiar: sinNotaDeReforma },
  { clave: "pue", nombre: "Puebla", congreso: "Orden Jurídico Poblano (Gobierno del Estado de Puebla)", fuente_url: "https://ojp.puebla.gob.mx/legislaciondelestado",
    paginas: () => [
      { url: "https://ojp.puebla.gob.mx/legislaciondelestado?catid=9", tipo: "constitucion", leer: bloques(/<h3 class="fs-15 fw-500[^"]*">([\s\S]*?)<\/h3>/, { descartar: (c) => !/estado libre y soberano de puebla$/i.test(c[0].trim()) }) },
      ...rango(4).map((i) => ({ url: `https://ojp.puebla.gob.mx/legislaciondelestado?catid=8&start=${i * 20}`, tipo: "codigo" as Tipo, leer: bloques(/<h3 class="fs-15 fw-500[^"]*">([\s\S]*?)<\/h3>/, { descartar: (c) => /c[oó]digo de (?:conducta|[ée]tica)|abrogad/i.test(c[0]) }) })),
      ...rango(10).map((i) => ({ url: `https://ojp.puebla.gob.mx/legislaciondelestado?catid=19&start=${i * 20}`, leer: bloques(/<h3 class="fs-15 fw-500[^"]*">([\s\S]*?)<\/h3>/, { descartar: (c) => /abrogad/i.test(c[0]) }) })),
    ] },
  { clave: "qro", nombre: "Querétaro", congreso: "Legislatura del Estado de Querétaro", fuente_url: "http://legislaturaqueretaro.gob.mx/leyes/",
    paginas: () => [
      { url: "http://legislaturaqueretaro.gob.mx/constitucion-politica-qro/", tipo: "constitucion", leer: unaLiga(/href="([^"]+\.(?:pdf|docx?))"/i, "Constitución Política del Estado Libre y Soberano de Querétaro") },
      { url: "http://legislaturaqueretaro.gob.mx/leyes/", leer: tabla({ sinFecha: true }) },
      { url: "http://legislaturaqueretaro.gob.mx/codigos/", tipo: "codigo", leer: tabla({ sinFecha: true }) },
    ] },
  { clave: "qroo", nombre: "Quintana Roo", congreso: "H. Congreso del Estado de Quintana Roo", fuente_url: "https://www.congresoqroo.gob.mx/leyes/",
    paginas: () => [
      { url: "https://www.congresoqroo.gob.mx/leyes/exportar/csv", leer: (t, u) => csvQroo(t, u) },
      { url: "https://www.congresoqroo.gob.mx/codigos/exportar/csv/", tipo: "codigo", leer: (t, u) => csvQroo(t, u) },
    ] },
  // Sinaloa: la Gaceta Parlamentaria del H. Congreso da su lista con un servicio (POST /api/obtenerLeyes, el mismo que usa su
  // página) y guarda los archivos en el puerto 3001 (Cloudflare lo permite desde la fecha de compatibilidad 2024-09-02).
  { clave: "sin", nombre: "Sinaloa", congreso: "H. Congreso del Estado de Sinaloa", fuente_url: "https://www.congresosinaloa.gob.mx/leyes-estatales/",
    paginas: () => [1, 2].map((n) => ({ url: "https://gaceta.congresosinaloa.gob.mx/api/obtenerLeyes", cuerpo: JSON.stringify({ id_tipoley: n }), leer: () => [] })),
    json: (t) => jsonSinaloa(t) },
  { clave: "son", nombre: "Sonora", congreso: "H. Congreso del Estado de Sonora", fuente_url: "https://congresoson.gob.mx/leyes",
    paginas: () => [{ url: "https://gestion.api.congresoson.gob.mx/publico/ley?limite=1000&pagina=1&buscar=&ordenar=nombre-asc&expand=vigente,totalVersiones,archivos", leer: () => [] }],
    json: (t) => jsonSonora(t) },
  { clave: "tab", nombre: "Tabasco", congreso: "H. Congreso del Estado de Tabasco", fuente_url: "https://congresotabasco.gob.mx/leyes/",
    paginas: () => [{ url: "https://congresotabasco.gob.mx/leyes/", leer: tabla() }] },
  { clave: "tamps", nombre: "Tamaulipas", congreso: "H. Congreso del Estado de Tamaulipas", fuente_url: "https://www.congresotamaulipas.gob.mx/LegislacionEstatal/LegislacionVigente/Vigente.asp?idtipoArchivo=1",
    paginas: () => [
      { url: "https://www.congresotamaulipas.gob.mx/LegislacionEstatal/Constituciones/Constituciones.asp", tipo: "constitucion", leer: unaLiga(/href="([^"]+\.docx?)"/i, "Constitución Política del Estado de Tamaulipas") },
      ...[1, 2, 3].map((t) => ({ url: `https://www.congresotamaulipas.gob.mx/LegislacionEstatal/LegislacionVigente/Vigente.asp?idtipoArchivo=${t}`, tipo: (t === 2 ? "codigo" : t === 3 ? "reglamento" : "ley") as Tipo, leer: bloques(/<span class="textomed"><b>([\s\S]*?)<\/b><\/span>/) })),
    ], limpiar: alDerecho },
  { clave: "tlax", nombre: "Tlaxcala", congreso: "H. Congreso del Estado de Tlaxcala", fuente_url: "https://congresodetlaxcala.gob.mx/legislacion/",
    paginas: () => [{ url: "https://congresodetlaxcala.gob.mx/legislacion/", leer: (h, u) => [...unaLiga(/href="([^"]*constituci[^"]*\.docx?)"/i, "Constitución Política del Estado Libre y Soberano de Tlaxcala")(h, u), ...leerTabla(h, u)] }] },
  { clave: "ver", nombre: "Veracruz", congreso: "H. Congreso del Estado de Veracruz", fuente_url: "https://www.legisver.gob.mx/Inicio.php?p=le",
    paginas: () => [
      { url: "https://www.legisver.gob.mx/Inicio.php?p=le", leer: (h, u) => [
        ...leerBloques(h, u, LISTA_VERACRUZ, { sinFecha: true, descartar: (c) => !/^constituci[oó]n/i.test(c[0]) }),
        ...leerTabla(h, u, { nombre: primeraLiga }),
      ] },
      { url: "https://www.legisver.gob.mx/Inicio.php?p=co", tipo: "codigo", leer: bloques(LISTA_VERACRUZ, { sinFecha: true }) },
    ] },
  { clave: "yuc", nombre: "Yucatán", congreso: "H. Congreso del Estado de Yucatán", fuente_url: "https://www.congresoyucatan.gob.mx/legislacion/leyes",
    paginas: () => [
      { url: "https://www.congresoyucatan.gob.mx/legislacion/constitucion-politica", tipo: "constitucion", leer: tabla({ nombre: () => "Constitución Política del Estado de Yucatán" }) },
      { url: "https://www.congresoyucatan.gob.mx/legislacion/codigos", tipo: "codigo", leer: tabla({ descartar: (c) => /abrogad/i.test(c.join(" ")) }) },
      { url: "https://www.congresoyucatan.gob.mx/legislacion/leyes", leer: tabla({ descartar: (c) => !c.some((x) => /^vigente$/i.test(x.trim())) }) },
    ] },
  { clave: "zac", nombre: "Zacatecas", congreso: "H. Congreso del Estado de Zacatecas", fuente_url: "https://www.congresozac.gob.mx/65/todojuridico&cat=LEY",
    paginas: () => ["CONSTITUCION", "CODIGO", "LEY"].map((cat) => ({ url: `https://www.congresozac.gob.mx/65/todojuridico&cat=${cat}`, latin1: true, tipo: (cat === "CODIGO" ? "codigo" : cat === "CONSTITUCION" ? "constitucion" : "ley") as Tipo, leer: tabla({ enlace: /ley&cual=\d+&tipo=(?:doc|pdf)/, sinFecha: true }) })) },
];

/** Quintana Roo publica su lista en CSV: «Nombre,Vigencia,URL,Fecha». Solo las vigentes. */
export function csvQroo(texto: string, url: string): Fila[] {
  const filas: string[][] = [];
  let campo = "", fila: string[] = [], comillas = false;
  for (let i = 0; i < texto.length; i++) {
    const ch = texto[i];
    if (comillas) { if (ch === '"' && texto[i + 1] === '"') { campo += '"'; i++; } else if (ch === '"') comillas = false; else campo += ch; continue; }
    if (ch === '"') comillas = true; else if (ch === ",") { fila.push(campo); campo = ""; } else if (ch === "\n" || ch === "\r") { if (ch === "\r" && texto[i + 1] === "\n") i++; fila.push(campo); filas.push(fila); fila = []; campo = ""; } else campo += ch;
  }
  if (campo || fila.length) { fila.push(campo); filas.push(fila); }
  const out: Fila[] = [];
  for (const f of filas.slice(1)) {
    const [nombre, vigencia, liga, fecha] = f.map((x) => (x ?? "").trim());
    if (!nombre || !/^vigente/i.test(vigencia ?? "") || !liga) continue;
    let u: string; try { u = new URL(encodeURI(decodeURI(liga)), url).toString(); } catch { continue; }
    out.push({ nombre: nombre.replace(/\.$/, ""), doc: /\.docx?$/i.test(u) ? u : null, pdf: /\.docx?$/i.test(u) ? null : u, fecha: /^\d{4}-\d{2}-\d{2}/.test(fecha ?? "") ? fecha!.slice(0, 10) : null });
  }
  return out;
}

/** Sonora: su servicio público de leyes (el que usa su página) en JSON: nombre, fecha de la versión vigente y archivos. */
export function jsonSonora(texto: string): FilaDeLista[] {
  const j = JSON.parse(texto) as { resultado?: unknown[]; datos?: unknown[] } | unknown[];
  const lista = (Array.isArray(j) ? j : j.resultado ?? j.datos ?? []) as { nombre?: string; abrogado?: unknown; vigente?: { fecha?: string; archivos?: { archivos?: (string | null)[] } }; archivos?: { archivos?: (string | null)[] } }[];
  const out: FilaDeLista[] = [];
  for (const l of lista) {
    if (!l?.nombre || l.abrogado) continue;
    const ligas = (l.vigente?.archivos?.archivos ?? l.archivos?.archivos ?? []).filter((x): x is string => typeof x === "string");
    out.push({ nombre: l.nombre.trim(), tipo: tipoDe(l.nombre), ultima_reforma: l.vigente?.fecha?.slice(0, 10) ?? null, url_doc: ligas.find((x) => /\.docx?$/i.test(x)) ?? null, url_pdf: ligas.find((x) => /\.pdf$/i.test(x)) ?? null, url_detalle: "https://congresoson.gob.mx/leyes" });
  }
  return out;
}

/** Sinaloa: [{ id, ley, fecha: "dd/mm/aaaa", nb_extword, pdf, word }]; los archivos son Ley_<id>.pdf y Leyword_<id>.<ext>. */
export function jsonSinaloa(texto: string): FilaDeLista[] {
  const ARCHIVOS = "https://gaceta.congresosinaloa.gob.mx:3001/pdfs/leyes/";
  const lista = JSON.parse(texto) as { id?: number; ley?: string; fecha?: string; nb_extword?: string | null; pdf?: boolean; word?: boolean }[];
  const out: FilaDeLista[] = [];
  for (const l of Array.isArray(lista) ? lista : []) {
    if (!l?.ley || !Number.isInteger(l.id)) continue;
    const ext = /^(?:docx?|DOCX?)$/.test(l.nb_extword ?? "") ? l.nb_extword : null;
    out.push({ nombre: l.ley.trim(), tipo: tipoDe(l.ley.trim()), ultima_reforma: fechaMasReciente(l.fecha ?? ""), url_doc: l.word && ext ? `${ARCHIVOS}Leyword_${l.id}.${ext}` : null, url_pdf: l.pdf ? `${ARCHIVOS}Ley_${l.id}.pdf` : null, url_detalle: "https://www.congresosinaloa.gob.mx/leyes-estatales/" });
  }
  return out;
}

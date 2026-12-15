// Cómo se leen las páginas de las Leyes Federales de México que publica la Cámara de Diputados (LeyesBiblio). Solo la lectura
// del HTML: lo que se pide, cuándo y qué se guarda está en src/leyes/fuente.ts.
//
// Dos páginas:
//   1. La lista de leyes vigentes (LeyesBiblio/index.htm): una fila por ley, con su número, su nombre, la fecha de su
//      publicación original en el DOF, la de su última reforma y el PDF de su texto vigente.
//   2. La página de reformas de cada ley (LeyesBiblio/ref/<clave>.htm): la publicación original, las fe de erratas y cada
//      decreto de reforma, con su título, la fecha del DOF que lo publicó y el PDF del decreto.
//
// Las páginas están en ISO-8859-1 y escritas a mano: los mismos datos aparecen con formatos distintos de una ley a otra. Lo
// que no se entiende no se adivina: se guarda el texto tal cual y queda sin fecha.

const sinMarcas = (t: string) => t.normalize("NFD").replace(/\p{M}/gu, "");
export const LEYES_BASE = "https://www.diputados.gob.mx/LeyesBiblio/";

const ENTIDADES: Record<string, string> = { nbsp: " ", amp: "&", quot: "\"", lt: "<", gt: ">", apos: "'", ordm: "º", ordf: "ª", deg: "°", laquo: "«", raquot: "»", raquo: "»", ndash: "–", mdash: "—", hellip: "…", iexcl: "¡", iquest: "¿", uuml: "ü", Uuml: "Ü", ntilde: "ñ", Ntilde: "Ñ", aacute: "á", eacute: "é", iacute: "í", oacute: "ó", uacute: "ú", Aacute: "Á", Eacute: "É", Iacute: "Í", Oacute: "Ó", Uacute: "Ú", sect: "§", middot: "·", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“" };

/** El texto visible de un trozo de HTML: sin etiquetas, con las entidades resueltas y los espacios juntos. */
export function textoVisible(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, n) => ENTIDADES[n] ?? m)
    .replace(/\s+/g, " ")
    .trim();
}

/** «DOF 14/05/2026», «DOF 14-05-2026» o «14/05/2026» como 2026-05-14. `null` si no es una fecha que exista. */
export function fechaDof(s: string): string | null {
  const m = /(\d{1,2})[/-](\d{1,2})[/-](\d{4})/.exec(s);
  if (!m) return null;
  const [d, mes, a] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const f = `${a}-${String(mes).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  const t = new Date(`${f}T12:00:00Z`);
  return t.getUTCFullYear() === a && t.getUTCMonth() + 1 === mes && t.getUTCDate() === d ? f : null;
}

export type LeyEnLista = {
  /** El nombre de su página de reformas, sin `.htm`: `lft`, `cpeum`, `lif_2027`. Es la llave de la ley en el observatorio. */
  clave: string;
  /** El número de la ley en la lista de la Cámara (cambia cuando entra o sale una ley: no sirve de llave). */
  numero: number | null;
  nombre: string;
  /** La publicación original en el DOF. */
  publicada: string | null;
  publicada_texto: string | null;
  /** La última reforma publicada en el DOF; `null` si dice «Sin reforma» u otra cosa. */
  ultima_reforma: string | null;
  ultima_reforma_texto: string | null;
  /** Lo que la Cámara anota junto al nombre: «Abrogado en un plazo…», «Declaratoria de Invalidez…», «Nueva Ley en vigor…». */
  nota: string | null;
  /** El PDF del texto vigente, dentro de LeyesBiblio/pdf/. */
  archivo: string;
};

const celdas = (fila: string) => fila.split(/<td\b/i).slice(1).map((c) => c.replace(/^[^>]*>/, ""));

/** Lee la lista de leyes vigentes. Lanza si no encuentra ninguna: una lista vacía no es una lectura. */
export function interpretarLista(html: string): LeyEnLista[] {
  const leyes: LeyEnLista[] = [];
  const vistas = new Set<string>();
  for (const fila of html.split(/<tr\b/i).slice(1)) {
    const pdf = /href="pdf\/([^"/]+\.pdf)"/i.exec(fila);
    if (!pdf) continue;
    const c = celdas(fila);
    if (c.length < 4) continue;
    const ref = /href="ref\/([\w.-]+)\.htm"/i.exec(c[1]);
    if (!ref) continue;
    const clave = ref[1].toLowerCase();
    if (vistas.has(clave)) continue;
    const nombreHtml = /<a\b[^>]*href="ref\/[^"]+"[^>]*>([\s\S]*?)<\/a>/i.exec(c[1]);
    const nombre = nombreHtml ? textoVisible(nombreHtml[1]) : "";
    if (!nombre) continue;
    // Lo que sigue al nombre: la fecha de publicación y, a veces, notas entre paréntesis («Antes "Ley Minera"», «Declaratoria
    // de Invalidez de la Ley DOF 30/05/2019») o sueltas («Nueva reforma»). La fecha de publicación es la primera fuera de los
    // paréntesis: la de adentro es de otra cosa.
    const resto = textoVisible(c[1].slice((nombreHtml?.index ?? 0) + (nombreHtml?.[0].length ?? 0)));
    const parentesis: string[] = [];
    const fuera = resto.replace(/\(([^()]*)\)/g, (_, x: string) => { parentesis.push(x.trim()); return " "; });
    const pub = /DOF\s+(\d{1,2}(?:\s+al\s+\d{1,2})?[/-]\d{1,2}[/-]\d{4})/i.exec(fuera);
    const publicadaTexto = pub ? `DOF ${pub[1]}` : null;
    const suelto = (pub ? fuera.replace(pub[0], " ") : fuera).replace(/[()]/g, " ").replace(/\s+/g, " ").trim();
    const nota = [...parentesis, suelto].filter(Boolean).join("; ") || null;
    const ultimaTexto = textoVisible(c[2]) || null;
    const numero = Number(textoVisible(c[0]).replace(/\D/g, ""));
    vistas.add(clave);
    leyes.push({
      clave, numero: Number.isInteger(numero) && numero > 0 ? numero : null, nombre,
      // «DOF 01 al 08/01/1912»: una publicación en varios días no tiene una sola fecha.
      publicada: publicadaTexto && !/\bal\b/.test(publicadaTexto) ? fechaDof(publicadaTexto) : null, publicada_texto: publicadaTexto,
      ultima_reforma: ultimaTexto && /^DOF\s/i.test(ultimaTexto) ? fechaDof(ultimaTexto) : null, ultima_reforma_texto: ultimaTexto,
      nota, archivo: pdf[1],
    });
  }
  if (!leyes.length) throw new Error("la lista de leyes de la Cámara no trae ninguna ley");
  return leyes;
}

// ── La página de reformas de una ley ───────────────────────────────────────────────────────────────────────────────────────

const MESES: Record<string, number> = { ene: 1, feb: 2, mar: 3, abr: 4, may: 5, jun: 6, jul: 7, ago: 8, sep: 9, oct: 10, nov: 11, dic: 12 };

/** La fecha que trae el nombre de un archivo de la Cámara («LFT_ref54_14may26.pdf» → 2026-05-14). Con año de dos cifras se
 *  supone el siglo más reciente que no quede en el futuro: «24abr72» es 1972. Solo se usa si la página no dice la fecha. */
export function fechaDeArchivo(nombre: string, anioActual: number): string | null {
  const m = /(?:^|[^\d])(\d{1,2})(ene|feb|mar|abr|may|jun|jul|ago|sep|oct|nov|dic)(\d{4}|\d{2})(?!\d)/i.exec(nombre);
  if (!m) return null;
  const yy = Number(m[3]);
  const a = m[3].length === 4 ? yy : 2000 + yy <= anioActual ? 2000 + yy : 1900 + yy;
  return fechaDof(`${m[1]}/${MESES[m[2].toLowerCase()]}/${a}`);
}

/** Qué es cada documento de una entrada. */
export type ClaseDocumento = "publicacion" | "fe_de_erratas" | "aclaracion" | "notificacion" | "engrose" | "voto" | "anexo";
/** Qué es cada entrada de la historia de una ley. */
export type TipoEntrada = "original" | "reforma" | "fe_de_erratas" | "aclaracion" | "cantidades" | "tarifa" | "acuerdo" | "aviso" | "sentencia" | "declaratoria" | "lista" | "abrogacion" | "antecedente" | "otro";

export type Documento = {
  /** Ruta dentro de LeyesBiblio/ref/: `lft/LFT_ref54_14may26.pdf`. */
  archivo: string;
  fecha: string | null;
  clase: ClaseDocumento;
  /** Imagen escaneada de la página del DOF (`_ima`), en lugar del texto capturado. */
  imagen: boolean;
};
export type Entrada = {
  /** La llave de la entrada: su primer documento. */
  archivo: string;
  /** El número que le da la Cámara («54», «Orig»); `null` si no tiene. */
  numero: string | null;
  tipo: TipoEntrada;
  titulo: string | null;
  fecha: string | null;
  documentos: Documento[];
  /** Los documentos del proceso legislativo que la Cámara liga a la entrada (solo se enlazan). */
  proceso_legislativo: string[];
};

const FECHA_EN_TEXTO = /(\d{1,2})[/-](\d{1,2})[/-](\d{4})/g;

export function claseDe(nombre: string): ClaseDocumento {
  const n = nombre.toLowerCase();
  if (/_notifica/.test(n)) return "notificacion";
  if (/_engrose/.test(n)) return "engrose";
  if (/_voto/.test(n)) return "voto";
  if (/_anexo/.test(n)) return "anexo";
  if (/_fe(\d*|_orig)?_|_fe\d{6}\./.test(n)) return "fe_de_erratas";
  if (/_acla/.test(n)) return "aclaracion";
  return "publicacion";
}

export function tipoDe(nombre: string): TipoEntrada {
  const n = nombre.toLowerCase();
  if (/_sent\d/.test(n)) return "sentencia";
  if (/_orig(?=[_.%-])/.test(n)) return "original";
  if (/_ref_?\d/.test(n)) return "reforma";
  if (/_cant\d/.test(n)) return "cantidades";
  if (/_tarifa\d/.test(n)) return "tarifa";        // modificaciones a la Tarifa de la LIGIE, por decreto del Ejecutivo
  if (/_acuerdo\d/.test(n)) return "acuerdo";
  if (/_aviso/.test(n)) return "aviso";
  if (/_decla\d/.test(n)) return "declaratoria";
  if (/_lista\d/.test(n)) return "lista";
  if (/_abro/.test(n)) return "abrogacion";
  if (/_fe(\d*|_orig)?_|_fe\d{6}\./.test(n)) return "fe_de_erratas";
  if (/_acla/.test(n)) return "aclaracion";
  if (/expmot|^proy_|^dd_/.test(n.split("/").pop() ?? "")) return "antecedente";
  return "otro";
}

/** Las páginas de reformas de una ley. La Constitución tiene la suya en dos: la publicación original en `cpeum.htm` y los
 *  decretos en orden cronológico en `cpeum_crono.htm`, con los PDF en `dof/`. */
export const paginasDeReformas = (clave: string) => (clave === "cpeum" ? ["cpeum.htm", "cpeum_crono.htm"] : [`${clave}.htm`]);
const carpetasPropias = (clave: string) => (clave === "cpeum" ? ["cpeum/", "dof/"] : [`${clave}/`]);

/** Lee la historia de una ley: cada entrada (la publicación original, cada decreto de reforma, cada fe de erratas, cada
 *  sentencia, cada actualización de cantidades) con sus documentos. Un documento que aparece dos veces cuenta una. Lanza si la
 *  página no trae ninguno: así no se borra la historia de una ley por una página que llegó a medias. */
export function interpretarReformas(paginas: string[], clave: string, anioActual: number): Entrada[] {
  const propias = carpetasPropias(clave);
  const esPropio = (h: string) => propias.some((p) => h.toLowerCase().startsWith(p));
  const vistos = new Set<string>(), entradas: Entrada[] = [], porArchivo = new Map<string, Entrada>();
  for (const html of paginas) {
    for (const fila of html.split(/<tr\b/i).slice(1)) {
      // Los documentos son PDF; la publicación original de algunas leyes viejas viene como ZIP de imágenes.
      const enlaces = [...fila.matchAll(/<a\b[^>]*href="([^"]+?\.(?:pdf|zip))"[^>]*>([\s\S]*?)<\/a>/gi)];
      const documentos: Documento[] = [];
      for (const e of enlaces) {
        const archivo = e[1].trim();
        if (!esPropio(archivo) || vistos.has(archivo.toLowerCase())) continue;
        // La fecha: la del texto del enlace; si no trae, la última que la fila dice antes del enlace; si tampoco, la del nombre.
        const enTexto = fechaDof(textoVisible(e[2]));
        const antes = [...textoVisible(fila.slice(0, e.index)).matchAll(FECHA_EN_TEXTO)].pop();
        const fecha = enTexto ?? (antes ? fechaDof(antes[0]) : null) ?? fechaDeArchivo(archivo.split("/").pop()!, anioActual);
        vistos.add(archivo.toLowerCase());
        documentos.push({ archivo, fecha, clase: claseDe(archivo), imagen: /_ima\.(pdf|zip)$/i.test(archivo) || /^imagen$/i.test(textoVisible(e[2])) });
      }
      const c = celdas(fila);
      const numero = c.length >= 2 ? textoVisible(c[0]).replace(/\s+/g, "") : "";
      const parrafo = c.length >= 2 ? /<p\b[^>]*>([\s\S]*?)(?:<\/p>|<p\b)/i.exec(c[1]) : null;
      // Los espacios antes de un punto o una coma son del HTML, no del título.
      let titulo = parrafo ? textoVisible(parrafo[1]).replace(/\s+([.,;:])/g, "$1") : "";
      if (!titulo || /^\|/.test(titulo) || /^(Texto Vigente|Publicaci[oó]n Original)/i.test(titulo)) titulo = "";
      if (!documentos.length) {
        // Una fila que repite documentos ya vistos (la publicación original aparece arriba, en el encabezado, y abajo, en su
        // fila «Orig» con su título) completa la entrada de antes con lo que a esa le faltaba.
        const previa = enlaces.map((e) => porArchivo.get(e[1].trim().toLowerCase())).find(Boolean);
        if (previa) { previa.titulo ??= titulo || null; previa.numero ??= /^(\d{1,4}|orig)$/i.test(numero) ? numero : null; }
        continue;
      }
      const principal = documentos.find((d) => d.clase === "publicacion" && !d.imagen) ?? documentos.find((d) => d.clase === "publicacion") ?? documentos[0];
      const proceso = [...fila.matchAll(/href="\.\.\/(proceso\/[^"]+?\.pdf)"/gi)].map((m) => `${LEYES_BASE}${m[1]}`);
      const entrada: Entrada = {
        archivo: principal.archivo,
        numero: /^(\d{1,4}|orig)$/i.test(numero) ? numero : null,
        tipo: tipoDe(principal.archivo),
        titulo: titulo || null,
        fecha: principal.fecha,
        documentos,
        proceso_legislativo: [...new Set(proceso)],
      };
      entradas.push(entrada);
      for (const d of documentos) porArchivo.set(d.archivo.toLowerCase(), entrada);
    }
  }
  if (!entradas.length) throw new Error(`la página de reformas de ${clave} no trae ningún documento`);
  return entradas;
}

// ── La lista de reglamentos de leyes federales ─────────────────────────────────────────────────────────────────────────────
//
// LeyesBiblio/regla.htm: una fila por reglamento, con su número, su nombre, su historia en la misma celda (la publicación
// original, cada reforma, cada actualización de cantidades, cada fe de erratas, con su archivo en `regley/`), la fecha de su
// publicación original y su texto vigente en PDF y en Word. No hay página de reformas aparte: la historia sale de aquí.

export type ReglamentoEnLista = Omit<LeyEnLista, "archivo"> & {
  /** El PDF del texto vigente, con su carpeta: `regley/Reg_LAdua.pdf`. */
  archivo: string;
  entradas: Entrada[];
};

/** La clave de un reglamento: el nombre de su PDF en minúsculas (`regley/Reg_LAdua.pdf` → `reg_ladua`). */
export const claveDeReglamento = (archivo: string) => archivo.slice(archivo.lastIndexOf("/") + 1).replace(/\.pdf$/i, "").toLowerCase().replace(/[^a-z0-9_.-]+/g, "_");

/** Lee la lista de reglamentos. Lanza si no encuentra ninguno. */
export function interpretarReglamentos(html: string, anioActual: number): ReglamentoEnLista[] {
  const out: ReglamentoEnLista[] = [], vistas = new Set<string>();
  for (const fila of html.split(/<tr\b/i).slice(1)) {
    const c = celdas(fila);
    if (c.length < 4) continue;
    const pdf = /href="(regley\/[^"]+?\.pdf)"/i.exec(c.slice(2).join(" "));
    if (!pdf) continue;
    const archivo = pdf[1];
    const clave = claveDeReglamento(archivo);
    if (vistas.has(clave)) continue;
    // El nombre es el primer párrafo de la celda (a veces en negritas, a veces no; a veces partido: «<b>REGLAMENTO</b> de la…»).
    const primerParrafo = /<p\b[^>]*>([\s\S]*?)(?:<\/p>|<p\b)/i.exec(c[1]);
    const nombre = primerParrafo ? textoVisible(primerParrafo[1]).replace(/\s+([.,;:])/g, "$1") : "";
    if (!nombre) continue;
    // La historia: cada enlace a `regley/` de la celda del nombre es un documento, con su fecha (la del texto del enlace o,
    // si no la trae, la de su nombre de archivo) y su tipo (por su nombre de archivo, como en las páginas de reformas).
    // Si el nombre del archivo no dice qué es, lo dice la etiqueta en cursivas que va antes del enlace («Reforma», «Fe de E.»).
    const entradas: Entrada[] = [];
    let etiqueta: TipoEntrada | null = null;
    for (const m of c[1].matchAll(/<i>([\s\S]*?)<\/i>|<a\b[^>]*href="(regley\/[^"]+?\.(?:doc|docx|pdf|zip))"[^>]*>([\s\S]*?)<\/a>/gi)) {
      if (m[1] !== undefined) {
        const e = sinMarcas(textoVisible(m[1])).toLowerCase();
        etiqueta = /original/.test(e) ? "original" : /reforma/.test(e) ? "reforma" : /cantidad|cuota/.test(e) ? "cantidades" : /fe de e/.test(e) ? "fe_de_erratas" : /aclara/.test(e) ? "aclaracion" : /vigencia/.test(e) ? "aviso" : etiqueta;
        continue;
      }
      const ruta = m[2].trim();
      const fecha = fechaDof(textoVisible(m[3])) ?? fechaDeArchivo(ruta.split("/").pop()!, anioActual);
      const numero = /_(?:ref|cant)(\d+)/i.exec(ruta)?.[1] ?? null;
      const porNombre = tipoDe(ruta);
      const tipo = porNombre !== "otro" ? porNombre : /_vig_/i.test(ruta) ? "aviso" : etiqueta ?? "otro";
      entradas.push({ archivo: ruta, numero, tipo, titulo: null, fecha, documentos: [{ archivo: ruta, fecha, clase: tipo === "fe_de_erratas" ? "fe_de_erratas" : tipo === "aclaracion" ? "aclaracion" : claseDe(ruta), imagen: /_ima\./i.test(ruta) }], proceso_legislativo: [] });
    }
    // Lo que la Cámara anota del reglamento mismo: «Reglamento Abrogado», «Antes "Reglamento de …"». Lo demás de la celda son
    // las etiquetas de su historia.
    const celdaTexto = textoVisible(c[1]);
    const resto = [/Reglamento\s+Abrogado/i.exec(celdaTexto)?.[0], /Antes\s+"[^"]+"/i.exec(celdaTexto)?.[0]].filter(Boolean).join("; ");
    const publicadaTexto = textoVisible(c[2]) || null;
    const publicada = publicadaTexto ? fechaDof(publicadaTexto) : null;
    const cambios = entradas.filter((e) => e.tipo !== "original" && e.fecha).map((e) => e.fecha!).sort();
    const numero = Number(textoVisible(c[0]).replace(/\D/g, ""));
    vistas.add(clave);
    out.push({
      clave, numero: Number.isInteger(numero) && numero > 0 ? numero : null, nombre,
      publicada, publicada_texto: publicadaTexto ? `DOF ${publicadaTexto}` : null,
      ultima_reforma: cambios.at(-1) ?? null, ultima_reforma_texto: cambios.length ? `DOF ${cambios.at(-1)!.split("-").reverse().join("/")}` : "Sin reforma",
      nota: resto || null, archivo, entradas,
    });
  }
  if (!out.length) throw new Error("la lista de reglamentos de la Cámara no trae ningún reglamento");
  return out;
}

// El texto de una ley, artículo por artículo. Entra el texto en párrafos (src/leyes/word.ts) y sale:
//   - el encabezado (el nombre de la ley, «TEXTO VIGENTE», la última reforma, el decreto de promulgación);
//   - cada artículo del cuerpo, con su número tal como lo escribe la ley («Artículo 3o. Bis»), una clave para encontrarlo
//     (`3-bis`), dónde está (libro, título, capítulo, sección), su texto y las notas de reforma que la Cámara le pone debajo
//     («Párrafo reformado DOF 15-01-2026»), ya leídas: qué se reformó, adicionó o derogó y en qué fecha del DOF;
//   - los transitorios: los de la publicación original y los de cada decreto de reforma, con su fecha.
//
// Las notas de reforma son de la Cámara y van aparte del texto del artículo: no son parte de la ley. Con ellas se sabe, de
// cada reforma, qué artículos tocó, aunque el observatorio no haya visto el texto anterior.
//
// Lo que no se reconoce no se adivina: un párrafo que no es encabezado, ni artículo, ni nota, sigue al artículo en curso.

import { FIN_DE_CELDA } from "./word";

export type Evento = { que: string; accion: string; fecha: string };
export type Articulo = { orden: number; clave: string; numero: string; etiqueta: string; ubicacion: string[]; texto: string; notas: string[]; eventos: Evento[] };
export type Bloque = { tipo: "transitorios" | "transitorios_de_reforma"; titulo: string; fecha: string | null; texto: string };
export type TextoLey = { encabezado: string; articulos: Articulo[]; transitorios: Bloque[] };

const SUFIJO = "[Bb]is|BIS|[Tt]er|TER|[Qq]u[áa]ter|QU[ÁA]TER|[Qq]uintus|QUINTUS|[Qq]uinquies|QUINQUIES|[Ss]exies|SEXIES|[Ss]epties|SEPTIES|[Oo]cties|OCTIES|[Nn]onies|NONIES|[Dd]ecies|DECIES|[A-ZÑ]";
/** «Artículo 3o. Bis.- Texto», «ARTICULO 2o.-A.- Texto», «Artículo 15 Bis 1.- Texto», «Artículo 1. Texto». Entre el número y
 *  cada sufijo va un guion (con o sin espacios), espacios o nada, sin ambigüedad, y a lo más tres sufijos: con «\s*[-–]?\s*»
 *  un renglón como «Artículo 39.BIS I N S T I T U T O…» hacía probar millones de combinaciones. Leyes estatales: «ART. 12.-»
 *  (Chiapas), «ARTICULO 1 al 72. Derogados.» (Chihuahua) y «Artículo 1» solo en su renglón, con el texto en el siguiente
 *  (Puebla). */
const ARTICULO = new RegExp(`^(?:Art[íi]culo|ART[ÍI]CULO|Art\\.|ART\\.)\\s*\\*?\\s*((?:\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\s*[oºª°])?(?:\\s+(?:al|AL|Al)\\s+\\d+(?:\\s*[oºª°])?)?(?:\\s*[-–]\\s*\\d+(?=\\s*(?:\\.|[-–]|:|[Bb]is|BIS)))?(?:\\s*\\.)?(?:(?:\\s*[-–]\\s*|\\s+)?(?:${SUFIJO})(?:(?:\\s*[-–]\\s*|\\s+)?\\d+)?(?![A-Za-zÁÉÍÓÚÑáéíóúñ])\\.?){0,3})(?:(?:\\s*(?:\\.\\s*[-–]|[-–]|\\.|:)|(?<=[ºª°](?:\\s+(?:Bis|BIS|Ter|TER)(?:\\s+[A-Z])?)?)(?=\\s+[A-ZÁÉÍÓÚÑ¿"“(]))\\s*(.*)|\\s*)$`);
/** La Constitución de Baja California Sur numera sin la palabra «Artículo»: «1o.- El Estado…», «22 Bis.- …». Solo si la ley no
 *  tiene ningún «Artículo 1» y sí una serie 1, 2, 3… de al menos diez así. */
const NUMERAL = /^(\d{1,4}(?:\s*[oºª°])?(?:\s+(?:Bis|BIS|Ter|TER|Qu[áa]ter|QU[ÁA]TER))?)\s*\.\s*[-–]\s*(.*)$/;
/** Un encabezado de artículo con «.-» después de un punto o un paréntesis, a media línea. */
const PEGADO = /(?<=[.)])[ \t]+(?=(?:ART\.|ART[ÍI]CULO|Art[íi]culo)\s*\*?\s*\d+[^\s]{0,4}(?:\s+(?:BIS|TER|Bis|Ter))?\s*\.\s*[-–])|(?<=\))[ \t]+(?=(?:ART\.|ART[ÍI]CULO|Art[íi]culo)\s*\*?\s*\d+[oºª°]?\.?\s+[A-ZÁÉÍÓÚÑ])/;
/** «Artículo l°.-» (una ele por el uno, Oaxaca). */
const ELE_POR_UNO = /^(Art[íi]culo|ART[ÍI]CULO)\s+l([°º]|o\.)/;
/** Un encabezado corto pegado al artículo que sigue en el PDF: «Objeto de la Ley Artículo 1. La presente…», «Capítulo I
 *  Principios del Procedimiento Artículo 1. …», «REFORMADO P.O. 7544 C 24 DE DICIEMBRE DE 2014 Artículo 1.- …». Se separa
 *  si lo de antes tiene a lo más 160 letras, no cierra una oración y no termina en una palabra que cite («al», «del», «el»…). */
const PEGADO_A_ENCABEZADO = /^(.{3,160}?)\s+((?:Art[íi]culo|ART[ÍI]CULO)\s+\*?\d+[oºª°]?(?:\s+(?:Bis|BIS|bis|Ter|TER|ter))?\s*(?:\.\s*[-–]?|[-–])\s+[A-ZÁÉÍÓÚÑ¿"“(][\s\S]*)$/;
function separarEncabezado(p: string): string[] {
  const m = PEGADO_A_ENCABEZADO.exec(p);
  // Una oración cerrada: una palabra de cuatro o más minúsculas y su punto («…de su impugnación. Las…»); «Spto. E», «P.O.» o
  // «SPTO. I» son abreviaturas de la nota de reforma, no fin de oración.
  if (!m || /[a-záéíóúñ]{4,}[.;:]\s+[A-ZÁÉÍÓÚÑ]/.test(m[1]) || /\b(?:al|del|el|la|los|las|en|de|y|o|e|conforme|según|segun|términos|terminos|citado|dicho|presente|mismo)$/i.test(m[1].trim())) return [p];
  return [m[1], m[2]];
}
/** Las notas de la Cámara: «Artículo reformado DOF …», «Párrafo adicionado DOF …», «Reforma DOF 31-12-1974: …». */
/** Las leyes viejas que numeran con palabras: «ARTICULO NOVENO.- …». Solo si la ley no tiene ningún artículo con número. */
const ORDINAL = /^(?:ART[ÍI]CULOS?|Art[íi]culos?)\s+((?:(?:D[ÉE]CIMO|VIG[ÉE]SIMO|TRIG[ÉE]SIMO|CUADRAG[ÉE]SIMO)\s*)?(?:PRIMERO|SEGUNDO|TERCERO|CUARTO|QUINTO|SEXTO|S[ÉE]PTIMO|OCTAVO|NOVENO|D[ÉE]CIMO|UND[ÉE]CIMO|DUOD[ÉE]CIMO|VIG[ÉE]SIMO|TRIG[ÉE]SIMO|[ÚU]NICO)(?:\s+(?:A|Y)\s+[A-ZÉÚ ]+?)?)\s*(?:\.\s*[-–]|[-–]|\.|:)\s*(.*)$/i;
const NOTA = /^(?:Art[íi]culos?|P[áa]rrafos?|Fracci[óo]n(?:es)?|Incisos?|Sub-?incisos?|Apartados?|Numerales?|Cap[íi]tulos?|T[íi]tulos?|Secci[óo]n(?:es)?|Denominaci[óo]n|Libros?|Bases?|Rubros?|Tablas?|Anexos?|Puntos?|Literal(?:es)?|Reforma|Fe de erratas|Nota|Se recorre|Ep[íi]grafe|Encabezado|Definici[óo]n|Segmento|Oraci[óo]n|Texto|Tarifa|Cuota)\b[^\n]{0,300}?\bDOF\s+\d{2}-\d{2}-\d{4}/i;
const ESTRUCTURA = /^(LIBRO|T[ÍI]TULO|CAP[ÍI]TULO|SECCI[ÓO]N|SUBCAP[ÍI]TULO|Libro|T[íi]tulo|Cap[íi]tulo|Secci[óo]n)\s+([IVXLCDM]+\b|[ÚU]NICO|[ÚU]nico|[A-ZÁÉÍÓÚ][A-Za-záéíóúñÁÉÍÓÚÑ]*|\d+)(?:\s+(?:Bis|BIS|Ter|TER))?\.?$/;
const NIVEL: Record<string, number> = { libro: 0, titulo: 1, capitulo: 2, subcapitulo: 3, seccion: 3 };
const TRANSITORIOS = /^(?:ART[ÍI]CULOS?\s+)?TRANSITORIOS?\.?$/i;
const DE_REFORMA = /^ART[ÍI]CULOS?\s+TRANSITORIOS\s+DE\s+(?:LOS\s+)?DECRETOS?\s+DE\s+REFORMAS?/i;
const INICIO_DECRETO = /^(?:DECRETO|Decreto|ACUERDO|FE DE ERRATAS|SENTENCIA|ACLARACI[ÓO]N|DECLARATORIA|RESOLUCI[ÓO]N|LEY)\b/;
const MESES: Record<string, number> = { enero: 1, febrero: 2, marzo: 3, abril: 4, mayo: 5, junio: 6, julio: 7, agosto: 8, septiembre: 9, setiembre: 9, octubre: 10, noviembre: 11, diciembre: 12 };

const sinAcentos = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "");
/** «1o.» → `1`, «3o. Bis.» → `3-bis`, «2o.-A.» → `2-a`, «15 Bis 1.» → `15-bis-1`. */
export const claveDeArticulo = (numero: string) => numero.replace(/(\d),(?=\d{3})/g, "$1").toLowerCase().replace(/[áéíóúü]/g, (v) => "aeiouu"["áéíóúü".indexOf(v)]).replace(/(\d)\s*[oºª°](?![a-zñ])/g, "$1").replace(/[^a-z0-9ñ]+/g, "-").replace(/^-+|-+$/g, "");
const fechaIso = (d: string) => { const [dd, mm, aa] = d.split("-"); return `${aa}-${mm}-${dd}`; };

/** Las fechas de una nota de reforma, con qué pasó: «Artículo adicionado DOF 04-01-1980. Reformado DOF 09-04-2012, 01-05-2019». */
export function leerNota(nota: string): Evento[] {
  const que = sinAcentos(nota.split(/\s+/)[0] ?? "").toLowerCase().replace(/s$/, "");
  const out: Evento[] = [];
  const re = /(reformad|adicionad|derogad|recorrid|abrogad|original|fe de erratas|aclarad|modificad|actualizad|invalidad)[oa]?s?\b[^.;:]*?\bDOF\s+((?:\d{2}-\d{2}-\d{4}(?:\s*(?:,|y)\s*)?)+)/gi;
  for (const m of nota.matchAll(re)) {
    const accion = sinAcentos(m[1]).toLowerCase().replace(/ad$/, "ado").replace(/^original$/, "original");
    for (const d of m[2].match(/\d{2}-\d{2}-\d{4}/g) ?? []) out.push({ que, accion: accion === "fe de erratas" ? "fe de erratas" : accion, fecha: fechaIso(d) });
  }
  // «Reforma DOF 31-12-1974: Suprimió…» no trae verbo antes de la fecha.
  if (!out.length) for (const d of nota.match(/\d{2}-\d{2}-\d{4}/g) ?? []) out.push({ que, accion: "nota", fecha: fechaIso(d) });
  return out;
}

/** «Publicado en el Diario Oficial de la Federación el 14 de mayo de 2026» → 2026-05-14. */
function fechaPublicado(p: string): string | null {
  const m = /\b(\d{1,2})(?:o|º)?\s+de\s+([a-záéíóú]+)\s+(?:de|del)\s+(\d{4})/i.exec(p);
  if (!m) return null;
  const mes = MESES[sinAcentos(m[2]).toLowerCase()];
  return mes ? `${m[3]}-${String(mes).padStart(2, "0")}-${m[1].padStart(2, "0")}` : null;
}

export function dividirEnArticulos(texto: string): TextoLey {
  // Los renglones que terminan una celda de tabla vienen marcados (src/leyes/word.ts): nunca son encabezado de un artículo.
  // Un artículo que el PDF pegó a la nota de reforma anterior («(F. DE E., P.O. 20 DE ABRIL DE 1938) ART. 29.- …») va aparte.
  const crudos = texto.split("\n").flatMap((p) => (p.includes(FIN_DE_CELDA) ? [p] : separarEncabezado(p.replace(ELE_POR_UNO, "$1 1$2")).flatMap((x) => x.split(PEGADO)))).map((p) => p.trim()).filter((p) => p && p !== FIN_DE_CELDA);
  const celda = crudos.map((p) => p.endsWith(FIN_DE_CELDA));
  const parrafos = crudos.map((p) => p.split(FIN_DE_CELDA).join("").trim());
  // Con números («Artículo 1o.»), o con palabras si la ley no tiene ni uno con número.
  const conArticulo = parrafos.some((p, i) => !celda[i] && /^1(?!\d)/.test(ARTICULO.exec(p)?.[1] ?? ""));
  // Sin la palabra «Artículo» en su cuerpo, aunque la traigan los transitorios de sus decretos (Baja California Sur).
  const serieNumeral = serieMasLarga(parrafos.map((p, i) => (celda[i] ? null : NUMERAL.exec(p)?.[1] ?? null)));
  const numeral = serieNumeral >= 10 && (!conArticulo || serieNumeral > 2 * serieMasLarga(parrafos.map((p, i) => (celda[i] ? null : ARTICULO.exec(p)?.[1] ?? null))));
  const conNumero = conArticulo || numeral;
  const CABEZA = numeral ? NUMERAL : conArticulo ? ARTICULO : ORDINAL;
  const encabezadoDe = (p: string, i: number): RegExpExecArray | null => {
    if (celda[i]) return null;
    const m = CABEZA.exec(p);
    // «Artículo 2o., fracción I» cita un artículo, no lo empieza.
    return m && !/^[,;)]/.test(m[2]) ? m : null;
  };
  const base = (numero: string) => parseInt(numero.replace(/(\d),(?=\d{3})/g, "$1"), 10); // «1,000» es mil
  // Dónde empieza la ley: su primer «artículo 1». Si más adelante hay otro «artículo 1» que sigue una serie mucho más larga
  // (1, 2, 3…), la ley empieza ahí: algunos archivos estatales traen antes el decreto de su última reforma, que cita artículos
  // sueltos (Guerrero: 1, 29, 86, 137, 176 y luego el código completo).
  let inicio = -1;
  if (conNumero) {
    let mejor = 0;
    for (let i = 0; i < parrafos.length; i++) {
      const m = encabezadoDe(parrafos[i], i);
      if (!m || !/^1(?!\d)/.test(m[1])) continue;
      let serie = 1, ultimo = 1;
      for (let k = i + 1; k < parrafos.length && serie < 30; k++) {
        if (TRANSITORIOS.test(parrafos[k])) break;
        const a = encabezadoDe(parrafos[k], k);
        if (!a) continue;
        const b = base(a[1]);
        // Se admiten huecos cortos (un artículo pegado al anterior en el PDF, uno derogado que no se escribe).
        if (b >= ultimo && b <= ultimo + 5) { serie++; ultimo = b; } else break;
      }
      if (inicio < 0 || (mejor < 10 && serie >= 10 && serie > 2 * mejor)) { inicio = i; mejor = serie; }
    }
  }
  const encabezado: string[] = [], articulos: Articulo[] = [], transitorios: Bloque[] = [];
  const ubicacion: string[] = [];
  let actual: (Articulo & { partes: string[] }) | null = null;
  let bloque: (Bloque & { partes: string[] }) | null = null;
  let modo: "encabezado" | "cuerpo" | "transitorios" | "reformas" = "encabezado";
  const claves = new Map<string, number>();

  const cerrarArticulo = () => { if (actual) { const { partes, ...a } = actual; articulos.push({ ...a, texto: partes.join("\n") }); actual = null; } };
  let ultimoFueNota = false;
  // Los encabezados de estructura que aparecen después de un artículo: si sigue otro artículo, eran suyos; si sigue texto, son
  // parte del artículo en curso (la Tarifa de la LIGIE, dentro de su artículo 1o., tiene sus propias secciones y capítulos).
  let entre: string[] = [];
  const cerrarBloque = () => { if (bloque) { transitorios.push({ tipo: bloque.tipo, titulo: bloque.titulo, fecha: bloque.fecha, texto: bloque.partes.join("\n") }); bloque = null; } };

  for (let i = 0; i < parrafos.length; i++) {
    const p = parrafos[i];
    if (modo === "encabezado" || modo === "cuerpo") {
      const art = encabezadoDe(p, i);
      if (modo === "encabezado" && (conNumero ? i < inicio || !(art && /^1(?!\d)/.test(art[1])) : !art)) {
        // Lo que va antes del artículo 1, salvo los encabezados de estructura que ya son del cuerpo.
        const est = ESTRUCTURA.exec(p);
        if (est) { ponerUbicacion(ubicacion, est[1], p, parrafos[i + 1]); if (esNombre(parrafos[i + 1])) i++; }
        else encabezado.push(p);
        continue;
      }
      if (modo === "cuerpo" && TRANSITORIOS.test(p)) { entre = []; cerrarArticulo(); modo = "transitorios"; bloque = { tipo: "transitorios", titulo: p, fecha: null, texto: "", partes: [] }; continue; }
      // Una nota al pie pegada al número en el PDF («Artículo 3532»: el 35 y su nota 32): si el número salta muy lejos y un
      // principio suyo es el que sigue, se toma ese.
      if (art && actual && conNumero && /^\d+$/.test(art[1]) && base(art[1]) > base(actual.numero) + 50) {
        const prev = base(actual.numero);
        for (let k = art[1].length - 1; k >= 1; k--) { const c = Number(art[1].slice(0, k)); if (c >= prev && c <= prev + 3) { art[1] = art[1].slice(0, k); break; } }
      }
      // Un artículo que va hacia atrás (el 54 después del 1777) es una cita: la Cámara copia en sus notas el texto de otra ley.
      // Sigue a la nota que lo cita, o al artículo en curso.
      if (art && actual && conNumero && base(art[1]) < base(actual.numero) - 1) {
        if (ultimoFueNota) actual.notas.push(p); else actual.partes.push(p);
        continue;
      }
      if (art) {
        cerrarArticulo(); modo = "cuerpo"; ultimoFueNota = false; entre = [];
        const numero = art[1].replace(/[\s.\-–]+$/, "").replace(/(\d)o$/, "$1o.");
        let clave = claveDeArticulo(numero);
        const n = (claves.get(clave) ?? 0) + 1; claves.set(clave, n);
        if (n > 1) clave = `${clave}-${n}`; // el mismo número otra vez (otro libro, otra parte): no se pisa
        actual = { orden: articulos.length + 1, clave, numero, etiqueta: `${numeral || p.startsWith("ART") ? "Artículo" : p.slice(0, p.indexOf(" ")).replace(/^Art\.$/, "Artículo")} ${numero}`, ubicacion: ubicacion.filter(Boolean), texto: "", notas: [], eventos: [], partes: art[2] ? [art[2]] : [] };
        continue;
      }
      if (NOTA.test(p) && p.length < 600) { if (actual) { actual.notas.push(p); actual.eventos.push(...leerNota(p)); ultimoFueNota = true; } continue; }
      const est = ESTRUCTURA.exec(p);
      if (est && p.length < 80) {
        ponerUbicacion(ubicacion, est[1], p, parrafos[i + 1]);
        if (actual) entre.push(p);
        if (esNombre(parrafos[i + 1])) { if (actual) entre.push(parrafos[i + 1]); i++; }
        continue;
      }
      if (actual && entre.length) { actual.partes.push(...entre); entre = []; ultimoFueNota = false; }
      if (actual) { if (ultimoFueNota && /^(?:Nota|NOTA)\b/.test(actual.notas.at(-1) ?? "")) actual.notas.push(p); else { actual.partes.push(p); ultimoFueNota = false; } }
      continue;
    }
    // Transitorios: los de la publicación original y, después, los de cada decreto de reforma.
    if (DE_REFORMA.test(p)) { cerrarBloque(); modo = "reformas"; continue; }
    if (modo === "reformas" && INICIO_DECRETO.test(p) && p.length < 2_000 && (!bloque || bloque.partes.length > 0 || bloque.fecha)) {
      cerrarBloque();
      bloque = { tipo: "transitorios_de_reforma", titulo: p, fecha: null, texto: "", partes: [] };
      continue;
    }
    if (bloque && !bloque.fecha && /^Publicad[oa]s?\s+en\s+el\s+Diario\s+Oficial/i.test(p)) { bloque.fecha = fechaPublicado(p); continue; }
    if (bloque) bloque.partes.push(p);
  }
  cerrarArticulo(); cerrarBloque();
  return { encabezado: encabezado.join("\n"), articulos, transitorios };
}

/** Un encabezado de estructura («TÍTULO PRIMERO») y su nombre en el párrafo siguiente («Principios Generales»). */
function ponerUbicacion(ubicacion: string[], tipo: string, p: string, siguiente: string | undefined) {
  const nivel = NIVEL[sinAcentos(tipo).toLowerCase()] ?? 2;
  ubicacion.length = Math.min(ubicacion.length, nivel);
  while (ubicacion.length < nivel) ubicacion.push("");
  ubicacion[nivel] = esNombre(siguiente) ? `${p} ${siguiente}` : p;
}
const esNombre = (p: string | undefined) => !!p && p.length < 200 && !ARTICULO.test(p) && !NOTA.test(p) && !ESTRUCTURA.test(p) && !TRANSITORIOS.test(p) && !/[.;:]$/.test(p);

/** La serie 1, 2, 3… más larga entre los números de encabezado (`null` donde no hay), con huecos cortos. */
function serieMasLarga(numeros: (string | null)[]): number {
  let mejor = 0;
  for (let i = 0; i < numeros.length; i++) {
    if (!numeros[i] || !/^1(?!\d)/.test(numeros[i]!)) continue;
    let serie = 1, ultimo = 1;
    for (let k = i + 1; k < numeros.length && serie < 200; k++) {
      if (!numeros[k]) continue;
      const b = parseInt(numeros[k]!, 10);
      if (b >= ultimo && b <= ultimo + 5) { serie++; ultimo = b; } else break;
    }
    mejor = Math.max(mejor, serie);
  }
  return mejor;
}

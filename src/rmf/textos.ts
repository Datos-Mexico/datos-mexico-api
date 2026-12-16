// El texto de la Resolución Miscelánea Fiscal, regla por regla. La resolución de cada año la publica el DOF como un PDF aparte
// (dof.gob.mx/AAAA/SHCP/…pdf), que aquí se lee con pdf.js (unpdf); sus modificaciones, como texto de la nota (SIDOF). De ese
// texto salen las reglas («2.7.1.1.», con su título en el párrafo de arriba y su fundamento al final: «CFF 28, 30, RMF
// 2.8.1.4.») y, de cada modificación, qué reglas reforma, adiciona o deroga y el texto que publica de cada una, tal cual (con
// sus «…» donde el texto no cambia).
import { getDocumentProxy } from "unpdf";

export type Regla = { regla: string; numero: string; titulo: string | null; ubicacion: string[]; texto: string };
export type Modificacion = { reformadas: string[]; adicionadas: string[]; derogadas: string[]; fragmentos: Regla[] };

/** El número de una regla: «2.7.1.1.»; en las resoluciones de antes de 2014, con el libro en romanos: «I.2.7.1.1.». */
const NUMERO = String.raw`(?:[IVX]{1,4}\.)?\d{1,2}\.(?:\d{1,3}\.){1,4}`;
const INICIO_DE_REGLA = new RegExp(String.raw`^(${NUMERO})(?:\s+([\s\S]*))?$`);
/** «Título 2. Código Fiscal…», «Capítulo 2.7. De los…», «Sección 2.7.1. Disposiciones…» (no «Título IV de la Ley del ISR…»). */
const ENCABEZADO = /^(?:(?:T[íi]tulo|Cap[íi]tulo|Secci[óo]n|Subsecci[óo]n|Libro)\s+(?:[IVX]{1,4}\.)?\d{1,2}(?:\.\d{1,3})*\.?(?:\s|$)|T[íi]tulo\s+[IVX]{1,4}\.\s+[A-ZÁÉÍÓÚ])/;
export const claveDeRegla = (numero: string) => numero.replace(/\.$/, "").toLowerCase();

type Renglon = { y: number; fin: number; t: string; tam: number };
const esEncabezadoDof = (l: string) => /DIARIO OFICIAL/.test(l) && /\b(lunes|martes|mi[ée]rcoles|jueves|viernes|s[áa]bado|domingo)\b.*\b\d{4}\b/i.test(l) && l.length < 90;

/** El texto de un PDF en párrafos. pdf.js da cada trozo de texto con su posición; se arman los renglones (misma altura) y se
 *  juntan en párrafos: dentro de un párrafo los renglones van a la distancia de su letra (unos 11 puntos con letra de 9) y
 *  entre párrafos, títulos y encabezados hay más espacio. Entre páginas, un párrafo sigue si su último renglón no cerraba en
 *  punto, dos puntos o punto y coma. Sin el encabezado del DOF de cada página, sin los encabezados y pies que se repiten en
 *  muchas páginas (el nombre de la ley y del instituto en los PDF de los congresos) y sin los números de página. */
export async function textoDePdf(bytes: Uint8Array, o: { hastaTransitorios?: boolean } = {}): Promise<{ paginas: number; parrafos: string[]; leidas: number }> {
  // pdf.js se queda con el búfer que recibe (lo transfiere): se le da una copia, para que quien llama conserve el suyo.
  const pdf = await getDocumentProxy(bytes.slice());
  const paginas: Renglon[][] = [];
  let vistaRegla = false, fin = false;
  // Primera pasada: los renglones de cada página. Con `hastaTransitorios`, se deja de leer en la página donde terminan las reglas
  // (las resoluciones de algunos años traen sus anexos en el mismo PDF, de cientos de páginas más).
  for (let n = 1; n <= pdf.numPages && !(o.hastaTransitorios && fin); n++) {
    const pagina = await pdf.getPage(n);
    const contenido = await pagina.getTextContent();
    const renglones: Renglon[] = [];
    for (const it of contenido.items as { str?: string; transform: number[]; width: number }[]) {
      if (typeof it.str !== "string" || !it.str) continue;
      const x = it.transform[4], y = it.transform[5], tam = Math.abs(it.transform[3]) || Math.abs(it.transform[0]) || 9;
      const u = renglones[renglones.length - 1];
      if (u && Math.abs(u.y - y) <= Math.max(2, tam * 0.3)) {
        if (x > u.fin + tam * 0.15 && !/\s$/.test(u.t) && !/^\s/.test(it.str)) u.t += " ";
        u.t += it.str; u.fin = Math.max(u.fin, x + it.width); u.tam = Math.max(u.tam, tam);
      } else renglones.push({ y, fin: x + it.width, t: it.str, tam });
    }
    pagina.cleanup();
    for (const r of renglones) { r.t = r.t.replace(/\s+/g, " ").trim(); if (!vistaRegla && INICIO_DE_REGLA.test(r.t)) vistaRegla = true; else if (vistaRegla && /^(?:Transitorios?|TRANSITORIOS?)$/.test(r.t)) fin = true; }
    paginas.push(renglones.filter((r) => r.t));
  }
  // Lo que se repite arriba o abajo de muchas páginas (con los números cambiados por #) es encabezado o pie.
  const forma = (t: string) => t.replace(/\d+/g, "#").toLowerCase();
  const veces = new Map<string, number>();
  // Las orillas de una página son sus tres renglones más altos y sus tres más bajos (por su posición, no por su orden en el
  // archivo: hay PDF que escriben el pie de página antes que el cuerpo).
  const orillas = (rs: Renglon[]) => { const p = [...rs].sort((a, b) => b.y - a.y); return new Set([...p.slice(0, 3), ...p.slice(-3)]); };
  for (const rs of paginas) for (const f of new Set([...orillas(rs)].map((r) => forma(r.t)))) veces.set(f, (veces.get(f) ?? 0) + 1);
  // Solo cuenta lo que está en la mitad de las páginas o más y no parece texto: no cierra en punto ni empieza un artículo o regla.
  const minimo = Math.max(3, Math.ceil(paginas.length * 0.5));
  const repetido = new Set([...veces.entries()].filter(([f, v]) => v >= minimo && !/[.;:]$/.test(f) && !/^art[íi]culo\s/.test(f) && !INICIO_DE_REGLA.test(f.replace(/#/g, "1"))).map(([f]) => f));
  const out: string[] = [];
  let abierto = false;
  for (const renglones of paginas) {
    const orilla = orillas(renglones);
    const rs = renglones.filter((r) => !(orilla.has(r) && (repetido.has(forma(r.t)) || /^(?:p[áa]gina\s+)?\d{1,4}(?:\s*(?:de|\/)\s*\d{1,4})?$/i.test(r.t))));
    let previo: Renglon | null = null;
    const hueco = (a: Renglon, b: Renglon) => a.y - b.y > a.tam * 1.42 || a.y < b.y;
    for (let k = 0; k < rs.length; k++) {
      const r = rs[k], t = r.t;
      if (!previo && esEncabezadoDof(t)) continue;
      // Al empezar la página, el párrafo de la anterior sigue salvo que haya cerrado (punto, fundamento) o que este renglón sea
      // el título de una regla (lo que sigue, separado, empieza con su número).
      const sig = rs[k + 1];
      const esTitulo = !previo && !!sig && hueco(r, sig) && INICIO_DE_REGLA.test(sig.t);
      const nuevo = previo ? hueco(previo, r) : !abierto || esTitulo;
      if (nuevo || !out.length) out.push(t); else out[out.length - 1] += ` ${t}`;
      previo = r;
    }
    abierto = !!out.length && !/[.:;]$/.test(out[out.length - 1]) && !esFundamento(out[out.length - 1]);
  }
  const total = pdf.numPages;
  await (pdf as unknown as { cleanup?: () => Promise<void> }).cleanup?.();
  return { paginas: total, parrafos: out, leidas: paginas.length };
}

/** El párrafo de fundamento con que cierra cada regla: «CFF 28, 30, RMF 2.8.1.4.», «LISR 27, RLISR 3, Decreto 30/09/2026». */
export const esFundamento = (l: string) => /^[A-Z]{2,8}\s+[\dIVX]/.test(l) && l.length < 1500 && (l.match(/\b[a-zñáéíóú]{4,}\b/g) ?? []).length <= 4;

/** Divide el texto, ya en párrafos, en reglas. Cada regla empieza en el párrafo que lleva su número («2.7.1.1. Para los
 *  efectos…»); su título es el párrafo de arriba (sin punto final, que no es encabezado ni fundamento); sus párrafos siguen hasta
 *  el título de la siguiente. Los encabezados (Título, Capítulo, Sección) dan su ubicación. Se detiene en los transitorios. */
export function dividirEnReglas(parrafos: string[]): { reglas: Regla[]; transitorios: string | null } {
  const esInicio = (k: number) => { const m = INICIO_DE_REGLA.exec(parrafos[k]); return !!m && (!!m[2] || (!!parrafos[k + 1] && !INICIO_DE_REGLA.test(parrafos[k + 1]))); };
  // Los transitorios van después de la última regla (el índice del principio también dice «Transitorios»).
  const primera = parrafos.findIndex((_, k) => esInicio(k));
  const t = primera < 0 ? -1 : parrafos.findIndex((l, k) => k > primera && /^(?:Transitorios?|TRANSITORIOS?)$/.test(l));
  const fin = primera < 0 ? 0 : t < 0 ? parrafos.length : t;
  const reglas: Regla[] = [];
  const vistos = new Set<string>();
  let ubicacion: string[] = [];
  let cuerpo: string[] = [];
  let actual: Regla | null = null;
  let suelto: string | null = null; // el último párrafo fuera de una regla (el título de la que sigue a un encabezado)
  const cerrar = () => { if (actual) { actual.texto = cuerpo.join("\n").trim(); reglas.push(actual); } actual = null; cuerpo = []; };
  for (let i = 0; i < fin; i++) {
    const p = parrafos[i];
    const m = INICIO_DE_REGLA.exec(p);
    if (m && !vistos.has(claveDeRegla(m[1])) && esInicio(i)) {
      const arriba: string | null = actual ? cuerpo[cuerpo.length - 1] ?? null : suelto;
      // El título va entre el fundamento de la regla anterior (o un encabezado) y el número. Si no se ve ese fundamento, solo
      // cuenta como título un párrafo que no cierra en punto.
      const trasFundamento: boolean = actual ? cuerpo.length >= 2 && esFundamento(cuerpo[cuerpo.length - 2]) : suelto !== null;
      const titulo: string | null = arriba && !ENCABEZADO.test(arriba) && !esFundamento(arriba) && !/^(?:\.\.\.|…)$/.test(arriba) && arriba.length < 700 && (trasFundamento || !/[.;:]$/.test(arriba)) ? arriba : null;
      if (titulo && actual) cuerpo.pop();
      cerrar();
      vistos.add(claveDeRegla(m[1]));
      actual = { regla: claveDeRegla(m[1]), numero: m[1], titulo, ubicacion: [...ubicacion], texto: "" };
      if (m[2]) cuerpo.push(m[2]);
      suelto = null;
      continue;
    }
    if (ENCABEZADO.test(p)) {
      const nivel = /^t[íi]tulo/i.test(p) ? 0 : /^cap[íi]tulo/i.test(p) ? 1 : /^secci[óo]n/i.test(p) ? 2 : 3;
      cerrar();
      ubicacion = [...ubicacion.slice(0, nivel), p];
      suelto = null;
      continue;
    }
    if (actual) cuerpo.push(p); else suelto = p;
  }
  cerrar();
  return { reglas, transitorios: t >= 0 ? parrafos.slice(t).join("\n") : null };
}

/** Las listas de reglas de una frase como «Se reforman las reglas 2.1.6., primer párrafo, fracción II; 2.2.5., primer
 *  párrafo; … y se deroga la regla 2.7.1.27.»: qué reglas se reforman, cuáles se adicionan y cuáles se derogan. */
export function instrucciones(texto: string): Pick<Modificacion, "reformadas" | "adicionadas" | "derogadas"> {
  const out = { reformadas: new Set<string>(), adicionadas: new Set<string>(), derogadas: new Set<string>() };
  const t = texto.replace(/\s+/g, " ").split(/para quedar de la siguiente manera/i)[0];
  const tramos = [...t.matchAll(/\bse (reforma|adiciona|deroga)n?\b/gi)];
  for (let k = 0; k < tramos.length; k++) {
    const tramo = t.slice(tramos[k].index!, k + 1 < tramos.length ? tramos[k + 1].index! : t.length);
    const verbo = tramos[k][1].toLowerCase();
    const destino = verbo === "reforma" ? out.reformadas : verbo === "adiciona" ? out.adicionadas : out.derogadas;
    // En el orden en que aparecen: reglas sueltas y rangos («las reglas 11.4.1. a 11.4.10.»). Los capítulos y las secciones
    // («Capítulo 11.4.») van con su palabra delante y no son reglas.
    const hallados: [number, string[]][] = [];
    const enRango = new Set<number>();
    for (const m of tramo.matchAll(new RegExp(String.raw`(${NUMERO})\s+a\s+(${NUMERO})`, "g"))) {
      const a = claveDeRegla(m[1]).split("."), b = claveDeRegla(m[2]).split(".");
      if (a.length !== b.length || a.slice(0, -1).join(".") !== b.slice(0, -1).join(".")) continue;
      const lista: string[] = [];
      for (let n = Number(a.at(-1)); n <= Number(b.at(-1)) && lista.length < 300; n++) lista.push([...a.slice(0, -1), String(n)].join("."));
      hallados.push([m.index!, lista]);
      enRango.add(m.index!); enRango.add(m.index! + m[0].length - m[2].length);
    }
    for (const m of tramo.matchAll(new RegExp(String.raw`(?<!Cap[íi]tulo |Secci[óo]n |T[íi]tulo )\b(${NUMERO})`, "g"))) if (!enRango.has(m.index!)) hallados.push([m.index!, [claveDeRegla(m[1])]]);
    for (const [, lista] of hallados.sort((x, y) => x[0] - y[0])) for (const r of lista) destino.add(r);
  }
  return { reformadas: [...out.reformadas], adicionadas: [...out.adicionadas], derogadas: [...out.derogadas] };
}

/** Una resolución de modificaciones: su resolutivo PRIMERO (qué reglas y cómo) y el texto que publica de cada regla. */
export function leerModificacion(parrafos: string[]): Modificacion {
  const i = parrafos.findIndex((l) => /^PRIMERO\.?\s/.test(l));
  if (i < 0) return { reformadas: [], adicionadas: [], derogadas: [], fragmentos: [] };
  const fin = parrafos.findIndex((l, k) => k > i && /^(SEGUNDO|TERCERO|Transitorios|TRANSITORIOS)\b/.test(l));
  const que = instrucciones(parrafos[i]);
  const { reglas } = dividirEnReglas(parrafos.slice(i + 1, fin < 0 ? parrafos.length : fin));
  return { ...que, fragmentos: reglas };
}

/** Si el texto que publica una modificación de una regla es completo (sin «…» que remitan al texto anterior). */
export const esCompleto = (texto: string) => !/(?:^|\n)\s*(?:\.\.\.|…)\s*(?:$|\n)/.test(texto) && !/^\s*(?:\.\.\.|…)/.test(texto);

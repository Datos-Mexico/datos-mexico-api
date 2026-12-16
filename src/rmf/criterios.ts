// Los criterios del SAT que publica la Miscelánea Fiscal en sus anexos: el Anexo 7 (criterios normativos, «1/CFF/N») y el
// Anexo 3 (criterios no vinculativos sobre prácticas fiscales indebidas, «1/CFF/PI»; los derogados llevan «/NV»). En enero de
// cada año se publica la compilación completa; después, cada «Modificación al Anexo 7» publica solo los criterios nuevos o
// cambiados (con «…» en lo demás). Se leen los párrafos que el custodio de la Miscelánea ya guardó (src/rmf/custodio.ts).

export type Criterio = {
  clave: string;          // «59/ISR/IVA/N», como lo escribe el anexo
  anexo: 3 | 7;
  numero: number;
  leyes: string[];        // ["ISR", "IVA"]
  tipo: "N" | "PI" | "NV";
  titulo: string;
  texto: string;
  origen: string | null;  // «Origen Primer antecedente…» y, si es derogado, su derogación y motivo
  estado: "vigente" | "derogado";
};
export type AnexoLeido = { anexo: 3 | 7; ejercicio: number; modificacion: boolean; criterios: Criterio[] };

const CABEZA = /^(?:(?:(?:PRIMERA|SEGUNDA|TERCERA|CUARTA|QUINTA|SEXTA|S[ÉE]PTIMA|OCTAVA|NOVENA|D[ÉE]CIMA)\s+)?MODIFICACI[ÓO]N\s+AL\s+)?ANEXO\s+(\d+)\s+DE\s+LA\s+(?:[A-ZÁÉÍÓÚ]+\s+)*?RESOLUCI[ÓO]N\s+(?:DE\s+MODIFICACIONES\s+A\s+LA\s+RESOLUCI[ÓO]N\s+)?MISCEL[ÁA]NEA\s+FISCAL\s+PARA\s+(\d{4})/i;
const CODIGO = /^(\d+)\/((?:[A-Z]+\/)+)(N|PI|NV)\b\.?\s*(.*)$/;
const VIGENTES = /^A\.\s*Vigentes:?$/i;
const DEROGADOS = /^B\.\s*(?:Derogados|Criterios\s+(?:normativos\s+|no\s+vinculativos\s+)?derogados)\.?:?$/i;
const SECCION = /^[IVXL]+\.\s+(?:Criterios\s+(?:del?|de\s+la|de\s+los)\b|a\s+[IVXL]+\.|\.\.\.|…)/i;
/** Hasta 2022 los anexos no separan vigentes y derogados: sus apartados van por letra («A. Criterios del CFF»). */
const APARTADO = /^[A-Z]{1,2}\.\s+Criterios\s+(?:del?|de\s+la|de\s+los)\b/;
const ORIGEN = /^Origen\b/;
const FIN = /^(?:Atentamente\.?|Transitorios?|TRANSITORIOS?)$/;
const VACIO = /^(?:[A-Z]\.\s*)?(?:\.{3}|…)$/; // «...» y «B. ...»
const PEGADO = /(?<!criterios?(?:\s+(?:normativos?|no\s+vinculativos?))?)\s+(?=\d+\/(?:[A-Z]+\/)+(?:N|PI|NV)\s+[A-ZÁÉÍÓÚÑ])/i;

/** Los anexos 3 y 7 que trae una publicación, con sus criterios. */
export function leerCriterios(parrafos: string[]): AnexoLeido[] {
  const out: AnexoLeido[] = [];
  const inicios: { i: number; anexo: number; ejercicio: number; modificacion: boolean }[] = [];
  parrafos.forEach((p, i) => { const m = CABEZA.exec(p.trim()); if (m) inicios.push({ i, anexo: Number(m[1]), ejercicio: Number(m[2]), modificacion: /MODIFICACI/i.test(p.slice(0, m.index! + 40)) }); });
  for (let k = 0; k < inicios.length; k++) {
    const { i, anexo, ejercicio, modificacion } = inicios[k];
    if (anexo !== 3 && anexo !== 7) continue;
    const seg = parrafos.slice(i + 1, k + 1 < inicios.length ? inicios[k + 1].i : parrafos.length).map((p) => p.trim());
    // El cuerpo empieza en el segundo «A. Vigentes» (el primero es el del contenido); si solo hay uno, en ese.
    // Sin «A. Vigentes» (hasta 2022), el cuerpo empieza en el segundo «A. Criterios del CFF» (el primero es el del contenido).
    let vig = seg.map((p, j) => (VIGENTES.test(p) ? j : -1)).filter((j) => j >= 0);
    if (!vig.length) { const primero = seg.find((p) => APARTADO.test(p)); vig = primero ? seg.map((p, j) => (p === primero ? j : -1)).filter((j) => j >= 0) : []; }
    if (!vig.length) continue;
    // El PDF a veces pega un criterio al origen del anterior («IV/95 Boletín de Normatividad 1 22/IVA/N Cálculo…»): va aparte.
    const cuerpo = seg.slice((vig.length > 1 ? vig[1] : vig[0]) + 1).flatMap((p) => p.split(PEGADO)).map((p) => p.trim());
    const criterios: Criterio[] = [];
    let estado: Criterio["estado"] = "vigente", actual: (Criterio & { partes: string[]; enOrigen: boolean; origenes: string[] }) | null = null;
    const cerrar = () => {
      if (!actual) return;
      const { partes, enOrigen: _, origenes, ...c } = actual;
      const texto = partes.join("\n").trim();
      // En una modificación, «1/ISR/N a …» o un criterio sin texto es lo que no cambió.
      if (!(VACIO.test(c.titulo) || /^a\s/.test(c.titulo) || (modificacion && !texto))) criterios.push({ ...c, texto, origen: origenes.join("\n").trim() || null });
      actual = null;
    };
    for (const p of cuerpo) {
      if (!p || VACIO.test(p)) continue;
      if (FIN.test(p)) break;
      if (DEROGADOS.test(p)) { cerrar(); estado = "derogado"; continue; }
      const m = CODIGO.exec(p);
      if (m) {
        cerrar();
        const leyes = m[2].split("/").filter(Boolean);
        actual = { clave: `${m[1]}/${m[2]}${m[3]}`, anexo: anexo as 3 | 7, numero: Number(m[1]), leyes, tipo: m[3] as Criterio["tipo"], titulo: m[4].trim(), texto: "", origen: null, estado, partes: [], enOrigen: false, origenes: [] };
        continue;
      }
      if (SECCION.test(p) || APARTADO.test(p) || /^Los siguientes criterios continuar[áa]n surtiendo efectos/i.test(p)) continue;
      if (!actual) continue;
      if (ORIGEN.test(p)) { actual.enOrigen = true; actual.origenes.push(p); continue; }
      (actual.enOrigen ? actual.origenes : actual.partes).push(p);
    }
    cerrar();
    out.push({ anexo: anexo as 3 | 7, ejercicio, modificacion, criterios });
  }
  return out;
}

/** ¿El título de una publicación dice que trae el Anexo 3 o el 7? «Anexos 3, 7, 10… de la RMF», «… y Anexo 7». */
export function traeCriterios(titulo: string): boolean {
  for (const m of titulo.matchAll(/Anexos?\s+((?:\d+\s*(?:,|y)\s*)*\d+)/gi)) if (m[1].split(/\s*(?:,|y)\s*/).some((n) => n === "3" || n === "7")) return true;
  return false;
}

/** «59/ISR/IVA/N» ↔ «59-isr-iva-n» para las direcciones. */
export const claveDeCriterio = (c: string) => c.toLowerCase().replace(/\//g, "-");
export const criterioDeClave = (c: string) => c.toUpperCase().replace(/-/g, "/");

type Fila = Criterio & { orden: number; nota: number; fecha: string };
type Cambio = { clave: string; nota: number; fecha: string; accion: "adicionado" | "modificado" | "derogado"; titulo: string; texto: string };

/** Arma los criterios de un año con sus publicaciones en orden (la compilación reemplaza todo su anexo; cada modificación
 *  adiciona, cambia o deroga criterios sueltos). */
export function armarCriterios(publicaciones: { nota: number; fecha: string; ejercicio: number; parrafos: string[] }[]): { criterios: Fila[]; cambios: Cambio[] } {
  const actuales = new Map<string, Fila>(), cambios: Cambio[] = [];
  const llave = (c: { clave: string; estado: string }) => `${c.clave}|${c.estado}`;
  let orden = 0;
  for (const p of [...publicaciones].sort((a, b) => a.fecha.localeCompare(b.fecha) || a.nota - b.nota)) {
    for (const a of leerCriterios(p.parrafos)) {
      if (a.ejercicio !== p.ejercicio) continue;
      if (!a.modificacion) {
        for (const [k, c] of actuales) if (c.anexo === a.anexo) actuales.delete(k);
        for (const c of a.criterios) actuales.set(llave(c), { ...c, orden: ++orden, nota: p.nota, fecha: p.fecha });
        continue;
      }
      for (const c of a.criterios) {
        const vigente = actuales.get(`${c.clave}|vigente`);
        if (c.estado === "derogado") {
          if (vigente) actuales.delete(`${c.clave}|vigente`);
          actuales.set(llave(c), { ...c, texto: c.texto || vigente?.texto || "", titulo: c.titulo || vigente?.titulo || "", orden: vigente?.orden ?? ++orden, nota: p.nota, fecha: p.fecha });
          cambios.push({ clave: c.clave, nota: p.nota, fecha: p.fecha, accion: "derogado", titulo: c.titulo, texto: c.texto });
        } else {
          actuales.set(llave(c), { ...c, origen: c.origen ?? vigente?.origen ?? null, orden: vigente?.orden ?? ++orden, nota: p.nota, fecha: p.fecha });
          cambios.push({ clave: c.clave, nota: p.nota, fecha: p.fecha, accion: vigente ? "modificado" : "adicionado", titulo: c.titulo, texto: c.texto });
        }
      }
    }
  }
  // El orden de lectura: anexo 7 y luego 3; dentro, vigentes y después derogados; por ley en el orden en que el anexo las
  // presenta (CFF, ISR, IVA…) y por número, para que un criterio adicionado después quede en su lugar.
  const todos = [...actuales.values()].sort((a, b) => a.orden - b.orden), posLey = new Map<string, number>();
  for (const c of todos) if (!posLey.has(c.leyes[0])) posLey.set(c.leyes[0], posLey.size);
  const criterios = todos.sort((a, b) => b.anexo - a.anexo || (a.estado === b.estado ? 0 : a.estado === "vigente" ? -1 : 1) || (posLey.get(a.leyes[0])! - posLey.get(b.leyes[0])!) || a.numero - b.numero || a.orden - b.orden);
  return { criterios: criterios.map((c, i) => ({ ...c, orden: i + 1 })), cambios };
}

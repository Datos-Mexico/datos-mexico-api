// Las tesis del Tribunal Federal de Justicia Administrativa en su Revista mensual (tfja.gob.mx): jurisprudencias («JURISPRUDENCIA
// NÚM. IX-J-2aS-84»), precedentes de la Sala Superior («IX-P-SS-486») y criterios aislados de las salas regionales
// («IX-CASR-11ME-3»). De cada una: su clave, su materia (la ley que interpreta), su rubro, su texto y sus datos (el juicio, quién
// lo resolvió, la sesión en que se aprobó y sus precedentes). Solo las tesis (texto judicial, LFDA art. 14, fr. VIII); de la
// Revista no se guarda ni se sirve el PDF, que lleva aviso de derechos: se liga al oficial.

export type Tesis = {
  clave: string;                 // «IX-J-2aS-84»
  tipo: "jurisprudencia" | "precedente" | "criterio_aislado";
  epoca: string;                 // «IX»
  organo: string;                // «Pleno de la Sala Superior», «Primera Sección», «Décimo Primera Sala Regional Metropolitana»
  materia: string | null;        // «CÓDIGO FISCAL DE LA FEDERACIÓN»
  rubro: string;
  texto: string;
  datos: string;                 // el juicio, la votación, la aprobación y sus precedentes, tal cual
  sentencia: string | null;      // el extracto de la sentencia que la Revista publica después («C O N S I D E R A N D O: …»)
  orden: number;
};

const CLAVE = /^((?:X|IX|VIII|VII|VI|V|IV))-(J|P|CASR|CASE|CASA|TASR|CASA)-([A-Za-z0-9]+(?:-[A-Za-z0-9]+)*)$/;
const JURIS = /^JURISPRUDENCIA\s+N[ÚU]M\.?\s+((?:X|IX|VIII|VII|VI|V|IV)-J-[A-Za-z0-9-]+)\s*$/i;
const FIN_DE_TESIS = /^(?:PRECEDENTES?|REITERACI[ÓO]N(?:ES)? QUE SE PUBLICA|VOTO PARTICULAR|VOTOS? PARTICULAR(?:ES)?):?$/i;
const APROBACION = /^\((?:Tesis|Criterio)[^)]*aprobad/i;
const DATOS_DEL_JUICIO = /^(?:Juicio|Cumplimiento de Ejecutoria|Recurso de|Incidente de|Conflicto de|Contradicci[óo]n de|Instancia de|Queja)\b.{0,400}?(?:Resuelt[oa]|N[úu]m\.)/;
// Cabezas y pies de página de la Revista: «Revista Núm. 46, Noviembre 2025 33», «32Tribunal Federal de Justicia
// Administrativa», «PLENO Precedente», «SALAS REGIONALES Criterio Aislado», «Jurisprudencias».
const PIE = /^(?:Revista N[úu]m\.\s*\d+,\s*[A-Za-zÁÉÍÓÚáéíóú-]+\s+\d{4}\s*\d*|\d+\s*Tribunal Federal de Justicia Administrativa|(?:PLENO|PRIMERA SECCI[ÓO]N|SEGUNDA SECCI[ÓO]N|SALAS? REGIONAL(?:ES)?|SALAS? ESPECIALIZADAS?|SALA SUPERIOR)?\s*(?:Jurisprudencias?|Precedentes?|Criterios? Aislados?|Acuerdos?)|\d+)$/;
const PIE_PEGADO = /\s+\d{1,4}\s*Tribunal Federal de Justicia Administrativa$/;
const SENTENCIA = /^(?:C\s?O\s?N\s?S\s?I\s?D\s?E\s?R\s?A\s?N\s?D\s?O|R\s?E\s?S\s?U\s?L\s?T\s?A\s?N\s?D\s?O|V\s?I\s?S\s?T\s?O\s?S)\b/;
const COLA = /\s+(?:PLENO|PRIMERA SECCI[ÓO]N|SEGUNDA SECCI[ÓO]N|SALAS REGIONALES|SALAS ESPECIALIZADAS)\s+(?:Jurisprudencias?|Precedentes?|Criterios? Aislados?)$/;
// Desde 2026 la cabeza de página es «56 Precedente Pleno», «216 Precedente Primera Sección», «8 Jurisprudencia Pleno».
const SECCIONES = "(?:Pleno|Primera Secci[óo]n|Segunda Secci[óo]n|Salas? Regional(?:es)?|Salas? Especializadas?)";
const COLA_2026 = new RegExp(`\\s+\\d{0,4}\\s*(?:Jurisprudencias?|Precedentes?|Criterios? Aislados?|Acuerdos?)\\s+${SECCIONES}$`);
const PIE_2026 = new RegExp(`^\\d{0,4}\\s*(?:Jurisprudencias?|Precedentes?|Criterios? Aislados?|Acuerdos?)\\s+${SECCIONES}$`);
const PARTE_QUE_NO = /^(?:primera|segunda|tercera|cuarta|quinta|sexta|s[ée]ptima)\s+parte\b(?!.*\.{4}).*(?:acuerdos|poder judicial|[íi]ndices)/i;
const ORGANO_POR_SIGLA: Record<string, string> = { SS: "Pleno de la Sala Superior", "1aS": "Primera Sección de la Sala Superior", "2aS": "Segunda Sección de la Sala Superior" };

/** «TERRI- TORIO» → «TERRITORIO», «Sec- ción» → «Sección»: el guion de fin de renglón. */
export const sinGuiones = (t: string) => t.replace(/([A-Za-zÁÉÍÓÚÑáéíóúñü])- ([a-záéíóúñü])/g, "$1$2").replace(/([A-ZÁÉÍÓÚÑ])- ([A-ZÁÉÍÓÚÑ])/g, "$1$2");
const mayusculas = (p: string) => p.length < 220 && !/[a-záéíóúñ]/.test(p) && /[A-ZÁÉÍÓÚÑ]{3}/.test(p);

/** Los párrafos sin cabezas ni pies de página, con lo que la página partió vuelto a unir. */
export function limpiar(parrafos: string[]): string[] {
  const out: string[] = [];
  for (const crudo of parrafos) {
    const p = crudo.replace(COLA, "").replace(COLA_2026, "").replace(PIE_PEGADO, "").trim();
    if (!p || PIE.test(p) || PIE_2026.test(p)) continue;
    const prev = out[out.length - 1];
    // Un párrafo que la página cortó: el anterior no cerró y este empieza en minúscula.
    if (prev && !/[.:;)”"]$/.test(prev) && /^[a-záéíóúñü]/.test(p)) { out[out.length - 1] = /[A-Za-záéíóúñ]-$/.test(prev) ? prev.slice(0, -1) + p : `${prev} ${p}`; continue; }
    out.push(p);
  }
  return out;
}

export function leerTesis(parrafosCrudos: string[]): Tesis[] {
  const p = limpiar(parrafosCrudos);
  // Dónde empieza cada tesis: «JURISPRUDENCIA NÚM. …» o una clave sola en su renglón.
  const inicios: { i: number; clave: string }[] = [];
  let fin = p.length;
  for (let i = 0; i < p.length; i++) {
    if (inicios.length && PARTE_QUE_NO.test(p[i])) { fin = i; break; }
    const j = JURIS.exec(p[i]);
    if (j) { inicios.push({ i, clave: j[1] }); continue; }
    if (CLAVE.test(p[i])) inicios.push({ i, clave: p[i] });
  }
  // Una clave sola también aparece en las listas de precedentes, seguida de los datos de su juicio («Incidente de
  // Incompetencia… Núm.»): solo es tesis si la sigue un rubro en mayúsculas (después de su materia, si la trae).
  const esRubro = (x: string | undefined) => !!x && /^[^a-záéíóúñ]{12,}/.test(x.slice(0, 40)) && !mayusculas(x);
  const validos = inicios.filter(({ i }) => esRubro(p[i + 1]) || (mayusculas(p[i + 1] ?? "") && esRubro(p[i + 2])));
  const tesis: Tesis[] = [];
  const vistas = new Set<string>();
  for (let k = 0; k < validos.length; k++) {
    const { i, clave } = validos[k];
    if (vistas.has(clave)) continue;
    let hasta = k + 1 < validos.length ? validos[k + 1].i : fin;
    // Los encabezados en mayúsculas justo antes de la tesis siguiente (su sala, su materia) son de ella, no de esta.
    while (hasta - 1 > i + 1 && mayusculas(p[hasta - 1])) hasta--;
    // Los de esta: su materia y, si es de una sala regional, la sala.
    const antes: string[] = [];
    for (let a = i - 1; a >= 0 && antes.length < 3 && mayusculas(p[a]) && !CLAVE.test(p[a]); a--) antes.unshift(p[a]);
    const m = CLAVE.exec(clave) ?? CLAVE.exec(clave.replace(/\s+/g, ""));
    if (!m) continue;
    const [, epoca, letra, resto] = m;
    const tipo: Tesis["tipo"] = letra === "J" ? "jurisprudencia" : letra === "P" ? "precedente" : "criterio_aislado";
    const sigla = resto.split("-")[0];
    const sala = antes.find((x) => /\bSALA\b/.test(x) && !/SALA SUPERIOR/.test(x));
    const materia = [...antes].reverse().find((x) => x !== sala && !/^(?:PLENO|PRIMERA SECCI[ÓO]N|SEGUNDA SECCI[ÓO]N)$/.test(x)) ?? null;
    const organo = ORGANO_POR_SIGLA[sigla] ?? (sala ? sala.toLowerCase().replace(/(^|\s)(\p{L})/gu, (_, e, l) => e + l.toUpperCase()).replace(/\b(De|Del|La|Las|Los|Y|En)\b/g, (x) => x.toLowerCase()) : tipo === "criterio_aislado" ? "Sala regional" : "Sala Superior");
    let cuerpo = p.slice(i + 1, hasta);
    // La jurisprudencia trae su materia después de su clave («JURISPRUDENCIA NÚM. …», «CÓDIGO FISCAL DE LA FEDERACIÓN»).
    let materiaDespues: string | null = null;
    if (cuerpo.length > 1 && mayusculas(cuerpo[0])) { materiaDespues = cuerpo[0]; cuerpo = cuerpo.slice(1); }
    if (!cuerpo.length) continue;
    // El rubro: lo que va antes del primer «.-» (en mayúsculas); el texto, lo que sigue, hasta la aprobación o los datos.
    const primero = sinGuiones(cuerpo[0]);
    const corte = primero.indexOf(".-");
    const rubro = (corte > 0 ? primero.slice(0, corte + 1) : primero).trim();
    const texto: string[] = corte > 0 && primero.slice(corte + 2).trim() ? [primero.slice(corte + 2).trim()] : [];
    let d = 1;
    for (; d < cuerpo.length; d++) {
      const x = cuerpo[d];
      if (FIN_DE_TESIS.test(x) || APROBACION.test(x) || DATOS_DEL_JUICIO.test(x)) break;
      texto.push(sinGuiones(x));
    }
    // Lo que sigue al texto: sus datos y, desde «C O N S I D E R A N D O», el extracto de la sentencia.
    const despues = cuerpo.slice(d).map(sinGuiones), s = despues.findIndex((x) => SENTENCIA.test(x));
    const datos = (s < 0 ? despues : despues.slice(0, s)).join("\n").trim();
    const sentencia = s < 0 ? null : despues.slice(s).join("\n").trim() || null;
    if (!rubro || !texto.length) continue;
    vistas.add(clave);
    const suMateria = materiaDespues ?? materia;
    tesis.push({ clave, tipo, epoca, organo, materia: suMateria ? sinGuiones(suMateria) : null, rubro, texto: texto.join("\n"), datos, sentencia, orden: tesis.length + 1 });
  }
  return tesis;
}

/** Las tesis que la Revista dice tener en su índice (Sexta Parte): para cotejar lo leído. */
export function clavesDelIndice(parrafos: string[]): Set<string> {
  const out = new Set<string>();
  let enIndice = false;
  for (const p of parrafos) {
    if (/^[ÍI]ndice Alfab[ée]tico de (?:Jurisprudencias|Precedentes|Criterios Aislados)(?! del Poder)/i.test(p)) enIndice = true;
    else if (/^[ÍI]ndice (?:de Acuerdos|Alfab[ée]tico de (?:Jurisprudencias|Tesis) del Poder)/i.test(p)) enIndice = false;
    if (!enIndice) continue;
    for (const m of p.matchAll(/\b((?:X|IX|VIII|VII)-(?:J|P|CASR|CASE|CASA|TASR)-[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*)\b/g)) out.add(m[1]);
  }
  return out;
}

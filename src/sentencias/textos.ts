// Lo que se lee de una sentencia de la Suprema Corte publicada en el DOF: del título, la instancia, el tipo de asunto y su
// número; del encabezado, quién promovió, contra quién y quién fue ponente; del final, los puntos resolutivos (los párrafos
// «PRIMERO.», «SEGUNDO.»… antes de «Notifíquese») y la votación («Así lo resolvió…»). Todo tal cual.

const TIPOS: [RegExp, string][] = [
  [/acci[oó]n(?:es)? de inconstitucionalidad/i, "accion de inconstitucionalidad"],
  [/controversias? constitucional(?:es)?/i, "controversia constitucional"],
  [/declaratoria general de inconstitucionalidad/i, "declaratoria general de inconstitucionalidad"],
  [/amparo directo en revisi[oó]n/i, "amparo directo en revision"],
  [/amparo en revisi[oó]n/i, "amparo en revision"],
  [/amparo directo/i, "amparo directo"],
  [/contradicci[oó]n de (?:tesis|criterios)/i, "contradiccion de criterios"],
  [/recurso de reclamaci[oó]n/i, "recurso de reclamacion"],
  [/incidente de inejecuci[oó]n/i, "incidente de inejecucion"],
];

export type Encabezado = { instancia: string | null; tipo: string | null; expediente: string | null; anio_expediente: number | null };
export function leerTitulo(titulo: string): Encabezado {
  const instancia = /Tribunal Pleno|el Pleno/i.test(titulo) ? "Pleno" : /Primera Sala/i.test(titulo) ? "Primera Sala" : /Segunda Sala/i.test(titulo) ? "Segunda Sala" : null;
  let tipo: string | null = null, expediente: string | null = null;
  for (const [re, nombre] of TIPOS) {
    const m = new RegExp(re.source + String.raw`\s+(?:n[úu]mero\s+)?(\d{1,5}\/\d{4})`, "i").exec(titulo);
    if (m) { tipo = nombre; expediente = m[1]; break; }
    if (!tipo && re.test(titulo)) tipo = nombre;
  }
  return { instancia, tipo, expediente, anio_expediente: expediente ? Number(expediente.split("/")[1]) : null };
}

export type Sentencia = { promovente: string | null; demandados: string | null; ponente: string | null; resolutivos: string[]; votacion: string | null; invalida: boolean };
const ORDINAL = /^(?:PRIMERO|SEGUNDO|TERCERO|CUARTO|QUINTO|SEXTO|S[ÉE]PTIMO|OCTAVO|NOVENO|D[ÉE]CIMO(?:\s+(?:PRIMERO|SEGUNDO|TERCERO|CUARTO|QUINTO|SEXTO|S[ÉE]PTIMO|OCTAVO|NOVENO))?|UND[ÉE]CIMO|DUOD[ÉE]CIMO|[ÚU]NICO)\s*\.?\s*[-–—.]?\s/i;

export function leerSentencia(parrafos: string[]): Sentencia {
  const campo = (re: RegExp) => { for (const p of parrafos.slice(0, 40)) { const m = re.exec(p); if (m) return m[1].trim(); } return null; };
  const promovente = campo(/^(?:PROMOVENTES?|PARTE ACTORA|ACTOR(?:A|ES)?)\s*:\s*(.+)$/i);
  const demandados = campo(/^(?:DEMANDADOS?|DEMANDADAS?|AUTORIDADES? RESPONSABLES?)\s*:\s*(.+)$/i);
  const ponente = campo(/^(?:MINISTR[OA] |PERSONA MINISTRA )?PONENTE\s*:\s*(.+)$/i);
  // Los resolutivos: hacia atrás desde el «Notifíquese» de la sentencia (el que va antes de «Así lo resolvió»).
  const asi = parrafos.findIndex((p) => /^As[íi] lo resolvi[óo]/i.test(p));
  let n = -1;
  for (let k = (asi < 0 ? parrafos.length : asi) - 1; k >= 0; k--) if (/^Notif[íi]quese/i.test(parrafos[k])) { n = k; break; }
  const resolutivos: string[] = [];
  if (n > 0) for (let k = n - 1; k >= 0 && ORDINAL.test(parrafos[k]); k--) resolutivos.unshift(parrafos[k]);
  const votacion = asi >= 0 ? parrafos[asi] : null;
  return { promovente, demandados, ponente, resolutivos, votacion, invalida: resolutivos.some((r) => /\binvalidez\b/i.test(r)) };
}

/** Las leyes y reglamentos federales que nombra un texto (palabra completa; gana el nombre más largo), sin contar los de un
 *  estado o un municipio que se llaman igual («Ley de Vivienda del Estado de Jalisco» no es la «Ley de Vivienda» federal). */
export function leyesQueNombra(texto: string, nombres: { clave: string; plano: string }[]): string[] {
  const t = ` ${texto} `;
  const hallados: { clave: string; i: number; f: number }[] = [];
  for (const l of nombres) {
    let i = t.indexOf(` ${l.plano} `);
    while (i >= 0) {
      const despues = t.slice(i + l.plano.length + 1, i + l.plano.length + 40);
      if (!/^ (?:del estado|para el estado|de la ciudad de mexico|del distrito federal|del municipio|municipal|estatal|de los municipios)/.test(despues)) hallados.push({ clave: l.clave, i, f: i + l.plano.length });
      i = t.indexOf(` ${l.plano} `, i + 1);
    }
  }
  const quedan = hallados.filter((h) => !hallados.some((o) => o !== h && o.i <= h.i && o.f >= h.f && o.f - o.i > h.f - h.i));
  return [...new Set(quedan.map((h) => h.clave))];
}

// Qué es cada publicación de la Miscelánea, por su título en el índice del DOF (ya sin acentos ni mayúsculas).
export type TipoDocumento = "resolucion" | "modificacion" | "anexo" | "aclaracion" | "otro";

const ORDINALES: [RegExp, number][] = [
  [/\b(?:decima primera|undecima)\b/, 11], [/\b(?:decima segunda|duodecima)\b/, 12], [/\bdecima tercera\b/, 13], [/\bdecima cuarta\b/, 14], [/\bdecima quinta\b/, 15],
  [/\bdecima sexta\b/, 16], [/\bdecima septima\b/, 17], [/\bdecima octava\b/, 18], [/\bdecima novena\b/, 19], [/\bvigesima\b/, 20],
  [/\bprimera\b/, 1], [/\bsegunda\b/, 2], [/\btercera\b/, 3], [/\bcuarta\b/, 4], [/\bquinta\b/, 5], [/\bsexta\b/, 6], [/\bseptima\b/, 7], [/\boctava\b/, 8], [/\bnovena\b/, 9], [/\bdecima\b/, 10],
];

export function clasificar(tituloPlano: string): { ejercicio: number | null; tipo: TipoDocumento; numero: number | null } {
  const t = tituloPlano;
  const a = /miscelanea fiscal para (?:el )?(?:ejercicio )?(?:fiscal )?(?:de )?(\d{4})/.exec(t);
  const ejercicio = a ? Number(a[1]) : null;
  const antesDeModificaciones = t.split(/resolucion de modificaciones/)[0];
  const numero = /resolucion de modificaciones/.test(t) ? ORDINALES.find(([re]) => re.test(antesDeModificaciones))?.[1] ?? null : null;
  const tipo: TipoDocumento = /^(?:aclaracion|fe de erratas)\b/.test(t) ? "aclaracion"
    : /^(?:anexos?|(?:\w+ )?modificacion(?:es)? (?:al|a los) anexos?)\b/.test(t) ? "anexo"
    : /^(?:\w+ ){0,3}resolucion de modificaciones a la resolucion miscelanea fiscal/.test(t) ? "modificacion"
    : /^resolucion miscelanea fiscal para/.test(t) ? "resolucion" : "otro";
  return { ejercicio, tipo, numero: tipo === "modificacion" ? numero : null };
}

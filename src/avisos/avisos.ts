// Avisos de reforma: cada nota del Diario Oficial que reforma, expide, abroga o corrige una ley o un reglamento federal de la
// biblioteca, el mismo día que el DOF la publica.
//
// Cómo. El índice del DOF ya está en dof_notas (src/dof/fuente.ts: la lectura cada 5 minutos y el relleno hacia 2003). Cada
// minuto se revisan las notas que llegaron desde la última vez; las que empiezan por «Decreto», «Fe de erratas»,
// «Aclaración», «Sentencia» o «Declaratoria» se comparan, sin acentos ni mayúsculas, con el nombre de cada ley y cada
// reglamento vigente de la biblioteca (src/leyes/). Si el título nombra una, queda el aviso. Cuando un nombre está dentro de
// otro que también aparece («Ley Aduanera» dentro de «Reglamento de la Ley Aduanera»), cuenta el más largo. Un decreto que
// expide una ley que la biblioteca aún no tiene queda como aviso «expide» con el nombre que trae la nota.
//
// No espera a la Cámara de Diputados: su compilación se actualiza días después; el aviso sale del DOF, que es lo que vale.
import type { Env } from "../index";
import { fila, filas } from "../lib/db";
import { plano } from "../lib/plano";

const POR_TURNO = 5000;
const INICIO = "decreto|fe de erratas|aclaracion|sentencia|declaratoria";
const EMPIEZA = new RegExp(`^(?:${INICIO})\\b`);
const DECRETO_QUE_CAMBIA = /^decreto (?:por (?:el|la) (?:que|cual) |que |mediante el cual )(?:se )?(?:declaran? )?(?:reforma|adiciona|deroga|modifica|expide|abroga)/;

export type Tipo = "reforma" | "expide" | "abroga" | "fe_de_erratas" | "aclaracion" | "sentencia";
export type Ley = { clave: string; nombre: string };
export type Aviso = { clave: string; nombre: string; tipo: Tipo };

/** El nombre en plano y, si lo tiene, su forma corta: «Ley de Amparo, Reglamentaria de los artículos…» → «ley de amparo». */
function formas(nombre: string): string[] {
  const p = plano(nombre), out = [p];
  const corta = plano(nombre.split(/,\s*reglamentaria\b/i)[0]);
  if (corta !== p && corta.length >= 12) out.push(corta);
  return out;
}

/** Prepara los nombres para comparar: de cada ley, sus formas en plano. */
export function prepararNombres(leyes: Ley[]) {
  const todos = leyes.flatMap((l) => formas(l.nombre).filter((f) => f.length >= 10).map((f) => ({ ...l, plano: f })));
  // Dos entradas con el mismo nombre (un reglamento de 1972 y el que lo sustituyó, `reg_lfafe_1972` y `reg_lfafe`): el aviso va
  // a la que no lleva año en su clave.
  return todos.filter((x) => !(/_\d{4}$/.test(x.clave) && todos.some((o) => o.plano === x.plano && !/_\d{4}$/.test(o.clave))));
}

/** Qué leyes nombra un título y qué les hace. */
export function avisosDeTitulo(titulo: string, nombres: ReturnType<typeof prepararNombres>): Aviso[] {
  const t = plano(titulo);
  if (!EMPIEZA.test(t)) return [];
  // Un decreto cuenta si lo primero que hace es reformar, adicionar, derogar, modificar, expedir o abrogar: «se aprueba el
  // informe…», «se otorgan estímulos…» o «se establecen directrices…» citan una ley sin cambiarla.
  if (t.startsWith("decreto") && !DECRETO_QUE_CAMBIA.test(t)) return [];
  const conEspacios = ` ${t} `;
  // Dónde aparece cada nombre; luego se quitan los que quedan dentro de uno más largo.
  const hallados: { l: (typeof nombres)[number]; i: number; f: number }[] = [];
  for (const l of nombres) {
    let i = conEspacios.indexOf(` ${l.plano} `);
    while (i >= 0) { hallados.push({ l, i, f: i + l.plano.length }); i = conEspacios.indexOf(` ${l.plano} `, i + 1); }
  }
  // Un decreto que expide una ley o un reglamento: lo que se nombra dentro de lo expedido («Reglamento de la Ley Federal de
  // Armas…» lleva dentro a la ley) no es una reforma de eso.
  const expedido = /\bse expiden?\s+(?:el|la)\s+((?:Ley|Código|Codigo|Reglamento|Estatuto)\b[^.;]*?)(?=,?\s+y,?\s+se\s|,\s+en\s+materia\b|[.;]|$)/i.exec(titulo)?.[1]?.trim() ?? null;
  const pe = expedido ? plano(expedido) : null, je = pe ? conEspacios.indexOf(` ${pe} `) : -1;
  const dentroDeLoExpedido = (h: (typeof hallados)[number]) => je >= 0 && h.i >= je && h.f <= je + pe!.length + 1 && h.l.plano !== pe;
  const quedan = hallados.filter((h) => !dentroDeLoExpedido(h) && !hallados.some((o) => o !== h && o.i <= h.i && o.f >= h.f && o.f - o.i > h.f - h.i));
  const tipoGeneral: Tipo | null = t.startsWith("fe de erratas") ? "fe_de_erratas" : t.startsWith("aclaracion") ? "aclaracion" : /^(?:sentencia|declaratoria)/.test(t) ? "sentencia" : null;
  const out = new Map<string, Aviso>();
  for (const h of quedan.sort((a, b) => a.i - b.i)) {
    if (out.has(h.l.clave)) continue;
    const antes = conEspacios.slice(Math.max(0, h.i - 40), h.i + 1);
    const tipo: Tipo = tipoGeneral ?? (/\bse expiden? (?:el |la |los |las )?$/.test(antes) ? "expide" : /\bse abrogan? (?:el |la |los |las )?$/.test(antes) ? "abroga" : "reforma");
    out.set(h.l.clave, { clave: h.l.clave, nombre: h.l.nombre, tipo });
  }
  // Lo expedido que la biblioteca aún no tiene.
  if (!tipoGeneral && expedido && pe && /^(?:ley|codigo|reglamento de (?:la|las|los|el) (?:ley|codigo))\b/.test(pe) && !quedan.some((h) => h.l.plano === pe)) out.set("", { clave: "", nombre: expedido, tipo: "expide" });
  return [...out.values()];
}

type FilaNota = { codigo: number; fecha: string; edicion: string; pagina: number | null; titulo: string; visto_en: string };

/** Un turno: las notas del DOF que llegaron desde la última vez. Nunca lanza. */
export async function avisarReformas(env: Env, ahora: Date, o: { porTurno?: number } = {}): Promise<string> {
  const db = env.DB_PLATAFORMA;
  try {
    const c = await fila<{ visto_en: string; codigo: number }>(db, "SELECT visto_en, codigo FROM leyes_avisos_cursor WHERE id = 1");
    const desde = c ?? { visto_en: "", codigo: 0 };
    const notas = await filas<FilaNota>(db,
      "SELECT codigo, fecha, edicion, pagina, titulo, visto_en FROM dof_notas WHERE visto_en >= ? AND (visto_en > ? OR codigo > ?) ORDER BY visto_en, codigo LIMIT ?",
      [desde.visto_en, desde.visto_en, desde.codigo, o.porTurno ?? POR_TURNO]);
    if (!notas.length) return "nada";
    const candidatas = notas.filter((n) => EMPIEZA.test(plano(n.titulo)));
    const s: D1PreparedStatement[] = [];
    let n = 0;
    if (candidatas.length) {
      const nombres = prepararNombres(await filas<Ley>(db, "SELECT clave, nombre FROM leyes WHERE retirada_en IS NULL"));
      for (const nota of candidatas) for (const a of avisosDeTitulo(nota.titulo, nombres)) {
        n++;
        s.push(db.prepare("INSERT OR IGNORE INTO leyes_avisos (nota, clave, nombre, tipo, fecha, edicion, pagina, titulo, visto_en) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").bind(nota.codigo, a.clave, a.nombre, a.tipo, nota.fecha, nota.edicion, nota.pagina, nota.titulo, nota.visto_en));
      }
    }
    const ultima = notas[notas.length - 1];
    s.push(db.prepare("INSERT INTO leyes_avisos_cursor (id, visto_en, codigo, revisado_en) VALUES (1, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET visto_en = excluded.visto_en, codigo = excluded.codigo, revisado_en = excluded.revisado_en").bind(ultima.visto_en, ultima.codigo, ahora.toISOString()));
    await db.batch(s);
    return `${notas.length} notas revisadas, ${candidatas.length} decretos y afines, ${n} avisos`;
  } catch (x) {
    return `error: ${String(x instanceof Error ? x.message : x).slice(0, 200)}`;
  }
}

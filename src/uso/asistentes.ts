// Las lecturas que un asistente de inteligencia artificial le hace al observatorio a nombre de una persona.
//
// Cuando alguien le pregunta algo a ChatGPT, a Claude o a Perplexity, el asistente puede venir a leer una página o una ruta
// del observatorio para contestar. Esa visita no es un robot que recorre la red por su cuenta: la originó una persona. Cada
// operador lo documenta y le pone nombre propio a ese agente (abajo, con su documento).
//
// Qué visita es de un asistente no lo dice quien visita, que podría mentir: lo dice Cloudflare, que verifica de dónde viene
// cada robot y a los de este tipo los marca «AI Assistant» (`request.cf.verifiedBotCategory`; el campo llega también en el
// plan gratuito, comprobado en producción el 8 de diciembre de 2026). Una visita que dice ser ChatGPT y no viene de ChatGPT
// no se cuenta.
//
// Qué se cuenta y qué no:
//   - Se cuenta cada lectura que obtuvo respuesta (200). Una pregunta de una persona puede traer varias lecturas: la unidad
//     es la lectura, no la pregunta ni la persona.
//   - No se cuentan los robots que leen para entrenar modelos ni los que arman índices de búsqueda.
//   - De la persona no se guarda nada, porque el observatorio no la ve.
import type { Env } from "../index";
import { fila, filas } from "../lib/db";
import type { Fuente, Lectura } from "../fuentes/molde";

/** La categoría con que Cloudflare marca a un robot verificado que actúa porque una persona se lo pidió. */
export const CATEGORIA_ASISTENTE = "AI Assistant";

/** Los asistentes que se nombran por separado, con el documento de su operador donde dice que ese agente lee por encargo. */
export const AGENTES = [
  { agente: "ChatGPT-User", operador: "OpenAI", documento: "https://developers.openai.com/api/docs/bots" },
  { agente: "Claude-User", operador: "Anthropic", documento: "https://support.claude.com/en/articles/8896518-does-anthropic-crawl-data-from-the-web-and-how-can-site-owners-block-the-crawler" },
  { agente: "Perplexity-User", operador: "Perplexity", documento: "https://docs.perplexity.ai/guides/bots" },
] as const;
export const OTRO = "otro";

/** Qué asistente hizo la lectura, o `null` si la visita no es de un asistente verificado. `categoria` es lo que dijo Cloudflare. */
export function agenteDe(categoria: unknown, navegador: string | null | undefined): string | null {
  if (categoria !== CATEGORIA_ASISTENTE) return null;
  const n = (navegador ?? "").toLowerCase();
  return AGENTES.find((a) => n.includes(a.agente.toLowerCase()))?.agente ?? OTRO;
}

/** La ruta de un pedido, sin su consulta (que puede traer texto de quien pregunta) y sin pasar de 200 caracteres. */
export function rutaLimpia(url: string): string {
  try { return new URL(url).pathname.slice(0, 200) || "/"; } catch { return "/"; }
}

export type LecturaDeAsistente = { ocurrio: Date; sitio: string; agente: string; ruta: string };

export async function anotarLectura(db: D1Database, l: LecturaDeAsistente): Promise<void> {
  await db.prepare("INSERT INTO uso_asistentes (ocurrio, sitio, agente, ruta) VALUES (?, ?, ?, ?)").bind(l.ocurrio.toISOString(), l.sitio, l.agente, l.ruta).run();
}

const TOPE_POR_CUENTA = 5000;

/** La cuenta: toma las lecturas que ocurrieron hasta `instante` y aún no estaban contadas, y las marca. Es una sola
 *  sentencia: marca y devuelve lo que marcó, así que ninguna lectura se cuenta dos veces ni se queda sin contar, y cuando no
 *  hay nada nuevo (casi siempre) no lee ni escribe ninguna fila. La latencia de cada lectura es lo que pasó entre que ocurrió
 *  y que la cuenta la incluyó. */
export async function contarLecturas(env: Env, instante: Date): Promise<Lectura> {
  const hasta = instante.toISOString();
  const marcadas = await filas<{ ocurrio: string }>(env.DB_PLATAFORMA,
    "UPDATE uso_asistentes SET contado_en = ? WHERE id IN (SELECT id FROM uso_asistentes WHERE contado_en IS NULL AND ocurrio <= ? ORDER BY ocurrio LIMIT ?) RETURNING ocurrio", [hasta, hasta, TOPE_POR_CUENTA]);
  const n = marcadas.length;
  if (!n) return { items: 0, nuevos: 0, detalle: "sin lecturas de asistentes desde la cuenta anterior" };
  const primera = marcadas.reduce((m, f) => (f.ocurrio < m ? f.ocurrio : m), marcadas[0].ocurrio);
  const latencia = Math.max(0, instante.getTime() - Date.parse(primera));
  return { items: n, nuevos: n, evento: { n, latencia_max_ms: latencia }, detalle: `${n} ${n === 1 ? "lectura" : "lecturas"} de asistentes; la más antigua esperó ${(latencia / 1000).toFixed(1)} s` };
}

export const ASISTENTES: Fuente = {
  ficha: {
    dato: "asistentes-lecturas",
    nombre: "Lecturas del observatorio hechas por asistentes de inteligencia artificial a nombre de una persona",
    fuente: "Observatorio Datos México: las visitas que llegan a datosmexico.org y a api.datosmexico.org. Cuál es de un asistente lo dice Cloudflare, que verifica de dónde viene cada robot",
    fuente_url: "https://api.datosmexico.org/api/v1/uso/asistentes",
    escalon: 1,
    escalon_motivo: "El observatorio cuenta en su propia puerta: cada lectura llega a sus servidores y ahí se anota. No depende de lo que el asistente diga de sí mismo: solo cuenta las visitas que Cloudflare, que opera la red por la que llegan, verifica como de un asistente que actúa por encargo de una persona (categoría «AI Assistant»). Lo que no es de primera mano es esa verificación, y por eso se dice de quién es.",
    licencia: "Conteos propios del observatorio. No contienen datos de personas ni de terceros.",
    licencia_url: "https://api.datosmexico.org/api/v1/uso/asistentes",
    atribucion: "Observatorio Datos México",
    fuente_tipo: "evento",
    reloj_fuente_ms: null,
    // La lectura se anota una sola vez, cuando ocurre: eso no se repite. Lo que sí se repite es la cuenta, que es el latido con
    // que el observatorio le demuestra al pulso que el número está al día. Para poder decir «por minuto» el protocolo exige que
    // nunca pasen más de 60 segundos entre dos latidos (§4 y §5); con uno por minuto, un disparador que llegue un segundo tarde
    // ya lo rompe. Dos por minuto es lo mínimo que lo sostiene, y cada uno es una sola sentencia que casi siempre no toca nada.
    // Una lectura espera a entrar en la cuenta medio minuto como mucho, más lo que tarde el disparador.
    latencia_fuente_ms: 45_000,
    cadencia_ms: 30_000,
    cupo_diario: null,
    declara_minuto: 47,
    ruta_comprobacion: "/api/v1/fuentes/asistentes-lecturas/comprobacion",
    ruta_toma: "/api/v1/uso/asistentes",
  },
  lector: (env, instante) => contarLecturas(env, instante),
};

// ---- lo que se publica -------------------------------------------------------------------------------------------------

const HORA_MS = 3_600_000, DIA_MS = 86_400_000;

export type ResumenAsistentes = {
  contado_hasta: string | null; desde: string | null; ultima: string | null;
  lecturas: { ultima_hora: number; ultimas_24_horas: number; ultimos_7_dias: number; total: number };
  por_agente: { agente: string; operador: string | null; lecturas: number }[];
  por_sitio: { sitio: string; lecturas: number }[];
  rutas: { sitio: string; ruta: string; lecturas: number }[];
};

/** Las cifras públicas. Solo entran las lecturas que la cuenta ya incluyó: las mismas que se reportaron al pulso. */
export async function resumenAsistentes(db: D1Database, ahora: Date): Promise<ResumenAsistentes> {
  const t = (ms: number) => new Date(ahora.getTime() - ms).toISOString(), siete = t(7 * DIA_MS);
  const [totales, agentes, sitios, rutas] = await Promise.all([
    fila<{ contado_hasta: string | null; desde: string | null; ultima: string | null; h: number | null; d: number | null; s: number | null; total: number }>(db,
      "SELECT MAX(contado_en) AS contado_hasta, MIN(ocurrio) AS desde, MAX(ocurrio) AS ultima, SUM(ocurrio >= ?) AS h, SUM(ocurrio >= ?) AS d, SUM(ocurrio >= ?) AS s, COUNT(*) AS total FROM uso_asistentes WHERE contado_en IS NOT NULL", [t(HORA_MS), t(DIA_MS), siete]),
    filas<{ agente: string; n: number }>(db, "SELECT agente, COUNT(*) AS n FROM uso_asistentes WHERE contado_en IS NOT NULL AND ocurrio >= ? GROUP BY agente ORDER BY n DESC, agente", [siete]),
    filas<{ sitio: string; n: number }>(db, "SELECT sitio, COUNT(*) AS n FROM uso_asistentes WHERE contado_en IS NOT NULL AND ocurrio >= ? GROUP BY sitio ORDER BY n DESC, sitio", [siete]),
    filas<{ sitio: string; ruta: string; n: number }>(db, "SELECT sitio, ruta, COUNT(*) AS n FROM uso_asistentes WHERE contado_en IS NOT NULL AND ocurrio >= ? GROUP BY sitio, ruta ORDER BY n DESC, sitio, ruta LIMIT 25", [siete]),
  ]);
  return {
    contado_hasta: totales?.contado_hasta ?? null, desde: totales?.desde ?? null, ultima: totales?.ultima ?? null,
    lecturas: { ultima_hora: totales?.h ?? 0, ultimas_24_horas: totales?.d ?? 0, ultimos_7_dias: totales?.s ?? 0, total: totales?.total ?? 0 },
    por_agente: agentes.map((a) => ({ agente: a.agente, operador: AGENTES.find((x) => x.agente === a.agente)?.operador ?? null, lecturas: a.n })),
    por_sitio: sitios.map((s) => ({ sitio: s.sitio, lecturas: s.n })),
    rutas: rutas.map((r) => ({ sitio: r.sitio, ruta: r.ruta, lecturas: r.n })),
  };
}

/** Lecturas por hora de las últimas `horas`, con las horas sin lecturas en cero. */
export async function serieAsistentes(db: D1Database, ahora: Date, horas: number): Promise<{ hora: string; lecturas: number }[]> {
  const fin = Math.floor(ahora.getTime() / HORA_MS) * HORA_MS, inicio = fin - (horas - 1) * HORA_MS;
  const hay = new Map((await filas<{ hora: string; n: number }>(db, "SELECT substr(ocurrio, 1, 13) AS hora, COUNT(*) AS n FROM uso_asistentes WHERE contado_en IS NOT NULL AND ocurrio >= ? GROUP BY hora", [new Date(inicio).toISOString()])).map((f) => [f.hora, f.n]));
  return Array.from({ length: horas }, (_, i) => { const iso = new Date(inicio + i * HORA_MS).toISOString(); return { hora: `${iso.slice(0, 13)}:00:00.000Z`, lecturas: hay.get(iso.slice(0, 13)) ?? 0 }; });
}

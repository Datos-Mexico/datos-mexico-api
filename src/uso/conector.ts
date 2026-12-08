// Las llamadas que un asistente de inteligencia artificial le hace al conector del observatorio (`/mcp`).
//
// Es la tercera cuenta de uso, y tampoco se suma con las otras dos. Una lectura de asistente (`asistentes.ts`) es una visita
// a una página o a una ruta, y Cloudflare verifica de quién viene. Una llamada al conector es otra cosa: el asistente usa
// una herramienta del observatorio para contestar. Aquí nadie verifica quién llama: el conector es público y cualquier
// programa puede usarlo. Por eso la cuenta dice lo que es —llamadas a herramientas— y no lo que no se puede saber.
//
// De cada llamada se guarda cuándo ocurrió, qué herramienta fue, cómo se llama a sí mismo el programa que llamó y si la
// herramienta entregó datos. Los argumentos no se guardan nunca: pueden traer la ubicación de una persona.
import { fila, filas } from "../lib/db";

/** Con este nombre se presentan las comprobaciones del propio observatorio. Sus llamadas no se cuentan. */
export const CLIENTE_DE_VERIFICACION = "datos-mexico-verificacion";
export const SIN_NOMBRE = "sin nombre";

const limpio = (s: string) => s.normalize("NFKC").replace(/[^A-Za-z0-9 ._-]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 40);

/** Cómo se llama a sí mismo el programa que llamó: el nombre que declara en el pedido o, si no lo declara, el de su
 *  cabecera de navegador. Es lo que el programa dice de sí; no está verificado. */
export function clienteDe(declarado: unknown, navegador: string | null | undefined): string {
  if (typeof declarado === "string" && limpio(declarado)) return limpio(declarado);
  const n = navegador ?? "";
  const producto = /^Mozilla\//i.test(n) ? n.match(/compatible;\s*([A-Za-z0-9._-]+)/i)?.[1] ?? "" : n.split(/[/\s(]/)[0];
  return limpio(producto) || SIN_NOMBRE;
}

export type Llamada = { ocurrio: Date; herramienta: string; cliente: string; con_datos: boolean };

/** Anota una llamada. Las del propio observatorio al comprobar el conector no se anotan. */
export async function anotarLlamada(db: D1Database, l: Llamada): Promise<void> {
  if (l.cliente === CLIENTE_DE_VERIFICACION) return;
  await db.prepare("INSERT INTO uso_conector (ocurrio, herramienta, cliente, con_datos) VALUES (?, ?, ?, ?)").bind(l.ocurrio.toISOString(), l.herramienta, l.cliente, l.con_datos ? 1 : 0).run();
}

const HORA_MS = 3_600_000, DIA_MS = 86_400_000;

export type ResumenConector = {
  desde: string | null; ultima: string | null;
  llamadas: { ultima_hora: number; ultimas_24_horas: number; ultimos_7_dias: number; total: number };
  por_herramienta: { herramienta: string; llamadas: number; con_datos: number }[];
  por_cliente: { cliente: string; llamadas: number }[];
};

export async function resumenConector(db: D1Database, ahora: Date): Promise<ResumenConector> {
  const t = (ms: number) => new Date(ahora.getTime() - ms).toISOString(), siete = t(7 * DIA_MS);
  const [totales, herramientas, clientes] = await Promise.all([
    fila<{ desde: string | null; ultima: string | null; h: number | null; d: number | null; s: number | null; total: number }>(db,
      "SELECT MIN(ocurrio) AS desde, MAX(ocurrio) AS ultima, SUM(ocurrio >= ?) AS h, SUM(ocurrio >= ?) AS d, SUM(ocurrio >= ?) AS s, COUNT(*) AS total FROM uso_conector", [t(HORA_MS), t(DIA_MS), siete]),
    filas<{ herramienta: string; n: number; con: number }>(db, "SELECT herramienta, COUNT(*) AS n, SUM(con_datos) AS con FROM uso_conector WHERE ocurrio >= ? GROUP BY herramienta ORDER BY n DESC, herramienta", [siete]),
    filas<{ cliente: string; n: number }>(db, "SELECT cliente, COUNT(*) AS n FROM uso_conector WHERE ocurrio >= ? GROUP BY cliente ORDER BY n DESC, cliente LIMIT 25", [siete]),
  ]);
  return {
    desde: totales?.desde ?? null, ultima: totales?.ultima ?? null,
    llamadas: { ultima_hora: totales?.h ?? 0, ultimas_24_horas: totales?.d ?? 0, ultimos_7_dias: totales?.s ?? 0, total: totales?.total ?? 0 },
    por_herramienta: herramientas.map((x) => ({ herramienta: x.herramienta, llamadas: x.n, con_datos: x.con })),
    por_cliente: clientes.map((x) => ({ cliente: x.cliente, llamadas: x.n })),
  };
}

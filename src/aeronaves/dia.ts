// Aeronaves sobre México, día por día. Cuarta fuente del molde (src/fuentes/molde.ts).
//
// De dónde sale. adsb.lol, una red de receptores ADS-B de voluntarios, publica cada día, sin llave y bajo ODbL 1.0, todo lo que
// oyó en el mundo el día anterior: unos 3 GB con una traza por aeronave. Eso no cabe en un Worker. Lo procesa
// scripts/aeronaves_dia.mjs en las máquinas de GitHub (.github/workflows/aeronaves-dia.yml), que deja tres archivos por día en
// los «releases» de este repositorio: el resumen, la imagen de los corredores y el instante de más tráfico. Esta fuente los
// recoge de ahí, los guarda en custodia y lo reporta al pulso.
//
// Escalón 3: una red de voluntarios, no quien produce el dato. La señal la emite cada aeronave (la NOM-91/2-SCT3-2022 la
// obliga en el espacio aéreo controlado de México) y la oye quien tenga un receptor cerca; el observatorio todavía no tiene uno.
//
// Fuente por evento: el evento es «se publicó un día». La latencia se mide desde el fin del día (24:00 UTC) hasta la lectura
// en que el observatorio lo recogió. Es un dato diario y queda fuera de clase por su fuente; se dice.
//
// Qué no trae. Matrículas, direcciones ICAO ni indicativos de aeronaves privadas: no salen del guion que procesa el día.
import type { Env } from "../index";
import type { Contexto, Fuente, Lectura } from "../fuentes/molde";
import { filas } from "../lib/db";

export const PUBLICACION = "https://github.com/Datos-Mexico/datos-mexico-api/releases/download";
export type ArchivoDia = "resumen.json" | "corredores.png" | "instante.json";
/** Dónde publica el guion cada archivo de un día: en el «release» del mes. */
export const urlDe = (fecha: string, archivo: ArchivoDia, base: string = PUBLICACION) => `${base}/aeronaves-${fecha.slice(0, 7)}/${fecha}.${archivo}`;
/** Dónde queda cada archivo en el almacén del observatorio. */
export const claveDe = (fecha: string, archivo: Exclude<ArchivoDia, "resumen.json">) => `aeronaves/dia/${fecha}/${archivo}`;
export const ATRIBUCION = "Contiene información de adsb.lol, disponible bajo la Open Database License (ODbL) 1.0";
const CABECERAS = { "user-agent": "observatorio datosmexico.org (aeronaves; el día publicado)" };
const SIN_COPIA = { cache: "no-store" } as const;
const DIA_MS = 86_400_000;
const CADENCIA_MS = 600_000;       // se pregunta cada 10 minutos
const VENTANA_DIAS = 7;            // se buscan los días que falten de la última semana
const PREGUNTAS_POR_LECTURA = 4;   // mientras falta el día de ayer: por cuántos días que faltan se pregunta en una lectura
const MAX_RESUMEN = 300_000, MAX_IMAGEN = 6_000_000, MAX_INSTANTE = 3_000_000;
const PNG = [137, 80, 78, 71, 13, 10, 26, 10];

const diaDe = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
const entero = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;

export type Resumen = {
  fecha: string; procedencia?: { archivo?: string }; aeronaves: { en_la_caja: number; sobre_mexico: number; omitidas: number };
  a_la_vez: { mediana: number | null; maximo: number; minuto_del_maximo: string }; por_minuto: number[];
  corredores: { ancho: number; alto: number; esquinas: [number, number][]; bytes: number };
};

/** Comprueba que el resumen publicado es el de ese día y trae lo que la API sirve. Lanza si no: un día que no se entiende no entra. */
export function validarResumen(cuerpo: unknown, fecha: string): Resumen {
  const r = cuerpo as Resumen | null;
  if (!r || typeof r !== "object" || r.fecha !== fecha) throw new Error(`el resumen publicado no es el del ${fecha}`);
  if (!entero(r.aeronaves?.sobre_mexico) || !entero(r.aeronaves?.en_la_caja) || !entero(r.aeronaves?.omitidas) || !entero(r.a_la_vez?.maximo)) throw new Error(`el resumen del ${fecha} no trae sus cuentas`);
  if (!Array.isArray(r.por_minuto) || r.por_minuto.length !== 1440 || !r.por_minuto.every(entero)) throw new Error(`el resumen del ${fecha} no trae sus 1,440 minutos`);
  const c = r.corredores;
  if (!c || !entero(c.ancho) || !entero(c.alto) || !entero(c.bytes) || !Array.isArray(c.esquinas) || c.esquinas.length !== 4 || !c.esquinas.every((e) => Array.isArray(e) && e.length === 2 && e.every((x) => typeof x === "number" && Number.isFinite(x)))) throw new Error(`el resumen del ${fecha} no describe la imagen de los corredores`);
  return r;
}

async function bajar(ctx: Contexto, base: string, fecha: string, archivo: ArchivoDia, maximo: number): Promise<ArrayBuffer> {
  const r = await ctx.fetch(urlDe(fecha, archivo, base), { signal: ctx.signal, headers: CABECERAS, ...SIN_COPIA });
  if (!r.ok) throw new Error(`GitHub respondió ${r.status} al bajar ${fecha}.${archivo}`);
  const b = await r.arrayBuffer();
  if (b.byteLength === 0 || b.byteLength > maximo) throw new Error(`${fecha}.${archivo} pesa ${b.byteLength} bytes: no es lo esperado`);
  return b;
}

/** Una lectura. Si falta el día de ayer, pregunta por él, y si todavía no se publica, por los tres anteriores que falten.
 *  Si ayer ya está en custodia, pregunta por uno de los días de la última semana que falten (uno distinto en cada lectura),
 *  y si no falta ninguno, por el de ayer otra vez. Preguntar es un refresco; recoge el primer día que encuentre publicado. */
export async function leerDia(env: Env, instante: Date, ctx: Contexto): Promise<Lectura> {
  const db = env.DB_PLATAFORMA, ahora = instante.getTime(), ayer = diaDe(ahora - DIA_MS), base = env.AERONAVES_PUBLICACION_URL ?? PUBLICACION;
  const tenidos = new Set((await filas<{ fecha: string }>(db, "SELECT fecha FROM aeronaves_dias")).map((f) => f.fecha));
  const faltan = Array.from({ length: VENTANA_DIAS }, (_, k) => diaDe(ahora - (k + 1) * DIA_MS)).filter((f) => !tenidos.has(f));
  const publicado = async (fecha: string) => {
    const r = await ctx.fetch(urlDe(fecha, "resumen.json", base), { method: "HEAD", signal: ctx.signal, headers: CABECERAS, ...SIN_COPIA });
    if (r.status === 404) return false;
    if (!r.ok) throw new Error(`GitHub respondió ${r.status} al preguntar por el ${fecha}`);
    return true;
  };
  const alDia = tenidos.has(ayer);
  const preguntas = !alDia ? faltan.slice(0, PREGUNTAS_POR_LECTURA) : faltan.length ? [faltan[Math.floor(ahora / CADENCIA_MS) % faltan.length]] : [];
  let fecha: string | null = null;
  for (const f of preguntas) if (await publicado(f)) { fecha = f; break; }
  if (!fecha) {
    if (alDia && preguntas.length === 0 && !(await publicado(ayer))) throw new Error(`el ${ayer} está en custodia y ya no aparece publicado`);
    return { items: tenidos.size, nuevos: 0, detalle: alDia ? `al día: ${tenidos.size} días en custodia, el último es el ${ayer}` : `${tenidos.size} días en custodia; todavía no se publica el ${ayer}` };
  }

  const [bResumen, bImagen, bInstante] = await Promise.all([bajar(ctx, base, fecha, "resumen.json", MAX_RESUMEN), bajar(ctx, base, fecha, "corredores.png", MAX_IMAGEN), bajar(ctx, base, fecha, "instante.json", MAX_INSTANTE)]);
  const textoResumen = new TextDecoder().decode(bResumen);
  let cuerpo: unknown; try { cuerpo = JSON.parse(textoResumen); } catch { throw new Error(`el resumen del ${fecha} no es JSON`); }
  const resumen = validarResumen(cuerpo, fecha);
  const cabecera = new Uint8Array(bImagen, 0, 8);
  if (!PNG.every((x, i) => cabecera[i] === x)) throw new Error(`la imagen de corredores del ${fecha} no es un PNG`);
  if (bImagen.byteLength !== resumen.corredores.bytes) throw new Error(`la imagen de corredores del ${fecha} pesa ${bImagen.byteLength} bytes y el resumen dice ${resumen.corredores.bytes}`);
  let inst: { fecha?: unknown; aeronaves?: unknown }; try { inst = JSON.parse(new TextDecoder().decode(bInstante)); } catch { throw new Error(`el instante del ${fecha} no es JSON`); }
  if (inst?.fecha !== fecha || !Array.isArray(inst.aeronaves)) throw new Error(`el instante publicado no es el del ${fecha}`);

  const sha = hex(await crypto.subtle.digest("SHA-256", bImagen)), visto = instante.toISOString();
  const latenciaMs = Math.max(0, ahora - (Date.parse(`${fecha}T00:00:00Z`) + DIA_MS));
  // Primero los archivos y al final la fila: el día existe para la API cuando ya está completo en el almacén.
  await env.DATOS.put(claveDe(fecha, "corredores.png"), bImagen, { httpMetadata: { contentType: "image/png" }, customMetadata: { sha256: sha, origen: urlDe(fecha, "corredores.png", base) } });
  await env.DATOS.put(claveDe(fecha, "instante.json"), bInstante, { httpMetadata: { contentType: "application/json" }, customMetadata: { origen: urlDe(fecha, "instante.json", base) } });
  await db.prepare("INSERT OR REPLACE INTO aeronaves_dias (fecha, visto_en, latencia_s, archivo, en_la_caja, sobre_mexico, omitidas, a_la_vez_mediana, a_la_vez_maximo, minuto_del_maximo, corredores_bytes, corredores_sha256, instante_bytes, resumen) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(fecha, visto, Math.round(latenciaMs / 1000), resumen.procedencia?.archivo ?? null, resumen.aeronaves.en_la_caja, resumen.aeronaves.sobre_mexico, resumen.aeronaves.omitidas, resumen.a_la_vez.mediana ?? null, resumen.a_la_vez.maximo, resumen.a_la_vez.minuto_del_maximo ?? null, bImagen.byteLength, sha, bInstante.byteLength, textoResumen).run();
  const horas = (latenciaMs / 3_600_000).toFixed(1);
  return {
    items: tenidos.size + 1, nuevos: 1, evento: { n: 1, latencia_max_ms: latenciaMs },
    detalle: `entró el ${fecha}: ${resumen.aeronaves.sobre_mexico} aeronaves sobre México, hasta ${resumen.a_la_vez.maximo} a la vez; llegó ${horas} h después de cerrar el día`,
  };
}

export const AERONAVES_DIA: Fuente = {
  ficha: {
    dato: "aeronaves-dia",
    nombre: "Aeronaves sobre México, día por día (archivo diario de adsb.lol)",
    fuente: "adsb.lol, red de receptores ADS-B de voluntarios: su archivo diario, procesado por el observatorio",
    fuente_url: "https://www.adsb.lol/docs/open-data/historical/",
    escalon: 3,
    escalon_motivo: "No se encontró una publicación oficial mexicana de posiciones de aeronaves (datos.gob.mx, SENEAM y AFAC, consultados el 3 y 4 de diciembre de 2026). La señal la emite cada aeronave y la oye quien tenga un receptor cerca; el observatorio todavía no tiene uno. Lo mejor alcanzable es el archivo de una red de receptores de voluntarios, que el observatorio procesa con un guion público (scripts/aeronaves_dia.mjs).",
    licencia: "Open Database License (ODbL) 1.0: obliga a dar crédito y a compartir bajo la misma licencia lo que se derive de la base",
    licencia_url: "https://www.adsb.lol/docs/open-data/historical/",
    atribucion: ATRIBUCION,
    fuente_tipo: "evento",
    reloj_fuente_ms: null,
    // El día cierra a las 24:00 UTC. adsb.lol lo publica hacia las 03:30 (el del 5 de diciembre de 2026 salió a las 03:26), el
    // guion corre a las 04:40 y esta fuente pregunta cada 10 minutos: unas 5 horas. Se declaran 8; el pulso usa la latencia
    // medida de cada día y corrige al alza si la realidad la supera.
    latencia_fuente_ms: 8 * 3_600_000,
    cadencia_ms: CADENCIA_MS,
    cupo_diario: null,
    declara_minuto: 53,
    ruta_comprobacion: "/api/v1/fuentes/aeronaves-dia/comprobacion",
    ruta_toma: "/api/v1/aeronaves/dias",
  },
  lector: leerDia,
};

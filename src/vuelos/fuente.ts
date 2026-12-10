// Vuelos en el Aeropuerto Internacional de la Ciudad de México (AICM): lo que dice su tablero público de salidas y llegadas.
// Octava fuente del molde (src/fuentes/molde.ts).
//
// De dónde sale. El AICM publica en su sitio, sin llave ni registro, el tablero de vuelos: una tabla con la aerolínea (su
// logotipo), el número de vuelo, la hora programada, el destino o el origen, la terminal, la sala y el estatus. Muestra una
// ventana alrededor de la hora: desde unos 75 minutos atrás hasta unos 60 adelante (medido el 8 de diciembre de 2026: entre
// 62 y 72 salidas y entre 22 y 40 llegadas a la vez, de las 6 a las 10 de la mañana). Va en páginas de 20 vuelos.
//
// Escalón 2 de la jerarquía de fuentes: lo publica el aeropuerto, que es quien asigna la sala y opera el tablero.
//
// Lo que el tablero no dice. Trae la hora programada, no la real: un vuelo demorado sigue con su hora de origen y cambia de
// estatus. Tampoco dice a qué hora cambió cada cosa. Por eso lo que el observatorio agrega es el reloj: lee el tablero
// completo cada 5 minutos y anota en qué lectura vio cada cambio de estatus, de sala o de terminal. Una lectura tarda unos
// 20 segundos y no se sabe en qué momento de ella se leyó cada página: un cambio visto en una lectura ocurrió entre que
// empezó la lectura anterior y que terminó esa. Los dos instantes quedan escritos.
//
// Cómo se lee. Cada página le toma al servidor del aeropuerto unos 6 segundos (medido el 8 de diciembre de 2026, siete
// páginas: entre 5.5 y 6.7 s). Leídas una tras otra, las seis páginas de una mañana no caben en el minuto del ciclo. Se
// piden de dos en dos, nunca más: primero la primera página de cada sentido, que dice cuántas hay, y luego las demás. Así
// una lectura de cinco a siete páginas tardó de 21 a 30 segundos (cuatro lecturas de verdad, ese mismo día). Una lectura es
// el tablero completo o no es: si falta una página, falla entera y se vuelve a intentar a los 5 minutos.
//
// Un vuelo que falta en una lectura no se da por salido: mientras se leen las páginas el tablero se mueve, y un vuelo puede
// pasar de una página a otra sin ser visto. Se da por salido cuando falta en dos lecturas seguidas, con la hora de la primera.
//
// Las horas. El tablero las da en hora del centro de México (UTC−6 todo el año desde octubre de 2022) y sin día. A cada una
// se le pone el día que la deja más cerca de la lectura. Aquí todo se guarda en UTC.
import type { Env } from "../index";
import type { Contexto, Fuente, Lectura } from "../fuentes/molde";
import { fila, filas } from "../lib/db";

export const TABLERO_URL = "https://www.aicm.com.mx/pasajeros/vuelos";
export const ATRIBUCION = "Datos del Aeropuerto Internacional de la Ciudad de México (AICM), de su tablero público de vuelos (https://www.aicm.com.mx/pasajeros/vuelos)";
const CABECERAS = { accept: "text/html", "user-agent": "observatorio datosmexico.org (vuelos, tablero del AICM; una lectura cada 5 min)" };
// Se pide siempre a la fuente: el `fetch` de un Worker pasa por la caché de la zona (ver src/focos/fuente.ts).
const SIN_COPIA = { cache: "no-store" } as const;
const MINUTO_MS = 60_000, HORA_MS = 3_600_000, DIA_MS = 86_400_000;
const DESFASE_MS = 6 * HORA_MS;   // hora del centro: UTC−6
const A_LA_VEZ = 2;               // páginas que se piden al mismo tiempo, como mucho
const MAX_PAGINAS = 8;            // por sentido: 160 vuelos. Más que eso no es el tablero que se midió: la lectura falla y lo dice
const POR_SALIR_MIN = 5;          // si un sentido viene vacío y había al menos estos vuelos todavía por delante, es una falla
const FILAS_POR_SENTENCIA = 400;
export const SENTIDOS = ["salida", "llegada"] as const;
export type Sentido = (typeof SENTIDOS)[number];
/** Lo que se anota cuando cambia. La aerolínea se actualiza sin anotarlo: es el logotipo. */
export const CAMPOS = ["estatus", "sala", "terminal", "ciudad"] as const;
export type Campo = (typeof CAMPOS)[number];

/** La dirección de una página del tablero, tal como la escribe el propio sitio en sus enlaces (con `busca=` en vez de
 *  `busca`, el sitio redirige y cuesta un pedido más). */
export const urlDe = (sentido: Sentido, pagina: number) => `${TABLERO_URL}?da=${sentido === "salida" ? "d" : "a"}&busca&ciudad&air&in0=n${pagina > 1 ? `&cpage=${pagina}` : ""}`;

export type Renglon = { vuelo: string; hora: string; aerolinea: string | null; ciudad: string; terminal: string | null; sala: string | null; estatus: string | null };
export type Vuelo = Omit<Renglon, "hora"> & { programado: string };

const ENTIDADES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", aacute: "á", eacute: "é", iacute: "í", oacute: "ó", uacute: "ú", ntilde: "ñ", uuml: "ü", Aacute: "Á", Eacute: "É", Iacute: "Í", Oacute: "Ó", Uacute: "Ú", Ntilde: "Ñ", Uuml: "Ü" };
const desescapar = (s: string) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (todo, e: string) => (e[0] === "#" ? String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENTIDADES[e] ?? todo));
const limpio = (s: string) => desescapar(s.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
const texto = (s: string): string | null => limpio(s) || null;
/** El encabezado de una columna, sin acentos y en mayúsculas: el tablero escribe «AEROLíNEA». */
const titulo = (s: string) => limpio(s).normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase();

/** Una página del tablero: sus vuelos y cuántas páginas dice tener. Lee las columnas por su nombre: si el aeropuerto las
 *  cambia de orden no pasa nada; si quita una, o entrega el otro sentido, la lectura falla. */
export function interpretarTablero(html: string, sentido: Sentido): { renglones: Renglon[]; paginas: number } {
  const tabla = /<table\b[^>]*\bclass="[^"]*\bfootable\b[^"]*"[^>]*>([\s\S]*?)<\/table>/i.exec(html)?.[1];
  if (tabla === undefined) throw new Error(/mantenimiento/i.test(limpio(html)) ? "el tablero del AICM dice estar en mantenimiento" : "la página del AICM no trae el tablero");
  const columnas = [...tabla.matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/gi)].map((m) => titulo(m[1]));
  const lugar = new Map(columnas.map((c, i) => [c, i]));
  const ciudad = sentido === "salida" ? "DESTINO" : "ORIGEN", otra = sentido === "salida" ? "ORIGEN" : "DESTINO";
  if (!lugar.has(ciudad) && lugar.has(otra)) throw new Error(`el AICM entregó el tablero de ${sentido === "salida" ? "llegadas" : "salidas"} cuando se pidieron las ${sentido}s`);
  const faltan = ["AEROLINEA", "VUELO", "HORA", ciudad, "TERMINAL", "SALA", "ESTATUS"].filter((c) => !lugar.has(c));
  if (faltan.length) throw new Error(`el tablero del AICM cambió de forma: falta ${faltan.map((c) => `«${c}»`).join(", ")}`);
  const renglones: Renglon[] = [];
  for (const tr of tabla.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const celdas = [...tr[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map((m) => m[1]);
    if (celdas.length !== columnas.length) continue;
    const c = (columna: string) => celdas[lugar.get(columna)!];
    const vuelo = limpio(c("VUELO")).replace(/\s+/g, "").toUpperCase(), hora = limpio(c("HORA")), donde = texto(c(ciudad));
    if (!vuelo || !/^\d{1,2}:\d{2}$/.test(hora) || !donde) continue;
    // El tablero no escribe el nombre de la aerolínea: pone su logotipo, y el archivo se llama con un código de tres letras.
    const logo = /Logo_([A-Za-z0-9]+)\./.exec(c("AEROLINEA"))?.[1]?.toUpperCase() ?? texto(c("AEROLINEA"));
    renglones.push({ vuelo, hora, aerolinea: logo, ciudad: donde, terminal: texto(c("TERMINAL")), sala: texto(c("SALA")), estatus: texto(c("ESTATUS"))?.toUpperCase() ?? null });
  }
  // Las páginas: los enlaces del paginador y la página en que se está. Un tablero de una sola página no trae paginador.
  const numeros = [...html.matchAll(/[?&;]cpage=(\d+)/g)].map((m) => Number(m[1]));
  const actual = /class="page-numbers current"[^>]*>\s*(\d+)\s*</.exec(html);
  return { renglones, paginas: Math.max(1, ...numeros, actual ? Number(actual[1]) : 1) };
}

/** Una hora del tablero («08:15», hora del centro, sin día) como instante UTC: con el día que la deja más cerca de la lectura.
 *  El tablero muestra de unos 75 minutos atrás a unos 60 adelante. Un vuelo que siguiera en él más de 12 horas después de su
 *  hora quedaría en el día equivocado: no se ha visto, y aquí queda dicho. `null` si no es una hora. */
export function programadoDe(hora: string, leidoMs: number): string | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hora.trim());
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return null;
  const local = leidoMs - DESFASE_MS;   // la lectura, con el reloj corrido a la hora del centro
  let t = Math.floor(local / DIA_MS) * DIA_MS + Number(m[1]) * HORA_MS + Number(m[2]) * MINUTO_MS;
  if (t - local > DIA_MS / 2) t -= DIA_MS; else if (local - t >= DIA_MS / 2) t += DIA_MS;
  return new Date(t + DESFASE_MS).toISOString();
}

export type Tablero = { salida: Vuelo[]; llegada: Vuelo[]; paginas: number };

/** Lee el tablero completo: todas las páginas de salidas y de llegadas, de dos en dos como mucho. Si una página falla, falla todo. */
export async function leerTablero(ctx: Contexto, leidoMs: number): Promise<Tablero> {
  const total: Record<Sentido, number> = { salida: 1, llegada: 1 };
  const vistos: Record<Sentido, Map<string, Vuelo>> = { salida: new Map(), llegada: new Map() };
  const pendientes: { sentido: Sentido; n: number }[] = SENTIDOS.map((sentido) => ({ sentido, n: 1 }));
  let leidas = 0;
  const pagina = async (sentido: Sentido, n: number) => {
    const r = await ctx.fetch(urlDe(sentido, n), { signal: ctx.signal, headers: CABECERAS, ...SIN_COPIA });
    if (!r.ok) { await r.body?.cancel(); throw new Error(`el AICM respondió ${r.status} al pedir las ${sentido}s, página ${n}`); }
    const { renglones, paginas } = interpretarTablero(await r.text(), sentido);
    if (paginas > MAX_PAGINAS) throw new Error(`el tablero del AICM dice tener ${paginas} páginas de ${sentido}s; se leen ${MAX_PAGINAS} como mucho`);
    leidas++;
    for (const { hora, ...v } of renglones) {
      const programado = programadoDe(hora, leidoMs);
      if (programado) vistos[sentido].set(`${programado}|${v.vuelo}`, { ...v, programado });
    }
    // Las páginas que esta dice que hay y todavía no estaban en la cola: al principio, todas; después, solo si el tablero creció.
    for (let k = total[sentido] + 1; k <= paginas; k++) pendientes.push({ sentido, n: k });
    total[sentido] = Math.max(total[sentido], paginas);
  };
  // Los dos primeros pedidos son la primera página de cada sentido. Cada vez que uno termina se pide el siguiente de la cola,
  // sin pasar nunca de dos a la vez. Al primer error no se pide nada más.
  await new Promise<void>((listo, falla) => {
    let activos = 0, roto = false;
    const sigue = () => {
      if (roto) return;
      while (activos < A_LA_VEZ && pendientes.length) {
        const p = pendientes.shift()!;
        activos++;
        pagina(p.sentido, p.n).then(() => { activos--; sigue(); }, (e) => { roto = true; falla(e); });
      }
      if (activos === 0 && pendientes.length === 0) listo();
    };
    sigue();
  });
  const enOrden = (m: Map<string, Vuelo>) => [...m.values()].sort((a, b) => (a.programado < b.programado ? -1 : a.programado > b.programado ? 1 : a.vuelo < b.vuelo ? -1 : 1));
  return { salida: enOrden(vistos.salida), llegada: enOrden(vistos.llegada), paginas: leidas };
}

type EnTablero = { programado: string; sentido: Sentido; vuelo: string; aerolinea: string | null; ciudad: string; terminal: string | null; sala: string | null; estatus: string | null; ausente_desde: string | null };
const lotes = <T>(xs: T[]) => Array.from({ length: Math.ceil(xs.length / FILAS_POR_SENTENCIA) }, (_, i) => JSON.stringify(xs.slice(i * FILAS_POR_SENTENCIA, (i + 1) * FILAS_POR_SENTENCIA)));
const columnasJson = (n: number) => Array.from({ length: n }, (_, i) => `json_extract(value, '$[${i}]')`).join(", ");

/** Una lectura: el tablero completo, comparado con lo que había. Guarda los vuelos que entraron, cada cambio con la lectura en
 *  que se vio y los que dejaron de venir. Solo escribe lo que cambió. */
export async function leerVuelos(env: Env, instante: Date, ctx: Contexto): Promise<Lectura> {
  const db = env.DB_PLATAFORMA, empezo = instante.toISOString();
  const tablero = await leerTablero(ctx, instante.getTime());
  // Lo que se vio lleva la hora en que la lectura terminó de traer sus páginas; lo anterior, la hora en que empezó la lectura
  // anterior. Entre esos dos instantes ocurrió, con seguridad, cada cambio.
  const leido = new Date().toISOString();
  const anterior = (await fila<{ t: string }>(db, "SELECT empezo_en AS t FROM vuelos_aicm_lecturas ORDER BY leido_en DESC LIMIT 1"))?.t ?? null;
  const previos = await filas<EnTablero>(db, "SELECT programado, sentido, vuelo, aerolinea, ciudad, terminal, sala, estatus, ausente_desde FROM vuelos_aicm WHERE en_tablero = 1");
  const llave = (sentido: string, v: { programado: string; vuelo: string }) => `${sentido}|${v.programado}|${v.vuelo}`;
  const enTablero = new Map(previos.map((p) => [llave(p.sentido, p), p]));
  // Un sentido vacío cuando había vuelos que todavía no llegaban a su hora es una falla del tablero, no un aeropuerto sin vuelos.
  for (const sentido of SENTIDOS) {
    const porSalir = previos.filter((p) => p.sentido === sentido && p.programado > leido).length;
    if (tablero[sentido].length === 0 && porSalir >= POR_SALIR_MIN) throw new Error(`el AICM entregó el tablero de ${sentido}s vacío y había ${porSalir} vuelos todavía por delante`);
  }

  const sentencias: D1PreparedStatement[] = [], nuevos: unknown[][] = [], cambios: unknown[][] = [], vistos = new Set<string>();
  let cambiaron = 0;
  for (const sentido of SENTIDOS) for (const v of tablero[sentido]) {
    const k = llave(sentido, v); vistos.add(k);
    const p = enTablero.get(k);
    if (!p) {
      // Entra al tablero (o vuelve). Su primer estatus se anota como un cambio que viene de nada.
      nuevos.push([v.programado, sentido, v.vuelo, v.aerolinea, v.ciudad, v.terminal, v.sala, v.estatus]);
      cambios.push([v.programado, sentido, v.vuelo, "estatus", null, v.estatus]);
      continue;
    }
    const distintos = CAMPOS.filter((c) => p[c] !== v[c]);
    for (const c of distintos) cambios.push([v.programado, sentido, v.vuelo, c, p[c], v[c]]);
    cambiaron += distintos.length;
    if (distintos.length) {
      sentencias.push(db.prepare(`UPDATE vuelos_aicm SET aerolinea = ?, ciudad = ?, terminal = ?, sala = ?, estatus = ?, cambio_en = ?, ${distintos.includes("estatus") ? "estatus_desde = ?," : ""} ausente_desde = NULL WHERE programado = ? AND sentido = ? AND vuelo = ?`)
        .bind(v.aerolinea, v.ciudad, v.terminal, v.sala, v.estatus, leido, ...(distintos.includes("estatus") ? [leido] : []), v.programado, sentido, v.vuelo));
    } else if (p.ausente_desde || p.aerolinea !== v.aerolinea) {
      sentencias.push(db.prepare("UPDATE vuelos_aicm SET aerolinea = ?, ausente_desde = NULL WHERE programado = ? AND sentido = ? AND vuelo = ?").bind(v.aerolinea, v.programado, sentido, v.vuelo));
    }
  }
  // Los que no vinieron: la primera vez solo se anota; a la segunda seguida se dan por salidos, con la hora de la primera.
  let salieron = 0;
  for (const [k, p] of enTablero) {
    if (vistos.has(k)) continue;
    if (!p.ausente_desde) sentencias.push(db.prepare("UPDATE vuelos_aicm SET ausente_desde = ? WHERE programado = ? AND sentido = ? AND vuelo = ?").bind(leido, p.programado, p.sentido, p.vuelo));
    else { salieron++; sentencias.push(db.prepare("UPDATE vuelos_aicm SET en_tablero = 0, fuera_desde = ausente_desde, ausente_desde = NULL WHERE programado = ? AND sentido = ? AND vuelo = ?").bind(p.programado, p.sentido, p.vuelo)); }
  }
  for (const lote of lotes(nuevos)) sentencias.push(db.prepare(`INSERT INTO vuelos_aicm (programado, sentido, vuelo, aerolinea, ciudad, terminal, sala, estatus, visto_en, cambio_en, estatus_desde, en_tablero, ausente_desde, fuera_desde) SELECT ${columnasJson(8)}, ?, ?, ?, 1, NULL, NULL FROM json_each(?) WHERE true ON CONFLICT (programado, sentido, vuelo) DO UPDATE SET aerolinea = excluded.aerolinea, ciudad = excluded.ciudad, terminal = excluded.terminal, sala = excluded.sala, estatus_desde = CASE WHEN vuelos_aicm.estatus IS excluded.estatus THEN vuelos_aicm.estatus_desde ELSE excluded.estatus_desde END, estatus = excluded.estatus, cambio_en = excluded.cambio_en, en_tablero = 1, ausente_desde = NULL, fuera_desde = NULL`).bind(leido, leido, leido, lote));
  for (const lote of lotes(cambios)) sentencias.push(db.prepare(`INSERT OR IGNORE INTO vuelos_aicm_cambios (programado, sentido, vuelo, campo, antes, despues, visto_en, anterior_en) SELECT ${columnasJson(6)}, ?, ? FROM json_each(?)`).bind(leido, anterior, lote));
  // De los que ya estaban al llegar no se sabe cuándo entraron: se conocieron.
  const entraron = anterior === null ? 0 : nuevos.length;
  const porEstatus = (vuelos: Vuelo[]) => { const n: Record<string, number> = {}; for (const v of vuelos) n[v.estatus ?? ""] = (n[v.estatus ?? ""] ?? 0) + 1; return n; };
  sentencias.push(db.prepare("INSERT OR REPLACE INTO vuelos_aicm_lecturas (leido_en, empezo_en, salidas, llegadas, paginas, entraron, cambios, salieron, por_estatus) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(leido, empezo, tablero.salida.length, tablero.llegada.length, tablero.paginas, entraron, cambiaron, salieron, JSON.stringify({ salida: porEstatus(tablero.salida), llegada: porEstatus(tablero.llegada) })));
  await db.batch(sentencias);

  return {
    items: tablero.salida.length + tablero.llegada.length, nuevos: entraron + cambiaron + salieron,
    detalle: `${tablero.salida.length} salidas y ${tablero.llegada.length} llegadas en ${tablero.paginas} páginas${anterior === null ? " (primera lectura)" : `; ${entraron} entraron, ${cambiaron} cambios y ${salieron} salieron`}`,
  };
}

export const VUELOS_AICM: Fuente = {
  ficha: {
    dato: "vuelos-aicm",
    nombre: "Salidas y llegadas del Aeropuerto Internacional de la Ciudad de México, según su tablero público",
    fuente: "Aeropuerto Internacional de la Ciudad de México (AICM): el tablero de vuelos de su sitio",
    fuente_url: TABLERO_URL,
    escalon: 2,
    escalon_motivo: "Lo publica el aeropuerto, que es quien asigna la sala y la terminal y opera el tablero. El escalón 1 sería ver cada despegue y cada aterrizaje por cuenta propia.",
    licencia: "El sitio del AICM no publica condiciones ni una licencia para reutilizar el tablero, ni tiene página de términos de uso; su `robots.txt` solo excluye `/wp-admin/` (leídos el 8 de diciembre de 2026, UTC). Es información que una entidad paraestatal federal publica sin restricción de acceso. Se usa con crédito a la fuente.",
    licencia_url: "https://www.aicm.com.mx/robots.txt",
    atribucion: ATRIBUCION,
    fuente_tipo: "evento",
    reloj_fuente_ms: null,
    // El tablero no dice a qué hora cambió cada cosa ni el aeropuerto declara en cuánto tiempo lo actualiza. Sin esa
    // declaración el dato queda fuera de clase.
    latencia_fuente_ms: null,
    cadencia_ms: 300_000,
    cupo_diario: null,
    declara_minuto: 33,
    ruta_comprobacion: "/api/v1/fuentes/vuelos-aicm/comprobacion",
    ruta_toma: "/api/v1/vuelos/aicm",
    // Cada página le toma al servidor del aeropuerto unos 6 segundos; una mañana son seis páginas, de dos en dos.
    plazo_ms: 45_000,
  },
  lector: leerVuelos,
};

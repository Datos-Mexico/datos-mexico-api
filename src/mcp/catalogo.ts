// El conector para asistentes: qué rutas de la API se pueden consultar por él y cómo se buscan.
//
// El índice sale del documento OpenAPI que la propia API publica (`/openapi.json`): no hay una segunda lista que mantener.
// Una ruta nueva de la API aparece en el conector al desplegarse.
import { sinAcentos, terminosDe } from "../lib/busqueda";

/** Rutas que el conector no ofrece, aunque algunas sean públicas en la API. Cada una con su motivo, que se le dice a quien la pida. */
const CERRADAS: { es: (ruta: string) => boolean; motivo: string }[] = [
  { es: (r) => r.startsWith("/api/v1/admin") || r.startsWith("/dpm/v1/admin") || r.startsWith("/api/v1/auth"), motivo: "es de operación del observatorio y pide llave" },
  { es: (r) => r.startsWith("/api/v1/demo"), motivo: "es la tabla de práctica de un curso, no un dato oficial" },
  { es: (r) => r.startsWith("/api/v1/export"), motivo: "entrega un archivo con nombres de personas" },
  // El padrón de servidores públicos de la Ciudad de México es información pública, pero estas rutas devuelven el nombre de
  // cada persona. El conector ofrece los agregados (estadísticas, sectores, puestos), no la búsqueda de una persona.
  { es: (r) => r.startsWith("/api/v1/personas") || r.startsWith("/api/v1/nombramientos") || /^\/api\/v1\/servidores\/?$/.test(r) || /^\/api\/v1\/servidores\/(\d+|\{[^/]+\})\/?$/.test(r), motivo: "devuelve nombres de personas; por el conector solo se consultan los agregados del padrón (por ejemplo /api/v1/servidores/stats)" },
];
const ABIERTAS = ["/api/v1/", "/dpm/v1/"];

/** Por qué no se puede consultar una ruta por el conector, o `null` si sí se puede. */
export function motivoCerrada(ruta: string): string | null {
  if (!ABIERTAS.some((p) => ruta.startsWith(p))) return "el conector solo consulta rutas que empiezan con /api/v1/ o /dpm/v1/";
  return CERRADAS.find((c) => c.es(ruta))?.motivo ?? null;
}

export type Parametro = { nombre: string; va_en: "ruta" | "consulta"; obligatorio: boolean; tipo: string; descripcion?: string; valores?: unknown[]; minimo?: number; maximo?: number; por_omision?: unknown };
export type Ruta = { ruta: string; que_es: string; detalle: string; temas: string[]; parametros: Parametro[] };
export type Tema = { tema: string; descripcion: string; rutas: number };
export type Indice = { rutas: (Ruta & { busca: { ruta: string; que_es: string; temas: string; resto: string } })[]; temas: Tema[] };

type Esquema = { type?: string | string[]; enum?: unknown[]; minimum?: number; maximum?: number; default?: unknown; pattern?: string; items?: Esquema; anyOf?: Esquema[] };
type Operacion = { summary?: string; description?: string; tags?: string[]; security?: unknown[]; parameters?: { name: string; in: string; required?: boolean; description?: string; schema?: Esquema }[] };
export type DocumentoOpenApi = { paths?: Record<string, { get?: Operacion }>; tags?: { name: string; description?: string }[] };

function tipoDe(e: Esquema | undefined): string {
  if (!e) return "texto";
  const t = Array.isArray(e.type) ? e.type.find((x) => x !== "null") : e.type ?? e.anyOf?.map((x) => x.type).find((x) => x && x !== "null");
  const nombre = t === "integer" ? "entero" : t === "number" ? "número" : t === "boolean" ? "sí o no" : t === "array" ? `lista de ${tipoDe(e.items)}` : "texto";
  return e.pattern ? `${nombre} (patrón ${e.pattern})` : nombre;
}

/** El índice de lo que se puede consultar: las rutas de lectura de la API, sin las cerradas, en el orden del documento. */
export function indiceDe(doc: DocumentoOpenApi): Indice {
  const descripcionDe = new Map((doc.tags ?? []).map((t) => [t.name, t.description ?? ""]));
  const rutas: Indice["rutas"] = [];
  for (const [ruta, ops] of Object.entries(doc.paths ?? {})) {
    const op = ops.get;
    if (!op || op.security?.length || motivoCerrada(ruta)) continue;
    const temas = op.tags ?? [];
    const parametros = (op.parameters ?? []).filter((p) => p.in === "path" || p.in === "query").map((p): Parametro => ({
      nombre: p.name, va_en: p.in === "path" ? "ruta" : "consulta", obligatorio: p.required === true, tipo: tipoDe(p.schema),
      ...(p.description ? { descripcion: p.description } : {}), ...(p.schema?.enum ? { valores: p.schema.enum } : {}),
      ...(typeof p.schema?.minimum === "number" ? { minimo: p.schema.minimum } : {}), ...(typeof p.schema?.maximum === "number" ? { maximo: p.schema.maximum } : {}),
      ...(p.schema?.default !== undefined ? { por_omision: p.schema.default } : {}),
    }));
    const que_es = op.summary ?? "", detalle = op.description ?? "";
    rutas.push({
      ruta, que_es, detalle, temas, parametros,
      busca: {
        ruta: sinAcentos(ruta.replace(/[^A-Za-z0-9áéíóúñÁÉÍÓÚÑ]+/g, " ")), que_es: sinAcentos(que_es), temas: sinAcentos(temas.join(" ")),
        resto: sinAcentos([detalle, ...temas.map((t) => descripcionDe.get(t) ?? ""), ...parametros.map((p) => `${p.nombre} ${p.descripcion ?? ""}`)].join(" ")),
      },
    });
  }
  const cuenta = new Map<string, number>();
  for (const r of rutas) for (const t of r.temas) cuenta.set(t, (cuenta.get(t) ?? 0) + 1);
  // Los temas van en el orden en que la API los declara; uno sin rutas abiertas no aparece.
  const declarados = (doc.tags ?? []).map((t) => t.name), sueltos = [...cuenta.keys()].filter((t) => !declarados.includes(t)).sort();
  const temas = [...declarados, ...sueltos].filter((t) => cuenta.has(t)).map((t) => ({ tema: t, descripcion: descripcionDe.get(t) ?? "", rutas: cuenta.get(t) ?? 0 }));
  return { rutas, temas };
}

// Palabras que no distinguen una ruta de otra.
const VACIAS = new Set(["los", "las", "del", "que", "por", "para", "con", "una", "uno", "unos", "unas", "como", "cual", "cuales", "cuanto", "cuantos", "cuanta", "cuantas", "donde", "cuando", "hay", "mas", "muy", "son", "esta", "este", "esto", "estan", "sus", "tiene", "tienen", "sobre", "entre", "desde", "hasta", "cada", "mexico", "datos", "dato", "the", "and", "for"]);
// Palabras que solo afinan: cuentan si la ruta ya coincidió por otra palabra («¿tembló hoy?» no debe traer todo lo que diga «hoy»).
const DEBILES = new Set(["hoy", "ahora", "actual", "reciente", "ultimo", "ultima"]);
/** La palabra sin su plural, para que «hospital» encuentre «hospitales». */
const raiz = (p: string) => (p.length > 5 && p.endsWith("es") ? p.slice(0, -2) : p.length > 4 && p.endsWith("s") ? p.slice(0, -1) : p);

/** De las palabras de la calle a las de la API: con qué palabra nombra la API lo que la gente dice de otra manera. Las llaves
 *  y los valores van sin acentos y sin plural. Cada puente lleva a un tema o a una palabra que sí está en las rutas. */
const PUENTES: Record<string, string[]> = {
  temblo: ["sismo"], temblor: ["sismo"], terremoto: ["sismo"], sismico: ["sismo"],
  vuelo: ["aeronave"], avion: ["aeronave", "vuelo"], aereo: ["aeronave"], aerolinea: ["vuelo"],
  bici: ["ecobici"], bicicleta: ["ecobici"],
  incendio: ["foco"], fuego: ["foco"], quema: ["foco"],
  barco: ["buque"], naviera: ["buque", "barco"], puerto: ["barco"],
  afore: ["consar"], pension: ["consar"], retiro: ["consar"], ahorro: ["consar"],
  lluvia: ["clima"], temperatura: ["clima"], calor: ["clima"], frio: ["clima"], pronostico: ["clima"],
  universidad: ["anuies", "unam"], licenciatura: ["anuies", "unam"], carrera: ["unam", "anuies"], admision: ["unam"], examen: ["unam"],
  desempleo: ["enoe"], empleo: ["enoe"], trabajo: ["enoe"], informalidad: ["enoe"], desocupacion: ["enoe"],
  poblacion: ["censo"], habitante: ["censo"],
  hogar: ["enigh"], decil: ["enigh"], gasto: ["enigh"],
  estado: ["entidad"],
  hospital: ["denue"], farmacia: ["denue"], escuela: ["denue"], negocio: ["denue"], tienda: ["denue"], establecimiento: ["denue"], cercano: ["cerca"], cercana: ["cerca"],
};

/** Las palabras de una pregunta que sirven para buscar. Cada una va con las otras formas en que la API la puede decir: sus
 *  sinónimos del vocabulario oficial y su puente hacia el tema que la responde. */
export function palabrasDe(pregunta: string): string[][] {
  const palabras = [...new Set(sinAcentos(pregunta).split(/[^a-z0-9ñ]+/).filter((p) => p.length >= 3 && !VACIAS.has(p)))].slice(0, 12);
  return palabras.map((p) => [...new Set([p, ...terminosDe(p), ...(PUENTES[raiz(p)] ?? [])].map(raiz))]);
}

export type Hallazgo = Ruta & { coincide: number };

/** Las rutas que mejor responden a una pregunta. Pesa más que la palabra esté en la ruta o en su título que en la letra chica.
 *  El orden es fijo: a igual puntaje, la ruta más corta y luego la alfabética. */
export function buscar(indice: Indice, pregunta: string, opciones: { tema?: string; limite?: number } = {}): Hallazgo[] {
  const grupos = palabrasDe(pregunta), tema = opciones.tema ? sinAcentos(opciones.tema) : null;
  const candidatas = tema ? indice.rutas.filter((r) => r.temas.some((t) => sinAcentos(t) === tema)) : indice.rutas;
  const puntuadas = candidatas.map((r) => {
    let fuertes = 0, debiles = 0, halladas = 0;
    for (const variantes of grupos) {
      let mejor = 0;
      for (const [i, v] of variantes.entries()) {
        const peso = r.busca.ruta.includes(v) ? 4 : r.busca.que_es.includes(v) ? 3 : r.busca.temas.includes(v) ? 3 : r.busca.resto.includes(v) ? 1 : 0;
        mejor = Math.max(mejor, i === 0 ? peso : peso * 0.75);   // el sinónimo o el puente vale un poco menos que la palabra tal cual
      }
      if (!mejor) continue;
      halladas++;
      if (DEBILES.has(variantes[0])) debiles += mejor; else fuertes += mejor;
    }
    // Las palabras que solo afinan no bastan por sí solas, salvo que la pregunta no tenga otras.
    const puntos = fuertes || grupos.every((g) => DEBILES.has(g[0])) ? fuertes + debiles + (grupos.length > 1 && halladas === grupos.length ? 2 : 0) : 0;
    return { r, puntos };
  });
  const elegidas = grupos.length ? puntuadas.filter((x) => x.puntos > 0) : puntuadas;
  elegidas.sort((a, b) => b.puntos - a.puntos || a.r.ruta.length - b.r.ruta.length || (a.r.ruta < b.r.ruta ? -1 : 1));
  return elegidas.slice(0, opciones.limite ?? 8).map(({ r, puntos }) => ({ ruta: r.ruta, que_es: r.que_es, detalle: r.detalle, temas: r.temas, parametros: r.parametros, coincide: puntos }));
}

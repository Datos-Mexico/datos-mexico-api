// El conector del observatorio para asistentes de inteligencia artificial: el protocolo.
//
// Habla MCP (Model Context Protocol) por HTTP, que es la forma abierta en que un asistente consulta una fuente externa
// mientras contesta. Sigue la revisión vigente, 2026-07-28, leída de su especificación y de su esquema oficial
// (modelcontextprotocol.io/specification/2026-07-28; schema/2026-07-28/schema.ts) el 8 de diciembre de 2026:
//
//   - Sin estado: cada pedido trae en `_meta` su versión del protocolo y las capacidades de quien pide. No hay saludo previo
//     ni sesiones.
//   - `server/discover` dice qué versiones y qué capacidades tiene el servidor.
//   - Todo resultado lleva `resultType`; los que se pueden guardar, `ttlMs` y `cacheScope`.
//
// Un asistente que todavía hable una revisión anterior (2025-11-25, 2025-06-18 o 2025-03-26) abre con `initialize`. La
// especificación llama «de dos eras» al servidor que atiende a los dos en la misma dirección: eso es este. Tampoco a esos
// se les guarda sesión: no hace falta, porque las herramientas no dependen de nada anterior.
//
// Aquí no hay red ni base de datos: solo la forma de los mensajes. Las herramientas están en `herramientas.ts` y la puerta
// HTTP en `servidor.ts`.

export const VERSION_ACTUAL = "2026-07-28";
/** Las revisiones que abren con `initialize`. La primera es la que se ofrece a quien pide una que no se conoce. */
export const VERSIONES_CON_SALUDO = ["2025-11-25", "2025-06-18", "2025-03-26"] as const;
export const VERSIONES = [VERSION_ACTUAL, ...VERSIONES_CON_SALUDO] as const;

export const META_VERSION = "io.modelcontextprotocol/protocolVersion";
export const META_CAPACIDADES = "io.modelcontextprotocol/clientCapabilities";
export const META_CLIENTE = "io.modelcontextprotocol/clientInfo";
export const META_SERVIDOR = "io.modelcontextprotocol/serverInfo";

/** Códigos de error de JSON-RPC y los propios de la revisión 2026-07-28. */
export const E = {
  NO_ES_JSON: -32700, PEDIDO_INVALIDO: -32600, METODO_DESCONOCIDO: -32601, PARAMETROS_INVALIDOS: -32602, ERROR_INTERNO: -32603,
  CABECERA_DISTINTA: -32020, VERSION_NO_ADMITIDA: -32022,
} as const;

export const SERVIDOR = {
  name: "datos-mexico",
  title: "Observatorio Datos México",
  version: "1.0.0",
  description: "Datos públicos de México, verificados contra su fuente: series y microdatos oficiales (INEGI, CONSAR, UNAM y otros) y datos en vivo con su origen y su antigüedad declarados.",
  websiteUrl: "https://datosmexico.org",
} as const;

export const INSTRUCCIONES = [
  "Este conector da acceso de solo lectura a la API pública del Observatorio Datos México (api.datosmexico.org): datos públicos de México verificados contra su fuente oficial, y datos en vivo.",
  "Para una pregunta concreta sobre un lugar usa `lugares_cerca` (negocios y servicios alrededor de un punto) o `bicicletas_cerca` (ECOBICI). Para todo lo demás, primero `buscar_datos` con palabras de la pregunta y después `consultar` con la ruta que encontraste.",
  "Cada respuesta trae de dónde sale el dato y de cuándo es. Al contestar, di la fuente y la fecha; si el dato es en vivo, di qué tan viejo es. No presentes como medición lo que la respuesta marca como pronóstico o estimación.",
  "Si una herramienta no encuentra el dato, dilo: no lo sustituyas por otro.",
].join(" ");

/** Cuánto puede guardar el asistente la lista de herramientas y la descripción del servidor: no cambian entre despliegues. */
export const GUARDAR_MS = 3_600_000;

/** El `id` de un pedido: texto o entero. A diferencia de JSON-RPC a secas, en MCP no puede ser `null`. */
export type Id = string | number;
export type Objeto = Record<string, unknown>;
export const esObjeto = (v: unknown): v is Objeto => typeof v === "object" && v !== null && !Array.isArray(v);

export const resultado = (id: Id, result: Objeto) => ({ jsonrpc: "2.0" as const, id, result });
export const fallo = (id: Id | undefined, code: number, message: string, data?: unknown) => ({ jsonrpc: "2.0" as const, ...(id === undefined ? {} : { id }), error: { code, message, ...(data === undefined ? {} : { data }) } });

/** Lo que acompaña a un resultado en la revisión vigente. */
export const completo = <T extends Objeto>(r: T) => ({ resultType: "complete" as const, ...r, _meta: { [META_SERVIDOR]: SERVIDOR } });
export const guardable = <T extends Objeto>(r: T) => completo({ ...r, ttlMs: GUARDAR_MS, cacheScope: "public" as const });

export const CAPACIDADES = { tools: { listChanged: false } } as const;

/** La respuesta a `initialize`, para quien habla una revisión anterior: su versión si se conoce; si no, la más reciente de las de saludo. */
export function saludo(pedida: unknown) {
  const version = (VERSIONES_CON_SALUDO as readonly string[]).includes(String(pedida)) ? String(pedida) : VERSIONES_CON_SALUDO[0];
  return { protocolVersion: version, capabilities: CAPACIDADES, serverInfo: SERVIDOR, instructions: INSTRUCCIONES };
}

/** `server/discover`: qué versiones y capacidades tiene el servidor. */
export const descubrir = () => guardable({ supportedVersions: [...VERSIONES], capabilities: CAPACIDADES, instructions: INSTRUCCIONES });

/** Si el origen de un pedido hecho desde un navegador es aceptable. El conector es público: vale cualquier página servida por
 *  http o https. Lo que no vale es un origen que no sea una dirección (la especificación manda rechazarlo con 403). */
export function origenValido(origen: string): boolean {
  try { const u = new URL(origen); return (u.protocol === "https:" || u.protocol === "http:") && u.origin === origen; } catch { return false; }
}

// El conector para asistentes: las herramientas.
//
// Cuatro, todas de solo lectura y todas sobre la API pública del observatorio:
//
//   buscar_datos      qué rutas de la API responden a una pregunta
//   consultar         leer una ruta de la API
//   lugares_cerca     establecimientos del directorio del INEGI (DENUE) alrededor de un punto
//   bicicletas_cerca  cicloestaciones de ECOBICI alrededor de un punto, con lo que tienen ahora
//
// Ninguna inventa ni calcula un dato: cada una lee una ruta que ya existe y devuelve lo que la ruta dice, con su fuente y su
// fecha. Lo único que agregan es elegir, acotar y ordenar, para que la respuesta le quepa a un asistente.
//
// De quien pregunta no se guarda nada. Los argumentos de una llamada (que pueden traer la ubicación de una persona) se usan
// para responder y se olvidan: no se escriben en ninguna tabla ni en la bitácora.
import { buscar, indiceDe, motivoCerrada, type DocumentoOpenApi, type Indice } from "./catalogo";
import { sinAcentos } from "../lib/busqueda";
import { esObjeto, type Objeto } from "./protocolo";

export const API = "https://api.datosmexico.org";

/** Lo que una herramienta necesita del mundo: leer una ruta de la API. `propia` marca las lecturas que la herramienta decide
 *  por sí misma (no la ruta que eligió quien llama): esas ya pasaron por el cupo de la herramienta y no gastan el de la ruta. */
export type Mundo = { leer: (ruta: string, opciones?: { propia?: boolean }) => Promise<Response>; ahora: Date };
export type Salida = { datos: Objeto; error?: boolean };
type Propiedad = { type: "string" | "number" | "integer" | "object" | "array"; description: string; minimum?: number; maximum?: number; default?: unknown; enum?: string[]; pattern?: string; maxLength?: number; items?: { type: "string"; pattern?: string }; maxItems?: number; additionalProperties?: unknown };
export type Herramienta = {
  name: string; title: string; description: string;
  inputSchema: { type: "object"; properties: Record<string, Propiedad>; required?: string[]; additionalProperties: false };
  annotations: { title: string; readOnlyHint: true; openWorldHint: false };
  /** Llamadas por minuto que una misma dirección puede hacerle (cupos que la API ya tiene: 30, 60 o 120). */
  cupo: 30 | 60 | 120;
  ejecutar: (args: Objeto, mundo: Mundo) => Promise<Salida>;
};

export class ErrorDeUso extends Error {}   // un argumento que no sirve: se le dice a quien llama para que corrija

// ---- argumentos ---------------------------------------------------------------------------------------------------------

/** Revisa los argumentos contra el esquema de la herramienta. Un número que llega como texto se acepta: es un error común de
 *  los asistentes y no cambia lo que se pide. Lo que no cumple se dice con todas sus letras, para que quien llama corrija. */
export function argumentosDe(h: Herramienta, crudos: Objeto): Objeto {
  const props = h.inputSchema.properties, limpios: Objeto = {};
  const sobran = Object.keys(crudos).filter((k) => !(k in props));
  if (sobran.length) throw new ErrorDeUso(`${h.name} no tiene ${sobran.length === 1 ? "el argumento" : "los argumentos"} ${sobran.map((k) => `«${k}»`).join(", ")}. Tiene: ${Object.keys(props).join(", ")}.`);
  for (const [nombre, p] of Object.entries(props)) {
    let v = crudos[nombre];
    if (v === undefined || v === null || v === "") {
      if (h.inputSchema.required?.includes(nombre)) throw new ErrorDeUso(`Falta «${nombre}»: ${p.description}`);
      if (p.default !== undefined) limpios[nombre] = p.default;
      continue;
    }
    if (p.type === "number" || p.type === "integer") {
      if (typeof v === "string" && /^-?\d+(\.\d+)?$/.test(v.trim())) v = Number(v);
      if (typeof v !== "number" || !Number.isFinite(v) || (p.type === "integer" && !Number.isInteger(v))) throw new ErrorDeUso(`«${nombre}» debe ser un número${p.type === "integer" ? " entero" : ""}.`);
      if ((p.minimum !== undefined && v < p.minimum) || (p.maximum !== undefined && v > p.maximum)) throw new ErrorDeUso(`«${nombre}» debe estar entre ${p.minimum} y ${p.maximum}; llegó ${v}.`);
    } else if (p.type === "string") {
      if (typeof v !== "string") throw new ErrorDeUso(`«${nombre}» debe ser un texto.`);
      v = v.trim();
      if (p.maxLength !== undefined && (v as string).length > p.maxLength) throw new ErrorDeUso(`«${nombre}» no puede pasar de ${p.maxLength} caracteres.`);
      if (p.enum && !p.enum.includes(v as string)) throw new ErrorDeUso(`«${nombre}» debe ser uno de: ${p.enum.join(", ")}.`);
      if (p.pattern && !new RegExp(p.pattern).test(v as string)) throw new ErrorDeUso(`«${nombre}» no tiene la forma esperada (${p.pattern}).`);
    } else if (p.type === "array") {
      if (typeof v === "string") v = [v];
      if (!Array.isArray(v) || v.some((x) => typeof x !== "string")) throw new ErrorDeUso(`«${nombre}» debe ser una lista de textos.`);
      if (p.maxItems !== undefined && v.length > p.maxItems) throw new ErrorDeUso(`«${nombre}» admite ${p.maxItems} como mucho.`);
      const patron = p.items?.pattern;
      if (patron && (v as string[]).some((x) => !new RegExp(patron).test(x))) throw new ErrorDeUso(`Cada elemento de «${nombre}» debe tener la forma ${patron}.`);
    } else {
      if (typeof v === "string" && v.trim().startsWith("{")) { try { v = JSON.parse(v); } catch { /* se rechaza abajo */ } }
      if (!esObjeto(v)) throw new ErrorDeUso(`«${nombre}» debe ser un objeto con nombre y valor de cada parámetro.`);
    }
    limpios[nombre] = v;
  }
  return limpios;
}

// ---- leer la API --------------------------------------------------------------------------------------------------------

const TOPE_LECTURA = 4_000_000;   // bytes de una respuesta de la API que se llegan a leer

/** Lee el cuerpo de una respuesta sin pasar de un tope; `null` si es más grande. */
async function cuerpoAcotado(r: Response, tope = TOPE_LECTURA): Promise<string | null> {
  if (!r.body) return "";
  const lector = r.body.getReader(), partes: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await lector.read();
    if (done) break;
    total += value.byteLength;
    if (total > tope) { await lector.cancel().catch(() => {}); return null; }
    partes.push(value);
  }
  const todo = new Uint8Array(total);
  let i = 0;
  for (const p of partes) { todo.set(p, i); i += p.byteLength; }
  return new TextDecoder().decode(todo);
}

type Leido = { estado: number; json?: unknown; texto?: string; tipo: string; demasiado?: boolean; ruta: string };

/** Lee una ruta de la API y devuelve su JSON. Sigue una redirección dentro de la propia API (las colecciones con barra final). */
async function leerApi(mundo: Mundo, ruta: string, opciones?: { propia?: boolean }): Promise<Leido> {
  let actual = ruta, r = await mundo.leer(actual, opciones);
  if ([301, 302, 307, 308].includes(r.status)) {
    const destino = r.headers.get("location");
    await r.body?.cancel().catch(() => {});
    if (destino) {
      const u = new URL(destino, API);
      if (!motivoCerrada(u.pathname)) { actual = u.pathname + u.search; r = await mundo.leer(actual, opciones); }
    }
  }
  const tipo = (r.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (!tipo.includes("json") && !tipo.startsWith("text/")) { await r.body?.cancel().catch(() => {}); return { estado: r.status, tipo, ruta: actual }; }
  const texto = await cuerpoAcotado(r);
  if (texto === null) return { estado: r.status, tipo, demasiado: true, ruta: actual };
  if (tipo.includes("json")) { try { return { estado: r.status, json: JSON.parse(texto), tipo, ruta: actual }; } catch { /* se entrega como texto */ } }
  return { estado: r.status, texto, tipo, ruta: actual };
}

// ---- acotar una respuesta -----------------------------------------------------------------------------------------------

/** Lo más que ocupa el texto de una respuesta: unas seis mil palabras de un asistente. */
export const TOPE_TEXTO = 20_000;
export type Recorte = { listas: { donde: string; total: number; incluidos: number }[]; textos_cortados?: number; aviso: string };

function cortar(v: unknown, n: number, largoTexto: number | null, donde: string, r: { listas: Map<string, { total: number; incluidos: number }>; textos: number }): unknown {
  if (typeof v === "string") { if (largoTexto !== null && v.length > largoTexto) { r.textos++; return `${v.slice(0, largoTexto)}…`; } return v; }
  if (Array.isArray(v)) {
    if (v.length > n) { const previo = r.listas.get(donde); r.listas.set(donde, { total: Math.max(previo?.total ?? 0, v.length), incluidos: n }); }
    return v.slice(0, n).map((x) => cortar(x, n, largoTexto, `${donde}[]`, r));
  }
  if (esObjeto(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, cortar(x, n, largoTexto, donde ? `${donde}.${k}` : k, r)]));
  return v;
}

/** Deja una respuesta en lo que le cabe a un asistente: si es larga, corta sus listas (y, si no basta, sus textos) y dice
 *  exactamente qué cortó y cuánto había. Nunca cambia un valor: o lo entrega o dice que lo dejó fuera. */
export function recortar(valor: unknown, tope = TOPE_TEXTO): { valor: unknown; recorte: Recorte | null } {
  if (JSON.stringify(valor).length <= tope) return { valor, recorte: null };
  for (const [n, largo] of [[50, null], [25, null], [10, null], [5, null], [3, null], [3, 400], [1, 400], [1, 120]] as [number, number | null][]) {
    const r = { listas: new Map<string, { total: number; incluidos: number }>(), textos: 0 };
    const corto = cortar(valor, n, largo, "", r);
    if (JSON.stringify(corto).length > tope) continue;
    return { valor: corto, recorte: {
      listas: [...r.listas].map(([donde, x]) => ({ donde: donde || "(la respuesta)", ...x })), ...(r.textos ? { textos_cortados: r.textos } : {}),
      aviso: "La respuesta era más larga de lo que cabe aquí y se acotó: de cada lista se incluyen los primeros elementos. Lo que falta no se muestra; para verlo, pide menos a la vez con los parámetros de la ruta (filtros, `limit`, `offset`).",
    } };
  }
  // Ni acotada cabe (un objeto con miles de campos, por ejemplo): se describe su forma, también con tope.
  const tipo = (x: unknown) => (Array.isArray(x) ? `lista de ${x.length}` : esObjeto(x) ? `objeto con ${Object.keys(x).length} campos` : x === null ? "nulo" : typeof x === "string" ? "texto" : typeof x === "number" ? "número" : typeof x);
  const forma = esObjeto(valor) ? { campos: Object.keys(valor).length, primeros: Object.fromEntries(Object.entries(valor).slice(0, 60).map(([k, x]) => [k.slice(0, 80), tipo(x)])) } : tipo(valor);
  return { valor: { forma }, recorte: { listas: [], aviso: "La respuesta es demasiado grande para mostrarse aquí ni acotada: solo se describe su forma. Pide menos a la vez con los parámetros de la ruta." } };
}

// ---- 1. buscar_datos ----------------------------------------------------------------------------------------------------

let indice: Indice | null = null;
/** El índice de la API: se arma una vez por proceso con el documento que la propia API publica. */
async function elIndice(mundo: Mundo): Promise<Indice> {
  if (indice) return indice;
  const r = await mundo.leer("/openapi.json", { propia: true });
  if (!r.ok) throw new Error(`no se pudo leer el documento de la API: HTTP ${r.status}`);
  indice = indiceDe((await r.json()) as DocumentoOpenApi);
  return indice;
}
/** Solo para las pruebas: olvida lo que el proceso tenía en memoria. */
export function olvidar(): void { indice = null; edicionDenue = null; clasificador = null; }

const corto = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

/** Rutas para las que hay una herramienta que ya hace el trabajo: se dice, para que el asistente no lo rehaga a mano. */
const DIRECTA: Record<string, string> = {
  "/api/v1/denue/unidades/cerca": "lugares_cerca: da los establecimientos de un tipo alrededor de un punto, ya ordenados por distancia",
  "/api/v1/ecobici/ahora": "bicicletas_cerca: da las cicloestaciones más cercanas a un punto con lo que tienen ahora",
};

const BUSCAR: Herramienta = {
  name: "buscar_datos",
  title: "Buscar qué datos tiene el observatorio",
  description: "Busca en la API del Observatorio Datos México las rutas que responden a una pregunta: series e indicadores oficiales (INEGI, CONSAR, ENOE, ENIGH, Censo 2020, DENUE, UNAM, ANUIES) y datos en vivo (clima, sismos, focos de calor, aeronaves, ECOBICI, barcos). Devuelve cada ruta con lo que entrega y sus parámetros; después se lee con `consultar`. Sin `pregunta` devuelve la lista de temas. Para cifras oficiales (población, empleo, precios, PIB) busca primero el indicador: `consultar` con la ruta /api/v1/inegi/indicadores y el parámetro `q`.",
  inputSchema: {
    type: "object", additionalProperties: false,
    properties: {
      pregunta: { type: "string", maxLength: 300, description: "Palabras de lo que se busca, en español. Ejemplos: «comisiones de las afores», «sismos recientes», «aciertos para entrar a la UNAM»." },
      tema: { type: "string", maxLength: 40, description: "Limita la búsqueda a un tema de la lista que devuelve esta herramienta (por ejemplo «consar», «clima», «denue»)." },
      limite: { type: "integer", minimum: 1, maximum: 20, default: 8, description: "Cuántas rutas devolver, de 1 a 20." },
    },
  },
  annotations: { title: "Buscar qué datos tiene el observatorio", readOnlyHint: true, openWorldHint: false },
  cupo: 120,
  async ejecutar(a, mundo) {
    const idx = await elIndice(mundo), pregunta = (a.pregunta as string | undefined) ?? "", tema = a.tema as string | undefined;
    const temas = idx.temas.map((t) => ({ tema: t.tema, que_tiene: corto(t.descripcion, 220), rutas: t.rutas }));
    if (tema && !idx.temas.some((t) => t.tema === tema.toLowerCase())) return { error: true, datos: { error: `No hay un tema «${tema}».`, temas } };
    if (!pregunta && !tema) return { datos: { que_es: "Los temas de la API del observatorio. Busca dentro de uno con `tema`, o por palabras con `pregunta`.", temas, documentacion: `${API}/docs` } };
    const hallazgos = buscar(idx, pregunta, { tema: tema?.toLowerCase(), limite: a.limite as number });
    if (!hallazgos.length) return { datos: { encontradas: 0, aviso: `Ninguna ruta coincide con «${pregunta}». El observatorio solo tiene lo que aparece en estos temas; si el dato no está, no lo tiene.`, temas } };
    return { datos: {
      encontradas: hallazgos.length,
      rutas: hallazgos.map((h) => ({
        ruta: h.ruta, que_entrega: h.que_es, ...(DIRECTA[h.ruta] ? { herramienta_directa: DIRECTA[h.ruta] } : {}), ...(h.detalle ? { detalle: corto(h.detalle, 500) } : {}), temas: h.temas,
        ...(h.parametros.length ? { parametros: h.parametros.map((p) => ({ ...p, ...(p.descripcion ? { descripcion: corto(p.descripcion, 200) } : {}) })) } : {}),
      })),
      como_seguir: "Lee una ruta con `consultar`: los parámetros que van en la ruta se escriben dentro de ella (en lugar de {nombre}) y los de consulta van en `parametros`.",
    } };
  },
};

// ---- 2. consultar -------------------------------------------------------------------------------------------------------

/** La ruta y la consulta que pide una llamada a `consultar`, ya revisadas. Acepta la ruta sola, con su consulta pegada o la
 *  dirección completa de la API, que es como los asistentes suelen escribirla. */
export function rutaPedida(ruta: string, parametros: Objeto = {}): string {
  let texto = ruta.trim();
  if (/^https?:\/\//i.test(texto)) {
    let u: URL;
    try { u = new URL(texto); } catch { throw new ErrorDeUso(`«${corto(ruta, 120)}» no es una dirección válida.`); }
    if (u.origin !== API) throw new ErrorDeUso(`El conector solo lee ${API}; «${u.hostname}» es otro sitio.`);
    texto = u.pathname + u.search;
  }
  if (!texto.startsWith("/")) texto = `/${texto}`;
  const [camino, pegada = ""] = texto.split("#")[0].split(/\?(.*)/s);
  if (/[\u0000-\u001f\\]/.test(camino) || camino.includes("..") || camino.includes("//")) throw new ErrorDeUso("La ruta no puede llevar «..», «//», barras invertidas ni caracteres de control.");
  if (/[{}]/.test(camino)) throw new ErrorDeUso(`En la ruta queda un parámetro sin llenar (${camino.match(/\{[^}]*\}/)?.[0] ?? "{…}"}): escribe su valor en su lugar.`);
  const cerrada = motivoCerrada(camino);
  if (cerrada) throw new ErrorDeUso(`Esa ruta no se consulta por el conector: ${cerrada}.`);
  const consulta = new URLSearchParams(pegada);
  for (const [k, v] of Object.entries(parametros)) {
    if (v === null || v === undefined || v === "") continue;
    consulta.delete(k);
    for (const x of Array.isArray(v) ? v : [v]) {
      if (typeof x !== "string" && typeof x !== "number" && typeof x !== "boolean") throw new ErrorDeUso(`El parámetro «${k}» debe ser un texto, un número o sí/no.`);
      consulta.append(k, String(x));
    }
  }
  const q = consulta.toString();
  return q ? `${camino}?${q}` : camino;
}

const CONSULTAR: Herramienta = {
  name: "consultar",
  title: "Leer una ruta de la API del observatorio",
  description: "Lee una ruta de la API pública del Observatorio Datos México y devuelve lo que la ruta entrega, con la dirección exacta para citarla. Úsala con una ruta que haya devuelto `buscar_datos`. Si la respuesta es larga se acota y se dice qué se dejó fuera: pide menos a la vez con los parámetros de la ruta. Al contestar, di la fuente y la fecha que trae la respuesta.",
  inputSchema: {
    type: "object", additionalProperties: false, required: ["ruta"],
    properties: {
      ruta: { type: "string", maxLength: 600, description: "La ruta, empezando con /api/v1/ o /dpm/v1/, con sus parámetros de ruta ya escritos. Ejemplo: /api/v1/consar/afores" },
      parametros: { type: "object", additionalProperties: { type: ["string", "number", "boolean"] }, description: "Los parámetros de consulta de la ruta, cada uno con su valor. Ejemplo: {\"q\": \"desempleo\", \"limit\": 5}" },
    },
  },
  annotations: { title: "Leer una ruta de la API del observatorio", readOnlyHint: true, openWorldHint: false },
  cupo: 120,
  async ejecutar(a, mundo) {
    const pedida = rutaPedida(a.ruta as string, (a.parametros as Objeto | undefined) ?? {});
    const l = await leerApi(mundo, pedida);
    const base = { url: `${API}${l.ruta}`, consultado_en: mundo.ahora.toISOString() };
    if (l.estado === 429) return { error: true, datos: { ...base, error: "Esa ruta ya atendió su cupo de pedidos de este minuto. Espera unos segundos y vuelve a intentar." } };
    if (l.estado < 200 || l.estado >= 300) {
      const detalle = esObjeto(l.json) && "detail" in l.json ? l.json.detail : l.json ?? (l.texto ? corto(l.texto, 400) : null);
      return { error: true, datos: { ...base, error: `La API respondió ${l.estado}.`, detalle: recortar(detalle, 3000).valor, ...(l.estado === 404 || l.estado === 422 ? { que_hacer: "Revisa la ruta y sus parámetros con `buscar_datos`: ahí están los nombres, los tipos y los valores que admite cada uno." } : {}) } };
    }
    if (l.demasiado) return { error: true, datos: { ...base, error: "La respuesta pesa más de 4 MB y no se puede traer aquí. Pide menos a la vez con los parámetros de la ruta (filtros, `limit`)." } };
    if (l.json === undefined) return { datos: { ...base, aviso: l.texto === undefined ? `Esta ruta entrega un archivo (${l.tipo || "sin tipo declarado"}), no datos para leer aquí. Se descarga de la dirección de arriba.` : "Esta ruta entrega texto, no JSON.", ...(l.texto !== undefined ? { texto: corto(l.texto, TOPE_TEXTO) } : {}) } };
    const { valor, recorte } = recortar(l.json);
    return { datos: { ...base, respuesta: valor, ...(recorte ? { recorte } : {}) } };
  },
};

// ---- 3. lugares_cerca ---------------------------------------------------------------------------------------------------
//
// Cómo busca. La ruta de la API que busca alrededor de un punto (`/api/v1/denue/unidades/cerca`) solo usa un índice cuando
// se le da un código de actividad exacto, de seis dígitos: entonces lee los establecimientos de ese código y nada más. Con un
// código más corto, con solo un nombre o sin filtro, recorre los 6.1 millones de establecimientos del directorio (comprobado
// contra la base el 8 de diciembre de 2026: `EXPLAIN QUERY PLAN`). Por eso esta herramienta siempre busca por códigos
// exactos: quien llama los da, o da palabras y aquí se resuelven contra el clasificador del propio directorio.

type UnidadDenue = Record<string, string | number | null> & { id: number; distancia_m: number };
type Actividad = { codigo: string; nombre: string; unidades: number; raices: Set<string> };
let edicionDenue: { quien: string; edicion: string | null; fecha: string | null; url: string } | null = null;
let clasificador: Map<string, Actividad> | null = null;

async function fuenteDenue(mundo: Mundo) {
  if (edicionDenue) return edicionDenue;
  const base = { quien: "INEGI — Directorio Estadístico Nacional de Unidades Económicas (DENUE)", edicion: null as string | null, fecha: null as string | null, url: "https://www.inegi.org.mx/app/descarga/?ti=6" };
  try {
    const l = await leerApi(mundo, "/api/v1/denue/resumen", { propia: true });
    if (l.estado !== 200 || !esObjeto(l.json)) return base;   // no se guarda: se vuelve a intentar en la siguiente llamada
    const j = l.json;
    edicionDenue = { ...base, edicion: typeof j.edicion === "string" ? j.edicion : null, fecha: typeof j.fecha_diccionario === "string" ? j.fecha_diccionario : null, url: typeof j.fuente_url === "string" ? j.fuente_url : base.url };
    return edicionDenue;
  } catch { return base; }
}

const VACIAS_DE_ACTIVIDAD = new Set(["de", "del", "la", "las", "los", "el", "en", "y", "o", "que", "por", "para", "con", "al", "un", "una", "mas", "cerca", "cercano", "cercana", "cercanos", "cercanas"]);
/** Las palabras de un texto, sin acentos, sin las que no distinguen y sin su plural. */
export const raicesDe = (t: string): string[] => sinAcentos(t).split(/[^a-z0-9]+/).filter((w) => w && !VACIAS_DE_ACTIVIDAD.has(w)).map((w) => (w.length > 5 && w.endsWith("es") ? w.slice(0, -2) : w.length > 4 && w.endsWith("s") ? w.slice(0, -1) : w));

/** El clasificador de actividades del directorio (989 clases de seis dígitos, con cuántos establecimientos tiene cada una en
 *  el país). Se lee una vez por proceso; `null` si ahora no se pudo leer. */
async function elClasificador(mundo: Mundo): Promise<Map<string, Actividad> | null> {
  if (clasificador) return clasificador;
  try {
    const l = await leerApi(mundo, "/api/v1/denue/actividades", { propia: true });
    if (l.estado !== 200 || !esObjeto(l.json) || !Array.isArray(l.json.items)) return null;
    clasificador = new Map((l.json.items as { codigo_act: string; nombre_act: string; n_unidades: number }[]).map((x) => [x.codigo_act, { codigo: x.codigo_act, nombre: x.nombre_act, unidades: x.n_unidades, raices: new Set(raicesDe(x.nombre_act)) }]));
    return clasificador;
  } catch { return null; }
}

/** Las actividades cuyo nombre en el clasificador tiene todas las palabras de `tipo` (sin acentos ni plurales), de la que más
 *  establecimientos tiene a la que menos. */
export function actividadesDe(c: Map<string, Actividad>, tipo: string): Actividad[] {
  const pedidas = [...new Set(raicesDe(tipo))];
  if (!pedidas.length) return [];
  return [...c.values()].filter((a) => pedidas.every((r) => a.raices.has(r))).sort((x, y) => y.unidades - x.unidades || (x.codigo < y.codigo ? -1 : 1));
}

const texto = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : typeof v === "number" ? String(v) : null);
const sinVacios = (o: Objeto) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined && v !== ""));
/** Un dato del domicilio, o `null` si el directorio lo trae vacío a su manera («0», «SN», «SIN NOMBRE»). */
const dato = (v: unknown, vacios: string[]) => { const t = texto(v); return t && !vacios.includes(t.toUpperCase()) && !t.toUpperCase().includes("SIN NOMBRE") ? t : null; };

/** Un establecimiento como se le entrega a un asistente: lo que el directorio dice, sin los campos vacíos. */
export function lugarDe(u: UnidadDenue): Objeto {
  const numero = [dato(u.numero_ext, ["0"]), texto(u.letra_ext)].filter(Boolean).join(" ");
  const interior = [dato(u.numero_int, ["0"]), dato(u.letra_int, ["SN"])].filter(Boolean).join(" ");
  const local = dato(u.num_local, ["SN", "0"]);
  const domicilio = [[texto(u.tipo_vial), texto(u.nom_vial), numero].filter(Boolean).join(" "), dato(u.edificio, ["0"]), interior ? `int. ${interior}` : null, local ? `local ${local}` : null].filter(Boolean).join(", ");
  return sinVacios({
    nombre: texto(u.nom_estab), razon_social: texto(u.raz_social), actividad: texto(u.nombre_act), codigo_actividad: texto(u.codigo_act),
    distancia_m: Math.round(u.distancia_m), direccion: domicilio || null, en: dato(u.nom_cencom, []),
    colonia: [texto(u.tipo_asent), texto(u.nomb_asent)].filter(Boolean).join(" ") || null, codigo_postal: texto(u.cod_postal)?.padStart(5, "0") ?? null, municipio: texto(u.municipio), entidad: texto(u.entidad),
    telefono: texto(u.telefono), sitio: texto(u.www), personal_ocupado: texto(u.per_ocu), latitud: u.latitud, longitud: u.longitud,
    ficha: `${API}/api/v1/denue/unidades/${u.id}`,
  });
}

/** El tope de establecimientos que la ruta de la API toma del cuadro alrededor del punto antes de ordenarlos por distancia. */
export const TOPE_DEL_CUADRO = 20_000;
export const MAX_ACTIVIDADES = 6;
/** Lo más abundante que se busca. La base lee todos los establecimientos del país con ese código antes de quedarse con los
 *  cercanos (su índice es solo por código), así que lo que tarda crece con cuántos hay: medido contra producción el 8 de
 *  diciembre de 2026, 3 mil tardan 0.3 s; 68 mil, 3.5 s; 683 mil, 18 s. Con este tope una búsqueda no pasa de unos segundos.
 *  Quedan fuera ocho de las 989 actividades (abarrotes, salones de belleza, ropa, antojitos, tacos, papelerías, tortillerías,
 *  frutas y verduras). Un índice por código y posición en la base lo levantaría. */
export const MAX_EN_EL_PAIS = 100_000;

/** Los radios en que se busca, de menor a mayor, hasta el pedido.
 *
 *  La ruta de la API toma como mucho 20,000 establecimientos del cuadro alrededor del punto antes de ordenarlos por distancia:
 *  si en el cuadro hubiera más, podría dejar fuera al más cercano. Por eso:
 *    - si de lo pedido no hay más de 20,000 en todo el país (los hospitales públicos son unos 3,000), el tope no se puede
 *      alcanzar y se busca de una vez en todo el radio;
 *    - si hay más (farmacias), se busca primero a 2 kilómetros como mucho: en un cuadro de 4 por 4 kilómetros no caben
 *      20,000 establecimientos de una misma actividad. El radio solo crece si ahí no hubo suficientes, y entonces hay tan
 *      pocos que el tope tampoco importa. Cada paso le cuesta lo mismo a la base, así que son dos como mucho. */
export const radiosDe = (radio: number, enElPais: number): number[] => (enElPais <= TOPE_DEL_CUADRO || radio <= 2000 ? [radio] : [2000, radio]);

const LUGARES: Herramienta = {
  name: "lugares_cerca",
  title: "Establecimientos cerca de un punto",
  description: "Establecimientos de un tipo (hospitales, farmacias, escuelas, museos, guarderías y cualquier otra de las 989 actividades del clasificador) alrededor de un punto de México, del más cercano al más lejano, con su dirección y su distancia. Sale del directorio oficial del INEGI (DENUE). Hay que dar el punto en coordenadas: si la persona no dijo dónde está, pregúntale. El tipo se da con palabras del clasificador en `tipo` (por ejemplo «hospitales del sector público», «farmacias», «escuelas de educación primaria del sector público», «museos», «banca múltiple», «gasolina») o con sus códigos en `actividades`; si las palabras no coinciden con ninguna actividad o coinciden con demasiadas, la respuesta lo dice y da las opciones. `nombre` filtra además por el nombre del establecimiento (por ejemplo «IMSS»). El directorio dice dónde está cada establecimiento; no dice si está abierto ahora ni si atiende urgencias. En una emergencia en México se llama al 911.",
  inputSchema: {
    type: "object", additionalProperties: false, required: ["latitud", "longitud"],
    properties: {
      latitud: { type: "number", minimum: 14, maximum: 33, description: "Latitud del punto, en grados decimales (México: de 14 a 33)." },
      longitud: { type: "number", minimum: -119, maximum: -86, description: "Longitud del punto, en grados decimales (México: de -119 a -86)." },
      tipo: { type: "string", maxLength: 120, description: "Qué tipo de establecimiento, con palabras del clasificador de actividades (SCIAN). Ejemplos: «hospitales del sector público», «farmacias», «museos». Hace falta `tipo` o `actividades`." },
      actividades: { type: "array", maxItems: MAX_ACTIVIDADES, items: { type: "string", pattern: "^\\d{6}$" }, description: "En lugar de `tipo`: hasta seis códigos de actividad de seis dígitos. Ejemplo, hospitales generales del sector público: [\"622112\"]. Los códigos se buscan con `consultar` en /api/v1/denue/actividades (parámetro `q`)." },
      nombre: { type: "string", maxLength: 80, description: "Además del tipo: texto que debe aparecer en el nombre o la razón social del establecimiento. Ejemplo: «IMSS»." },
      radio_m: { type: "integer", minimum: 100, maximum: 5000, default: 2000, description: "Hasta qué distancia buscar, en metros (de 100 a 5000)." },
      limite: { type: "integer", minimum: 1, maximum: 25, default: 10, description: "Cuántos establecimientos devolver, de 1 a 25." },
    },
  },
  annotations: { title: "Establecimientos cerca de un punto", readOnlyHint: true, openWorldHint: false },
  cupo: 30,
  async ejecutar(a, mundo) {
    const lat = a.latitud as number, lon = a.longitud as number, radio = a.radio_m as number, limite = a.limite as number, nombre = a.nombre as string | undefined;
    const tipo = a.tipo as string | undefined, dados = [...new Set((a.actividades as string[] | undefined) ?? [])];
    if (!dados.length && !tipo) throw new ErrorDeUso("Di qué tipo de establecimiento se busca: `tipo` (con palabras, por ejemplo «farmacias») o `actividades` (códigos de seis dígitos).");
    const c = await elClasificador(mundo);
    if (!c) return { error: true, datos: { error: "Ahora no se pudo leer el clasificador de actividades del directorio. Vuelve a intentar en un momento." } };
    const comoBuscar = "Los códigos y sus nombres se buscan con `consultar` en /api/v1/denue/actividades y el parámetro `q` (una palabra del nombre de la actividad, por ejemplo «hospitales»).";
    const opcion = (x: Actividad) => ({ codigo: x.codigo, actividad: x.nombre, establecimientos_en_el_pais: x.unidades });
    let actividades: Actividad[];
    if (dados.length) {
      const faltan = dados.filter((d) => !c.has(d));
      if (faltan.length) return { error: true, datos: { error: `En el directorio no hay ninguna actividad con ${faltan.length === 1 ? "el código" : "los códigos"} ${faltan.join(", ")}.`, que_hacer: comoBuscar } };
      actividades = dados.map((d) => c.get(d) as Actividad);
    } else {
      actividades = actividadesDe(c, tipo as string);
      if (!actividades.length) return { error: true, datos: { error: `Ninguna actividad del clasificador tiene en su nombre todas las palabras de «${tipo}».`, que_hacer: `Prueba con otras palabras (el clasificador dice «gasolina», no «gasolinera»; «banca múltiple», no «banco») o con menos. ${comoBuscar}` } };
      if (actividades.length > MAX_ACTIVIDADES) return { error: true, datos: { error: `«${tipo}» coincide con ${actividades.length} actividades y se buscan ${MAX_ACTIVIDADES} como mucho.`, que_hacer: "Elige las que correspondan y pásalas en `actividades`, o usa palabras más precisas en `tipo`.", opciones: actividades.slice(0, 30).map(opcion) } };
    }
    const codigos = actividades.map((x) => x.codigo), enElPais = actividades.reduce((n, x) => n + x.unidades, 0);
    if (enElPais > MAX_EN_EL_PAIS) return { error: true, datos: {
      error: `De lo pedido hay ${enElPais.toLocaleString("es-MX")} establecimientos en el país, y esta herramienta busca por cercanía hasta ${MAX_EN_EL_PAIS.toLocaleString("es-MX")}: con más, la búsqueda tarda demasiado.`,
      que_hacer: "Pide menos actividades a la vez, o las menos abundantes, con `actividades`. Las ocho actividades más abundantes del país (abarrotes, salones de belleza, ropa, antojitos, tacos y tortas, papelerías, tortillerías, frutas y verduras) todavía no se pueden buscar por cercanía.",
      opciones: actividades.map(opcion),
    } };
    const fuente = await fuenteDenue(mundo);
    let encontrados = new Map<number, UnidadDenue>(), enElRadio = 0, radioUsado: number | null = null;
    const avisos: string[] = [];
    for (const r of radiosDe(radio, enElPais)) {
      const lecturas = await Promise.all(codigos.map((codigo) => {
        const q = new URLSearchParams({ latitud: String(lat), longitud: String(lon), radio: String(r), codigo_act: codigo, limit: String(limite) });
        if (nombre) q.set("q", nombre);
        return leerApi(mundo, `/api/v1/denue/unidades/cerca?${q}`, { propia: true });
      }));
      const fallaron = lecturas.filter((l) => l.estado !== 200 || !esObjeto(l.json)).length;
      if (fallaron === lecturas.length) {
        // Si un paso anterior sí respondió, se entrega lo que encontró y se dice hasta dónde llegó la búsqueda.
        if (radioUsado !== null) { avisos.push(`El directorio dejó de responder al buscar más lejos: la lista llega hasta ${radioUsado} metros.`); break; }
        return { error: true, datos: { error: `El directorio no respondió (la API contestó ${lecturas[0].estado}). Vuelve a intentar en un momento.` } };
      }
      encontrados = new Map(); enElRadio = 0; radioUsado = r;
      if (fallaron) avisos.push("Una de las búsquedas no respondió: la lista puede estar incompleta.");
      for (const l of lecturas) {
        if (l.estado !== 200 || !esObjeto(l.json)) continue;
        enElRadio += typeof l.json.total === "number" ? l.json.total : 0;
        for (const u of (Array.isArray(l.json.items) ? l.json.items : []) as UnidadDenue[]) encontrados.set(u.id, u);
      }
      if (enElRadio >= limite) break;
    }
    const lugares = [...encontrados.values()].sort((x, y) => x.distancia_m - y.distancia_m || x.id - y.id).slice(0, limite).map(lugarDe);
    return { datos: {
      fuente: sinVacios({ ...fuente, que_es: "Directorio de establecimientos: dice dónde está cada uno. No dice si está abierto ahora, sus horarios ni los servicios que da hoy." }),
      se_busco: sinVacios({ actividades: actividades.map((x) => ({ codigo: x.codigo, actividad: x.nombre })), nombre: nombre ?? null }),
      punto: { latitud: lat, longitud: lon }, radio_m: radioUsado, en_el_radio: enElRadio, devueltos: lugares.length,
      ...(lugares.length ? { lugares } : { aviso: radio < 5000 ? `No hay ninguno a ${radio} metros o menos de ese punto. Se puede buscar más lejos con \`radio_m\` (hasta 5000).` : "No hay ninguno a 5 kilómetros o menos de ese punto, que es lo más lejos que busca esta herramienta." }),
      ...(avisos.length ? { avisos: [...new Set(avisos)] } : {}),
    } };
  },
};

// ---- 4. bicicletas_cerca ------------------------------------------------------------------------------------------------

const RADIO_TIERRA_M = 6_371_000, rad = (x: number) => (x * Math.PI) / 180;
/** Distancia en metros entre dos puntos sobre la esfera (fórmula del haversine), la misma que usa la API. */
export function distanciaM(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const a = Math.sin(rad(lat2 - lat1) / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lon2 - lon1) / 2) ** 2;
  return 2 * RADIO_TIERRA_M * Math.asin(Math.sqrt(a));
}

type Estacion = { clave: string; nombre: string; lat: number; lon: number; capacidad: number; bicis: number; anclajes: number; renta: boolean; recibe: boolean; instalada: boolean; reportado_en: string | null; alcaldia_nombre?: string | null };

const BICICLETAS: Herramienta = {
  name: "bicicletas_cerca",
  title: "Bicicletas de ECOBICI cerca de un punto, ahora",
  description: "Las cicloestaciones de ECOBICI (el sistema de bicicletas públicas de la Ciudad de México) más cercanas a un punto, con las bicicletas y los anclajes libres que tiene cada una en este momento. El observatorio lee la fuente pública de ECOBICI cada 20 segundos: la respuesta dice de hace cuántos segundos es el dato. Hay que dar el punto en coordenadas: si la persona no dijo dónde está, pregúntale. ECOBICI solo existe en parte de la Ciudad de México.",
  inputSchema: {
    type: "object", additionalProperties: false, required: ["latitud", "longitud"],
    properties: {
      latitud: { type: "number", minimum: 14, maximum: 33, description: "Latitud del punto, en grados decimales." },
      longitud: { type: "number", minimum: -119, maximum: -86, description: "Longitud del punto, en grados decimales." },
      necesito: { type: "string", enum: ["bicicleta", "anclaje", "cualquiera"], default: "cualquiera", description: "«bicicleta»: solo estaciones que ahora prestan y tienen al menos una. «anclaje»: solo las que ahora reciben y tienen un lugar libre. «cualquiera»: las más cercanas, tengan lo que tengan." },
      limite: { type: "integer", minimum: 1, maximum: 15, default: 5, description: "Cuántas estaciones devolver, de 1 a 15." },
    },
  },
  annotations: { title: "Bicicletas de ECOBICI cerca de un punto, ahora", readOnlyHint: true, openWorldHint: false },
  cupo: 60,
  async ejecutar(a, mundo) {
    const lat = a.latitud as number, lon = a.longitud as number, necesito = a.necesito as string, limite = a.limite as number;
    const l = await leerApi(mundo, "/api/v1/ecobici/ahora", { propia: true });
    if (l.estado !== 200 || !esObjeto(l.json) || !Array.isArray(l.json.estaciones)) return { error: true, datos: { error: `La lectura de ECOBICI no está disponible ahora (la API contestó ${l.estado}).` } };
    const j = l.json, procedencia = esObjeto(j.procedencia) ? j.procedencia : {}, servicio = esObjeto(j.servicio) ? j.servicio : {};
    const sirve = (e: Estacion) => e.instalada && (necesito === "bicicleta" ? e.renta && e.bicis > 0 : necesito === "anclaje" ? e.recibe && e.anclajes > 0 : true);
    const todas = (j.estaciones as Estacion[]).filter((e) => typeof e.lat === "number" && typeof e.lon === "number").map((e) => ({ e, d: distanciaM(lat, lon, e.lat, e.lon) })).sort((x, y) => x.d - y.d || (x.e.clave < y.e.clave ? -1 : 1));
    const cercanas = todas.filter((x) => sirve(x.e)).slice(0, limite);
    const masCercana = todas[0]?.d ?? null;
    return { datos: {
      fuente: sinVacios({ quien: texto(procedencia.fuente), url: texto(procedencia.fuente_url), atribucion: texto(procedencia.atribucion) }),
      lectura: j.lectura ?? null,
      servicio: sinVacios({ prestando_ahora: servicio.abierto ?? null, horario: texto(servicio.horario) }),
      ...(esObjeto(j.dpm) ? { protocolo_dpm: j.dpm } : {}),
      punto: { latitud: lat, longitud: lon }, devueltas: cercanas.length,
      estaciones: cercanas.map(({ e, d }) => sinVacios({
        nombre: e.nombre, clave: e.clave, alcaldia: e.alcaldia_nombre ?? null, distancia_m: Math.round(d),
        bicicletas: e.bicis, anclajes_libres: e.anclajes, presta_ahora: e.renta, recibe_ahora: e.recibe, latitud: e.lat, longitud: e.lon, reportado_en: e.reportado_en,
      })),
      ...(masCercana !== null && masCercana > 2000 ? { aviso: `La cicloestación más cercana a ese punto está a ${(masCercana / 1000).toFixed(1)} km: ECOBICI solo existe en parte de la Ciudad de México.` } : {}),
      ...(!cercanas.length && necesito !== "cualquiera" ? { aviso_sin: necesito === "bicicleta" ? "Ahora ninguna cicloestación presta una bicicleta. Puede ser que el servicio esté cerrado: mira `servicio`." : "Ahora ninguna cicloestación tiene un anclaje libre que reciba." } : {}),
    } };
  },
};

/** Las herramientas, en un orden fijo: la lista no cambia entre pedidos. */
export const HERRAMIENTAS: readonly Herramienta[] = [BUSCAR, CONSULTAR, LUGARES, BICICLETAS];

/** Como se le describe una herramienta a un asistente (sin lo que es solo del servidor). */
export const publica = (h: Herramienta) => ({ name: h.name, title: h.title, description: h.description, inputSchema: h.inputSchema, annotations: h.annotations });

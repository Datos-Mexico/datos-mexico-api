// El conector para asistentes: la puerta HTTP (`POST /mcp`).
//
// Un mensaje JSON-RPC por pedido, una respuesta JSON por mensaje. No hay sesiones ni flujos abiertos: cada pedido se
// atiende solo. Las reglas vienen de la especificación del transporte (modelcontextprotocol.io/specification/2026-07-28/
// basic/transports/streamable-http) y de su página de versiones; cada una está anotada donde se cumple.
import { SIN_NOMBRE, anotarLlamada, clienteDe } from "../uso/conector";
import { ErrorDeUso, HERRAMIENTAS, argumentosDe, publica, type Mundo, type Salida } from "./herramientas";
import {
  E, META_CAPACIDADES, META_CLIENTE, META_VERSION, VERSIONES, VERSIONES_CON_SALUDO, VERSION_ACTUAL,
  completo, descubrir, esObjeto, fallo, guardable, origenValido, resultado, saludo, type Id, type Objeto,
} from "./protocolo";

export const DOCUMENTO = "https://github.com/Datos-Mexico/datos-mexico-api/blob/main/docs/CONECTOR.md";
const TOPE_PEDIDO = 100_000;       // bytes de un mensaje
const CUPO_PUERTA = 600;           // mensajes por minuto de una misma dirección
/** Demasiados pedidos: no es un error del protocolo, así que su código va fuera del rango que JSON-RPC y MCP se reservan. */
export const E_CUPO = 429;

export type Puerta = {
  db: D1Database;
  /** `true` si la dirección aún tiene cupo este minuto para esa clave. */
  limitar: (clave: string, cupo: number) => Promise<boolean>;
  leer: Mundo["leer"];
  /** Deja una tarea para después de responder. */
  despues: (tarea: Promise<unknown>) => void;
  ahora: Date;
};

const responder = (estado: number, cuerpo: unknown, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(cuerpo), { status: estado, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...extra } });

async function cuerpoDe(pedido: Request): Promise<string | null> {
  const declarado = Number(pedido.headers.get("content-length") ?? "0");
  if (declarado > TOPE_PEDIDO) return null;
  const texto = await pedido.text();
  return texto.length > TOPE_PEDIDO ? null : texto;
}

/** El valor de una cabecera que puede venir en Base64 (`=?base64?…?=`), como manda la especificación para lo que no es ASCII. */
export function valorDeCabecera(v: string): string {
  const m = /^=\?base64\?(.*)\?=$/s.exec(v);
  if (!m) return v;
  try { return new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(Uint8Array.from(atob(m[1]), (c) => c.charCodeAt(0))); } catch { return v; }
}

// Las revisiones anteriores permiten que el servidor entregue en el saludo un identificador (`Mcp-Session-Id`) que el cliente
// repite en sus pedidos siguientes. Aquí no nombra ninguna sesión guardada, porque no las hay: lleva el nombre con que el
// cliente se presentó, que en esas revisiones solo viene en el saludo, para que la cuenta de llamadas pueda decirlo después.
// Es lo que el cliente dijo de sí mismo y vuelve tal cual: no da acceso a nada.
export const identificadorDe = (nombre: unknown): string | null => {
  const limpio = clienteDe(nombre, null);
  return limpio === SIN_NOMBRE ? null : `${crypto.randomUUID()}.${limpio.replace(/ /g, "~")}`;
};
export const nombreDeIdentificador = (v: string | null): string | undefined => (v && v.includes(".") ? v.slice(v.indexOf(".") + 1).replace(/~/g, " ") : undefined);

export async function atender(pedido: Request, p: Puerta): Promise<Response> {
  // La revisión vigente no tiene flujo por GET ni sesiones que cerrar con DELETE: 405 a todo lo que no sea POST.
  if (pedido.method !== "POST") return responder(405, { detail: `Este es el conector del Observatorio Datos México para asistentes de inteligencia artificial (Model Context Protocol). Se usa con POST desde un asistente; cómo conectarlo: ${DOCUMENTO}` }, { allow: "POST, OPTIONS" });
  // «Servers MUST validate the Origin header […] If the Origin header is present and invalid, servers MUST respond with HTTP 403».
  const origen = pedido.headers.get("origin");
  if (origen !== null && !origenValido(origen)) return responder(403, fallo(undefined, E.PEDIDO_INVALIDO, "Origen no admitido."));
  const direccion = pedido.headers.get("cf-connecting-ip") ?? "desconocida";
  if (!(await p.limitar(`${direccion}:/mcp`, CUPO_PUERTA))) return responder(429, fallo(undefined, E_CUPO, "Demasiados pedidos en este minuto. Espera unos segundos."), { "retry-after": "60" });

  const crudo = await cuerpoDe(pedido);
  if (crudo === null) return responder(413, fallo(undefined, E.PEDIDO_INVALIDO, "El mensaje pasa de 100 KB."));
  let m: unknown;
  try { m = JSON.parse(crudo); } catch { return responder(400, fallo(undefined, E.NO_ES_JSON, "El cuerpo no es JSON.")); }
  // «The body of the HTTP POST MUST be a single JSON-RPC request or notification».
  if (Array.isArray(m)) return responder(400, fallo(undefined, E.PEDIDO_INVALIDO, "Un solo mensaje por pedido: los lotes no se admiten."));
  if (!esObjeto(m) || m.jsonrpc !== "2.0" || typeof m.method !== "string") return responder(400, fallo(undefined, E.PEDIDO_INVALIDO, "No es un pedido JSON-RPC 2.0."));
  // Una notificación (sin `id`) se acepta con 202 y sin cuerpo. Las revisiones anteriores mandan `notifications/initialized`.
  if (!("id" in m)) return new Response(null, { status: 202 });
  // «Requests MUST include a string or integer ID. Unlike base JSON-RPC, the ID MUST NOT be null».
  if (typeof m.id !== "string" && !(typeof m.id === "number" && Number.isInteger(m.id))) return responder(400, fallo(undefined, E.PEDIDO_INVALIDO, "El `id` debe ser un texto o un entero."));
  const id: Id = m.id, metodo = m.method;
  if (m.params !== undefined && !esObjeto(m.params)) return responder(400, fallo(id, E.PARAMETROS_INVALIDOS, "`params` debe ser un objeto."));
  const params: Objeto = m.params ?? {}, meta = esObjeto(params._meta) ? params._meta : {};
  const cabecera = pedido.headers.get("mcp-protocol-version");

  // Quien habla una revisión anterior abre con `initialize`. No se le guarda sesión: no hace falta.
  if (metodo === "initialize") {
    const identificador = identificadorDe(esObjeto(params.clientInfo) ? params.clientInfo.name : undefined);
    return responder(200, resultado(id, saludo(params.protocolVersion)), identificador ? { "mcp-session-id": identificador } : {});
  }

  const conSaludo = (VERSIONES_CON_SALUDO as readonly string[]);
  // El pedido es de la revisión vigente si trae su versión en `_meta`, o si su cabecera nombra una versión que no es de las de saludo.
  const vigente = META_VERSION in meta || (cabecera !== null && !conSaludo.includes(cabecera));
  if (!vigente) {
    // Revisiones anteriores: el pedido llega después de un `initialize`, con la versión acordada en la cabecera (las de antes de
    // 2025-06-18 no la mandan). Los errores del protocolo van en una respuesta 200, como en esas revisiones.
    return atenderMetodo(pedido, p, { id, metodo, params, meta, vigente: false, direccion });
  }

  // ---- revisión vigente: cada pedido se valida solo ----
  const version = meta[META_VERSION];
  const noAdmitida = (pedida: unknown) => responder(400, fallo(id, E.VERSION_NO_ADMITIDA, "Unsupported protocol version", { supported: [...VERSIONES], requested: pedida }));
  if (typeof version !== "string") {
    // Sin versión en el cuerpo: si la cabecera pide una que no se habla, se dice cuáles sí; si no, al pedido le falta un campo obligatorio.
    if (cabecera !== null && cabecera !== VERSION_ACTUAL) return noAdmitida(cabecera);
    return responder(400, fallo(id, E.PARAMETROS_INVALIDOS, `Falta \`params._meta["${META_VERSION}"]\`: cada pedido lleva su versión del protocolo.`));
  }
  // «Every POST request […] MUST include an MCP-Protocol-Version header. The header value MUST match […] `_meta`».
  if (cabecera === null) return responder(400, fallo(id, E.CABECERA_DISTINTA, "Header mismatch: falta la cabecera MCP-Protocol-Version."));
  if (cabecera !== version) return responder(400, fallo(id, E.CABECERA_DISTINTA, `Header mismatch: la cabecera MCP-Protocol-Version dice '${cabecera}' y el cuerpo dice '${version}'.`));
  if (version !== VERSION_ACTUAL) return noAdmitida(version);
  // «A request missing any required field is malformed; the server MUST reject it with -32602 […] 400 Bad Request».
  if (!esObjeto(meta[META_CAPACIDADES])) return responder(400, fallo(id, E.PARAMETROS_INVALIDOS, `Falta \`params._meta["${META_CAPACIDADES}"]\`: cada pedido lleva las capacidades de quien pide (puede ser {}).`));
  // «Servers […] MUST reject requests where the values specified in the headers do not match the corresponding values in the request body».
  const cabeceraMetodo = pedido.headers.get("mcp-method");
  if (cabeceraMetodo === null) return responder(400, fallo(id, E.CABECERA_DISTINTA, "Header mismatch: falta la cabecera Mcp-Method."));
  if (cabeceraMetodo !== metodo) return responder(400, fallo(id, E.CABECERA_DISTINTA, `Header mismatch: la cabecera Mcp-Method dice '${cabeceraMetodo}' y el cuerpo dice '${metodo}'.`));
  return atenderMetodo(pedido, p, { id, metodo, params, meta, vigente: true, direccion });
}

type Mensaje = { id: Id; metodo: string; params: Objeto; meta: Objeto; vigente: boolean; direccion: string };

async function atenderMetodo(pedido: Request, p: Puerta, m: Mensaje): Promise<Response> {
  const { id, metodo, params, vigente } = m;
  /** Un error del protocolo. En la revisión vigente el pedido mal formado es 400; en las anteriores va en una respuesta 200. */
  const error = (codigo: number, mensaje: string, estado = 200) => responder(vigente ? estado : 200, fallo(id, codigo, mensaje));

  if (metodo === "server/discover" && vigente) return responder(200, resultado(id, descubrir()));
  if (metodo === "ping" && !vigente) return responder(200, resultado(id, {}));   // quitado en la revisión vigente
  if (metodo === "tools/list") {
    const tools = HERRAMIENTAS.map(publica);
    return responder(200, resultado(id, vigente ? guardable({ tools }) : { tools }));
  }
  if (metodo === "tools/call") {
    const nombre = params.name;
    if (typeof nombre !== "string" || !nombre) return error(E.PARAMETROS_INVALIDOS, "Falta `params.name`: el nombre de la herramienta.", 400);
    if (vigente) {
      // `Mcp-Name` es obligatoria en `tools/call` y debe decir lo mismo que el cuerpo.
      const cabeceraNombre = pedido.headers.get("mcp-name");
      if (cabeceraNombre === null) return responder(400, fallo(id, E.CABECERA_DISTINTA, "Header mismatch: falta la cabecera Mcp-Name."));
      if (valorDeCabecera(cabeceraNombre) !== nombre) return responder(400, fallo(id, E.CABECERA_DISTINTA, `Header mismatch: la cabecera Mcp-Name dice '${valorDeCabecera(cabeceraNombre).slice(0, 80)}' y el cuerpo dice '${nombre.slice(0, 80)}'.`));
    }
    if (params.arguments !== undefined && !esObjeto(params.arguments)) return error(E.PARAMETROS_INVALIDOS, "`params.arguments` debe ser un objeto.", 400);
    const herramienta = HERRAMIENTAS.find((h) => h.name === nombre);
    if (!herramienta) return error(E.PARAMETROS_INVALIDOS, `Unknown tool: ${nombre.slice(0, 80)}`);

    let salida: Salida;
    if (!(await p.limitar(`${m.direccion}:/mcp:${herramienta.name}`, herramienta.cupo))) {
      salida = { error: true, datos: { error: `Esta herramienta ya atendió sus ${herramienta.cupo} llamadas de este minuto para esta dirección. Espera unos segundos y vuelve a intentar.` } };
    } else {
      try {
        salida = await herramienta.ejecutar(argumentosDe(herramienta, (params.arguments as Objeto | undefined) ?? {}), { leer: p.leer, ahora: p.ahora });
      } catch (e) {
        // Un argumento que no sirve se le dice a quien llama, para que corrija (error de la herramienta). Lo demás es del servidor.
        if (!(e instanceof ErrorDeUso)) { console.error("conector", herramienta.name, e); return error(E.ERROR_INTERNO, "Error interno del conector."); }
        salida = { error: true, datos: { error: e.message } };
      }
    }
    // La cuenta: una fila por llamada, con la respuesta ya entregada. De los argumentos no se guarda nada.
    const declarado = vigente ? (esObjeto(m.meta[META_CLIENTE]) ? m.meta[META_CLIENTE].name : undefined) : nombreDeIdentificador(pedido.headers.get("mcp-session-id"));
    const cliente = clienteDe(declarado, pedido.headers.get("user-agent"));
    p.despues(anotarLlamada(p.db, { ocurrio: p.ahora, herramienta: herramienta.name, cliente, con_datos: !salida.error }).catch((e) => console.error("uso conector", e)));
    const contenido = { content: [{ type: "text" as const, text: JSON.stringify(salida.datos) }], isError: salida.error === true };
    return responder(200, resultado(id, vigente ? completo(contenido) : contenido));
  }
  // «If the server does not implement the requested RPC method, it MUST respond with 404 Not Found and […] -32601».
  return error(E.METODO_DESCONOCIDO, `Method not found: ${metodo.slice(0, 80)}`, 404);
}

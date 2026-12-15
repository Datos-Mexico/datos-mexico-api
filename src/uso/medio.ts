// La puerta de la API: después de responder, anota lo que haya que contar. Nunca cambia una respuesta ni la hace esperar:
// la anotación se hace con la respuesta ya entregada, y si falla, falla sola.
import type { MiddlewareHandler } from "hono";
import type { Env } from "../index";
import { agenteDe, anotarLectura, rutaLimpia } from "./asistentes";
import { anotarPersona, contadoDe, vieneDelObservatorio } from "./personas";

export const SITIO_API = "api.datosmexico.org";

export type Visita = {
  metodo: string; estado: number; url: string;
  /** `request.cf.verifiedBotCategory`: lo que Cloudflare dice del visitante si es un robot verificado. */
  categoria: unknown;
  navegador: string | null; direccion: string | null; origen: string | null; referente: string | null;
};

/** Qué hay que anotar de una visita ya atendida, si algo. Devuelve la tarea o `null`. */
export function usoDe(db: D1Database, v: Visita, ahora: Date): Promise<void> | null {
  if (v.metodo !== "GET") return null;
  const ruta = rutaLimpia(v.url);
  if (!ruta.startsWith("/api/v1/") && !ruta.startsWith("/dpm/v1/")) return null;
  // Una respuesta correcta es un 200. Una conexión en vivo aceptada es un 101: la página se queda conectada y recibe en ese
  // momento lo último que hay.
  const contado = contadoDe(ruta), conexion = v.estado === 101 && contado?.enVivo === true;
  if (v.estado !== 200 && !conexion) return null;
  // Un asistente que lee a nombre de una persona. Una conexión en vivo no es una lectura.
  const agente = agenteDe(v.categoria, v.navegador);
  if (agente) return conexion ? null : anotarLectura(db, { ocurrio: ahora, sitio: SITIO_API, agente, ruta });
  // Una persona que recibe un dato que puede estar en clase desde una página del observatorio. Cualquier robot verificado
  // queda fuera. Lo que entrega una ruta en vivo sin conexión (un 200) no existe: sin conexión responde 426.
  if (v.categoria) return null;
  if (!contado || contado.enVivo !== conexion || !v.direccion || !v.navegador || !vieneDelObservatorio(v.origen, v.referente)) return null;
  return anotarPersona(db, ahora, v.direccion, v.navegador, contado.marca);
}

export const contarUso: MiddlewareHandler<{ Bindings: Env }> = async (c, next) => {
  await next();
  try {
    const cf = (c.req.raw as Request & { cf?: { verifiedBotCategory?: unknown } }).cf;
    const tarea = usoDe(c.env.DB_PLATAFORMA, {
      metodo: c.req.method, estado: c.res.status, url: c.req.url, categoria: cf?.verifiedBotCategory,
      navegador: c.req.header("user-agent") ?? null, direccion: c.req.header("cf-connecting-ip") ?? null,
      origen: c.req.header("origin") ?? null, referente: c.req.header("referer") ?? null,
    }, new Date());
    if (tarea) c.executionCtx.waitUntil(tarea.catch((e) => console.error("uso", e)));
  } catch (e) {
    console.error("uso", e);   // contar no puede romper una respuesta
  }
};

// Límite de peticiones por minuto, por dirección IP y por ruta, con los mismos cupos que el
// legacy (slowapi, por endpoint) y el mismo cuerpo de respuesta 429.
import type { MiddlewareHandler } from "hono";
import type { Env } from "../index";
import { respuestaError } from "./errores";

// Cupo por ruta exacta; las rutas con parámetro de ruta se resuelven por prefijo. Todo lo demás bajo /api/v1: 60/min.
const CUPOS: Record<string, number> = {
  "/api/v1/consar/recursos/totales": 30, "/api/v1/consar/recursos/por-afore": 30, "/api/v1/consar/recursos/por-componente": 30,
  "/api/v1/consar/recursos/imss-vs-issste": 30, "/api/v1/consar/recursos/composicion": 30, "/api/v1/consar/recursos/serie": 30,
  "/api/v1/consar/comisiones/serie": 30, "/api/v1/consar/comisiones/snapshot": 30, "/api/v1/consar/flujos/serie": 30, "/api/v1/consar/flujos/snapshot": 30,
  "/api/v1/consar/traspasos/serie": 30, "/api/v1/consar/traspasos/snapshot": 30, "/api/v1/consar/activo-neto/snapshot": 30,
  "/api/v1/consar/rendimientos/snapshot": 30, "/api/v1/consar/medidas/snapshot": 30, "/api/v1/consar/cuentas/snapshot": 30,
  "/api/v1/consar/precios/snapshot": 30, "/api/v1/consar/precios/comparativo": 30, "/api/v1/consar/precios-gestion/snapshot": 30,
  "/api/v1/consar/precios-gestion/comparativo": 30,
  "/api/v1/enigh/validaciones": 30, "/api/v1/enigh/hogares/by-decil": 30, "/api/v1/enigh/hogares/by-entidad": 30, "/api/v1/enigh/poblacion/demographics": 30,
  "/api/v1/enigh/gastos/by-rubro": 30, "/api/v1/enigh/actividad/agro": 30, "/api/v1/enigh/actividad/noagro": 30, "/api/v1/enigh/actividad/jcf": 30,
  "/api/v1/comparativo/ingreso/cdmx-vs-nacional": 30, "/api/v1/comparativo/actividad-cdmx-vs-nacional": 30, "/api/v1/comparativo/bancarizacion": 30,
  "/api/v1/comparativo/decil-servidores-cdmx": 20, "/api/v1/comparativo/aportes-vs-jubilaciones-actuales": 20, "/api/v1/comparativo/gastos/cdmx-vs-nacional": 20, "/api/v1/comparativo/top-vs-bottom": 20,
  "/api/v1/servidores/": 30, "/api/v1/servidores/stats": 15,
  "/api/v1/sectores/": 30, "/api/v1/sectores/compare": 15,
  "/api/v1/dashboard/stats": 10,
  "/api/v1/analytics/puestos/ranking": 20, "/api/v1/analytics/sectores/ranking": 20, "/api/v1/analytics/brecha-edad": 20,
  "/api/v1/personas/": 30, "/api/v1/nombramientos/": 30,
  "/api/v1/export/csv": 5,
  "/api/v1/avisos/correo": 5, "/api/v1/avisos/correo/confirmar": 20, "/api/v1/avisos/correo/baja": 20,
  "/api/v1/admin/refresh-materialized-views": 5, "/api/v1/admin/espejo": 600, "/api/v1/demo/estudiantes": 60, "/api/v1/demo/resumen": 60, "/api/v1/admin/demo/estudiantes": 20, "/api/v1/admin/demo/reset": 20,
  "/api/v1/enoe/indicadores/nacional/serie": 30, "/api/v1/enoe/indicadores/nacional/snapshot": 30, "/api/v1/enoe/indicadores/entidad/serie": 30, "/api/v1/enoe/indicadores/entidad/snapshot": 30, "/api/v1/enoe/indicadores/entidad/ranking": 30,
  "/api/v1/enoe/ocupados/por-sector/snapshot": 30, "/api/v1/enoe/ocupados/por-sector/serie": 30, "/api/v1/enoe/ocupados/por-posicion/snapshot": 30, "/api/v1/enoe/ocupados/por-posicion/serie": 30,
};
function cupo(ruta: string): number {
  if (ruta in CUPOS) return CUPOS[ruta];
  if (/^\/api\/v1\/sectores\/[^/]+\/stats$/.test(ruta)) return 30;
  if (/^\/api\/v1\/demo\/estudiantes\/[^/]+\/toggle-bono$/.test(ruta)) return 30;
  if (/^\/api\/v1\/demo\/estudiantes\/[^/]+$/.test(ruta)) return 120;
  if (/^\/api\/v1\/admin\/demo\/estudiantes\/[^/]+$/.test(ruta)) return 20;
  if (/^\/api\/v1\/enoe\/microdatos\/[^/]+\/list$/.test(ruta)) return 10;
  if (/^\/api\/v1\/enoe\/microdatos\/[^/]+\/count$/.test(ruta)) return 30;
  if (/^\/api\/v1\/inegi\/indicadores\/[^/]+\/observaciones$/.test(ruta)) return 30;
  if (/^\/api\/v1\/bie\/series\/[^/]+\/observaciones$/.test(ruta)) return 30;
  if (ruta === "/api/v1/denue/unidades" || ruta === "/api/v1/denue/unidades/cerca") return 30;
  if (/^\/api\/v1\/censo2020\/indicadores\/[^/]+$/.test(ruta) || ruta === "/api/v1/censo2020/localidades") return 30;
  if (["/api/v1/anuies/agregado", "/api/v1/anuies/serie", "/api/v1/anuies/programas", "/api/v1/anuies/procedencia", "/api/v1/anuies/edades", "/api/v1/anuies/valores"].includes(ruta) || ruta.startsWith("/api/v1/unam/anuario/")) return 30;
  if (/^\/api\/v1\/cubos\/[^/]+\/(datos|miembros)$/.test(ruta)) return 30;
  return 60;
}

/** El limitador de `n` pedidos por minuto (los cupos que existen: 5, 10, 15, 20, 30, 60, 120 y 600; cualquier otro es 60). */
export const limitadorDe = (env: Env, n: number): RateLimit | undefined =>
  n === 5 ? env.RL_5 : n === 10 ? env.RL_10 : n === 15 ? env.RL_15 : n === 20 ? env.RL_20 : n === 30 ? env.RL_30 : n === 120 ? env.RL_120 : n === 600 ? env.RL_600 : env.RL_60;

// Los pedidos que el propio Worker se hace a sí mismo: así lee la API el conector para asistentes (src/mcp). Los que una
// herramienta decide por su cuenta ya se cobraron en la puerta del conector, por herramienta y por dirección, y aquí no se
// cobran otra vez. La marca es el objeto del pedido, no una cabecera: desde fuera no se puede poner.
const propios = new WeakSet<Request>();
export const marcarPropio = (pedido: Request): Request => { propios.add(pedido); return pedido; };

export const limitarPeticiones: MiddlewareHandler<{ Bindings: Env }> = async (c, next) => {
  if (propios.has(c.req.raw)) return next();
  const ruta = new URL(c.req.url).pathname;
  const ip = c.req.header("cf-connecting-ip") ?? "desconocida";
  const limitador = limitadorDe(c.env, cupo(ruta));
  if (limitador) {
    const { success } = await limitador.limit({ key: `${ip}:${ruta}` });
    if (!success) return respuestaError(429, "Rate limit exceeded. Try again later.");
  }
  await next();
};

// La red de cada sistema adherido al Protocolo DPM: /dpm/red/<sistema>. Es una página para personas, no parte del contrato
// del pulso (PULSO.md): por eso vive fuera de /dpm/v1 y no pasa por sus límites ni por su conteo de uso. A ella lleva la
// insignia de cada sitio. La página (publico/dpm/red/) es una sola para todos los sistemas: lee del pulso la ficha del
// sistema, la serie y las tomas, y dibuja cómo nacen sus datos y cómo llegan al pulso.
import type { AppContext } from "../index";
import { fila } from "../lib/db";

const PROTOCOLO = "https://datosmexico.org/dpm";
const ES_SISTEMA = /^[a-z0-9][a-z0-9-]{0,39}$/;
const ES_ARCHIVO = /^(red\.js|tipografias\/[a-z0-9-]+\.woff2)$/;

export type QueSirve = { tipo: "protocolo" } | { tipo: "sin-barra"; a: string } | { tipo: "pagina"; sistema: string } | { tipo: "archivo"; ruta: string } | { tipo: "nada" };

/** Qué se sirve en una ruta bajo /dpm/red: el protocolo (sin sistema), la página de un sistema, un archivo de la página o nada. */
export function queSirve(ruta: string): QueSirve {
  if (ruta !== "/dpm/red" && !ruta.startsWith("/dpm/red/")) return { tipo: "nada" };
  const resto = ruta.slice("/dpm/red".length).replace(/^\//, "");
  if (resto === "") return { tipo: "protocolo" };
  // Con barra al final la página buscaría sus archivos un nivel más abajo: se manda a la dirección sin barra.
  if (resto.endsWith("/") && ES_SISTEMA.test(resto.slice(0, -1))) return { tipo: "sin-barra", a: `/dpm/red/${resto.slice(0, -1)}` };
  if (ES_SISTEMA.test(resto)) return { tipo: "pagina", sistema: resto };
  if (ES_ARCHIVO.test(resto)) return { tipo: "archivo", ruta: `/dpm/red/${resto}` };
  return { tipo: "nada" };
}

const noExiste = (que: string) => new Response(`<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Protocolo DPM</title><body style="font-family:system-ui,sans-serif;max-width:34rem;margin:18vh auto;padding:0 1.5rem;line-height:1.5;color:#1f2937"><p>${que}</p><p><a href="${PROTOCOLO}" style="color:#0a5c30">Ir al Protocolo DPM</a></p></body></html>`, { status: 404, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });

export async function servirRed(c: AppContext): Promise<Response> {
  const url = new URL(c.req.url), que = queSirve(url.pathname);
  if (que.tipo === "protocolo") return c.redirect(PROTOCOLO, 302);
  if (que.tipo === "sin-barra") return c.redirect(que.a, 301);
  if (que.tipo === "nada" || !c.env.ARCHIVOS) return noExiste("Esa dirección no existe.");
  let ruta = "/dpm/red/index.html";
  if (que.tipo === "archivo") ruta = que.ruta;
  else if (!(await fila(c.env.DB_DPM, "SELECT 1 AS hay FROM sistemas WHERE sistema = ?", [que.sistema]))) return noExiste("El pulso no conoce ese sistema.");
  const r = await c.env.ARCHIVOS.fetch(new Request(new URL(ruta, url.origin)));
  if (r.status !== 200) return noExiste("Esa dirección no existe.");
  // Página y programa: cinco minutos, para que una corrección se vea pronto. Tipografías: una semana (no cambian de nombre ni de contenido).
  const cabeceras = new Headers({ "content-type": r.headers.get("content-type") ?? "application/octet-stream", "cache-control": ruta.endsWith(".woff2") ? "public, max-age=604800" : "public, max-age=300" });
  const etag = r.headers.get("etag"); if (etag) cabeceras.set("etag", etag);
  return new Response(r.body, { status: 200, headers: cabeceras });
}

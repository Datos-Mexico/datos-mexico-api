// La última respuesta buena de cada dirección, guardada en el borde de Cloudflare.
//
// Por qué. Las lecturas públicas ya declaran cuánto pueden guardarse (`Cache-Control: public, max-age=N`), pero un Worker no
// guarda solo: cada pedido corría sus consultas. Medido el 16 de diciembre de 2026: unos segundos después del trabajo de
// cada minuto la base de la plataforma tropieza un instante, y en ese instante TODA lectura respondía 500 (clima, sismos,
// focos, barcos y bicis a la vez, en 0.2 s). Y un salón entero que pide lo mismo eran N consultas iguales.
//
// Qué hace, solo con un GET que respondió 200 y declara `public, max-age`:
//   · mientras la copia tiene menos de su max-age se entrega sin consultar (cabecera `x-guardado: fresco; edad=S`);
//   · pasada esa edad se consulta de nuevo y la copia se renueva;
//   · si la consulta falla (un 5xx) y hay copia reciente, se entrega la copia y se dice: `x-guardado: respaldo; edad=S`
//     y `Warning: 110`. Sin copia, el error sale tal cual.
// El dato no cambia de sentido: cada respuesta lleva dentro la hora de su lectura, y nunca se entrega como fresco algo más
// viejo de lo que la ruta ya declaraba.
//
// Qué no toca: lo que no declara caché pública (no-store, administración), los pedidos con autorización, las conexiones en
// vivo (101) y las comprobaciones y tomas del pulso, que tienen que decir siempre lo de este instante.
//
// Va después de contar el uso (una copia entregada sigue siendo una persona atendida) y antes del límite de pedidos: una
// copia no cuesta consulta, así que no gasta cupo.
import type { MiddlewareHandler } from "hono";

type Guarda = { match(clave: Request): Promise<Response | undefined>; put(clave: Request, respuesta: Response): Promise<void> };
export type Opciones = { guarda?: () => Guarda | Promise<Guarda>; ahora?: () => number };

const RAIZ = "https://ultimo-bueno.datosmexico.org/v1";   // llave propia: no se cruza con nada más que guarde el borde
const SIEMPRE_AL_INSTANTE = /\/comprobacion(\/|$)|\/toma(\/|$)|^\/dpm\/v1\/(reportes|admin)(\/|$)/;

/** Los segundos que una respuesta declara como guardables para cualquiera, o cero. */
export function vigenciaDe(cacheControl: string | null): number {
  if (!cacheControl || !/(^|,)\s*public(\s*,|$)/.test(cacheControl)) return 0;
  const m = /(^|,)\s*max-age=(\d+)/.exec(cacheControl);
  return m ? Number(m[2]) : 0;
}
/** Cuánto sirve una copia como respaldo si la consulta falla: treinta veces su vigencia, entre uno y quince minutos. */
export const respaldoS = (vigencia: number): number => Math.max(60, Math.min(900, vigencia * 30));

function entregar(copia: Response, modo: "fresco" | "respaldo", edad: number): Response {
  const cab = new Headers(copia.headers);
  // Una copia fresca conserva la caché que la ruta declara; un respaldo no debe guardarse más allá de quien lo recibe.
  cab.set("cache-control", modo === "fresco" ? cab.get("x-cache-control") || "public, max-age=0" : "no-store");
  for (const k of ["x-guardado-en", "x-vigencia-s", "x-cache-control"]) cab.delete(k);
  cab.set("x-guardado", `${modo}; edad=${edad}`);
  cab.set("age", String(edad));
  if (modo === "respaldo") cab.set("warning", '110 - "copia guardada: la consulta fallo"');
  return new Response(copia.body, { status: 200, headers: cab });
}

export function ultimoBueno(opciones: Opciones = {}): MiddlewareHandler {
  const guardaDe = opciones.guarda ?? (() => (caches as unknown as { default: Guarda }).default);
  const ahora = opciones.ahora ?? (() => Date.now());
  return async (c, next) => {
    const pedido = c.req.raw, url = new URL(pedido.url);
    if (pedido.method !== "GET" || pedido.headers.get("upgrade") || pedido.headers.get("authorization") || SIEMPRE_AL_INSTANTE.test(url.pathname)) return next();
    let guarda: Guarda, copia: Response | undefined;
    try { guarda = await guardaDe(); copia = await guarda.match(new Request(`${RAIZ}${url.pathname}${url.search}`)); } catch { return next(); }   // sin borde (pruebas, workers.dev): todo sigue como antes
    const clave = new Request(`${RAIZ}${url.pathname}${url.search}`);
    const vigencia = copia ? Number(copia.headers.get("x-vigencia-s")) || 0 : 0;
    const edad = copia ? Math.max(0, Math.round((ahora() - Number(copia.headers.get("x-guardado-en"))) / 1000)) : Infinity;
    // Quien pide «sin caché» recibe lo de este instante; si falla, igual le toca el respaldo.
    const alInstante = /no-cache|no-store/.test(pedido.headers.get("cache-control") ?? "");
    if (copia && edad <= vigencia && !alInstante) return entregar(copia, "fresco", edad);

    await next();
    const r = c.res;
    if (r.status >= 500) {
      if (copia && edad <= respaldoS(vigencia)) { c.res = undefined; c.res = entregar(copia, "respaldo", edad); }
      return;
    }
    const v = r.status === 200 ? vigenciaDe(r.headers.get("cache-control")) : 0;
    if (v <= 0) return;
    const cab = new Headers(r.headers);
    cab.set("x-guardado-en", String(ahora())); cab.set("x-vigencia-s", String(v)); cab.set("x-cache-control", cab.get("cache-control") ?? "");
    cab.set("cache-control", `public, max-age=${respaldoS(v)}`);   // lo que la copia dura en el borde: su tiempo como respaldo
    cab.delete("set-cookie");
    c.executionCtx.waitUntil(guarda.put(clave, new Response(r.clone().body, { status: 200, headers: cab })).catch((e) => console.error("ultimo-bueno", e)));
  };
}

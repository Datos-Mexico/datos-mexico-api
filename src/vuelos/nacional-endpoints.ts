// La cara pública del tablero nacional de vuelos.
import { OpenAPIRoute, contentJson } from "chanfana";
import { z } from "zod";
import type { AppContext } from "../index";
import { RESP_429 } from "../lib/comun";
import { aeropuerto } from "../aeronaves/vista";
import { GRUPOS, PUERTOS, refrescar, renglonesVigentes, tramos, type Grupo } from "./nacional";

const libre = z.record(z.string(), z.unknown());
const AVISO = "La posición de un vuelo en un mapa hecho con estos datos es una estimación: ningún tablero dice dónde va un avión. Aquí va de dónde salió, a dónde va y a qué hora lo dicen sus aeropuertos; el vuelo se dibuja sobre el camino más corto entre los dos, a velocidad pareja entre la hora en que despegó y la hora en que lo esperan. No es su posición real.";

export class VuelosMexico extends OpenAPIRoute {
  schema = {
    tags: ["vuelos"], operationId: "vuelos_mexico", summary: "Los vuelos que van en el aire sobre México, según los tableros de sus aeropuertos",
    description: `El tablero público de salidas y llegadas de ${PUERTOS.length} aeropuertos de México (AICM, y los de ASUR, OMA y GAP), junto. De cada vuelo que según esos tableros va en el aire: su aerolínea, de dónde salió y a dónde va, la hora en que despegó y la hora en que se le espera, y lo que dice de él cada aeropuerto (hora, terminal, sala, estatus). ${AVISO} Los tableros se leen solo mientras alguien mira: con \`mira=1\`, este pedido refresca los aeropuertos cuyo tablero ya tiene unos minutos; sin él, responde con lo último que se leyó. \`tableros\` dice de cuándo es lo de cada aeropuerto. No trae los vuelos de aeropuertos sin tablero público (Santa Lucía, Tulum, Puebla y otros), ni los que solo cruzan el país.`,
    request: { query: z.object({ mira: z.string().optional().describe("«1» si una persona está mirando: refresca los tableros viejos.") }) },
    responses: { "200": { description: "Vuelos en el aire, aeropuertos y de cuándo es cada tablero.", ...contentJson(libre) }, ...RESP_429 },
  };
  async handle(c: AppContext) {
    const ahora = Date.now();
    if (c.req.query("mira") === "1") c.executionCtx.waitUntil(refrescar(c.env, ahora).then((r) => { if (r.leidos.length || r.fallas.length) console.log("vuelos méxico", JSON.stringify(r)); }).catch((e) => console.error("vuelos méxico", e)));
    const { renglones, tableros } = await renglonesVigentes(c.env, ahora);
    const { enVuelo, sinUbicar, porSalir, demorados } = tramos(renglones, ahora);
    const aeropuertos: Record<string, unknown> = {};
    for (const t of enVuelo) for (const i of [t.origen, t.destino]) if (!aeropuertos[i]) { const a = aeropuerto(i); if (a) { const { icao: _, ...resto } = a; aeropuertos[i] = resto; } }
    const porPuerto = new Map(tableros.map((t) => [t.aeropuerto, t]));
    return {
      ahora: new Date(ahora).toISOString(), aviso: AVISO,
      fuentes: (Object.entries(GRUPOS) as [Grupo, (typeof GRUPOS)[Grupo]][]).map(([grupo, g]) => ({ grupo, nombre: g.nombre, sitio: g.sitio, aeropuertos: PUERTOS.filter((p) => p.grupo === grupo).length })),
      totales: { en_vuelo: enVuelo.length, por_salir: porSalir, demorados_sin_hora: demorados, renglones: renglones.length, sin_ubicar: sinUbicar },
      vuelos: enVuelo, aeropuertos,
      tableros: PUERTOS.map((p) => { const t = porPuerto.get(p.icao); return { aeropuerto: p.icao, iata: p.iata, nombre: p.nombre, grupo: p.grupo, leido_en: p.grupo === "aicm" ? null : t?.leido_en ?? null, ok: p.grupo === "aicm" ? true : t?.ok === 1, detalle: p.grupo === "aicm" ? "lo custodia el observatorio cada 5 minutos (/api/v1/vuelos/aicm)" : t?.detalle ?? null }; }),
    };
  }
}

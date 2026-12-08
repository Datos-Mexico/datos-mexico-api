import { OpenAPIRoute, contentJson } from "chanfana";
import { z } from "zod";
import type { AppContext } from "../index";
import { fila, filas } from "../lib/db";
import { RESP_429 } from "../lib/comun";
import { ErrorHttp } from "../lib/errores";
import { ESCALONES, PULSO, SISTEMA } from "../fuentes/molde";
import { ATRIBUCION, SENTIDOS, VUELOS_AICM, type Sentido } from "./fuente";

const TAG = ["vuelos"];
const { ficha } = VUELOS_AICM;
const MINUTO_MS = 60_000, HORA_MS = 3_600_000, DIA_MS = 86_400_000;
const DESFASE_MS = 6 * HORA_MS;   // el día del aeropuerto es el de la hora del centro: UTC−6
const REGISTROS_MAX = 60;
/** Una marca cuenta para las cifras del día si se vio con el tablero leído a su ritmo: entre que empezó la lectura anterior y
 *  que terminó la que la vio no pasaron más de dos refrescos y un minuto. Con un hueco mayor no se sabe cuándo ocurrió. */
const HUECO_MAX_MS = 2 * ficha.cadencia_ms + MINUTO_MS;
/** El estatus con que el tablero cierra un vuelo: el de una salida y el de una llegada. */
const MARCA: Record<Sentido, string> = { salida: "CERRADO", llegada: "ATERRIZO" };

const Procedencia = z.object({ fuente: z.string(), fuente_url: z.string(), escalon: z.object({ numero: z.number().int(), nombre: z.string(), motivo: z.string() }), licencia: z.string(), licencia_url: z.string(), atribucion: z.string(), aviso: z.string() });
const procedencia = {
  fuente: ficha.fuente, fuente_url: ficha.fuente_url, escalon: { numero: ficha.escalon, nombre: ESCALONES[ficha.escalon], motivo: ficha.escalon_motivo }, licencia: ficha.licencia, licencia_url: ficha.licencia_url, atribucion: ATRIBUCION,
  aviso: "Es lo que el tablero del AICM dice de cada vuelo, no una medición propia. La hora es la programada: el tablero no publica la hora real de salida ni de llegada, y un vuelo demorado conserva su hora de origen. El estatus es la palabra que el tablero muestra; «CERRADO» en una salida es el cierre del vuelo en el tablero, no el despegue. El tablero tampoco dice a qué hora cambió cada cosa: el observatorio lo lee completo cada 5 minutos y anota en qué lectura vio cada cambio, de modo que un cambio ocurrió entre `anterior_en` (cuando empezó la lectura anterior) y `visto_en` (cuando terminó la que lo vio). La aerolínea va con el código de tres letras con que el tablero nombra su logotipo. Para decidir un viaje vale el tablero del aeropuerto y lo que diga la aerolínea. Las horas van en UTC; `hora_local` es la del tablero, en hora del centro de México.",
};
const Dpm = z.object({ sistema: z.string(), dato: z.string(), ficha: z.string() });
const dpm = { sistema: SISTEMA, dato: ficha.dato, ficha: `${PULSO}/datos/${SISTEMA}/${ficha.dato}` };
const SentidoZ = z.enum(SENTIDOS);

const horaLocal = (iso: string) => new Date(Date.parse(iso) - DESFASE_MS).toISOString().slice(11, 16);
const diaLocal = (ms: number) => new Date(ms - DESFASE_MS).toISOString().slice(0, 10);
const mediana = (xs: number[]) => { if (xs.length === 0) return null; const o = [...xs].sort((a, b) => a - b), m = o.length >> 1; return o.length % 2 ? o[m] : (o[m - 1] + o[m]) / 2; };
const cuantil = (xs: number[], q: number) => (xs.length === 0 ? null : [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(xs.length * q))]);
const entero = (q: string | undefined, min: number, max: number, omision: number) => Math.min(max, Math.max(min, Math.trunc(Number(q ?? omision)) || omision));
const sinAcentos = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().trim();
const esSentido = (s: string | undefined): s is Sentido => s === "salida" || s === "llegada";

type FilaVuelo = { programado: string; sentido: Sentido; vuelo: string; aerolinea: string | null; ciudad: string; terminal: string | null; sala: string | null; estatus: string | null; visto_en: string; estatus_desde: string; en_tablero: number; fuera_desde: string | null };
const VueloZ = z.object({
  vuelo: z.string().describe("Como lo escribe el tablero: «AM172»."), aerolinea: z.string().nullable().describe("Código de tres letras con que el tablero nombra el logotipo de la aerolínea: «AMX»."),
  programado: z.string().describe("Hora programada, en UTC. El tablero no publica la hora real."), hora_local: z.string().describe("La hora como la muestra el tablero, en hora del centro de México."),
  ciudad: z.string().describe("Destino de una salida u origen de una llegada, como lo escribe el tablero."), terminal: z.string().nullable(), sala: z.string().nullable(),
  estatus: z.string().nullable().describe("La palabra del tablero: «A TIEMPO», «CERRADO», «ATERRIZO», «DEMORADO»…"),
  estatus_desde: z.string().describe("Lectura en que el observatorio le vio por primera vez ese estatus."),
  visto_en: z.string().describe("Lectura en que el observatorio lo vio en el tablero por primera vez."),
});
const vuelo = (v: FilaVuelo) => ({ vuelo: v.vuelo, aerolinea: v.aerolinea, programado: v.programado, hora_local: horaLocal(v.programado), ciudad: v.ciudad, terminal: v.terminal, sala: v.sala, estatus: v.estatus, estatus_desde: v.estatus_desde, visto_en: v.visto_en });
const CambioZ = z.object({
  campo: z.enum(["estatus", "sala", "terminal", "ciudad"]), antes: z.string().nullable().describe("`null` cuando el vuelo entró al tablero: es su primer estatus."), despues: z.string().nullable(),
  visto_en: z.string().describe("Cuándo terminó la lectura en que el observatorio vio el cambio."), anterior_en: z.string().nullable().describe("Cuándo empezó la lectura correcta anterior: el cambio ocurrió entre ese instante y `visto_en`. `null` si fue la primera lectura del observatorio."),
});

export class VuelosAicmAhora extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "vuelos_aicm_ahora", summary: "Salidas y llegadas del aeropuerto de la Ciudad de México (AICM), según la última lectura de su tablero",
    description: "El tablero público de vuelos del Aeropuerto Internacional de la Ciudad de México tal como estaba en la última lectura correcta del observatorio: cada vuelo con su aerolínea, su hora programada, su destino u origen, su terminal, su sala y su estatus. El tablero muestra de unos 75 minutos atrás a unos 60 adelante. El observatorio lo lee completo cada 5 minutos; `lectura.leido_en` dice de cuándo es. Sirve para saber si un vuelo va a tiempo, si ya cerró o ya aterrizó y de qué sala sale, con la antigüedad del dato a la vista. No trae la hora real de salida ni de llegada: el tablero no la publica.",
    request: { query: z.object({
      sentido: SentidoZ.optional().describe("Solo las salidas o solo las llegadas."), vuelo: z.string().optional().describe("Número de vuelo, como en el tablero: `AM172`."),
      ciudad: z.string().optional().describe("Destino u origen; basta una parte: `cancun`."), aerolinea: z.string().optional().describe("Código de tres letras: `AMX`."), estatus: z.string().optional().describe("Por ejemplo `DEMORADO`."),
    }) },
    responses: { "200": { description: "Última lectura.", ...contentJson(z.object({
      procedencia: Procedencia,
      lectura: z.object({ leido_en: z.string().describe("Instante en que el observatorio terminó de leer el tablero."), empezo_en: z.string().describe("Instante en que empezó: leerlo completo toma unos 20 segundos."), hace_s: z.number().int().describe("Segundos desde esa lectura."), paginas: z.number().int().describe("Páginas del tablero que se leyeron.") }).nullable().describe("`null` mientras el observatorio no tenga una lectura."),
      totales: z.object({ salidas: z.number().int(), llegadas: z.number().int(), por_estatus: z.array(z.object({ sentido: SentidoZ, estatus: z.string().nullable(), vuelos: z.number().int() })) }).describe("Del tablero completo, sin los filtros."),
      salidas: z.array(VueloZ), llegadas: z.array(VueloZ),
      refresco_ms: z.number().int().describe("Cada cuánto vuelve el observatorio por el tablero."), dpm: Dpm,
    })) }, ...RESP_429 },
  };
  async handle(c: AppContext) {
    const db = c.env.DB_PLATAFORMA, q = (k: string) => c.req.query(k)?.trim() || null;
    const lectura = await fila<{ leido_en: string; empezo_en: string; paginas: number }>(db, "SELECT leido_en, empezo_en, paginas FROM vuelos_aicm_lecturas ORDER BY leido_en DESC LIMIT 1");
    // Lo que traía la última lectura: los que están en el tablero y no faltaron en ella.
    const todos = await filas<FilaVuelo>(db, "SELECT programado, sentido, vuelo, aerolinea, ciudad, terminal, sala, estatus, visto_en, estatus_desde, en_tablero, fuera_desde FROM vuelos_aicm WHERE en_tablero = 1 AND ausente_desde IS NULL ORDER BY programado, vuelo");
    const cuenta = new Map<string, { sentido: Sentido; estatus: string | null; vuelos: number }>();
    for (const v of todos) { const k = `${v.sentido}|${v.estatus ?? ""}`, x = cuenta.get(k) ?? { sentido: v.sentido, estatus: v.estatus, vuelos: 0 }; x.vuelos++; cuenta.set(k, x); }
    const sentido = q("sentido"), numero = q("vuelo")?.replace(/[\s-]+/g, "").toUpperCase(), ciudad = q("ciudad"), aerolinea = q("aerolinea")?.toUpperCase(), estatus = q("estatus");
    const pasa = (v: FilaVuelo) => (!esSentido(sentido ?? undefined) || v.sentido === sentido) && (!numero || v.vuelo === numero) && (!ciudad || sinAcentos(v.ciudad).includes(sinAcentos(ciudad))) && (!aerolinea || v.aerolinea === aerolinea) && (!estatus || sinAcentos(v.estatus ?? "") === sinAcentos(estatus));
    const elegidos = todos.filter(pasa);
    return {
      procedencia,
      lectura: lectura ? { leido_en: lectura.leido_en, empezo_en: lectura.empezo_en, hace_s: Math.max(0, Math.round((Date.now() - Date.parse(lectura.leido_en)) / 1000)), paginas: lectura.paginas } : null,
      totales: { salidas: todos.filter((v) => v.sentido === "salida").length, llegadas: todos.filter((v) => v.sentido === "llegada").length, por_estatus: [...cuenta.values()].sort((a, b) => (a.sentido === b.sentido ? b.vuelos - a.vuelos : a.sentido === "salida" ? -1 : 1)) },
      salidas: elegidos.filter((v) => v.sentido === "salida").map(vuelo), llegadas: elegidos.filter((v) => v.sentido === "llegada").map(vuelo),
      refresco_ms: ficha.cadencia_ms, dpm,
    };
  }
}

export class VuelosAicmVuelo extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "vuelos_aicm_vuelo", summary: "Un vuelo del aeropuerto de la Ciudad de México (AICM): cada vez que apareció en el tablero y cada cambio que se le vio",
    description: "Lo que el observatorio ha visto de un número de vuelo en el tablero del AICM en los últimos días: cada aparición (un día, un sentido) con su hora programada, su sala, su estatus y la lista de sus cambios, cada uno con la lectura en que se vio y la lectura anterior. Responde si un vuelo ya cerró o ya aterrizó, a partir de qué lectura, y cómo le fue los días anteriores. El tablero no publica la hora real: un cambio ocurrió entre `anterior_en` y `visto_en`.",
    request: { params: z.object({ vuelo: z.string().describe("Número de vuelo, como en el tablero: `AM172`.") }), query: z.object({ dias: z.number().int().min(1).max(60).default(7).optional().describe("Cuántos días hacia atrás.") }) },
    responses: { "200": { description: "Las apariciones del vuelo, de la más reciente a la más antigua.", ...contentJson(z.object({
      procedencia: Procedencia, vuelo: z.string(), dias: z.number().int(),
      apariciones: z.array(VueloZ.extend({
        sentido: SentidoZ, dia: z.string().describe("Día de la hora programada, en hora del centro."), en_tablero: z.boolean().describe("Si sigue en el tablero."),
        fuera_desde: z.string().nullable().describe("Lectura en que dejó de venir en el tablero."), cambios: z.array(CambioZ).describe("En el orden en que se vieron. El primero es su entrada al tablero."),
      })).describe(`${REGISTROS_MAX} como mucho. Vacía si el observatorio no ha visto ese vuelo en esos días.`),
      refresco_ms: z.number().int(), dpm: Dpm,
    })) }, ...RESP_429 },
  };
  async handle(c: AppContext) {
    const db = c.env.DB_PLATAFORMA, numero = (c.req.param("vuelo") ?? "").replace(/[\s-]+/g, "").toUpperCase();
    if (!/^[A-Z0-9]{3,8}$/.test(numero)) throw new ErrorHttp(422, "el número de vuelo va como en el tablero: dos o tres caracteres de la aerolínea y el número, por ejemplo AM172");
    const dias = entero(c.req.query("dias"), 1, 60, 7), desde = new Date(Date.now() - dias * DIA_MS).toISOString();
    const vistos = await filas<FilaVuelo>(db, "SELECT programado, sentido, vuelo, aerolinea, ciudad, terminal, sala, estatus, visto_en, estatus_desde, en_tablero, fuera_desde FROM vuelos_aicm WHERE vuelo = ? AND programado >= ? ORDER BY programado DESC LIMIT ?", [numero, desde, REGISTROS_MAX]);
    const cambios = vistos.length === 0 ? [] : await filas<{ programado: string; sentido: Sentido; campo: "estatus" | "sala" | "terminal" | "ciudad"; antes: string | null; despues: string | null; visto_en: string; anterior_en: string | null }>(db,
      "SELECT programado, sentido, campo, antes, despues, visto_en, anterior_en FROM vuelos_aicm_cambios WHERE vuelo = ? AND programado >= ? AND programado <= ? ORDER BY visto_en, campo", [numero, vistos[vistos.length - 1].programado, vistos[0].programado]);
    return {
      procedencia, vuelo: numero, dias,
      apariciones: vistos.map((v) => ({
        ...vuelo(v), sentido: v.sentido, dia: diaLocal(Date.parse(v.programado)), en_tablero: v.en_tablero === 1, fuera_desde: v.fuera_desde,
        cambios: cambios.filter((x) => x.programado === v.programado && x.sentido === v.sentido).map((x) => ({ campo: x.campo, antes: x.antes, despues: x.despues, visto_en: x.visto_en, anterior_en: x.anterior_en })),
      })),
      refresco_ms: ficha.cadencia_ms, dpm,
    };
  }
}

const MarcaZ = z.object({
  estatus: z.string().describe("El estatus con que el tablero cierra el vuelo: «CERRADO» en una salida, «ATERRIZO» en una llegada."),
  vuelos: z.number().int().describe("Vuelos a los que el observatorio les vio llegar ese estatus con el tablero leído a su ritmo."),
  sin_precision: z.number().int().describe("Vuelos que llegaron a ese estatus durante un hueco de lecturas: no entran en los minutos."),
  minutos: z.object({ mediana: z.number().nullable(), p90: z.number().nullable(), minimo: z.number().nullable(), maximo: z.number().nullable() })
    .describe("Minutos entre la hora programada y la lectura que vio el estatus. Es una cota por arriba: el cambio ocurrió hasta un refresco antes. Negativo si se vio antes de la hora programada."),
});
const SentidoDelDiaZ = z.object({
  vuelos: z.number().int().describe("Vuelos con hora programada ese día que el observatorio vio en el tablero."),
  demorados: z.number().int().describe("De esos, los que el tablero mostró como «DEMORADO» en alguna lectura."),
  por_estatus: z.array(z.object({ estatus: z.string().nullable(), vuelos: z.number().int() })).describe("Por el último estatus que se les vio."),
  marca: MarcaZ,
});

export class VuelosAicmDia extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "vuelos_aicm_dia", summary: "Un día del aeropuerto de la Ciudad de México (AICM), contado desde su tablero: vuelos, demorados y cuánto después de su hora cerraron o aterrizaron",
    description: "Los vuelos con hora programada en un día (hora del centro de México) que el observatorio vio en el tablero del AICM: cuántas salidas y llegadas, cuántos mostró el tablero como demorados, y cuántos minutos después de su hora programada vio el observatorio que una salida pasó a «CERRADO» y una llegada a «ATERRIZO». También por hora y por aerolínea. No es la estadística oficial de puntualidad: sale de leer el tablero cada 5 minutos, y `lecturas` dice cuántas hubo y cuál fue el hueco más largo. Sin `dia`, el día en curso.",
    request: { query: z.object({ dia: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("AAAA-MM-DD, en hora del centro de México.") }) },
    responses: { "200": { description: "El día.", ...contentJson(z.object({
      procedencia: Procedencia, dia: z.string(), en_curso: z.boolean().describe("`true` si el día no ha terminado: las cifras siguen cambiando."),
      lecturas: z.object({ correctas: z.number().int().describe("Lecturas correctas del tablero ese día; a una cada 5 minutos, un día completo son 288."), primera: z.string().nullable(), ultima: z.string().nullable(), hueco_max_min: z.number().nullable().describe("El tiempo más largo sin una lectura correcta dentro del día, en minutos.") }),
      salidas: SentidoDelDiaZ, llegadas: SentidoDelDiaZ,
      por_hora: z.array(z.object({ hora: z.number().int().describe("Hora del centro, de 0 a 23."), salidas: z.number().int(), llegadas: z.number().int(), demorados: z.number().int() })).describe("Por la hora programada."),
      por_aerolinea: z.array(z.object({ aerolinea: z.string().nullable(), salidas: z.number().int(), llegadas: z.number().int(), demorados: z.number().int() })).describe("De la que más vuelos tuvo a la que menos."),
      refresco_ms: z.number().int(), dpm: Dpm,
    })) }, ...RESP_429 },
  };
  async handle(c: AppContext) {
    const db = c.env.DB_PLATAFORMA, ahora = Date.now(), dia = c.req.query("dia")?.trim() || diaLocal(ahora);
    const inicio = /^\d{4}-\d{2}-\d{2}$/.test(dia) ? Date.parse(`${dia}T00:00:00.000Z`) + DESFASE_MS : NaN;
    if (Number.isNaN(inicio) || diaLocal(inicio) !== dia) throw new ErrorHttp(422, "el día va como AAAA-MM-DD, en hora del centro de México");
    const desde = new Date(inicio).toISOString(), hasta = new Date(inicio + DIA_MS).toISOString();
    const vuelos = await filas<{ programado: string; sentido: Sentido; vuelo: string; aerolinea: string | null; estatus: string | null }>(db, "SELECT programado, sentido, vuelo, aerolinea, estatus FROM vuelos_aicm WHERE programado >= ? AND programado < ?", [desde, hasta]);
    const cambios = await filas<{ programado: string; sentido: Sentido; vuelo: string; antes: string | null; despues: string | null; visto_en: string; anterior_en: string | null }>(db,
      "SELECT programado, sentido, vuelo, antes, despues, visto_en, anterior_en FROM vuelos_aicm_cambios WHERE programado >= ? AND programado < ? AND campo = 'estatus' ORDER BY visto_en", [desde, hasta]);
    const leidas = (await filas<{ leido_en: string }>(db, "SELECT leido_en FROM vuelos_aicm_lecturas WHERE leido_en >= ? AND leido_en < ? ORDER BY leido_en", [desde, hasta])).map((l) => Date.parse(l.leido_en));
    // El hueco más largo sin lectura, contando también del inicio del día a la primera y de la última al fin del día (o a ahora).
    const fin = Math.min(inicio + DIA_MS, ahora), bordes = leidas.length ? [inicio, ...leidas, Math.max(fin, leidas[leidas.length - 1])] : [];
    const hueco = bordes.length ? Math.max(...bordes.slice(1).map((t, i) => t - bordes[i])) : null;

    const llave = (x: { sentido: string; programado: string; vuelo: string }) => `${x.sentido}|${x.programado}|${x.vuelo}`;
    const demorados = new Set(vuelos.filter((v) => v.estatus === "DEMORADO").map(llave));
    // La marca de un vuelo: la primera lectura en que pasó de otro estatus al que lo cierra. La entrada al tablero no es una marca.
    const marcas = new Map<string, { minutos: number; precisa: boolean }>();
    for (const x of cambios) {
      if (x.despues === "DEMORADO") demorados.add(llave(x));
      if (x.antes === null || x.despues !== MARCA[x.sentido] || marcas.has(llave(x))) continue;
      const visto = Date.parse(x.visto_en);
      marcas.set(llave(x), { minutos: Math.round((visto - Date.parse(x.programado)) / MINUTO_MS), precisa: x.anterior_en !== null && visto - Date.parse(x.anterior_en) <= HUECO_MAX_MS });
    }
    const delSentido = (sentido: Sentido) => {
      const suyos = vuelos.filter((v) => v.sentido === sentido), cuenta = new Map<string | null, number>();
      for (const v of suyos) cuenta.set(v.estatus, (cuenta.get(v.estatus) ?? 0) + 1);
      const vistas = suyos.map((v) => marcas.get(llave(v))).filter((m) => m !== undefined), minutos = vistas.filter((m) => m.precisa).map((m) => m.minutos);
      return {
        vuelos: suyos.length, demorados: suyos.filter((v) => demorados.has(llave(v))).length,
        por_estatus: [...cuenta].map(([estatus, n]) => ({ estatus, vuelos: n })).sort((a, b) => b.vuelos - a.vuelos || (a.estatus ?? "").localeCompare(b.estatus ?? "")),
        marca: { estatus: MARCA[sentido], vuelos: minutos.length, sin_precision: vistas.length - minutos.length, minutos: { mediana: mediana(minutos), p90: cuantil(minutos, 0.9), minimo: minutos.length ? Math.min(...minutos) : null, maximo: minutos.length ? Math.max(...minutos) : null } },
      };
    };
    const porHora = Array.from({ length: 24 }, (_, hora) => ({ hora, salidas: 0, llegadas: 0, demorados: 0 }));
    const porAerolinea = new Map<string | null, { aerolinea: string | null; salidas: number; llegadas: number; demorados: number }>();
    for (const v of vuelos) {
      const h = porHora[Math.floor((Date.parse(v.programado) - inicio) / HORA_MS)], a = porAerolinea.get(v.aerolinea) ?? { aerolinea: v.aerolinea, salidas: 0, llegadas: 0, demorados: 0 };
      const campo = v.sentido === "salida" ? "salidas" : "llegadas", demorado = demorados.has(llave(v)) ? 1 : 0;
      if (h) { h[campo]++; h.demorados += demorado; }
      a[campo]++; a.demorados += demorado; porAerolinea.set(v.aerolinea, a);
    }
    return {
      procedencia, dia, en_curso: ahora < inicio + DIA_MS,
      lecturas: { correctas: leidas.length, primera: leidas.length ? new Date(leidas[0]).toISOString() : null, ultima: leidas.length ? new Date(leidas[leidas.length - 1]).toISOString() : null, hueco_max_min: hueco === null ? null : Math.round(hueco / MINUTO_MS) },
      salidas: delSentido("salida"), llegadas: delSentido("llegada"),
      por_hora: porHora,
      por_aerolinea: [...porAerolinea.values()].sort((a, b) => b.salidas + b.llegadas - (a.salidas + a.llegadas) || (a.aerolinea ?? "").localeCompare(b.aerolinea ?? "")),
      refresco_ms: ficha.cadencia_ms, dpm,
    };
  }
}

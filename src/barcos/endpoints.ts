import { OpenAPIRoute, contentJson } from "chanfana";
import { z } from "zod";
import type { AppContext } from "../index";
import { fila, filas } from "../lib/db";
import { RESP_429 } from "../lib/comun";
import { ESCALONES, PULSO, SISTEMA } from "../fuentes/molde";
import { ATRIBUCION, BARCOS_VERACRUZ, categoria, type Categoria } from "./fuente";
import { MUELLES, ubicacionDe } from "./muelles";

const TAG = ["barcos"];
const { ficha } = BARCOS_VERACRUZ;
const HORA_MS = 3_600_000, DIA_MS = 86_400_000;
const DESFASE_MS = 6 * HORA_MS;   // el día del puerto es el de la hora del centro: UTC−6
const ESCALAS_MAX = 2_500, MOVIMIENTOS_MAX = 300;
const Procedencia = z.object({ fuente: z.string(), fuente_url: z.string(), escalon: z.object({ numero: z.number().int(), nombre: z.string(), motivo: z.string() }), licencia: z.string(), licencia_url: z.string(), atribucion: z.string(), aviso: z.string() });
const procedencia = {
  fuente: ficha.fuente, fuente_url: ficha.fuente_url, escalon: { numero: ficha.escalon, nombre: ESCALONES[ficha.escalon], motivo: ficha.escalon_motivo }, licencia: ficha.licencia, licencia_url: ficha.licencia_url, atribucion: ATRIBUCION,
  aviso: "Es lo que el sistema del puerto dice de sus buques, no un conteo propio ni posiciones medidas: el puerto dice en qué muelle está cada buque. La lista de atracados no siempre va al día: un buque puede seguir en ella después de haber salido; por eso cada uno lleva `salida_registrada`, la hora de salida que el histórico del propio puerto ya le anota. El puerto no declara en cuánto tiempo captura cada movimiento: `retraso` es lo que el observatorio le ha medido. La categoría de la carga es una clasificación del observatorio. La ubicación de cada muelle no la publica el puerto: `ubicacion` dice si se identificó por sus medidas oficiales o si es estimada. Las horas van en UTC; el puerto las publica en hora del centro de México.",
};
const Dpm = z.object({ sistema: z.string(), dato: z.string(), ficha: z.string() });
const dpm = { sistema: SISTEMA, dato: ficha.dato, ficha: `${PULSO}/datos/${SISTEMA}/${ficha.dato}` };
const CategoriaZ = z.enum(["contenedores", "granel_agricola", "granel_mineral", "fluidos", "autos", "general", "servicio"]);
const horas = (desde: string | null, hasta: string | null) => (desde && hasta ? Math.round(((Date.parse(hasta) - Date.parse(desde)) / HORA_MS) * 10) / 10 : null);
const diaDelPuerto = (iso: string) => new Date(Date.parse(iso) - DESFASE_MS).toISOString().slice(0, 10);
const mediana = (xs: number[]) => { if (xs.length === 0) return null; const o = [...xs].sort((a, b) => a - b), m = o.length >> 1; return o.length % 2 ? o[m] : (o[m - 1] + o[m]) / 2; };
const cuantil = (xs: number[], q: number) => (xs.length === 0 ? null : [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(xs.length * q))]);
const r1 = (v: number | null) => (v === null ? null : Math.round(v * 10) / 10);
/** El puerto escribe las toneladas de una escala como «descarga/carga»: «5049/0». */
const toneladas = (t: string | null) => { const m = /^(\d+)\s*\/\s*(\d+)$/.exec(t ?? ""); return { descarga_t: m ? Number(m[1]) : null, carga_t: m ? Number(m[2]) : null }; };
const entero = (q: string | undefined, min: number, max: number, omision: number) => Math.min(max, Math.max(min, Math.trunc(Number(q ?? omision)) || omision));

const AtracadoZ = z.object({
  viaje: z.string().describe("Número de viaje en el sistema del puerto."), buque: z.string(), muelle: z.string().describe("Como lo escribe el puerto: «4 NP», «13 BAHIA NORTE»."),
  bahia: z.enum(["sur", "norte"]).nullable().describe("La bahía vieja (sur) o la nueva (norte); `null` si el observatorio no tiene ubicado ese muelle."),
  ubicacion: z.enum(["por medidas oficiales", "estimada"]).nullable().describe("Cómo se ubicó el muelle; ver `/api/v1/barcos/veracruz/muelles`."),
  pais: z.string().nullable().describe("Bandera."), agencia: z.string().nullable(), maniobrista: z.string().nullable(), carga: z.string().nullable().describe("Como la escribe el puerto."), categoria: CategoriaZ,
  eslora_m: z.number().nullable().describe("Largo del buque según el puerto; `null` si el puerto no lo ha dicho."), manga_m: z.number().nullable().describe("Ancho; el puerto solo lo da entre los programados."), trb: z.number().nullable().describe("Tonelaje de registro bruto."),
  atraque: z.string().nullable().describe("Hora de atraque según el puerto."), espera_h: z.number().nullable().describe("Horas que esperó fondeado antes de atracar, si esperó."),
  origen: z.string().nullable().describe("De dónde viene, como lo escribe el histórico del puerto (un país); `null` si el histórico todavía no trae la escala."),
  descarga_t: z.number().int().nullable().describe("Toneladas que baja en esta escala, según el histórico."), carga_t: z.number().int().nullable().describe("Toneladas que sube."),
  salida_registrada: z.string().nullable().describe("Si el histórico del puerto ya le anota una hora de salida de ese muelle, aunque siga en la lista."),
  visto_en: z.string().describe("Lectura en que el observatorio lo vio en la lista por primera vez."), inicial: z.boolean().describe("`true` si ya estaba en la primera lectura del observatorio."),
});
const MovimientoZ = z.object({
  tipo: z.enum(["arribo", "inicio_fondeo", "fin_fondeo", "atraque", "desatraque", "cruce_salida"]), cuando: z.string().describe("Hora del movimiento según el puerto."), buque: z.string(), muelle: z.string().nullable(), viaje: z.string(),
  visto_en: z.string().describe("Lectura del histórico en que el observatorio lo vio."), retraso_s: z.number().int().nullable().describe("Segundos entre el movimiento y esa lectura; `null` si ya estaba cuando el observatorio empezó a leer; negativo si el puerto anotó una hora que todavía no llegaba."),
});

export class BarcosVeracruzAhora extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "barcos_veracruz_ahora", summary: "Buques atracados en el puerto de Veracruz, según la última lectura",
    description: "La lista de buques atracados que publica el sistema del puerto (MEDI-PORT, de la ASIPONA Veracruz), cada uno con su muelle, su carga, sus medidas y, si la hay, la salida que el histórico del propio puerto ya le registra. Además: los movimientos de las últimas 48 horas con el retraso con que aparecieron, los atraques de cada día en 30 días, el retraso medido en 7 días y los buques programados para hoy. El observatorio lee la lista cada 5 minutos, y el histórico y los programados una vez por hora o en cuanto la lista cambia. No es un dato por minuto: el puerto no declara en cuánto tiempo captura cada movimiento.",
    responses: { "200": { description: "Última lectura.", ...contentJson(z.object({
      procedencia: Procedencia,
      lectura: z.object({ leido_en: z.string().describe("Instante en que el observatorio leyó la lista."), reporte_en: z.string().nullable().describe("La hora que trae el reporte del puerto."), historico_leido_en: z.string().nullable(), programados_leido_en: z.string().nullable() }).nullable(),
      totales: z.object({
        en_lista: z.number().int().describe("Buques en la lista de atracados del puerto."), con_salida_registrada: z.number().int().describe("De esos, los que el histórico ya da por salidos."),
        atracados: z.number().int().describe("En la lista y sin salida registrada."), de_carga: z.number().int(), de_servicio: z.number().int().describe("Remolcadores, buques en reparación o en trámite."),
        atraques_24h: z.number().int(), salidas_24h: z.number().int(), programados_hoy: z.number().int().nullable().describe("Con hora estimada de llegada hoy, hora del centro."), fondeados: z.number().int().nullable().describe("Programados con inicio de fondeo y sin fin, que no están en la lista."),
      }),
      atracados: z.array(AtracadoZ),
      movimientos: z.array(MovimientoZ).describe("Los de las últimas 48 horas, del más reciente al más antiguo."),
      por_dia: z.array(z.object({ dia: z.string().describe("Día en hora del centro."), atraques: z.number().int() })).describe("Atraques de cada uno de los últimos 30 días."),
      retraso: z.object({ medidos: z.number().int().describe("Movimientos de los últimos 7 días que el observatorio vio aparecer después de ocurridos."), mediana_s: z.number().nullable(), maximo_s: z.number().nullable(), ultimo_movimiento: z.string().nullable().describe("El movimiento más reciente que registra el puerto.") }),
      refresco_ms: z.number().int().describe("Cada cuánto vuelve el observatorio por la lista."), dpm: Dpm,
    })) }, ...RESP_429 },
  };
  async handle(c: AppContext) {
    const db = c.env.DB_PLATAFORMA, ahora = Date.now(), iso = (ms: number) => new Date(ms).toISOString();
    const lectura = await fila<{ leido_en: string; reporte_en: string | null }>(db, "SELECT leido_en, reporte_en FROM barcos_lecturas ORDER BY leido_en DESC LIMIT 1");
    const otras = await fila<{ h: string | null; p: string | null }>(db, "SELECT MAX(CASE WHEN historico = 1 THEN leido_en END) AS h, MAX(CASE WHEN programados IS NOT NULL THEN leido_en END) AS p FROM barcos_lecturas");
    const lista = await filas<{ viaje: string; muelle: string; buque: string; pais: string | null; agencia: string | null; atraque: string | null; trb: number | null; maniobrista: string | null; inicio_fondeo: string | null; fin_fondeo: string | null; carga: string | null; visto_en: string; inicial: number; eslora_m: number | null; manga_m: number | null; salida: string | null; origen: string | null; toneladas: string | null }>(db,
      "SELECT a.viaje, a.muelle, a.buque, a.pais, a.agencia, a.atraque, a.trb, a.maniobrista, a.inicio_fondeo, a.fin_fondeo, a.carga, a.visto_en, a.inicial, b.eslora_m, b.manga_m, e.desatraque AS salida, e.origen, e.toneladas FROM barcos_atracados a LEFT JOIN barcos_buques b ON b.buque = a.buque LEFT JOIN barcos_escalas e ON e.viaje = a.viaje AND e.muelle = a.muelle AND e.atraque = a.atraque WHERE a.en_lista = 1 ORDER BY a.atraque DESC, a.buque");
    const atracados = lista.map((a) => ({
      viaje: a.viaje, buque: a.buque, muelle: a.muelle, bahia: MUELLES[a.muelle]?.bahia ?? null, ubicacion: ubicacionDe(a.muelle), pais: a.pais, agencia: a.agencia, maniobrista: a.maniobrista, carga: a.carga,
      categoria: categoria(a.carga, a.muelle, a.maniobrista), eslora_m: a.eslora_m, manga_m: a.manga_m, trb: a.trb, atraque: a.atraque, espera_h: horas(a.inicio_fondeo, a.fin_fondeo), origen: a.origen, ...toneladas(a.toneladas), salida_registrada: a.salida, visto_en: a.visto_en, inicial: a.inicial === 1,
    }));
    const movimientos = await filas<z.infer<typeof MovimientoZ>>(db, "SELECT tipo, cuando, buque, muelle, viaje, visto_en, retraso_s FROM barcos_movimientos WHERE cuando >= ? AND cuando <= ? ORDER BY cuando DESC, tipo LIMIT ?", [iso(ahora - 48 * HORA_MS), iso(ahora + HORA_MS), MOVIMIENTOS_MAX]);
    // Los 30 días terminan hoy, en el día del puerto.
    const hoy = diaDelPuerto(iso(ahora)), primerDia = Date.parse(`${hoy}T00:00:00Z`) - 29 * DIA_MS;
    const cuenta = new Map((await filas<{ dia: string; n: number }>(db, "SELECT substr(datetime(cuando, '-6 hours'), 1, 10) AS dia, COUNT(*) AS n FROM barcos_movimientos WHERE tipo = 'atraque' AND cuando >= ? GROUP BY dia", [iso(primerDia + DESFASE_MS)])).map((d) => [d.dia, d.n]));
    const por_dia = Array.from({ length: 30 }, (_, i) => { const dia = iso(primerDia + i * DIA_MS).slice(0, 10); return { dia, atraques: cuenta.get(dia) ?? 0 }; });
    const medidos = (await filas<{ retraso_s: number }>(db, "SELECT retraso_s FROM barcos_movimientos WHERE inicial = 0 AND retraso_s >= 0 AND visto_en >= ?", [iso(ahora - 7 * DIA_MS)])).map((m) => m.retraso_s);
    const ultimo = await fila<{ t: string | null }>(db, "SELECT MAX(cuando) AS t FROM barcos_movimientos WHERE cuando <= ?", [iso(ahora + HORA_MS)]);
    const programados = otras?.p ? await filas<{ viaje: string; eta: string | null; inicio_fondeo: string | null; fin_fondeo: string | null }>(db, "SELECT viaje, eta, inicio_fondeo, fin_fondeo FROM barcos_programados") : null;
    const enLista = new Set(lista.map((a) => a.viaje)), vigentes = atracados.filter((a) => !a.salida_registrada);
    const en24 = (tipo: string) => movimientos.filter((m) => m.tipo === tipo && Date.parse(m.cuando) >= ahora - 24 * HORA_MS && Date.parse(m.cuando) <= ahora).length;
    return {
      procedencia,
      lectura: lectura ? { leido_en: lectura.leido_en, reporte_en: lectura.reporte_en, historico_leido_en: otras?.h ?? null, programados_leido_en: otras?.p ?? null } : null,
      totales: {
        en_lista: atracados.length, con_salida_registrada: atracados.length - vigentes.length, atracados: vigentes.length,
        de_carga: vigentes.filter((a) => a.categoria !== "servicio").length, de_servicio: vigentes.filter((a) => a.categoria === "servicio").length,
        atraques_24h: en24("atraque"), salidas_24h: en24("desatraque"),
        programados_hoy: programados ? programados.filter((p) => p.eta && diaDelPuerto(p.eta) === hoy).length : null,
        fondeados: programados ? programados.filter((p) => p.inicio_fondeo && !p.fin_fondeo && !enLista.has(p.viaje)).length : null,
      },
      atracados, movimientos, por_dia,
      retraso: { medidos: medidos.length, mediana_s: mediana(medidos), maximo_s: medidos.length ? Math.max(...medidos) : null, ultimo_movimiento: ultimo?.t ?? null },
      refresco_ms: ficha.cadencia_ms, dpm,
    };
  }
}

type FilaEscala = { viaje: string; muelle: string; atraque: string; buque: string; pais: string | null; eslora_m: number | null; calado_m: number | null; carga: string | null; toneladas: string | null; origen: string | null; maniobrista: string | null; naviera: string | null; trb: number | null; eta: string | null; arribo: string | null; inicio_fondeo: string | null; fin_fondeo: string | null; desatraque: string | null; cruce_salida: string | null; visto_en: string };
const SELECT_ESCALA = "SELECT viaje, muelle, atraque, buque, pais, eslora_m, calado_m, carga, toneladas, origen, maniobrista, naviera, trb, eta, arribo, inicio_fondeo, fin_fondeo, desatraque, cruce_salida, visto_en FROM barcos_escalas";
const comoEscala = (e: FilaEscala) => ({ ...e, bahia: MUELLES[e.muelle]?.bahia ?? null, categoria: categoria(e.carga, e.muelle, e.maniobrista) as Categoria, espera_h: horas(e.inicio_fondeo, e.fin_fondeo), estancia_h: horas(e.atraque, e.desatraque) });

export class BarcosVeracruzEscalas extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "barcos_veracruz_escalas", summary: "Las escalas del puerto de Veracruz, cada una con sus horas",
    description: "Cada escala que el histórico del puerto registra con hora de atraque en los últimos `dias` (1 a 400; por omisión 30), de la más reciente a la más antigua, hasta 2,500: llegada, inicio y fin de fondeo, atraque, desatraque y cruce de la escollera al salir, con el buque, su muelle, su carga y su origen. Un mismo viaje puede traer varias escalas si cambió de muelle. `espera_h` son las horas que esperó fondeado; `estancia_h`, las que estuvo en el muelle.",
    request: { query: z.object({ dias: z.number().int().min(1).max(400).default(30).optional() }) },
    responses: { "200": { description: "Las escalas.", ...contentJson(z.object({
      procedencia: Procedencia, dpm: Dpm, desde: z.string(), truncado: z.boolean(),
      escalas: z.array(z.object({
        viaje: z.string(), buque: z.string(), muelle: z.string(), bahia: z.enum(["sur", "norte"]).nullable(), pais: z.string().nullable(), eslora_m: z.number().nullable(), calado_m: z.number().nullable(), trb: z.number().nullable(),
        carga: z.string().nullable(), categoria: CategoriaZ, toneladas: z.string().nullable().describe("Descarga y carga, como las escribe el puerto: «5049/0»."), origen: z.string().nullable(), maniobrista: z.string().nullable(), naviera: z.string().nullable(),
        eta: z.string().nullable(), arribo: z.string().nullable(), inicio_fondeo: z.string().nullable(), fin_fondeo: z.string().nullable(), atraque: z.string(), desatraque: z.string().nullable(), cruce_salida: z.string().nullable(),
        espera_h: z.number().nullable(), estancia_h: z.number().nullable(), visto_en: z.string().describe("Lectura en que el observatorio vio la escala por primera vez."),
      })),
    })) }, ...RESP_429 },
  };
  async handle(c: AppContext) {
    const dias = entero(c.req.query("dias"), 1, 400, 30), desde = new Date(Date.now() - dias * DIA_MS).toISOString();
    const escalas = await filas<FilaEscala>(c.env.DB_PLATAFORMA, `${SELECT_ESCALA} WHERE atraque >= ? ORDER BY atraque DESC LIMIT ?`, [desde, ESCALAS_MAX + 1]);
    return { procedencia, dpm, desde, truncado: escalas.length > ESCALAS_MAX, escalas: escalas.slice(0, ESCALAS_MAX).map(comoEscala) };
  }
}

export class BarcosVeracruzResumen extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "barcos_veracruz_resumen", summary: "Cuánto esperan y cuánto se quedan los buques en el puerto de Veracruz",
    description: "Lo que dicen las escalas de los últimos `dias` (7 a 400; por omisión 365): cuántas fueron, cuántas esperaron fondeadas antes de atracar y cuánto (mediana, una de cada diez y la más larga), cuánto dura la estancia en muelle, los atraques de cada mes y el reparto por tipo de carga. Sale del histórico del puerto, que cubre doce meses.",
    request: { query: z.object({ dias: z.number().int().min(7).max(400).default(365).optional() }) },
    responses: { "200": { description: "El resumen.", ...contentJson(z.object({
      procedencia: Procedencia, dpm: Dpm, desde: z.string(), hasta: z.string().nullable().describe("El atraque más reciente."), escalas: z.number().int(),
      espera: z.object({ escalas: z.number().int().describe("Las que esperaron fondeadas."), proporcion: z.number().nullable(), mediana_h: z.number().nullable(), una_de_cada_diez_h: z.number().nullable().describe("Una de cada diez esperó esto o más."), maxima_h: z.number().nullable() }),
      estancia: z.object({ escalas: z.number().int().describe("Las que ya salieron."), mediana_h: z.number().nullable() }),
      por_mes: z.array(z.object({ mes: z.string(), atraques: z.number().int() })), por_categoria: z.array(z.object({ categoria: CategoriaZ, escalas: z.number().int(), espera_mediana_h: z.number().nullable() })),
    })) }, ...RESP_429 },
  };
  async handle(c: AppContext) {
    const dias = entero(c.req.query("dias"), 7, 400, 365), desde = new Date(Date.now() - dias * DIA_MS).toISOString();
    const escalas = (await filas<FilaEscala>(c.env.DB_PLATAFORMA, `${SELECT_ESCALA} WHERE atraque >= ? ORDER BY atraque`, [desde])).map(comoEscala);
    const esperas = escalas.map((e) => e.espera_h).filter((h): h is number => h !== null && h >= 0), estancias = escalas.map((e) => e.estancia_h).filter((h): h is number => h !== null && h >= 0);
    const meses = new Map<string, number>(), grupos = new Map<Categoria, { escalas: number; esperas: number[] }>();
    for (const e of escalas) {
      const mes = diaDelPuerto(e.atraque).slice(0, 7); meses.set(mes, (meses.get(mes) ?? 0) + 1);
      const g = grupos.get(e.categoria) ?? { escalas: 0, esperas: [] }; g.escalas++; if (e.espera_h !== null && e.espera_h >= 0) g.esperas.push(e.espera_h); grupos.set(e.categoria, g);
    }
    return {
      procedencia, dpm, desde, hasta: escalas.at(-1)?.atraque ?? null, escalas: escalas.length,
      espera: { escalas: esperas.length, proporcion: escalas.length ? Math.round((esperas.length / escalas.length) * 1000) / 1000 : null, mediana_h: r1(mediana(esperas)), una_de_cada_diez_h: r1(cuantil(esperas, 0.9)), maxima_h: esperas.length ? r1(Math.max(...esperas)) : null },
      estancia: { escalas: estancias.length, mediana_h: r1(mediana(estancias)) },
      por_mes: [...meses].sort(([a], [b]) => a.localeCompare(b)).map(([mes, atraques]) => ({ mes, atraques })),
      por_categoria: [...grupos].sort(([x, a], [y, b]) => b.escalas - a.escalas || x.localeCompare(y)).map(([cat, g]) => ({ categoria: cat, escalas: g.escalas, espera_mediana_h: r1(mediana(g.esperas)) })),
    };
  }
}

export class BarcosVeracruzProgramados extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "barcos_veracruz_programados", summary: "Los buques que el puerto de Veracruz espera",
    description: "Los buques programados con hora estimada de llegada en las próximas `horas` (1 a 240; por omisión 72), en el orden en que llegan, según la última lectura del reporte de programados del puerto. No van los que ya están en la lista de atracados. Es un programa, no una posición: el puerto no publica dónde viene cada buque. La hora estimada la pone el puerto y puede cambiar.",
    request: { query: z.object({ horas: z.number().int().min(1).max(240).default(72).optional() }) },
    responses: { "200": { description: "Los programados.", ...contentJson(z.object({
      procedencia: Procedencia, dpm: Dpm, leido_en: z.string().nullable().describe("Lectura del reporte de programados."), hasta: z.string(),
      programados: z.array(z.object({
        viaje: z.string(), buque: z.string(), eta: z.string().describe("Hora estimada de llegada, según el puerto."), eslora_m: z.number().nullable(), manga_m: z.number().nullable(), calado_m: z.number().nullable(), trb: z.number().nullable(), pais: z.string().nullable(),
        carga: z.string().nullable(), categoria: CategoriaZ, muelle_planeado: z.string().nullable(), origen: z.string().nullable(), destino: z.string().nullable(), agencia: z.string().nullable(),
      })),
    })) }, ...RESP_429 },
  };
  async handle(c: AppContext) {
    const db = c.env.DB_PLATAFORMA, ahora = Date.now(), horasQ = entero(c.req.query("horas"), 1, 240, 72), hasta = new Date(ahora + horasQ * HORA_MS).toISOString();
    const leido = await fila<{ t: string | null }>(db, "SELECT MAX(leido_en) AS t FROM barcos_programados");
    const ps = await filas<{ viaje: string; buque: string; eta: string; eslora_m: number | null; manga_m: number | null; calado_m: number | null; trb: number | null; pais: string | null; carga: string | null; muelle: string | null; muelle_planeado: string | null; origen: string | null; destino: string | null; permisionaria: string | null; agencia: string | null }>(db,
      "SELECT viaje, buque, eta, eslora_m, manga_m, calado_m, trb, pais, carga, muelle, muelle_planeado, origen, destino, permisionaria, agencia FROM barcos_programados WHERE eta >= ? AND eta <= ? AND viaje NOT IN (SELECT viaje FROM barcos_atracados WHERE en_lista = 1) ORDER BY eta, buque", [new Date(ahora).toISOString(), hasta]);
    const dato = (s: string | null) => (s && s !== "N/P" && s !== "N/D" ? s : null);
    return {
      procedencia, dpm, leido_en: leido?.t ?? null, hasta,
      programados: ps.map(({ muelle, permisionaria, ...p }) => ({ ...p, muelle_planeado: dato(p.muelle_planeado), origen: dato(p.origen), destino: dato(p.destino), categoria: categoria(p.carga, dato(p.muelle_planeado) ?? muelle, permisionaria) })),
    };
  }
}

export class BarcosVeracruzMuelles extends OpenAPIRoute {
  schema = {
    tags: TAG, operationId: "barcos_veracruz_muelles", summary: "Dónde está cada muelle del puerto de Veracruz",
    description: "La cara de atraque de cada muelle, con el nombre que le da el sistema del puerto: dos puntos (longitud, latitud) y el rumbo, en grados, hacia donde queda el agua. Sirve para dibujar cada buque a lo largo de su muelle. El puerto no publica estas coordenadas: en la bahía vieja se identificaron comparando la costa de OpenStreetMap con el largo y el ancho oficiales de cada muelle («por medidas oficiales»); en la bahía nueva y en el astillero son estimadas a partir del plano oficial y de quién opera cada muelle.",
    responses: { "200": { description: "Los muelles.", ...contentJson(z.object({
      procedencia: z.object({ medidas: z.string(), medidas_url: z.string(), costa: z.string(), aviso: z.string() }),
      muelles: z.array(z.object({ muelle: z.string(), bahia: z.enum(["sur", "norte"]), cara: z.array(z.array(z.number())).describe("Dos puntos [longitud, latitud]."), agua: z.number().nullable().describe("Rumbo hacia el agua, en grados desde el norte; `null` en un dique seco."), ubicacion: z.enum(["por medidas oficiales", "estimada"]) })),
    })) }, ...RESP_429 },
  };
  async handle() {
    return {
      procedencia: {
        medidas: "ASIPONA Veracruz, «Mapa de instalaciones»: largo, ancho y calado de cada muelle", medidas_url: "https://www.puertodeveracruz.com.mx/infraestructura/mapa-de-instalaciones/", costa: "© OpenStreetMap (ODbL 1.0)",
        aviso: "El puerto no publica las coordenadas de sus muelles. Falta confirmar esta ubicación con un plano oficial que traiga los números de muelle.",
      },
      muelles: Object.entries(MUELLES).map(([muelle, m]) => ({ muelle, bahia: m.bahia, cara: m.cara, agua: m.agua, ubicacion: ubicacionDe(muelle)! })),
    };
  }
}

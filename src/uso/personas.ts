// Las personas distintas que el observatorio atendió en un día (Protocolo DPM, §7).
//
// El protocolo pide un número por día y prohíbe identificar a nadie. Para saber que dos pedidos son de la misma persona sin
// saber quién es, de cada pedido se guarda solo una huella que sirve ese día:
//
//     huella = SHA-256(sal del día · dirección de internet · navegador)
//
// La sal son 32 bytes al azar que se generan al empezar a contar el día. La dirección y el navegador no se guardan nunca:
// pasan por la cuenta y se olvidan. Al cerrar el día se cuentan las huellas, y las huellas y la sal se borran. Queda el número.
// Con la sal borrada, una huella no se puede rehacer; mientras el día está abierto, sirve solo para no contar dos veces.
// En el navegador no se guarda nada: ni galletas ni identificadores.
//
// A quién se cuenta (protocolo 0.12.0: todo lo que pasa se cuenta):
//   - A quien abrió una página del observatorio en un navegador. Esa marca la pone el sitio (`datos-mexico-site`,
//     `lib/uso/personas.ts`), con esta misma huella y en esta misma tabla.
//   - A quien recibió un dato en vivo desde una de esas páginas: ECOBICI (respuesta correcta) o una entrega en vivo (el
//     clima, el tablero de vuelos, las aeronaves), que al aceptar la conexión manda lo último que tiene.
//   - Nunca a un robot verificado.
// Queda fuera quien consulta la API con un programa propio: es un conteo corto, no largo.
//
// Qué número se le dice al pulso: todas las personas del día, una vez cada una, y qué datos en vivo recibieron. Hasta la
// 0.11.0 solo se decía a quien recibió un dato que tuvo clase ese día.
import type { Env } from "../index";
import { fila, filas } from "../lib/db";
import { fechaMx, rangoUtcDeFechaMx, sumarDias, sha256hex } from "../dpm/comun";
import { PULSO, SISTEMA } from "../fuentes/molde";

/** Las rutas que entregan un dato que puede estar en clase, y cuál. La clase de cada día la decide el pulso, no esta lista.
 *
 *  `enVivo`: la ruta es una conexión que se queda abierta (WebSocket); se cuenta al aceptarla. El lugar de cada dato en la
 *  lista es su marca en `uso_personas.datos` (el primero vale 1, el segundo 2, el tercero 4…): se agrega al final, nunca se
 *  reordena ni se quita. */
export const DATOS_CONTADOS = [
  { prefijo: "/api/v1/ecobici/", dato: "ecobici-estaciones", enVivo: false },
  { prefijo: "/api/v1/clima/en-vivo", dato: "clima-entrega", enVivo: true },
  { prefijo: "/api/v1/vuelos/en-vivo", dato: "vuelos-asur-entrega", enVivo: true },
  { prefijo: "/api/v1/aeronaves/en-vivo", dato: "aeronaves-entrega", enVivo: true },
] as const;
export type Contado = { dato: string; enVivo: boolean; marca: number };
/** La marca de quien abrió una página del observatorio. La pone el sitio; va lejos de las marcas de los datos para que la lista
 *  de arriba pueda crecer sin tocarla. */
export const MARCA_PAGINA = 1 << 20;

/** El método, como se le declara al pulso con cada conteo (200 caracteres como mucho). */
export const METODO = "Navegadores distintos que abrieron una página del observatorio o recibieron un dato en vivo. Huella SHA-256 de dirección y navegador con sal del día; se borra al cerrar. Sin robots verificados.";

const SITIOS_PROPIOS = new Set(["datosmexico.org", "www.datosmexico.org"]);
const MAX_ATRASO_DIAS = 7;       // el pulso no acepta un día de más de siete días atrás

/** Qué dato entrega una ruta, si es de los que se cuentan. Una conexión en vivo es su ruta exacta; lo demás, lo que cuelga del prefijo. */
export function contadoDe(ruta: string): Contado | null {
  const i = DATOS_CONTADOS.findIndex((d) => (d.enVivo ? ruta === d.prefijo : ruta.startsWith(d.prefijo)));
  return i < 0 ? null : { dato: DATOS_CONTADOS[i].dato, enVivo: DATOS_CONTADOS[i].enVivo, marca: 1 << i };
}
export const datoDe = (ruta: string): string | null => contadoDe(ruta)?.dato ?? null;

/** Los datos que dice una suma de marcas. */
export const datosDe = (marcas: number): string[] => DATOS_CONTADOS.filter((_, i) => (marcas & (1 << i)) !== 0).map((d) => d.dato);

/** Si el pedido lo hizo una página del observatorio: el navegador lo dice en `Origin` (o, si falta, en `Referer`). */
export function vieneDelObservatorio(origen: string | null | undefined, referente: string | null | undefined): boolean {
  for (const v of [origen, referente]) {
    if (!v) continue;
    try { return SITIOS_PROPIOS.has(new URL(v).hostname); } catch { return false; }
  }
  return false;
}

export const huellaDe = (sal: string, direccion: string, navegador: string): Promise<string> => sha256hex(`${sal}\n${direccion}\n${navegador}`);

// Lo que este proceso ya anotó hoy (huella → marcas): evita escribir la misma huella en cada refresco de una página abierta.
// Es solo un ahorro; la base ya ignora lo repetido.
let diaEnMemoria = "", salEnMemoria = "";
const yaAnotadas = new Map<string, number>();
const TOPE_EN_MEMORIA = 20_000;

async function salDelDia(db: D1Database, fecha: string): Promise<string> {
  if (fecha === diaEnMemoria && salEnMemoria) return salEnMemoria;
  const nueva = [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, "0")).join("");
  await db.prepare("INSERT OR IGNORE INTO uso_sales (fecha, sal) VALUES (?, ?)").bind(fecha, nueva).run();
  const sal = (await fila<{ sal: string }>(db, "SELECT sal FROM uso_sales WHERE fecha = ?", [fecha]))?.sal ?? nueva;
  diaEnMemoria = fecha; salEnMemoria = sal; yaAnotadas.clear();
  return sal;
}

/** Anota que alguien recibió un dato de los que se cuentan (`marca`: cuál). La dirección y el navegador solo se usan para la
 *  huella. Una persona es un renglón al día; si recibe otro dato, a su renglón se le suma la marca. */
export async function anotarPersona(db: D1Database, ahora: Date, direccion: string, navegador: string, marca = 1): Promise<void> {
  const fecha = fechaMx(ahora), huella = await huellaDe(await salDelDia(db, fecha), direccion, navegador);
  const tenia = yaAnotadas.get(huella) ?? 0;
  if ((tenia & marca) !== 0) return;
  await db.prepare("INSERT INTO uso_personas (fecha, huella, datos) VALUES (?, ?, ?) ON CONFLICT (fecha, huella) DO UPDATE SET datos = uso_personas.datos | excluded.datos WHERE (uso_personas.datos & excluded.datos) = 0").bind(fecha, huella, marca).run();
  if (tenia || yaAnotadas.size < TOPE_EN_MEMORIA) yaAnotadas.set(huella, tenia | marca);
}

/** Solo para las pruebas: olvida lo que el proceso tenía en memoria. */
export function olvidarMemoria(): void { diaEnMemoria = ""; salEnMemoria = ""; yaAnotadas.clear(); }

export type Cierre = { fecha: string; personas: number; completo: boolean; pulso: string; reportadas: number | null; datos: string[] };

/** Qué se le dice al pulso de un día ya cerrado (0.12.0): todas las personas del día y los datos en vivo que recibieron.
 *  Quien solo abrió una página cuenta como persona y no agrega ningún dato a la lista. */
function loQueSeReporta(personas: number, combinaciones: Record<string, number>): { reportadas: number; datos: string[] } {
  const recibidas = Object.keys(combinaciones).reduce((m, k) => m | Number(k), 0) & ((1 << DATOS_CONTADOS.length) - 1);
  return { reportadas: personas, datos: datosDe(recibidas) };
}

/** Cierra los días que ya terminaron: cuenta sus huellas, las borra con su sal y reporta el número al pulso.
 *
 *  Un día solo se reporta si el observatorio ya contaba cuando empezó: el día en que esto se enciende queda a medias y no se
 *  dice. Si el pulso no acepta el reporte, el número queda guardado y se vuelve a intentar hasta siete días después. */
export async function cerrarDias(env: Env, ahora: Date, fetchImpl: typeof fetch = (u, i) => fetch(u, i)): Promise<Cierre[]> {
  const db = env.DB_PLATAFORMA, hoy = fechaMx(ahora), ayer = sumarDias(hoy, -1), limite = sumarDias(hoy, -MAX_ATRASO_DIAS);
  // Una sola consulta dice si hay algo que hacer. Casi siempre no: ayer ya está cerrado y reportado, y se sale sin tocar nada.
  const hay = await fila<{ desde: string | null; ayer_cerrado: number; huellas_viejas: number; por_reportar: number }>(db,
    "SELECT (SELECT valor FROM uso_estado WHERE clave = 'contando_desde') AS desde, (SELECT COUNT(*) FROM uso_dias WHERE fecha = ?) AS ayer_cerrado, EXISTS (SELECT 1 FROM uso_personas WHERE fecha < ?) AS huellas_viejas, (SELECT COUNT(*) FROM uso_dias WHERE completo = 1 AND reportado_en IS NULL AND fecha >= ? AND fecha < ?) AS por_reportar", [ayer, hoy, limite, hoy]);
  if (hay?.desde && hay.ayer_cerrado && !hay.huellas_viejas && !hay.por_reportar) return [];
  if (!hay?.desde) await db.prepare("INSERT OR IGNORE INTO uso_estado (clave, valor) VALUES ('contando_desde', ?)").bind(ahora.toISOString()).run();
  const desde = hay?.desde ?? (await fila<{ valor: string }>(db, "SELECT valor FROM uso_estado WHERE clave = 'contando_desde'"))?.valor ?? ahora.toISOString();

  // Por cerrar: ayer (aunque nadie haya venido: cero también es un conteo) y cualquier día anterior a hoy que conserve huellas.
  const conHuellas = (await filas<{ fecha: string }>(db, "SELECT DISTINCT fecha FROM uso_personas WHERE fecha < ?", [hoy])).map((f) => f.fecha);
  for (const fecha of [...new Set([ayer, ...conHuellas])].sort()) {
    if (await fila(db, "SELECT 1 FROM uso_dias WHERE fecha = ?", [fecha])) {
      // Ya cerrado: si quedaran huellas de ese día (un pedido que llegó tarde), se borran sin recontar.
      await db.batch([db.prepare("DELETE FROM uso_personas WHERE fecha = ?").bind(fecha), db.prepare("DELETE FROM uso_sales WHERE fecha = ?").bind(fecha)]);
      continue;
    }
    // De las huellas queda cuántas hubo con cada combinación de datos recibidos: con eso basta para contar después a quien
    // recibió un dato en clase, y ya no hace falta ninguna huella.
    const combos = await filas<{ datos: number; n: number }>(db, "SELECT datos, COUNT(*) AS n FROM uso_personas WHERE fecha = ? GROUP BY datos", [fecha]);
    const personas = combos.reduce((n, c) => n + c.n, 0);
    const completo = Date.parse(desde) <= rangoUtcDeFechaMx(fecha).inicio.getTime();
    await db.batch([
      db.prepare("INSERT OR IGNORE INTO uso_dias (fecha, personas, completo, respuesta, combinaciones) VALUES (?, ?, ?, ?, ?)").bind(fecha, personas, completo ? 1 : 0, completo ? null : "día a medias: el observatorio empezó a contar después de que empezó; no se reporta", JSON.stringify(Object.fromEntries(combos.map((c) => [String(c.datos), c.n])))),
      db.prepare("DELETE FROM uso_personas WHERE fecha = ?").bind(fecha),
      db.prepare("DELETE FROM uso_sales WHERE fecha = ?").bind(fecha),
    ]);
  }

  // Por reportar: los días completos que el pulso aún no acepta y que todavía caben en su plazo.
  const hechos: Cierre[] = [];
  const pendientes = await filas<{ fecha: string; personas: number; combinaciones: string | null }>(db, "SELECT fecha, personas, combinaciones FROM uso_dias WHERE completo = 1 AND reportado_en IS NULL AND fecha >= ? AND fecha < ? ORDER BY fecha", [limite, hoy]);
  for (const d of pendientes) {
    // Un día que cerró la versión anterior no trae combinaciones: entonces solo se contaba ECOBICI, el primero de la lista.
    const combinaciones: Record<string, number> = d.combinaciones ? JSON.parse(d.combinaciones) : d.personas ? { "1": d.personas } : {};
    let pulso: string, reportadas: number | null = null, datos: string[] = [];
    if (!env.DPM_LLAVE_DATOS_MEXICO) pulso = "sin llave: no se reporta";
    else {
      try {
        const url = env.DPM_PULSO_URL ?? PULSO;
        ({ reportadas, datos } = loQueSeReporta(d.personas, combinaciones));
        const r = await fetchImpl(`${url}/usuarios`, {
          method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${env.DPM_LLAVE_DATOS_MEXICO}` },
          body: JSON.stringify({ sistema: SISTEMA, fecha: d.fecha, usuarios_distintos: reportadas, metodo: METODO, datos }),
        });
        pulso = `${r.status}`;
        if (r.ok) await db.prepare("UPDATE uso_dias SET reportado_en = ?, respuesta = ?, reportadas = ?, datos = ? WHERE fecha = ?").bind(ahora.toISOString(), pulso, reportadas, JSON.stringify(datos), d.fecha).run();
        else await db.prepare("UPDATE uso_dias SET respuesta = ? WHERE fecha = ?").bind(`${r.status}: ${(await r.text()).slice(0, 200)}`, d.fecha).run();
      } catch (e) {
        pulso = `error: ${String(e instanceof Error ? e.message : e).slice(0, 200)}`;
        await db.prepare("UPDATE uso_dias SET respuesta = ? WHERE fecha = ?").bind(pulso, d.fecha).run();
      }
    }
    hechos.push({ fecha: d.fecha, personas: d.personas, completo: true, pulso, reportadas, datos });
  }
  return hechos;
}

export type DiaPublico = { fecha: string; personas: number; completo: boolean; reportado_en: string | null; reportadas: number | null; datos: string[] | null };

export async function diasPublicos(db: D1Database, n = 30): Promise<{ contando_desde: string | null; dias: DiaPublico[] }> {
  const desde = (await fila<{ valor: string }>(db, "SELECT valor FROM uso_estado WHERE clave = 'contando_desde'"))?.valor ?? null;
  const dias = await filas<{ fecha: string; personas: number; completo: number; reportado_en: string | null; reportadas: number | null; datos: string | null }>(db, "SELECT fecha, personas, completo, reportado_en, reportadas, datos FROM uso_dias ORDER BY fecha DESC LIMIT ?", [n]);
  // Un día que reportó la versión anterior no guardó qué dijo: entonces se decía el total, y el único dato era ECOBICI.
  return { contando_desde: desde, dias: dias.map((d) => ({ fecha: d.fecha, personas: d.personas, completo: d.completo === 1, reportado_en: d.reportado_en, reportadas: d.reportadas ?? (d.reportado_en ? d.personas : null), datos: d.datos ? JSON.parse(d.datos) : d.reportado_en ? [DATOS_CONTADOS[0].dato] : null })) };
}

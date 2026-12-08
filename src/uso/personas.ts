// Las personas distintas que, en un día, recibieron del observatorio un dato en clase (Protocolo DPM, §7).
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
// A quién se cuenta:
//   - A quien recibió un dato en clase (hoy, ECOBICI) con respuesta correcta,
//   - desde una página del observatorio abierta en un navegador,
//   - y que no es un robot verificado.
// Queda fuera quien consulta la API con un programa propio y quien solo recibió el clima en vivo: es un conteo corto, no largo.
import type { Env } from "../index";
import { fila, filas } from "../lib/db";
import { fechaMx, rangoUtcDeFechaMx, sumarDias, sha256hex } from "../dpm/comun";
import { PULSO, SISTEMA } from "../fuentes/molde";

/** Las rutas que entregan un dato que puede estar en clase, y cuál. La clase de cada día la decide el pulso, no esta lista. */
export const DATOS_CONTADOS = [{ prefijo: "/api/v1/ecobici/", dato: "ecobici-estaciones" }] as const;

/** El método, como se le declara al pulso con cada conteo (200 caracteres como mucho). */
export const METODO = "Navegadores distintos que recibieron el dato en páginas del observatorio. Huella SHA-256 de dirección y navegador con sal del día; huellas y sal se borran al cerrar. Sin robots verificados.";

const SITIOS_PROPIOS = new Set(["datosmexico.org", "www.datosmexico.org"]);
const MAX_ATRASO_DIAS = 7;       // el pulso no acepta un día de más de siete días atrás

export const datoDe = (ruta: string): string | null => DATOS_CONTADOS.find((d) => ruta.startsWith(d.prefijo))?.dato ?? null;

/** Si el pedido lo hizo una página del observatorio: el navegador lo dice en `Origin` (o, si falta, en `Referer`). */
export function vieneDelObservatorio(origen: string | null | undefined, referente: string | null | undefined): boolean {
  for (const v of [origen, referente]) {
    if (!v) continue;
    try { return SITIOS_PROPIOS.has(new URL(v).hostname); } catch { return false; }
  }
  return false;
}

export const huellaDe = (sal: string, direccion: string, navegador: string): Promise<string> => sha256hex(`${sal}\n${direccion}\n${navegador}`);

// Lo que este proceso ya anotó hoy: evita escribir la misma huella en cada refresco de una página abierta. Es solo un ahorro;
// la base ya ignora las repetidas.
let diaEnMemoria = "", salEnMemoria = "";
const yaAnotadas = new Set<string>();
const TOPE_EN_MEMORIA = 20_000;

async function salDelDia(db: D1Database, fecha: string): Promise<string> {
  if (fecha === diaEnMemoria && salEnMemoria) return salEnMemoria;
  const nueva = [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, "0")).join("");
  await db.prepare("INSERT OR IGNORE INTO uso_sales (fecha, sal) VALUES (?, ?)").bind(fecha, nueva).run();
  const sal = (await fila<{ sal: string }>(db, "SELECT sal FROM uso_sales WHERE fecha = ?", [fecha]))?.sal ?? nueva;
  diaEnMemoria = fecha; salEnMemoria = sal; yaAnotadas.clear();
  return sal;
}

/** Anota que alguien recibió un dato en clase. La dirección y el navegador solo se usan para la huella. */
export async function anotarPersona(db: D1Database, ahora: Date, direccion: string, navegador: string): Promise<void> {
  const fecha = fechaMx(ahora), huella = await huellaDe(await salDelDia(db, fecha), direccion, navegador);
  if (yaAnotadas.has(huella)) return;
  await db.prepare("INSERT OR IGNORE INTO uso_personas (fecha, huella) VALUES (?, ?)").bind(fecha, huella).run();
  if (yaAnotadas.size < TOPE_EN_MEMORIA) yaAnotadas.add(huella);
}

/** Solo para las pruebas: olvida lo que el proceso tenía en memoria. */
export function olvidarMemoria(): void { diaEnMemoria = ""; salEnMemoria = ""; yaAnotadas.clear(); }

export type Cierre = { fecha: string; personas: number; completo: boolean; pulso: string };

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
    const personas = (await fila<{ n: number }>(db, "SELECT COUNT(*) AS n FROM uso_personas WHERE fecha = ?", [fecha]))?.n ?? 0;
    const completo = Date.parse(desde) <= rangoUtcDeFechaMx(fecha).inicio.getTime();
    await db.batch([
      db.prepare("INSERT OR IGNORE INTO uso_dias (fecha, personas, completo, respuesta) VALUES (?, ?, ?, ?)").bind(fecha, personas, completo ? 1 : 0, completo ? null : "día a medias: el observatorio empezó a contar después de que empezó; no se reporta"),
      db.prepare("DELETE FROM uso_personas WHERE fecha = ?").bind(fecha),
      db.prepare("DELETE FROM uso_sales WHERE fecha = ?").bind(fecha),
    ]);
  }

  // Por reportar: los días completos que el pulso aún no acepta y que todavía caben en su plazo.
  const hechos: Cierre[] = [];
  const pendientes = await filas<{ fecha: string; personas: number }>(db, "SELECT fecha, personas FROM uso_dias WHERE completo = 1 AND reportado_en IS NULL AND fecha >= ? AND fecha < ? ORDER BY fecha", [limite, hoy]);
  for (const d of pendientes) {
    let pulso: string;
    if (!env.DPM_LLAVE_DATOS_MEXICO) pulso = "sin llave: no se reporta";
    else {
      try {
        const r = await fetchImpl(`${env.DPM_PULSO_URL ?? PULSO}/usuarios`, {
          method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${env.DPM_LLAVE_DATOS_MEXICO}` },
          body: JSON.stringify({ sistema: SISTEMA, fecha: d.fecha, usuarios_distintos: d.personas, metodo: METODO, datos: [...new Set(DATOS_CONTADOS.map((x) => x.dato))] }),
        });
        pulso = `${r.status}`;
        if (r.ok) await db.prepare("UPDATE uso_dias SET reportado_en = ?, respuesta = ? WHERE fecha = ?").bind(ahora.toISOString(), pulso, d.fecha).run();
        else await db.prepare("UPDATE uso_dias SET respuesta = ? WHERE fecha = ?").bind(`${r.status}: ${(await r.text()).slice(0, 200)}`, d.fecha).run();
      } catch (e) {
        pulso = `error: ${String(e instanceof Error ? e.message : e).slice(0, 200)}`;
        await db.prepare("UPDATE uso_dias SET respuesta = ? WHERE fecha = ?").bind(pulso, d.fecha).run();
      }
    }
    hechos.push({ fecha: d.fecha, personas: d.personas, completo: true, pulso });
  }
  return hechos;
}

export type DiaPublico = { fecha: string; personas: number; completo: boolean; reportado_en: string | null };

export async function diasPublicos(db: D1Database, n = 30): Promise<{ contando_desde: string | null; dias: DiaPublico[] }> {
  const desde = (await fila<{ valor: string }>(db, "SELECT valor FROM uso_estado WHERE clave = 'contando_desde'"))?.valor ?? null;
  const dias = await filas<{ fecha: string; personas: number; completo: number; reportado_en: string | null }>(db, "SELECT fecha, personas, completo, reportado_en FROM uso_dias ORDER BY fecha DESC LIMIT ?", [n]);
  return { contando_desde: desde, dias: dias.map((d) => ({ fecha: d.fecha, personas: d.personas, completo: d.completo === 1, reportado_en: d.reportado_en })) };
}

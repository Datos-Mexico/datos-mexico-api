// El pulso de producción, dentro de las pruebas. Carga el Worker completo (src/index.ts) y lo atiende en memoria, con bases
// SQLite que llevan el esquema del repositorio. No se imita ninguna regla del protocolo: las que valen son las del código.
// El reloj es el de las pruebas (solo `Date`): una hora del protocolo pasa en milisegundos sin acortar ni un minuto de la regla.
import { readFileSync } from "node:fs";
import { mock } from "node:test";
import { d1 } from "./d1.mjs";
import { r2 } from "./r2.mjs";

const sql = (ruta) => readFileSync(new URL(`../src/${ruta}`, import.meta.url), "utf8");
export const LLAVE = "dpm_datos-mexico_llave-de-prueba";
export const PULSO = "https://pulso.prueba/dpm/v1";
export const API = "https://api.prueba";
export const MINUTO = 60_000;

/** Levanta el mundo de una prueba en el instante dado: el Worker, sus bases y el sistema `datos-mexico` con su llave. */
export async function montar(inicio) {
  mock.timers.enable({ apis: ["Date"], now: Date.parse(inicio) });
  const worker = (await import("../src/index.ts")).default;
  const { cicloPulso } = await import("../src/dpm/evaluacion.ts");
  const { sha256hex } = await import("../src/dpm/comun.ts");
  const { FUENTES } = await import("../src/fuentes/catalogo.ts");
  const molde = await import("../src/fuentes/molde.ts");
  const env = { DB_DPM: d1(sql("dpm/schema.sql"), sql("dpm/schema_0_5.sql"), sql("dpm/schema_0_7.sql"), sql("dpm/schema_0_12.sql")), DB_PLATAFORMA: d1(sql("fuentes/schema.sql"), sql("catalogo/schema.sql"), sql("aeronaves/schema.sql"), sql("focos/schema.sql"), sql("ecobici/schema.sql"), sql("aeronaves/schema_dia.sql"), sql("barcos/schema.sql"), sql("barcos/schema_radar.sql"), sql("uso/schema.sql"), sql("uso/schema_2.sql"), sql("vuelos/schema.sql"), sql("vuelos/nacional.sql"), sql("dof/schema.sql"), sql("leyes/schema.sql"), sql("leyes/schema_versiones.sql"), sql("indicadores/schema.sql"), sql("avisos/schema.sql"), sql("rmf/schema.sql"), sql("rmf/schema_criterios.sql"), sql("sentencias/schema.sql"), sql("tfja/schema.sql"), sql("estatales/schema.sql")), DB_CORREOS: d1(sql("avisos/schema_correo.sql")), DATOS: r2(), DPM_LLAVE_DATOS_MEXICO: LLAVE, DPM_PULSO_URL: PULSO, API_URL_PUBLICA: API };
  await env.DB_DPM.batch([
    env.DB_DPM.prepare("INSERT INTO sistemas (sistema, nombre, operador, url, estado, adhesion_declarada, llave_hash, creado_en) VALUES ('datos-mexico', 'Datos México', 'Observatorio Datos México', NULL, 'declarada', ?, ?, ?)").bind(inicio.slice(0, 10), await sha256hex(LLAVE), inicio),
    env.DB_DPM.prepare("INSERT INTO estados (sistema, desde, estado) VALUES ('datos-mexico', ?, 'declarada')").bind(inicio),
  ]);
  const ctx = { waitUntil() {}, passThroughOnException() {} };
  const pedidos = [], externos = [];
  /** Todo pedido se atiende dentro del proceso: el Worker, o una fuente de mentira que la prueba haya puesto con `externo`.
   *  Uno a cualquier otro sitio es un error de la prueba: nada sale a la red. */
  const interno = async (url, init = {}) => {
    const u = String(url);
    for (const [prefijo, atiende] of externos) if (u.startsWith(prefijo)) return atiende(u, init);
    if (!u.startsWith(PULSO) && !u.startsWith(API)) throw new Error(`la prueba intentó salir a la red: ${u}`);
    const r = await worker.fetch(new Request(u, init), env, ctx);
    pedidos.push({ metodo: init.method ?? "GET", ruta: new URL(u).pathname, estado: r.status, cuerpo: init.body ? (() => { try { return JSON.parse(init.body); } catch { return init.body; } })() : null });
    return r;
  };
  const fetchReal = globalThis.fetch; globalThis.fetch = interno;
  const registradas = [];
  const mundo = {
    env, pedidos, interno, molde,
    ahora: () => Date.now(),
    poner: (ms) => mock.timers.setTime(ms),
    avanzar: (ms) => mock.timers.setTime(Date.now() + ms),
    /** Pone la fuente en el catálogo, como lo hace una fuente real, para que la API sirva su cara pública. */
    registrar(fuente) { FUENTES.push(fuente); registradas.push(fuente); return fuente; },
    /** Pone una fuente externa de mentira: los pedidos a direcciones que empiecen con `prefijo` los atiende `atiende(url, init)`. */
    externo(prefijo, atiende) { externos.push([prefijo, atiende]); },
    /** Lee una ruta de la API (no del pulso). */
    async api(ruta) { const r = await interno(`${API}${ruta}`); if (!r.ok) throw new Error(`HTTP ${r.status} en ${ruta}: ${await r.text()}`); return r.json(); },
    async leer(ruta) { const r = await interno(`${PULSO}${ruta}`); if (!r.ok) throw new Error(`HTTP ${r.status} en ${ruta}: ${await r.text()}`); return r.json(); },
    /** Corre `n` minutos como en producción: en cada minuto el pulso hace su ciclo y cada fuente el suyo. `retrasoMs` es lo que
     *  tarda en llegar el disparador de cada minuto: un cuarto de segundo, salvo que la prueba diga otra cosa. */
    async correr(n, fuentes, cadaMinuto, { retrasoMs = 250 } = {}) {
      const resultados = [];
      for (let i = 0; i < n; i++) {
        const minuto = Math.floor(Date.now() / MINUTO) * MINUTO;
        mock.timers.setTime(minuto + retrasoMs);
        await cicloPulso(env, new Date(minuto));
        for (const f of fuentes) resultados.push(await molde.cicloDelMinuto(env, f, new Date(minuto), { fetchImpl: interno, esperar: async (ms) => mundo.avanzar(ms) }));
        if (cadaMinuto) await cadaMinuto(new Date(minuto));
        mock.timers.setTime(minuto + MINUTO);
      }
      return resultados;
    },
    desmontar() { for (const f of registradas) FUENTES.splice(FUENTES.indexOf(f), 1); globalThis.fetch = fetchReal; mock.timers.reset(); },
  };
  return mundo;
}

/** Una fuente de mentira para probar el molde: responde en `latencias` ms (se alternan) y falla cuando `falla` lo dice. */
export function fuenteDePrueba(mundo, { dato = "prueba-molde", latencias = [400], falla = () => false, lectura = () => ({ items: 10, nuevos: 2 }), ...ficha } = {}) {
  let n = 0;
  return {
    ficha: {
      dato, nombre: "Fuente de prueba del molde", fuente: "Pruebas del observatorio", fuente_url: "https://fuente.prueba/", escalon: 1, escalon_motivo: "No es una fuente: existe solo dentro de las pruebas.",
      licencia: "Ninguna: es una prueba", licencia_url: "https://fuente.prueba/licencia", atribucion: "Pruebas del observatorio", fuente_tipo: "calendario", reloj_fuente_ms: 5_000, latencia_fuente_ms: null,
      cadencia_ms: 20_000, cupo_diario: null, declara_minuto: 7, ruta_comprobacion: `/api/v1/fuentes/${dato}/comprobacion`, ...ficha,
    },
    lector: async (_env, instante) => { const i = n++; mundo.avanzar(latencias[i % latencias.length]); if (falla(instante, i)) throw new Error("la fuente no respondió"); return lectura(instante, i); },
  };
}

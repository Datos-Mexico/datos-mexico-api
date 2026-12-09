// Aeronaves en vivo: el dato `datos-mexico/aeronaves-entrega` del Protocolo DPM.
//
// La fuente (adsb.lol) concede 1,000 pedidos al día con su llave gratuita. Leyendo todo el día alcanza para un pedido cada 90
// segundos, y con esa cadencia el dato queda fuera de clase (es `aeronaves-centro`, que sigue igual). Aquí se lee de otro modo:
// **solo mientras alguien mira**. Con una página abierta y a la vista, un pedido cada 20 segundos; sin nadie, ninguno. Los
// mismos 1,000 pedidos son así cinco horas y media de pantalla al día, y un día sin visitas no gasta nada.
//
// Cómo se mide (PROTOCOLO.md §6, vía de entrega). El evento es la posición que transmite cada aeronave, que trae su propio
// instante. Cada lectura se empuja por WebSocket a las páginas que están mirando y el navegador confirma que la recibió. La
// latencia se calcula aquí, con el reloj del servidor, y con la regla más estricta de las dos posibles: no «cuánto tardó en
// llegar esta lectura», sino **qué tan vieja llegó a ser la posición más vieja que la persona tuvo en pantalla** antes de que
// esta la sustituyera. Con lecturas cada 20 segundos y posiciones de hasta 15, eso ronda los 36 segundos; si una lectura
// falla, 56; si fallan dos, pasa del minuto y el dato sale de clase esa hora, solo.
//
// Lo que no cuenta: una página oculta o que lleva más de 75 segundos sin decir que sigue ahí; una aeronave cuya posición tenía
// más de 15 segundos al llegar (se manda apagada, donde se le vio por última vez). Lo que no se guarda: las posiciones. El
// historial completo de cada día lo trae el archivo diario de la misma red (`aeronaves-dia`).
import { DurableObject } from "cloudflare:workers";
import type { Env } from "../index";
import { ADSB_LOL_URL, ATRIBUCION, CENTRO, RADIO_NM, interpretar } from "./fuente";
import { aeropuertosDe, FRESCA_S, TABLAS_ATRIBUCION, vistaDe, type Vista } from "./vista";

export const DATO = "aeronaves-entrega";
export const CADA_MS = 20_000;
const LATIDO_MS = 75_000;       // la página dice «sigo aquí» cada 30 segundos; 75 sin decirlo y deja de contar
const PLAZO_MS = 8_000;         // una lectura que tarda más se da por fallida
const ESTELA_MS = 10 * 60_000;  // de cada aeronave se recuerdan sus últimos diez minutos, para dibujar por dónde venía
const DIA_MS = 86_400_000;

type Adjunto = { abierto_ms: number; visible: boolean; visto_ms: number; previa_ms: number | null; acks: string[] };
type Cupo = { quedan: number | null; renueva_ms: number | null; visto_ms: number };
type Pausa = { hasta_ms: number; motivo: string };
export type Lectura = { t: "lectura"; id: string; leido_en: string; generado_en: string; base_en: string; cada_ms: number; aeronaves: Vista[]; aeropuertos: ReturnType<typeof aeropuertosDe>; omitidas: number; cupo: { quedan: number | null; se_renueva_en: string | null } };
export type MinutoEntregas = { minuto: string; entregas: number; latencia_max_ms: number; primero_ms: number; ultimo_ms: number; eventos: number; latencia_fuente_max_ms: number };

const iso = (ms: number) => new Date(ms).toISOString();
const minutoDe = (ms: number) => iso(Math.floor(ms / 60_000) * 60_000);
const base36 = (b: Uint8Array) => [...b].map((x) => x.toString(36).padStart(2, "0")).join("");

export class AeronavesEnVivo extends DurableObject<Env> {
  private sql: SqlStorage;
  private ids: { dia: string; sal: string; mapa: Map<string, string> } | null = null;
  private estelas: Map<string, number[]> | null = null; // por aeronave: lon, lat, instante en ms y altura en pies, repetidos

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    ctx.blockConcurrencyWhile(async () => {
      this.sql.exec("CREATE TABLE IF NOT EXISTS estado (clave TEXT PRIMARY KEY, datos TEXT NOT NULL)");
      this.sql.exec("CREATE TABLE IF NOT EXISTS eventos (id TEXT PRIMARY KEY, base_ms INTEGER NOT NULL, enviado_ms INTEGER NOT NULL, destinatarios INTEGER NOT NULL)");
      this.sql.exec("CREATE TABLE IF NOT EXISTS entregas (minuto TEXT PRIMARY KEY, entregas INTEGER NOT NULL DEFAULT 0, latencia_max_ms INTEGER NOT NULL DEFAULT 0, primero_ms INTEGER, ultimo_ms INTEGER, eventos INTEGER NOT NULL DEFAULT 0, latencia_fuente_max_ms INTEGER NOT NULL DEFAULT 0, reportado INTEGER NOT NULL DEFAULT 0)");
      this.sql.exec("CREATE TABLE IF NOT EXISTS lecturas (leido_ms INTEGER PRIMARY KEY, ok INTEGER NOT NULL, aeronaves INTEGER NOT NULL, vivas INTEGER NOT NULL, edad_max_ms INTEGER NOT NULL, tardo_ms INTEGER NOT NULL, mirando INTEGER NOT NULL, detalle TEXT)");
      this.sql.exec("CREATE TABLE IF NOT EXISTS latencias (ms_llegada INTEGER NOT NULL, latencia_ms INTEGER NOT NULL)");
    });
  }

  private guardado<T>(clave: string): T | null {
    const r = this.sql.exec<{ datos: string }>("SELECT datos FROM estado WHERE clave = ?", clave).toArray()[0];
    return r ? (JSON.parse(r.datos) as T) : null;
  }
  private guardar(clave: string, valor: unknown): void { this.sql.exec("INSERT OR REPLACE INTO estado (clave, datos) VALUES (?, ?)", clave, JSON.stringify(valor)); }
  private adjunto(ws: WebSocket): Adjunto { return (ws.deserializeAttachment() as Adjunto | null) ?? { abierto_ms: Date.now(), visible: false, visto_ms: 0, previa_ms: null, acks: [] }; }
  /** Las páginas que cuentan: a la vista y que dijeron «sigo aquí» hace poco. */
  private mirando(ahora: number): WebSocket[] { return this.ctx.getWebSockets().filter((ws) => { const a = this.adjunto(ws); return a.visible && ahora - a.visto_ms <= LATIDO_MS; }); }
  private mandar(ws: WebSocket, m: unknown): boolean { try { ws.send(typeof m === "string" ? m : JSON.stringify(m)); return true; } catch { return false; } }
  private motivoInactiva(): string | null { return this.env.ADSB_LOL_LLAVE || this.env.ADSB_LOL_SIN_LLAVE === "1" ? null : "falta la llave de adsb.lol"; }
  private cupoPublico(): Lectura["cupo"] { const c = this.guardado<Cupo>("cupo"); return { quedan: c?.quedan ?? null, se_renueva_en: c?.renueva_ms ? iso(c.renueva_ms) : null }; }
  private pausa(ahora: number): Pausa | null { const p = this.guardado<Pausa>("pausa"); return p && p.hasta_ms > ahora ? p : null; }

  /** Conexión de una página. Recibe lo último que se leyó, con su hora: eso es consulta, no entrega, y no cuenta. Nada se lee
   *  de la fuente hasta que la página dice que alguien la está mirando. */
  async fetch(_req: Request): Promise<Response> {
    const par = new WebSocketPair();
    const [cliente, servidor] = Object.values(par);
    this.ctx.acceptWebSocket(servidor);
    const ahora = Date.now();
    servidor.serializeAttachment({ abierto_ms: ahora, visible: false, visto_ms: 0, previa_ms: null, acks: [] } satisfies Adjunto);
    const pausa = this.pausa(ahora);
    this.mandar(servidor, {
      t: "estado", cada_ms: CADA_MS, fresca_s: FRESCA_S, centro: CENTRO, radio_nm: RADIO_NM, atribucion: [ATRIBUCION, TABLAS_ATRIBUCION],
      inactiva: this.motivoInactiva(), pausa: pausa ? { hasta: iso(pausa.hasta_ms), motivo: pausa.motivo } : null,
      ultima: this.guardado<Lectura>("ultima"), estelas: this.estelasPublicas(ahora),
    });
    return new Response(null, { status: 101, webSocket: cliente });
  }

  async webSocketMessage(ws: WebSocket, mensaje: string | ArrayBuffer): Promise<void> {
    const llegada = Date.now();
    if (typeof mensaje !== "string" || mensaje.length > 200) return;
    let m: { t?: unknown; id?: unknown; visible?: unknown };
    try { m = JSON.parse(mensaje); } catch { return; }
    const adj = this.adjunto(ws);

    // «Sigo aquí» (o «ya no»): la página lo dice al abrirse, al ocultarse, al volver y cada 30 segundos mientras alguien la usa.
    if (m.t === "veo") {
      const visible = m.visible === true, yaMiraba = adj.visible && llegada - adj.visto_ms <= LATIDO_MS;
      adj.visible = visible; adj.visto_ms = llegada;
      if (!visible || !yaMiraba) adj.previa_ms = null; // lo que tuvo en pantalla mientras no miraba no envejeció ante nadie
      ws.serializeAttachment(adj);
      if (visible && !yaMiraba) await this.despertar(ws, llegada);
      // Si sigue mirando y el latido se detuvo (una pausa que ya terminó, un reinicio), se retoma.
      else if (visible && (await this.ctx.storage.getAlarm()) === null && !this.motivoInactiva() && !this.pausa(llegada)) await this.ctx.storage.setAlarm(llegada);
      return;
    }

    // Confirmación de una lectura recibida.
    if (m.t !== "ack" || typeof m.id !== "string" || !adj.visible || adj.acks.includes(m.id)) return;
    const ev = this.sql.exec<{ base_ms: number }>("SELECT base_ms FROM eventos WHERE id = ?", m.id).toArray()[0];
    if (!ev) return;
    // La regla estricta: lo más viejo que esta persona tuvo en pantalla hasta este momento. Si ya tenía una lectura, es la
    // posición más vieja de aquella; si es la primera, la de esta.
    const latencia = Math.max(0, llegada - (adj.previa_ms ?? ev.base_ms));
    adj.previa_ms = ev.base_ms; adj.acks = [...adj.acks.slice(-15), m.id]; adj.visto_ms = llegada;
    ws.serializeAttachment(adj);
    this.sql.exec("INSERT INTO entregas (minuto, entregas, latencia_max_ms, primero_ms, ultimo_ms) VALUES (?, 1, ?, ?, ?) ON CONFLICT (minuto) DO UPDATE SET entregas = entregas + 1, latencia_max_ms = MAX(latencia_max_ms, excluded.latencia_max_ms), primero_ms = MIN(COALESCE(primero_ms, excluded.primero_ms), excluded.primero_ms), ultimo_ms = MAX(COALESCE(ultimo_ms, excluded.ultimo_ms), excluded.ultimo_ms)", minutoDe(llegada), latencia, llegada, llegada);
    this.sql.exec("INSERT INTO latencias (ms_llegada, latencia_ms) VALUES (?, ?)", llegada, latencia);
    this.mandar(ws, { t: "latencia", id: m.id, ms: latencia });
  }

  async webSocketClose(): Promise<void> { /* el runtime responde el cierre */ }

  /** Alguien empezó a mirar. Si ya se estaba leyendo para otros, recibe la lectura vigente; si no, se lee ahora. */
  private async despertar(ws: WebSocket, ahora: number): Promise<void> {
    const motivo = this.motivoInactiva();
    if (motivo) { this.mandar(ws, { t: "inactiva", motivo }); return; }
    const pausa = this.pausa(ahora);
    if (pausa) { this.mandar(ws, { t: "pausa", hasta: iso(pausa.hasta_ms), motivo: pausa.motivo }); return; }
    const ultima = this.guardado<Lectura>("ultima");
    const programada = await this.ctx.storage.getAlarm();
    if (ultima && programada !== null && ahora - Date.parse(ultima.leido_en) < CADA_MS + 5_000) { this.mandar(ws, ultima); return; }
    if (programada === null || programada > ahora + 1_000) await this.ctx.storage.setAlarm(ahora);
  }

  /** El latido: una lectura cada 20 segundos mientras alguien mira. Sin nadie, no se lee ni se vuelve a programar. */
  async alarm(): Promise<void> {
    const ahora = Date.now();
    const mirando = this.mirando(ahora);
    if (!mirando.length || this.motivoInactiva()) return;
    const pausa = this.pausa(ahora);
    if (pausa) {
      for (const ws of mirando) this.mandar(ws, { t: "pausa", hasta: iso(pausa.hasta_ms), motivo: pausa.motivo });
      await this.ctx.storage.setAlarm(pausa.hasta_ms + 1_000); // al terminar la pausa se vuelve a ver si alguien sigue ahí
      return;
    }
    await this.ctx.storage.setAlarm(ahora + CADA_MS); // primero la siguiente: una lectura que falla no detiene el latido
    try {
      const lectura = await this.leer(ahora, mirando.length);
      const msg = JSON.stringify(lectura);
      let enviados = 0;
      for (const ws of mirando) if (this.mandar(ws, msg)) enviados++;
      this.sql.exec("INSERT OR REPLACE INTO eventos (id, base_ms, enviado_ms, destinatarios) VALUES (?, ?, ?, ?)", lectura.id, Date.parse(lectura.base_en), Date.now(), enviados);
    } catch (e) {
      const detalle = String(e instanceof Error ? e.message : e).slice(0, 200);
      this.sql.exec("INSERT OR REPLACE INTO lecturas (leido_ms, ok, aeronaves, vivas, edad_max_ms, tardo_ms, mirando, detalle) VALUES (?, 0, 0, 0, 0, ?, ?, ?)", ahora, Date.now() - ahora, mirando.length, detalle);
      const p = this.pausa(Date.now());
      for (const ws of mirando) this.mandar(ws, p ? { t: "pausa", hasta: iso(p.hasta_ms), motivo: p.motivo } : { t: "falla", detalle });
    }
    if (new Date(ahora).getUTCMinutes() === 0 && new Date(ahora).getUTCSeconds() < 20) this.limpiar(ahora);
  }

  /** Una lectura de la fuente: el círculo de 250 millas náuticas alrededor del Zócalo. */
  private async leer(ahora: number, mirando: number): Promise<Lectura> {
    const llave = this.env.ADSB_LOL_LLAVE;
    const r = await fetch(ADSB_LOL_URL, { signal: AbortSignal.timeout(PLAZO_MS), headers: { accept: "application/json", "user-agent": "observatorio datosmexico.org (aeronaves en vivo; un pedido cada 20 s mientras alguien mira)", ...(llave ? { "x-api-key": llave } : {}) } });
    const quedan = Number(r.headers.get("x-ratelimit-remaining")), renueva = Number(r.headers.get("x-ratelimit-reset") ?? r.headers.get("retry-after"));
    const cupo: Cupo = { quedan: r.headers.has("x-ratelimit-remaining") && Number.isFinite(quedan) ? quedan : null, renueva_ms: Number.isFinite(renueva) && renueva > 0 ? ahora + renueva * 1000 : null, visto_ms: ahora };
    if (cupo.quedan !== null || r.status === 429) this.guardar("cupo", r.status === 429 ? { ...cupo, quedan: 0 } : cupo);
    if (r.status === 429 || cupo.quedan === 0) {
      // El cupo del día se acabó: no se vuelve a pedir hasta que la fuente diga, y las páginas lo dicen tal cual.
      this.guardar("pausa", { hasta_ms: cupo.renueva_ms ?? ahora + 3600_000, motivo: "se acabaron las lecturas gratuitas de hoy" } satisfies Pausa);
      if (r.status === 429) throw new Error("adsb.lol: cupo del día agotado (429)");
    }
    if (!r.ok) throw new Error(`adsb.lol respondió ${r.status}`);
    const i = interpretar(await r.json(), Date.now());
    const fin = Date.now(), generado = Date.parse(i.generado_en);
    const vistas: Vista[] = [];
    for (const a of i.aeronaves) vistas.push(vistaDe(a, await this.idDe(a.hex, fin)));
    const vivas = vistas.filter((v) => v.viva);
    // El instante del evento más viejo de esta lectura: la posición viva más antigua. Con el cielo vacío, el de la respuesta.
    const base = vivas.length ? Math.min(...vivas.map((v) => Date.parse(v.posicion_en))) : generado;
    this.recordar(vivas, fin);
    const lectura: Lectura = { t: "lectura", id: `${fin.toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`, leido_en: iso(fin), generado_en: i.generado_en, base_en: iso(base), cada_ms: CADA_MS, aeronaves: vistas, aeropuertos: aeropuertosDe(vistas), omitidas: i.omitidas, cupo: this.cupoPublico() };
    this.guardar("ultima", lectura);
    this.sql.exec("INSERT OR REPLACE INTO lecturas (leido_ms, ok, aeronaves, vivas, edad_max_ms, tardo_ms, mirando, detalle) VALUES (?, 1, ?, ?, ?, ?, ?, NULL)", fin, vistas.length, vivas.length, fin - base, fin - ahora, mirando);
    if (vivas.length) this.sql.exec("INSERT INTO entregas (minuto, eventos, latencia_fuente_max_ms) VALUES (?, ?, ?) ON CONFLICT (minuto) DO UPDATE SET eventos = eventos + excluded.eventos, latencia_fuente_max_ms = MAX(latencia_fuente_max_ms, excluded.latencia_fuente_max_ms)", minutoDe(fin), vivas.length, fin - base);
    return lectura;
  }

  /** El identificador de una aeronave para hoy: una huella de su dirección ICAO con una sal al azar que cambia cada día. La
   *  dirección no sale de aquí y la huella de un día no sirve al siguiente. */
  private async idDe(hex: string, ahora: number): Promise<string> {
    const dia = iso(ahora).slice(0, 10);
    if (!this.ids || this.ids.dia !== dia) {
      let s = this.guardado<{ dia: string; sal: string }>("sal");
      if (!s || s.dia !== dia) { s = { dia, sal: base36(crypto.getRandomValues(new Uint8Array(16))) }; this.guardar("sal", s); }
      this.ids = { ...s, mapa: new Map() };
    }
    let id = this.ids.mapa.get(hex);
    if (!id) { id = base36(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${this.ids.sal}:${hex}`))).slice(0, 5)); this.ids.mapa.set(hex, id); }
    return id;
  }

  /** La estela: por dónde venía cada aeronave en sus últimos diez minutos. Vive aquí y se pierde sola. */
  private recordar(vivas: Vista[], ahora: number): void {
    const e = this.estelas ?? new Map(Object.entries(this.guardado<Record<string, number[]>>("estelas4") ?? {}));
    for (const v of vivas) {
      const p = e.get(v.id) ?? [], t = Date.parse(v.posicion_en);
      if (p.length && p[p.length - 2] >= t) continue;
      p.push(Math.round(v.lon * 1e4) / 1e4, Math.round(v.lat * 1e4) / 1e4, t, v.en_tierra ? 0 : Math.round(v.alt_ft ?? 0));
      e.set(v.id, p);
    }
    for (const [id, p] of e) {
      while (p.length && p[2] < ahora - ESTELA_MS) p.splice(0, 4);
      if (!p.length) e.delete(id);
    }
    this.estelas = e;
    this.guardar("estelas4", Object.fromEntries(e));
  }
  private estelasPublicas(ahora: number): Record<string, number[]> {
    const e = this.estelas ?? new Map(Object.entries(this.guardado<Record<string, number[]>>("estelas4") ?? {}));
    const out: Record<string, number[]> = {};
    for (const [id, p] of e) if (p.length >= 8 && p.length % 4 === 0 && p[p.length - 2] >= ahora - ESTELA_MS) out[id] = p;
    return out;
  }

  private limpiar(ahora: number): void {
    this.sql.exec("DELETE FROM eventos WHERE enviado_ms < ?", ahora - 2 * DIA_MS);
    this.sql.exec("DELETE FROM latencias WHERE ms_llegada < ?", ahora - 2 * DIA_MS);
    this.sql.exec("DELETE FROM lecturas WHERE leido_ms < ?", ahora - 35 * DIA_MS);
    // Se conservan 35 días: el registro de entregas es de lectura pública (auditorías del Protocolo DPM).
    this.sql.exec("DELETE FROM entregas WHERE minuto < ? AND (reportado = 1 OR entregas = 0)", iso(ahora - 35 * DIA_MS));
  }

  /** Minutos cerrados con entregas aún no reportados al pulso. */
  async pendientes(antesDe: string): Promise<MinutoEntregas[]> {
    return this.sql.exec<MinutoEntregas>("SELECT minuto, entregas, latencia_max_ms, primero_ms, ultimo_ms, eventos, latencia_fuente_max_ms FROM entregas WHERE reportado = 0 AND entregas > 0 AND minuto < ? AND minuto >= ? ORDER BY minuto", antesDe, iso(Date.now() - 23 * 3600_000)).toArray();
  }
  async marcarReportados(minutos: string[]): Promise<void> { for (const m of minutos) this.sql.exec("UPDATE entregas SET reportado = 1 WHERE minuto = ?", m); }

  /** Registro de entregas, de solo lectura: un renglón por minuto cerrado hace más de dos. Sin datos de visitantes. */
  async minutos(desde: string, hasta: string): Promise<{ minuto: string; entregas: number; latencia_max_ms: number; eventos: number; latencia_fuente_max_ms: number; reportado: number }[]> {
    const corte = iso(Math.floor(Date.now() / 60_000) * 60_000 - 120_000);
    return this.sql.exec<{ minuto: string; entregas: number; latencia_max_ms: number; eventos: number; latencia_fuente_max_ms: number; reportado: number }>("SELECT minuto, entregas, latencia_max_ms, eventos, latencia_fuente_max_ms, reportado FROM entregas WHERE entregas > 0 AND minuto >= ? AND minuto < ? AND minuto < ? ORDER BY minuto", desde, hasta, corte).toArray();
  }

  /** La cara pública: la comprobación del pulso (§8 bis), las cifras de la página y lo último que se leyó. */
  async cifras(): Promise<{ ultimo_refresco: string | null; refrescos_ultima_hora: number; mirando: number; conexiones: number; inactiva: string | null; pausa: { hasta: string; motivo: string } | null; cupo: Lectura["cupo"]; lecturas_24h: { correctas: number; fallidas: number }; latencia_24h: { n: number; p50_ms: number | null; p95_ms: number | null; max_ms: number | null }; ultima: Lectura | null }> {
    const ahora = Date.now();
    // Solo minutos cerrados hace más de dos: una entrega del minuto en curso todavía no puede estar en el pulso.
    const corte = iso(Math.floor(ahora / 60_000) * 60_000 - 120_000);
    const h = this.sql.exec<{ n: number | null }>("SELECT SUM(entregas) AS n FROM entregas WHERE minuto >= ? AND minuto < ?", iso(ahora - 3600_000), corte).one();
    const u = this.sql.exec<{ u: number | null }>("SELECT MAX(ultimo_ms) AS u FROM entregas WHERE minuto < ?", corte).one().u;
    const lat = this.sql.exec<{ l: number }>("SELECT latencia_ms AS l FROM latencias WHERE ms_llegada >= ? ORDER BY latencia_ms", ahora - DIA_MS).toArray().map((x) => x.l);
    const q = (p: number) => (lat.length ? lat[Math.min(lat.length - 1, Math.floor(p * lat.length))] : null);
    const l = this.sql.exec<{ ok: number | null; mal: number | null }>("SELECT SUM(ok) AS ok, SUM(1 - ok) AS mal FROM lecturas WHERE leido_ms >= ?", ahora - DIA_MS).one();
    const pausa = this.pausa(ahora);
    return {
      ultimo_refresco: u ? iso(u) : null, refrescos_ultima_hora: h.n ?? 0, mirando: this.mirando(ahora).length, conexiones: this.ctx.getWebSockets().length,
      inactiva: this.motivoInactiva(), pausa: pausa ? { hasta: iso(pausa.hasta_ms), motivo: pausa.motivo } : null, cupo: this.cupoPublico(),
      lecturas_24h: { correctas: l.ok ?? 0, fallidas: l.mal ?? 0 },
      latencia_24h: { n: lat.length, p50_ms: q(0.5), p95_ms: q(0.95), max_ms: lat.length ? lat[lat.length - 1] : null }, ultima: this.guardado<Lectura>("ultima"),
    };
  }
}

const stub = (env: Env) => env.AERONAVES_EN_VIVO.getByName("centro");
export const conectarAeronaves = (env: Env, req: Request) => stub(env).fetch(req);
export const cifrasAeronaves = (env: Env) => stub(env).cifras();
export const minutosAeronaves = (env: Env, desde: string, hasta: string) => stub(env).minutos(desde, hasta);
export const pendientesAeronaves = (env: Env, antesDe: string) => stub(env).pendientes(antesDe);
export const marcarAeronavesReportadas = (env: Env, minutos: string[]) => stub(env).marcarReportados(minutos);

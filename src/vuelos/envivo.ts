// El tablero nacional en vivo, y el dato `datos-mexico/vuelos-asur-entrega` del Protocolo DPM.
//
// Mientras alguna página del observatorio mira, este objeto vuelve a leer los tableros a los que les toca cada 30 segundos
// (`refrescar`, en ./nacional.ts: pronto donde hay un vuelo por salir o por llegar, cada varios minutos donde no) y empuja a
// las páginas el tablero nacional y los **avisos**: cada vuelo que su aeropuerto acaba de dar por despegado o por aterrizado.
// Sin nadie mirando no se le pide nada a ningún aeropuerto.
//
// Lo que entra al protocolo, y por qué solo eso. Para medir de extremo a extremo hace falta saber cuándo ocurrió el evento en
// la fuente (PROTOCOLO.md §6). Solo los tableros de ASUR le ponen hora a cada despegue y a cada aterrizaje; los de OMA, GAP y
// el AICM cambian el estatus sin decir cuándo. Por eso el dato de clase son **los despegues y aterrizajes de los nueve
// aeropuertos de ASUR, entregados a quien mira**: del instante que da el tablero (o del momento en que se le vio, si el
// tablero se adelantó) al instante en que el navegador confirma que lo recibió, con el reloj del servidor. Los avisos de los
// demás aeropuertos se entregan igual, pero no cuentan: no hay con qué medirlos.
//
// Lo que este dato NO es: la posición de los aviones, que es una estimación, ni la hora programada de nadie.
import { DurableObject } from "cloudflare:workers";
import type { Env } from "../index";
import { estadoNacional, refrescar, type Aviso, type EstadoNacional } from "./nacional";

export const DATO = "vuelos-asur-entrega";
export const CADA_MS = 30_000;
const LATIDO_MS = 75_000;
const DIA_MS = 86_400_000;

type Adjunto = { abierto_ms: number; visible: boolean; visto_ms: number; acks: string[] };
export type Lectura = EstadoNacional & { t: "lectura"; id: string; avisos: Aviso[]; cada_ms: number };
export type MinutoEntregas = { minuto: string; entregas: number; latencia_max_ms: number; primero_ms: number; ultimo_ms: number; eventos: number; latencia_fuente_max_ms: number };

const iso = (ms: number) => new Date(ms).toISOString();
const minutoDe = (ms: number) => iso(Math.floor(ms / 60_000) * 60_000);
/** El instante de un aviso en su fuente: la hora que le pone el tablero o, si el tablero se adelantó a ella, cuando se le vio. */
const instanteDe = (a: Aviso) => Math.min(Date.parse(a.hora!), Date.parse(a.visto_en));

export class VuelosEnVivo extends DurableObject<Env> {
  private sql: SqlStorage;
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    ctx.blockConcurrencyWhile(async () => {
      this.sql.exec("CREATE TABLE IF NOT EXISTS estado (clave TEXT PRIMARY KEY, datos TEXT NOT NULL)");
      this.sql.exec("CREATE TABLE IF NOT EXISTS eventos (id TEXT PRIMARY KEY, base_ms INTEGER, enviado_ms INTEGER NOT NULL, destinatarios INTEGER NOT NULL)");
      this.sql.exec("CREATE TABLE IF NOT EXISTS entregas (minuto TEXT PRIMARY KEY, entregas INTEGER NOT NULL DEFAULT 0, latencia_max_ms INTEGER NOT NULL DEFAULT 0, primero_ms INTEGER, ultimo_ms INTEGER, eventos INTEGER NOT NULL DEFAULT 0, latencia_fuente_max_ms INTEGER NOT NULL DEFAULT 0, reportado INTEGER NOT NULL DEFAULT 0)");
      this.sql.exec("CREATE TABLE IF NOT EXISTS avisos (visto_ms INTEGER NOT NULL, datos TEXT NOT NULL)");
      this.sql.exec("CREATE TABLE IF NOT EXISTS lecturas (leido_ms INTEGER PRIMARY KEY, aeropuertos INTEGER NOT NULL, pedidos INTEGER NOT NULL, fallas INTEGER NOT NULL, avisos INTEGER NOT NULL, mirando INTEGER NOT NULL)");
      this.sql.exec("CREATE TABLE IF NOT EXISTS latencias (ms_llegada INTEGER NOT NULL, latencia_ms INTEGER NOT NULL)");
    });
  }

  private guardado<T>(clave: string): T | null { const r = this.sql.exec<{ datos: string }>("SELECT datos FROM estado WHERE clave = ?", clave).toArray()[0]; return r ? (JSON.parse(r.datos) as T) : null; }
  private guardar(clave: string, valor: unknown): void { this.sql.exec("INSERT OR REPLACE INTO estado (clave, datos) VALUES (?, ?)", clave, JSON.stringify(valor)); }
  private adjunto(ws: WebSocket): Adjunto { return (ws.deserializeAttachment() as Adjunto | null) ?? { abierto_ms: Date.now(), visible: false, visto_ms: 0, acks: [] }; }
  private mirando(ahora: number): WebSocket[] { return this.ctx.getWebSockets().filter((ws) => { const a = this.adjunto(ws); return a.visible && ahora - a.visto_ms <= LATIDO_MS; }); }
  private mandar(ws: WebSocket, m: unknown): boolean { try { ws.send(typeof m === "string" ? m : JSON.stringify(m)); return true; } catch { return false; } }

  /** Conexión de una página. Recibe lo último que se armó, con su hora: es consulta, no entrega. */
  async fetch(_req: Request): Promise<Response> {
    const par = new WebSocketPair();
    const [cliente, servidor] = Object.values(par);
    this.ctx.acceptWebSocket(servidor);
    servidor.serializeAttachment({ abierto_ms: Date.now(), visible: false, visto_ms: 0, acks: [] } satisfies Adjunto);
    const ultima = this.guardado<Lectura>("ultima");
    this.mandar(servidor, { t: "estado", cada_ms: CADA_MS, ultima: ultima ? { ...ultima, avisos: [] } : null });
    return new Response(null, { status: 101, webSocket: cliente });
  }

  async webSocketMessage(ws: WebSocket, mensaje: string | ArrayBuffer): Promise<void> {
    const llegada = Date.now();
    if (typeof mensaje !== "string" || mensaje.length > 200) return;
    let m: { t?: unknown; id?: unknown; visible?: unknown };
    try { m = JSON.parse(mensaje); } catch { return; }
    const adj = this.adjunto(ws);
    if (m.t === "veo") {
      const visible = m.visible === true, yaMiraba = adj.visible && llegada - adj.visto_ms <= LATIDO_MS;
      adj.visible = visible; adj.visto_ms = llegada;
      ws.serializeAttachment(adj);
      // Alguien empezó a mirar (o sigue, y el latido se había detenido): se lee ahora.
      if (visible && (!yaMiraba || (await this.ctx.storage.getAlarm()) === null)) { const programada = await this.ctx.storage.getAlarm(); if (programada === null || programada > llegada + 1_000) await this.ctx.storage.setAlarm(llegada); }
      return;
    }
    if (m.t !== "ack" || typeof m.id !== "string" || !adj.visible || adj.acks.includes(m.id)) return;
    const ev = this.sql.exec<{ base_ms: number | null }>("SELECT base_ms FROM eventos WHERE id = ?", m.id).toArray()[0];
    if (!ev) return;
    adj.acks = [...adj.acks.slice(-15), m.id]; adj.visto_ms = llegada;
    ws.serializeAttachment(adj);
    if (ev.base_ms === null) return; // una lectura sin avisos con hora no entrega nada que medir
    const latencia = Math.max(0, llegada - ev.base_ms);
    this.sql.exec("INSERT INTO entregas (minuto, entregas, latencia_max_ms, primero_ms, ultimo_ms) VALUES (?, 1, ?, ?, ?) ON CONFLICT (minuto) DO UPDATE SET entregas = entregas + 1, latencia_max_ms = MAX(latencia_max_ms, excluded.latencia_max_ms), primero_ms = MIN(COALESCE(primero_ms, excluded.primero_ms), excluded.primero_ms), ultimo_ms = MAX(COALESCE(ultimo_ms, excluded.ultimo_ms), excluded.ultimo_ms)", minutoDe(llegada), latencia, llegada, llegada);
    this.sql.exec("INSERT INTO latencias (ms_llegada, latencia_ms) VALUES (?, ?)", llegada, latencia);
    this.mandar(ws, { t: "latencia", id: m.id, ms: latencia });
  }

  async webSocketClose(): Promise<void> { /* el runtime responde el cierre */ }

  /** El latido: cada 30 segundos mientras alguien mira, se leen los aeropuertos a los que les toca y se entrega lo nuevo. */
  async alarm(): Promise<void> {
    const ahora = Date.now(), mirando = this.mirando(ahora);
    if (!mirando.length) return;
    await this.ctx.storage.setAlarm(ahora + CADA_MS);
    try {
      const r = await refrescar(this.env, ahora);
      const fin = Date.now(), estado = await estadoNacional(this.env, fin);
      const lectura: Lectura = { ...estado, t: "lectura", id: `${fin.toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`, avisos: r.avisos, cada_ms: CADA_MS };
      this.guardar("ultima", lectura);
      this.sql.exec("INSERT OR REPLACE INTO lecturas (leido_ms, aeropuertos, pedidos, fallas, avisos, mirando) VALUES (?, ?, ?, ?, ?, ?)", fin, r.leidos.length, r.pedidos, r.fallas.length, r.avisos.length, mirando.length);
      // Los avisos que se pueden medir: los que traen la hora que les pone su tablero.
      const medibles = r.avisos.filter((a) => a.hora !== null), base = medibles.length ? Math.min(...medibles.map(instanteDe)) : null;
      for (const a of r.avisos) this.sql.exec("INSERT INTO avisos (visto_ms, datos) VALUES (?, ?)", fin, JSON.stringify(a));
      if (medibles.length) this.sql.exec("INSERT INTO entregas (minuto, eventos, latencia_fuente_max_ms) VALUES (?, ?, ?) ON CONFLICT (minuto) DO UPDATE SET eventos = eventos + excluded.eventos, latencia_fuente_max_ms = MAX(latencia_fuente_max_ms, excluded.latencia_fuente_max_ms)", minutoDe(fin), medibles.length, Math.max(...medibles.map((a) => Date.parse(a.visto_en) - instanteDe(a))));
      const msg = JSON.stringify(lectura);
      let enviados = 0;
      for (const ws of mirando) if (this.mandar(ws, msg)) enviados++;
      this.sql.exec("INSERT OR REPLACE INTO eventos (id, base_ms, enviado_ms, destinatarios) VALUES (?, ?, ?, ?)", lectura.id, base, Date.now(), enviados);
    } catch (e) {
      const detalle = String(e instanceof Error ? e.message : e).slice(0, 200);
      for (const ws of mirando) this.mandar(ws, { t: "falla", detalle });
    }
    if (new Date(ahora).getUTCMinutes() === 0 && new Date(ahora).getUTCSeconds() < 30) {
      this.sql.exec("DELETE FROM eventos WHERE enviado_ms < ?", ahora - 2 * DIA_MS);
      this.sql.exec("DELETE FROM latencias WHERE ms_llegada < ?", ahora - 2 * DIA_MS);
      this.sql.exec("DELETE FROM avisos WHERE visto_ms < ?", ahora - 2 * DIA_MS);
      this.sql.exec("DELETE FROM lecturas WHERE leido_ms < ?", ahora - 35 * DIA_MS);
      this.sql.exec("DELETE FROM entregas WHERE minuto < ? AND (reportado = 1 OR entregas = 0)", iso(ahora - 35 * DIA_MS));
    }
  }

  async pendientes(antesDe: string): Promise<MinutoEntregas[]> {
    return this.sql.exec<MinutoEntregas>("SELECT minuto, entregas, latencia_max_ms, primero_ms, ultimo_ms, eventos, latencia_fuente_max_ms FROM entregas WHERE reportado = 0 AND entregas > 0 AND minuto < ? AND minuto >= ? ORDER BY minuto", antesDe, iso(Date.now() - 23 * 3600_000)).toArray();
  }
  async marcarReportados(minutos: string[]): Promise<void> { for (const m of minutos) this.sql.exec("UPDATE entregas SET reportado = 1 WHERE minuto = ?", m); }
  async minutos(desde: string, hasta: string): Promise<{ minuto: string; entregas: number; latencia_max_ms: number; eventos: number; latencia_fuente_max_ms: number; reportado: number }[]> {
    const corte = iso(Math.floor(Date.now() / 60_000) * 60_000 - 120_000);
    return this.sql.exec<{ minuto: string; entregas: number; latencia_max_ms: number; eventos: number; latencia_fuente_max_ms: number; reportado: number }>("SELECT minuto, entregas, latencia_max_ms, eventos, latencia_fuente_max_ms, reportado FROM entregas WHERE entregas > 0 AND minuto >= ? AND minuto < ? AND minuto < ? ORDER BY minuto", desde, hasta, corte).toArray();
  }

  /** La cara pública: la comprobación del pulso (§8 bis), las cifras y los avisos de la última hora. */
  async cifras(): Promise<{ ultimo_refresco: string | null; refrescos_ultima_hora: number; mirando: number; conexiones: number; lecturas_24h: { lecturas: number; pedidos: number; fallas: number }; latencia_24h: { n: number; p50_ms: number | null; p95_ms: number | null; max_ms: number | null }; avisos: Aviso[] }> {
    const ahora = Date.now(), corte = iso(Math.floor(ahora / 60_000) * 60_000 - 120_000);
    const h = this.sql.exec<{ n: number | null }>("SELECT SUM(entregas) AS n FROM entregas WHERE minuto >= ? AND minuto < ?", iso(ahora - 3600_000), corte).one();
    const u = this.sql.exec<{ u: number | null }>("SELECT MAX(ultimo_ms) AS u FROM entregas WHERE minuto < ?", corte).one().u;
    const lat = this.sql.exec<{ l: number }>("SELECT latencia_ms AS l FROM latencias WHERE ms_llegada >= ? ORDER BY latencia_ms", ahora - DIA_MS).toArray().map((x) => x.l);
    const q = (p: number) => (lat.length ? lat[Math.min(lat.length - 1, Math.floor(p * lat.length))] : null);
    const l = this.sql.exec<{ n: number | null; p: number | null; f: number | null }>("SELECT COUNT(*) AS n, SUM(pedidos) AS p, SUM(fallas) AS f FROM lecturas WHERE leido_ms >= ?", ahora - DIA_MS).one();
    return {
      ultimo_refresco: u ? iso(u) : null, refrescos_ultima_hora: h.n ?? 0, mirando: this.mirando(ahora).length, conexiones: this.ctx.getWebSockets().length,
      lecturas_24h: { lecturas: l.n ?? 0, pedidos: l.p ?? 0, fallas: l.f ?? 0 },
      latencia_24h: { n: lat.length, p50_ms: q(0.5), p95_ms: q(0.95), max_ms: lat.length ? lat[lat.length - 1] : null },
      avisos: this.sql.exec<{ datos: string }>("SELECT datos FROM avisos WHERE visto_ms >= ? ORDER BY visto_ms DESC LIMIT 60", ahora - 3600_000).toArray().map((x) => JSON.parse(x.datos) as Aviso),
    };
  }
}

const stub = (env: Env) => env.VUELOS_EN_VIVO.getByName("mexico");
export const conectarVuelos = (env: Env, req: Request) => stub(env).fetch(req);
export const cifrasVuelos = (env: Env) => stub(env).cifras();
export const minutosVuelos = (env: Env, desde: string, hasta: string) => stub(env).minutos(desde, hasta);
export const pendientesVuelos = (env: Env, antesDe: string) => stub(env).pendientes(antesDe);
export const marcarVuelosReportados = (env: Env, minutos: string[]) => stub(env).marcarReportados(minutos);

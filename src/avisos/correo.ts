// Avisos de reforma por correo. Quien quiere enterarse de las reformas a una ley (o a todas) deja su correo en el sitio,
// acepta el aviso de privacidad (datosmexico.org/privacidad#avisos) y confirma con un clic en el correo que le llega (doble
// confirmación: sin ella no se le vuelve a escribir). Desde entonces, cada vez que el Diario Oficial publica una reforma,
// una ley nueva, una abrogación o una fe de erratas de esa ley (src/avisos/avisos.ts), se le manda un correo con la nota del
// DOF; cada correo trae su liga para darse de baja (también de un clic, RFC 8058).
//
// Datos personales: solo el correo y la ley elegida, en una base aparte (datosmexico-newsletter, la del boletín), nunca en
// la de la plataforma. Los tokens se guardan como su SHA-256: el token en claro solo viaja en el correo. El envío sale por
// el servicio de correo de Cloudflare desde avisos@datosmexico.org (dominio con SPF, DKIM y DMARC p=reject).
import { OpenAPIRoute, contentJson } from "chanfana";
import { z } from "zod";
import type { AppContext, Env } from "../index";
import { fila, filas } from "../lib/db";
import { ErrorHttp } from "../lib/errores";
import { urlNota } from "../dof/fuente";

const SITIO = "https://datosmexico.org";
const API = "https://api.datosmexico.org";
const DE = { email: "avisos@datosmexico.org", name: "Datos México · Avisos de reforma" };
const RESPONDER = "contacto@datosmexico.org";
const CORREO = /^[^\s@<>()",;:\\[\]]{1,64}@[^\s@<>()",;:\\[\]]+\.[a-z]{2,}$/i;
const MAX_CONFIRMACIONES_DIA = 3, POR_TURNO = 25, AVISOS_POR_CORREO = 30;
const TIPO: Record<string, string> = { reforma: "Reforma", expide: "Ley nueva", abroga: "Abrogación", fe_de_erratas: "Fe de erratas", aclaracion: "Aclaración", sentencia: "Sentencia" };

type Suscripcion = { id: number; correo: string; ley: string; estado: string; token_baja: string; avisado_hasta: string | null; envios_confirmacion: number; ultimo_envio_confirmacion: string | null };
type Aviso = { nota: number; clave: string; nombre: string; tipo: string; fecha: string; titulo: string; visto_en: string };
type Correo = { to: string; from: { email: string; name: string }; replyTo?: string; subject: string; text: string; html: string; headers?: Record<string, string> };
type Enviador = { send(m: Correo): Promise<unknown> };

const hex = (b: ArrayBuffer) => Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, "0")).join("");
const huella = async (t: string) => hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t)));
const token = () => { const b = new Uint8Array(24); crypto.getRandomValues(b); return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join(""); };
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const FECHA = new Intl.DateTimeFormat("es-MX", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const fechaLarga = (f: string) => FECHA.format(new Date(`${f}T12:00:00Z`));
export const normalizarCorreo = (c: string) => c.trim().toLowerCase();
export const esCorreo = (c: string) => c.length <= 254 && CORREO.test(c);

/** Las ligas de cada correo: confirmar (página del sitio que pide el clic) y darse de baja (página o de un clic). */
const ligaConfirmar = (t: string) => `${SITIO}/avisos/correo#confirmar=${t}`;
const ligaBaja = (t: string) => `${SITIO}/avisos/correo#baja=${t}`;
const ligaBajaUnClic = (t: string) => `${API}/api/v1/avisos/correo/baja?t=${t}`;

function marco(cuerpoHtml: string, pie: string): string {
  return `<!doctype html><html lang="es"><body style="margin:0;padding:24px;background:#f6f5f1;font-family:Georgia,'Times New Roman',serif;color:#1f2a24">` +
    `<div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e3e0d6;border-radius:12px;padding:28px">` +
    `<p style="margin:0 0 18px;font:600 13px/1.4 Arial,Helvetica,sans-serif;letter-spacing:.08em;text-transform:uppercase;color:#2f5d46">Datos México · Avisos de reforma</p>` +
    cuerpoHtml +
    `<p style="margin:28px 0 0;padding-top:16px;border-top:1px solid #e3e0d6;font:12px/1.5 Arial,Helvetica,sans-serif;color:#6b7068">${pie}</p>` +
    `</div></body></html>`;
}
const boton = (url: string, texto: string) => `<p style="margin:22px 0"><a href="${esc(url)}" style="display:inline-block;background:#2f5d46;color:#ffffff;text-decoration:none;font:600 15px/1 Arial,Helvetica,sans-serif;padding:13px 20px;border-radius:8px">${esc(texto)}</a></p>`;
const parrafo = (t: string) => `<p style="margin:0 0 12px;font:16px/1.55 Georgia,'Times New Roman',serif">${t}</p>`;

/** El correo que pide confirmar. */
export function correoDeConfirmacion(nombreLey: string, t: string): { asunto: string; texto: string; html: string } {
  const que = nombreLey === "*" ? "cualquier ley federal de la biblioteca" : `la ${nombreLey}`.replace(/^la (Ley|Constitución)/, "la $1").replace(/^la (Código|Reglamento|Estatuto)/, "el $1");
  const asunto = nombreLey === "*" ? "Confirma tus avisos de reforma" : `Confirma tus avisos de reforma: ${nombreLey}`.slice(0, 180);
  const texto = [
    `Pediste recibir un correo cada vez que el Diario Oficial de la Federación publique una reforma a ${que}.`,
    "",
    `Para empezar, confirma aquí: ${ligaConfirmar(t)}`,
    "",
    "Si no lo pediste, ignora este correo: sin tu confirmación no te volveremos a escribir.",
    "",
    `Aviso de privacidad: ${SITIO}/privacidad#avisos`,
    "Datos México · datosmexico.org",
  ].join("\n");
  const html = marco(
    parrafo(`Pediste recibir un correo cada vez que el <i>Diario Oficial de la Federación</i> publique una reforma a ${esc(que)}.`) +
    boton(ligaConfirmar(t), "Confirmar mis avisos") +
    parrafo(`<span style="color:#6b7068;font-size:14px">Si no lo pediste, ignora este correo: sin tu confirmación no te volveremos a escribir.</span>`),
    `<a href="${SITIO}/privacidad#avisos" style="color:#6b7068">Aviso de privacidad</a> · Datos México · datosmexico.org`,
  );
  return { asunto, texto, html };
}

/** El aviso: las notas del DOF nuevas de la ley (o de todas), con su liga oficial y la ley en la biblioteca. */
export function correoDeAviso(avisos: Aviso[], ley: string, nombreLey: string, t: string): { asunto: string; texto: string; html: string } {
  const uno = avisos.length === 1 ? avisos[0] : null;
  const asunto = (uno ? `${TIPO[uno.tipo] ?? "Aviso"}: ${uno.nombre} · DOF ${fechaLarga(uno.fecha)}` : `${avisos.length} avisos de reforma · DOF ${fechaLarga(avisos[avisos.length - 1].fecha)}`).slice(0, 200);
  const de = ley === "*" ? "las leyes federales de la biblioteca" : nombreLey;
  const texto = [
    uno ? `El Diario Oficial de la Federación publicó:` : `El Diario Oficial de la Federación publicó ${avisos.length} notas sobre ${de}:`,
    "",
    ...avisos.flatMap((a) => [
      `${TIPO[a.tipo] ?? "Aviso"} · ${a.nombre} · ${fechaLarga(a.fecha)}`,
      a.titulo.length > 600 ? `${a.titulo.slice(0, 600)}…` : a.titulo,
      `Nota en el DOF: ${urlNota(a.nota, a.fecha)}`,
      ...(a.clave ? [`La ley en la biblioteca: ${SITIO}/leyes?ley=${encodeURIComponent(a.clave)}`] : []),
      "",
    ]),
    "Lo que vale es lo publicado en el Diario Oficial. La Cámara de Diputados integra cada reforma al texto vigente días después; la biblioteca lo actualiza en cuanto lo publica.",
    "",
    `Recibes este correo porque te suscribiste a los avisos de ${de}. Darte de baja: ${ligaBaja(t)}`,
    `Aviso de privacidad: ${SITIO}/privacidad#avisos`,
  ].join("\n");
  const html = marco(
    parrafo(uno ? "El <i>Diario Oficial de la Federación</i> publicó:" : `El <i>Diario Oficial de la Federación</i> publicó ${avisos.length} notas sobre ${esc(de)}:`) +
    avisos.map((a) => `<div style="margin:16px 0;padding:14px 16px;border-left:3px solid #c9a227;background:#faf8f2">` +
      `<p style="margin:0 0 6px;font:600 12px/1.4 Arial,Helvetica,sans-serif;letter-spacing:.06em;text-transform:uppercase;color:#6b7068">${esc(TIPO[a.tipo] ?? "Aviso")} · ${esc(fechaLarga(a.fecha))}</p>` +
      `<p style="margin:0 0 8px;font:600 16px/1.4 Georgia,'Times New Roman',serif">${esc(a.nombre)}</p>` +
      `<p style="margin:0 0 10px;font:14px/1.5 Georgia,'Times New Roman',serif;color:#3b443e">${esc(a.titulo.length > 600 ? `${a.titulo.slice(0, 600)}…` : a.titulo)}</p>` +
      `<p style="margin:0;font:14px/1.5 Arial,Helvetica,sans-serif"><a href="${esc(urlNota(a.nota, a.fecha))}" style="color:#2f5d46">Nota en el DOF</a>` +
      (a.clave ? ` · <a href="${SITIO}/leyes?ley=${encodeURIComponent(a.clave)}" style="color:#2f5d46">La ley en la biblioteca</a>` : "") + `</p></div>`).join("") +
    parrafo(`<span style="color:#6b7068;font-size:14px">Lo que vale es lo publicado en el Diario Oficial. La Cámara de Diputados integra cada reforma al texto vigente días después; la biblioteca lo actualiza en cuanto lo publica.</span>`),
    `Recibes este correo porque te suscribiste a los avisos de ${esc(de)}. <a href="${esc(ligaBaja(t))}" style="color:#6b7068">Darte de baja</a> · <a href="${SITIO}/privacidad#avisos" style="color:#6b7068">Aviso de privacidad</a>`,
  );
  return { asunto, texto, html };
}

/** Alta (o nueva solicitud): queda pendiente y se manda el correo de confirmación. La respuesta es la misma en todos los
 *  casos (nueva, pendiente, ya confirmada, dada de baja): quien llama no se entera de si un correo ya estaba suscrito. */
export async function suscribir(env: Env, correo: string, ley: string, ahora: Date, enviador?: Enviador): Promise<"enviado" | "ya" | "limite"> {
  const db = env.DB_CORREOS!, T = ahora.toISOString();
  const nombre = ley === "*" ? "*" : (await fila<{ nombre: string }>(env.DB_PLATAFORMA, "SELECT nombre FROM leyes WHERE clave = ? AND retirada_en IS NULL", [ley]))?.nombre;
  if (!nombre) throw new ErrorHttp(422, "esa ley no está en la biblioteca; ver /api/v1/leyes");
  const s = await fila<Suscripcion>(db, "SELECT * FROM avisos_suscripciones WHERE correo = ? AND ley = ?", [correo, ley]);
  if (s?.estado === "confirmado") return "ya";
  const hoy = T.slice(0, 10), mismoDia = s?.ultimo_envio_confirmacion?.slice(0, 10) === hoy;
  if (s && mismoDia && s.envios_confirmacion >= MAX_CONFIRMACIONES_DIA) return "limite";
  const t = token(), tBaja = s?.token_baja ?? await huella(token());
  if (s) await db.prepare("UPDATE avisos_suscripciones SET estado = 'pendiente', token_confirmar = ?, consentimiento_en = ?, baja_en = NULL, ultimo_envio_confirmacion = ?, envios_confirmacion = ? WHERE id = ?").bind(await huella(t), T, T, mismoDia ? s.envios_confirmacion + 1 : 1, s.id).run();
  else await db.prepare("INSERT INTO avisos_suscripciones (correo, ley, estado, token_confirmar, token_baja, consentimiento_en, creada_en, ultimo_envio_confirmacion, envios_confirmacion) VALUES (?, ?, 'pendiente', ?, ?, ?, ?, ?, 1)").bind(correo, ley, await huella(t), tBaja, T, T, T).run();
  const m = correoDeConfirmacion(nombre, t);
  const e = enviador ?? env.CORREO;
  if (!e) throw new ErrorHttp(503, "el envío de correo no está disponible");
  await e.send({ to: correo, from: DE, replyTo: RESPONDER, subject: m.asunto, text: m.texto, html: m.html });
  return "enviado";
}

/** Confirmar: desde ahora se avisa lo que llegue (no lo anterior). */
export async function confirmar(env: Env, t: string, ahora: Date): Promise<{ ley: string; nombre: string } | null> {
  const db = env.DB_CORREOS!, h = await huella(t);
  const s = await fila<Suscripcion>(db, "SELECT * FROM avisos_suscripciones WHERE token_confirmar = ?", [h]);
  if (!s) return null;
  const ultimo = await fila<{ v: string | null }>(env.DB_PLATAFORMA, "SELECT MAX(visto_en || '|' || printf('%012d', nota)) AS v FROM leyes_avisos");
  await db.prepare("UPDATE avisos_suscripciones SET estado = 'confirmado', confirmada_en = ?, token_confirmar = NULL, avisado_hasta = COALESCE(avisado_hasta, ?) WHERE id = ?").bind(ahora.toISOString(), ultimo?.v ?? "", s.id).run();
  const nombre = s.ley === "*" ? "Todas las leyes federales" : (await fila<{ nombre: string }>(env.DB_PLATAFORMA, "SELECT nombre FROM leyes WHERE clave = ?", [s.ley]))?.nombre ?? s.ley;
  return { ley: s.ley, nombre };
}

/** Baja: deja de escribírsele de inmediato; el correo queda bloqueado (sin uso) como lo dice el aviso de privacidad. */
export async function darDeBaja(env: Env, t: string, ahora: Date): Promise<boolean> {
  const db = env.DB_CORREOS!;
  // La liga trae el token en claro; en la base está su huella. Las ligas viejas de confirmación también sirven para la baja.
  const h = await huella(t);
  const r = await db.prepare("UPDATE avisos_suscripciones SET estado = 'baja', baja_en = ?, token_confirmar = NULL WHERE (token_baja = ? OR token_confirmar = ?) AND estado != 'baja'").bind(ahora.toISOString(), h, h).run();
  return (r.meta?.changes ?? 0) > 0 || !!(await fila(db, "SELECT 1 FROM avisos_suscripciones WHERE token_baja = ?", [h]));
}

/** Un turno: a cada suscripción confirmada con avisos nuevos, un correo con todos ellos. Nunca lanza. */
export async function enviarAvisosPorCorreo(env: Env, ahora: Date, o: { enviador?: Enviador } = {}): Promise<string> {
  const db = env.DB_CORREOS, e = o.enviador ?? env.CORREO;
  if (!db || !e) return "nada";
  try {
    const ultimo = (await fila<{ v: string | null }>(env.DB_PLATAFORMA, "SELECT MAX(visto_en || '|' || printf('%012d', nota)) AS v FROM leyes_avisos"))?.v;
    if (!ultimo) return "nada";
    const subs = await filas<Suscripcion>(db, "SELECT * FROM avisos_suscripciones WHERE estado = 'confirmado' AND (avisado_hasta IS NULL OR avisado_hasta < ?) ORDER BY avisado_hasta LIMIT ?", [ultimo, POR_TURNO]);
    const hechas: string[] = [];
    for (const s of subs) {
      const desde = s.avisado_hasta ?? "";
      const avisos = await filas<Aviso>(env.DB_PLATAFORMA,
        `SELECT nota, clave, nombre, tipo, fecha, titulo, visto_en FROM leyes_avisos WHERE (visto_en || '|' || printf('%012d', nota)) > ? AND (visto_en || '|' || printf('%012d', nota)) <= ? ${s.ley === "*" ? "" : "AND clave = ?"} ORDER BY visto_en, nota LIMIT ?`,
        s.ley === "*" ? [desde, ultimo, AVISOS_POR_CORREO] : [desde, ultimo, s.ley, AVISOS_POR_CORREO]);
      // Hasta dónde quedó revisada: el último aviso mandado o, si no hubo de su ley, el último que existe.
      const hasta = avisos.length === AVISOS_POR_CORREO ? `${avisos.at(-1)!.visto_en}|${String(avisos.at(-1)!.nota).padStart(12, "0")}` : ultimo;
      if (avisos.length) {
        const nombre = s.ley === "*" ? "*" : avisos[0].nombre;
        // La liga de baja lleva un token nuevo cada vez (su huella reemplaza la anterior): el de la base nunca sale en claro.
        const t = token();
        await db.prepare("UPDATE avisos_suscripciones SET token_baja = ? WHERE id = ?").bind(await huella(t), s.id).run();
        const m = correoDeAviso(avisos, s.ley, nombre, t);
        try {
          await e.send({ to: s.correo, from: DE, replyTo: RESPONDER, subject: m.asunto, text: m.texto, html: m.html, headers: { "List-Unsubscribe": `<${ligaBajaUnClic(t)}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } });
          await db.prepare("INSERT INTO avisos_envios (suscripcion, avisos, enviado_en, resultado) VALUES (?, ?, ?, 'enviado')").bind(s.id, avisos.map((a) => a.nota).join(","), ahora.toISOString()).run();
          hechas.push(`${s.id}: ${avisos.length} avisos`);
        } catch (x) {
          const msg = String(x instanceof Error ? x.message : x).slice(0, 200);
          await db.prepare("INSERT INTO avisos_envios (suscripcion, avisos, enviado_en, resultado) VALUES (?, ?, ?, ?)").bind(s.id, avisos.map((a) => a.nota).join(","), ahora.toISOString(), `error: ${msg}`).run();
          hechas.push(`${s.id}: ${msg}`);
          continue; // se reintenta el siguiente turno
        }
      }
      await db.prepare("UPDATE avisos_suscripciones SET avisado_hasta = ? WHERE id = ?").bind(hasta, s.id).run();
    }
    return hechas.length ? hechas.join("; ") : "nada";
  } catch (x) { return `error: ${String(x instanceof Error ? x.message : x).slice(0, 200)}`; }
}

// Las rutas (las usa el sitio; cada una responde lo mismo pase lo que pase con el correo, para no revelar quién está suscrito).
const RESP_429 = { "429": { description: "Demasiadas solicitudes.", ...contentJson(z.object({ detail: z.string() })) } };
const Ok = z.object({ ok: z.boolean(), detalle: z.string() });

export class AvisosCorreoSuscribir extends OpenAPIRoute {
  schema = {
    tags: ["avisos"], operationId: "avisos_correo_suscribir", summary: "Recibir por correo los avisos de reforma de una ley",
    description: "Alta en los avisos por correo de la ley `ley` (su clave en /api/v1/leyes, o `*` para todas). `acepto` debe ser `true`: quien se suscribe aceptó el aviso de privacidad (https://datosmexico.org/privacidad#avisos). Llega un correo para confirmar; sin confirmación no se envía nada más. La respuesta es la misma si el correo ya estaba suscrito.",
    request: { body: contentJson(z.object({ correo: z.string().max(254), ley: z.string().max(80), acepto: z.literal(true) })) },
    responses: { "200": { description: "Recibido.", ...contentJson(Ok) }, "422": { description: "Correo o ley no válidos, o sin aceptar el aviso de privacidad." }, ...RESP_429 },
  };
  async handle(c: AppContext) {
    const b = await c.req.json().catch(() => ({})) as { correo?: unknown; ley?: unknown; acepto?: unknown };
    if (b.acepto !== true) throw new ErrorHttp(422, "hace falta aceptar el aviso de privacidad");
    const correo = normalizarCorreo(String(b.correo ?? "")), ley = String(b.ley ?? "").trim();
    if (!esCorreo(correo)) throw new ErrorHttp(422, "ese correo no es válido");
    if (!(ley === "*" || /^[a-z0-9_.-]{1,80}$/i.test(ley))) throw new ErrorHttp(422, "esa ley no está en la biblioteca");
    if (!c.env.DB_CORREOS) throw new ErrorHttp(503, "los avisos por correo no están disponibles");
    await suscribir(c.env, correo, ley, new Date());
    return { ok: true, detalle: "Si el correo es válido, te llegará un mensaje para confirmar." };
  }
}

export class AvisosCorreoConfirmar extends OpenAPIRoute {
  schema = {
    tags: ["avisos"], operationId: "avisos_correo_confirmar", summary: "Confirmar una suscripción a los avisos por correo",
    request: { body: contentJson(z.object({ token: z.string().regex(/^[0-9a-f]{48}$/) })) },
    responses: { "200": { description: "Confirmada (o la liga ya no sirve).", ...contentJson(Ok.extend({ ley: z.string().nullable(), nombre: z.string().nullable() })) }, ...RESP_429 },
  };
  async handle(c: AppContext) {
    const b = await c.req.json().catch(() => ({})) as { token?: unknown };
    const t = String(b.token ?? "");
    if (!/^[0-9a-f]{48}$/.test(t) || !c.env.DB_CORREOS) return { ok: false, detalle: "Esa liga no es válida o ya se usó.", ley: null, nombre: null };
    const r = await confirmar(c.env, t, new Date());
    return r ? { ok: true, detalle: "Listo: te avisaremos de cada reforma.", ley: r.ley, nombre: r.nombre } : { ok: false, detalle: "Esa liga no es válida o ya se usó.", ley: null, nombre: null };
  }
}

export class AvisosCorreoBaja extends OpenAPIRoute {
  schema = {
    tags: ["avisos"], operationId: "avisos_correo_baja", summary: "Darse de baja de los avisos por correo",
    description: "Con el token de la liga de baja (en el cuerpo, o en `t` para la baja de un clic de los programas de correo, RFC 8058).",
    // Sin esquema de cuerpo: la baja de un clic llega como formulario («List-Unsubscribe=One-Click»), no como JSON.
    request: { query: z.object({ t: z.string().optional() }) },
    responses: { "200": { description: "Dado de baja.", ...contentJson(Ok) }, ...RESP_429 },
  };
  async handle(c: AppContext) {
    const b = c.req.query("t") ? {} : await c.req.json().catch(() => ({})) as { token?: unknown };
    const t = String(c.req.query("t") ?? (b as { token?: unknown }).token ?? "");
    if (!/^[0-9a-f]{48}$/.test(t) || !c.env.DB_CORREOS) return { ok: false, detalle: "Esa liga no es válida." };
    const ok = await darDeBaja(c.env, t, new Date());
    return { ok, detalle: ok ? "Listo: ya no te escribiremos." : "Esa liga no es válida." };
  }
}

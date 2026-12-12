// Avisos del pulso por correo. Una sola cosa: cuando la cara pública de un dato deja de coincidir con lo que su sistema
// reporta tres comprobaciones seguidas (PULSO.md §7 bis: el momento en que un dato en clase la pierde), el pulso se lo dice
// a quien lo opera. Nació del 12 de diciembre de 2026: la emisión de BPM Stream estuvo siete horas y veinte minutos fuera
// de clase sin que nadie lo viera, porque el pulso la sacó, como debía, y no le avisó a nadie.
//
// Un correo por racha, no uno por comprobación: sale en la tercera falla seguida y no se repite mientras la racha dure. Un
// dato que entra y sale de clase por su propio reloj (su ventana ya no cumple, pero su cara pública dice lo mismo que
// reportó) no avisa: eso es la regla trabajando, no una falla.
// Gratis: Cloudflare no cobra los envíos a una dirección de destino verificada de la misma cuenta. Sin el enlace `AVISOS`
// o sin el secreto `AVISOS_PARA` (la dirección no va en este repositorio, que es público) no se manda nada.
import { EmailMessage } from "cloudflare:email";
import type { Env } from "../index";

/** Un dato cuya cara pública acaba de fallar por tercera vez seguida. `clase` es la que tenía al fallar. */
export type Falla = { sistema: string; dato: string; nombre: string; clase: string; desde: string; resultado: string; detalle: string | null };

const DE = "avisos@datosmexico.org";
const EN_CLASE = new Set(["DPM", "DPS", "DPMS"]);
const codifica = new TextEncoder();
const b64 = (s: string) => { let bin = ""; for (const c of codifica.encode(s)) bin += String.fromCharCode(c); return btoa(bin); };

/** El asunto y el texto del aviso: qué dato falló, qué le pasa a su clase, qué vio el pulso y dónde comprobarlo. */
/** `prueba`: el aviso lo pidió alguien a mano para comprobar que el correo llega; lo dice el asunto y la primera línea. */
export function textoDelAviso(fallas: Falla[], prueba = false, base = "https://api.datosmexico.org/dpm/v1"): { asunto: string; texto: string } {
  const uno = fallas.length === 1 ? fallas[0] : null;
  const caen = fallas.filter((f) => EN_CLASE.has(f.clase)).length;
  const asunto = uno
    ? `Protocolo DPM: ${uno.sistema}/${uno.dato} ${EN_CLASE.has(uno.clase) ? "sale de clase" : "dejó de coincidir"}`
    : `Protocolo DPM: ${fallas.length} datos dejaron de coincidir${caen ? ` (${caen} ${caen === 1 ? "sale" : "salen"} de clase)` : ""}`;
  const texto = [
    ...(prueba ? ["ESTO ES UNA PRUEBA del canal de avisos, pedida a mano: no hay ninguna falla. Así se ve un aviso de verdad:", ""] : []),
    `La cara pública de ${uno ? "un dato" : `${fallas.length} datos`} lleva tres comprobaciones seguidas sin coincidir con lo que su sistema le reporta al pulso.`,
    "",
    ...fallas.flatMap((f) => [
      `${f.sistema}/${f.dato} · ${f.nombre}`,
      EN_CLASE.has(f.clase) ? `  Estaba en ${f.clase}: el pulso lo saca de clase.` : "  No estaba en clase.",
      `  Tercera falla seguida: ${f.desde} (${f.resultado === "sin-respuesta" ? "su comprobación no respondió" : "no coincide"}).`,
      `  Lo que vio el pulso: ${f.detalle || "sin detalle"}`,
      `  Sus comprobaciones: ${base}/datos/${f.sistema}/${f.dato}/comprobaciones`,
      "",
    ]),
    "Lo más común: el sistema dejó de reportar (su cara pública sigue al día y el pulso no recibe nada) o su dirección de comprobación dejó de responder.",
    "Cuando la comprobación vuelve a coincidir, el dato recupera solo su clase. Este aviso no se repite mientras la falla siga.",
    "",
    `Estado vivo: ${base}/estado`,
  ].join("\n");
  return { asunto: prueba ? `PRUEBA · ${asunto}` : asunto, texto };
}

/** Correo de texto en UTF-8, armado a mano: asunto y cuerpo van en base64 para que los acentos lleguen bien. */
function crudo(para: string, asunto: string, texto: string): string {
  return [
    `From: Pulso del Protocolo DPM <${DE}>`,
    `To: ${para}`,
    `Subject: =?UTF-8?B?${b64(asunto)}?=`,
    `Message-ID: <${crypto.randomUUID()}@datosmexico.org>`,
    `Date: ${new Date().toUTCString().replace("GMT", "+0000")}`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=utf-8",
    "Content-Transfer-Encoding: base64",
    "",
    b64(texto).replace(/(.{76})/g, "$1\r\n"),
  ].join("\r\n");
}

/** Manda el aviso de las fallas de esta comprobación. Dice qué pasó: «enviado», «sin destino» (no hay a quién) o por qué no salió. */
export async function avisarFallas(env: Env, fallas: Falla[], prueba = false): Promise<string> {
  if (fallas.length === 0) return "sin fallas";
  const para = env.AVISOS_PARA?.trim();
  if (!env.AVISOS || !para) return "sin destino";
  const { asunto, texto } = textoDelAviso(fallas, prueba);
  try {
    await env.AVISOS.send(new EmailMessage(DE, para, crudo(para, asunto, texto)));
    return "enviado";
  } catch (e) {
    console.error("pulso: no salió el aviso", e instanceof Error ? e.message : e);
    return `no salió: ${String(e instanceof Error ? e.message : e).slice(0, 160)}`;
  }
}

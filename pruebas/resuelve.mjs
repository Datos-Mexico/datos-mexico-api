// Gancho de resolución para correr las pruebas con Node, sin compilar: el código del Worker importa sin extensión
// (`from "../lib/db"`), como lo resuelve el empaquetador de wrangler. Aquí se prueba primero tal cual y después con `.ts`.
// `cloudflare:workers` solo existe dentro de workerd; para las pruebas basta una clase vacía de la que heredar.
const CLOUDFLARE = "data:text/javascript,export class DurableObject { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }";
// `cloudflare:email` tampoco existe fuera de workerd: para las pruebas, un sobre que solo guarda lo que le dan.
const CORREO = "data:text/javascript,export class EmailMessage { constructor(from, to, raw) { this.from = from; this.to = to; this.raw = raw; } }";
export async function resolve(specifier, context, nextResolve) {
  if (specifier === "cloudflare:workers") return { url: CLOUDFLARE, shortCircuit: true };
  if (specifier === "cloudflare:email") return { url: CORREO, shortCircuit: true };
  try { return await nextResolve(specifier, context); } catch (e) {
    if (!specifier.startsWith(".") || /\.[cm]?[jt]s$/.test(specifier)) throw e;
    try { return await nextResolve(`${specifier}.ts`, context); } catch { return nextResolve(`${specifier}/index.ts`, context); }
  }
}

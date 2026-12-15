// Lo poco de `node:crypto` que usa el Worker: huellas por partes (SHA-1 y SHA-256). Workers lo ofrece con la bandera
// `nodejs_compat` (wrangler.jsonc) y Node lo trae de fábrica, así que las pruebas usan el mismo código.
declare module "node:crypto" {
  interface Huella { update(datos: Uint8Array): Huella; digest(): Uint8Array }
  export function createHash(algoritmo: "sha1" | "sha256"): Huella;
}

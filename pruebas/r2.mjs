// Un almacén de archivos (R2) de mentira para las pruebas, en memoria. Cubre lo que usa el código del Worker que se prueba:
// put(), get(), head() y delete(), con sus metadatos.
export function r2() {
  const objetos = new Map();
  const vista = (clave, o) => ({ key: clave, size: o.bytes.length, httpMetadata: o.httpMetadata, customMetadata: o.customMetadata });
  return {
    objetos,
    async put(clave, valor, opciones = {}) {
      // Un flujo se lee entero, como lo hace R2; si se corta, el objeto no se crea.
      if (valor && typeof valor.getReader === "function") {
        const partes = [], lector = valor.getReader();
        for (;;) { const { done, value } = await lector.read(); if (done) break; partes.push(value); }
        valor = Buffer.concat(partes.map((p) => Buffer.from(p.buffer, p.byteOffset, p.byteLength)));
      }
      const bytes = typeof valor === "string" ? new TextEncoder().encode(valor) : new Uint8Array(valor instanceof ArrayBuffer ? valor : valor.buffer ? valor.buffer.slice(valor.byteOffset, valor.byteOffset + valor.byteLength) : valor);
      const o = { bytes: bytes.slice(), httpMetadata: opciones.httpMetadata ?? {}, customMetadata: opciones.customMetadata ?? {} };
      objetos.set(clave, o); return vista(clave, o);
    },
    async head(clave) { const o = objetos.get(clave); return o ? vista(clave, o) : null; },
    async get(clave) {
      const o = objetos.get(clave); if (!o) return null;
      return { ...vista(clave, o), body: o.bytes, arrayBuffer: async () => o.bytes.buffer.slice(0), text: async () => new TextDecoder().decode(o.bytes) };
    },
    async delete(clave) { objetos.delete(clave); },
  };
}

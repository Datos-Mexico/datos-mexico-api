// La insignia viva del Protocolo DPM (INSIGNIA.md): la sirve el pulso y dice solo lo que el pulso sabe.
import type { Clase } from "./comun";

const ANCHO_CARACTER = 6.4, RELLENO = 10, ALTO = 20;
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function textoInsignia(estado: "declarada" | "verificada", clase: Clase | null): string {
  // 0.12.0: la clase se muestra desde que el pulso la confirma, con adhesión declarada o verificada.
  return clase ?? (estado === "declarada" ? "adhesión declarada" : "adhesión verificada");
}
export function svgInsignia(derecha: string, estado: "declarada" | "verificada", clase: Clase | null): string {
  const izquierda = "Protocolo DPM";
  const wi = Math.round(izquierda.length * ANCHO_CARACTER + RELLENO * 2);
  const wd = Math.round(derecha.length * ANCHO_CARACTER + RELLENO * 2);
  const color = clase ? "#166534" : estado === "declarada" ? "#6b7280" : "#1d4ed8";
  const titulo = `Sistema adherido al Protocolo DPM de Datos México: ${derecha}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${wi + wd}" height="${ALTO}" role="img" aria-label="${esc(titulo)}">
<title>${esc(titulo)}</title>
<rect width="${wi}" height="${ALTO}" fill="#111111"/>
<rect x="${wi}" width="${wd}" height="${ALTO}" fill="${color}"/>
<g fill="#ffffff" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" font-size="11" text-anchor="middle">
<text x="${wi / 2}" y="14">${esc(izquierda)}</text>
<text x="${wi + wd / 2}" y="14">${esc(derecha)}</text>
</g>
</svg>
`;
}

/**
 * La versión mínima (estilo=minima): un punto y el nombre del protocolo, sin fondo, para pies de página sobrios. Dice lo
 * mismo que la completa y la sirve el mismo pulso: el punto es verde con datos en clase, y solo entonces se agrega la clase
 * al texto; sin datos en clase, gris con adhesión declarada y azul con adhesión verificada. Nunca dice «DPM» a secas: eso parecería una clase.
 */
export function svgInsigniaMinima(estado: "declarada" | "verificada", clase: Clase | null, tono: "claro" | "oscuro" = "claro"): string {
  const texto = clase ? `Protocolo DPM · ${clase}` : "Protocolo DPM";
  const punto = clase ? "#16a34a" : estado === "declarada" ? "#9ca3af" : "#3b82f6";
  const tinta = tono === "oscuro" ? "#c9cfd8" : "#6b7280";
  const ancho = Math.round(12 + texto.length * 6.1);
  const titulo = `Sistema adherido al Protocolo DPM de Datos México: ${textoInsignia(estado, clase)}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${ancho}" height="14" role="img" aria-label="${esc(titulo)}">
<title>${esc(titulo)}</title>
<circle cx="3.5" cy="7" r="3" fill="${punto}"/>
<text x="11" y="10.5" fill="${tinta}" font-family="ui-monospace,SFMono-Regular,Menlo,Consolas,monospace" font-size="10" letter-spacing="0.3">${esc(texto)}</text>
</svg>
`;
}

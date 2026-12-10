// Cache-Control por prefijo, igual que el CacheControlMiddleware del legacy.
import type { MiddlewareHandler } from "hono";
const PREFIJOS_NO_STORE = ["/api/v1/auth", "/api/v1/personas", "/api/v1/nombramientos", "/api/v1/ingest", "/api/v1/admin", "/api/v1/demo"];
function valor(path: string, metodo: string): string | null {
  if (PREFIJOS_NO_STORE.some((p) => path.startsWith(p))) return "no-store";
  // Archivos de una corrida de la malla del clima: no cambian nunca (la corrida nueva tiene otra dirección).
  if (/^\/api\/v1\/clima\/malla\/[a-z]+\/\d{10}\/[a-z]+$/.test(path)) return "public, max-age=604800, immutable";
  // Cuadros del satélite: una hora fija del pasado, la imagen no cambia.
  if (/^\/api\/v1\/clima\/satelite\/[a-z]+\/\d{12}$/.test(path)) return "public, max-age=604800, immutable";
  // Aeronaves, día por día: la imagen y el instante de un día fijan su propia caché (su dirección lleva la huella); la lista
  // de días y el resumen cambian una vez al día.
  if (/^\/api\/v1\/aeronaves\/dias\/[^/]+\/(corredores|instante)$/.test(path)) return null;
  if (path.startsWith("/api/v1/aeronaves/dias")) return "public, max-age=300";
  // Aeronaves: el dato cambia cada 90 s; una caché corta para que quien lo mira no lo vea más viejo de lo que es.
  if (path.startsWith("/api/v1/aeronaves")) return "public, max-age=15";
  // Focos de calor: la fuente cambia cada hora y el observatorio pregunta cada 5 minutos.
  if (path.startsWith("/api/v1/focos")) return "public, max-age=60";
  // ECOBICI: la fuente cambia cada 11 s y el observatorio vuelve cada 20: una caché más corta que el refresco.
  if (path.startsWith("/api/v1/ecobici")) return "public, max-age=10";
  // Barcos en Veracruz: la lista se lee cada 5 minutos. Los muelles no cambian; el resumen del año, una vez por hora.
  if (path === "/api/v1/barcos/veracruz/muelles") return "public, max-age=3600";
  // Barcos por radar: la imagen de una pasada fija su propia caché (su dirección lleva la huella); lo demás cambia cuando
  // llega una pasada nueva, cada tres días.
  if (/^\/api\/v1\/barcos\/veracruz\/radar\/[^/]+\/imagen$/.test(path)) return null;
  if (path.startsWith("/api/v1/barcos/veracruz/radar")) return "public, max-age=300";
  if (path === "/api/v1/barcos/veracruz/resumen") return "public, max-age=900";
  if (path.startsWith("/api/v1/barcos")) return "public, max-age=60";
  // Vuelos del AICM: el tablero se lee cada 5 minutos.
  if (path.startsWith("/api/v1/vuelos")) return "public, max-age=60";
  // Quién usa el observatorio: la cuenta de asistentes se pone al día cada 30 s; los días de personas, una vez al día.
  if (path === "/api/v1/uso/personas") return "public, max-age=300";
  if (path.startsWith("/api/v1/uso")) return "public, max-age=30";
  // Pulso DPM (§9): lecturas públicas con caché de 60 s; los reportes y la administración nunca se guardan.
  if (path.startsWith("/api/v1/clima") || path.startsWith("/api/v1/sismos") || path.startsWith("/api/v1/fuentes")) return "public, max-age=60";
  // La serie del pulso (lo que llegó minuto a minuto): se guarda 20 s, para que una vista en vivo no la vea más vieja.
  if (path === "/dpm/v1/serie") return "public, max-age=20";
  if (path.startsWith("/dpm/v1")) return metodo === "GET" && !path.startsWith("/dpm/v1/admin") ? "public, max-age=60" : "no-store";
  // el catálogo y las fichas de los cubos cambian con cada despliegue: caché corta para que el explorador vea los cubos nuevos pronto
  if (path === "/api/v1/cubos" || /^\/api\/v1\/cubos\/[^/]+$/.test(path)) return "public, max-age=300";
  if (path.includes("/catalogos/") || path.startsWith("/api/v1/sectores")) return "public, max-age=3600";
  if (path.startsWith("/api/v1/dashboard")) return "public, max-age=3600";
  if (path.startsWith("/api/v1/analytics")) return "public, max-age=900";
  if (path.startsWith("/api/v1/enigh") || path.startsWith("/api/v1/comparativo") || path.startsWith("/api/v1/consar") || path.startsWith("/api/v1/enoe") || path.startsWith("/api/v1/inegi") || path.startsWith("/api/v1/bie") || path.startsWith("/api/v1/denue") || path.startsWith("/api/v1/censo2020") || path.startsWith("/api/v1/anuies") || path.startsWith("/api/v1/unam") || path.startsWith("/api/v1/cubos")) return "public, max-age=3600";
  if (path.includes("/servidores/")) return "public, max-age=300";
  return null;
}
export const cacheControl: MiddlewareHandler = async (c, next) => {
  await next();
  if (c.res.status === 101) return; // WebSocket (entrega en vivo): la respuesta de cambio de protocolo no lleva caché
  const v = valor(new URL(c.req.url).pathname, c.req.method);
  if (!v) return;
  c.res.headers.set("Cache-Control", v);
  if (v !== "no-store") {
    const vary = (c.res.headers.get("Vary") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
    if (!vary.some((s) => s.toLowerCase() === "origin")) vary.push("Origin");
    c.res.headers.set("Vary", vary.join(", "));
  }
};

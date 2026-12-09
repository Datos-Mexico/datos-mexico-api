// Lo que se le dice a una persona de cada aeronave: quién la opera, qué modelo es y qué ruta suele volar.
//
// La aeronave solo transmite su indicativo de llamada («VOI1047») y su tipo («A21N»). Lo demás sale de una tabla abierta que
// se arma una vez (`scripts/tablas_aereas.mjs`, de `vradarserver/standing-data`, CC0 1.0): no se le pide nada a nadie mientras
// la aeronave vuela. La ruta es la habitual de ese indicativo según voluntarios, no la del día según la aerolínea: se llama
// «ruta habitual» y así se publica.
//
// Qué no sale. La matrícula, nunca. La dirección ICAO tampoco: en su lugar va un identificador que solo sirve ese día. Y el
// indicativo solo si es de un operador (tres letras y número): una aeronave particular suele transmitir su matrícula como
// indicativo, y eso sería publicarla.
import type { Aeronave } from "./fuente";
import TABLAS from "./tablas";

type Tablas = { fuente: { nombre: string; url: string; licencia: string; version: string; fecha: string }; aerolineas: Record<string, [string, string | null]>; aeropuertos: Record<string, [string | null, string, string | null, string | null, number, number, number]>; tipos: Record<string, string>; rutas: Record<string, string> };
const T = TABLAS as Tablas;
export const TABLAS_FUENTE = T.fuente;
/** Las tablas completas, para quien necesite buscar en ellas por nombre (el tablero nacional de vuelos). */
export const TABLAS_AEREAS = T;
export const TABLAS_ATRIBUCION = `Aerolínea, modelo y ruta habitual: ${T.fuente.nombre} (${T.fuente.licencia}), versión del ${T.fuente.fecha.slice(0, 10)}`;

/** Una posición cuenta como viva si tenía a lo más 15 segundos cuando la fuente la entregó. Más vieja, la aeronave se sigue
 *  mostrando donde se le vio por última vez, apagada, y no cuenta para ningún reloj. */
export const FRESCA_S = 15;

export type Aeropuerto = { icao: string; iata: string | null; nombre: string; ciudad: string | null; pais: string | null; lat: number; lon: number; /** Altura de la pista sobre el nivel del mar, en pies. */ elev_ft: number };
export type Vista = {
  /** Identificador de la aeronave para este día. No es su dirección ICAO ni permite llegar a ella. */
  id: string;
  vuelo: string | null;
  aerolinea: { codigo: string; nombre: string; iata: string | null } | null;
  /** Número de vuelo comercial, con el código de dos letras de la aerolínea («Y41047»): así lo escriben los tableros. */
  vuelo_comercial: string | null;
  tipo: string | null; modelo: string | null;
  lat: number; lon: number; alt_ft: number | null; en_tierra: boolean; vel_kt: number | null; rumbo: number | null; vertical_fpm: number | null;
  posicion_en: string; edad_s: number; viva: boolean;
  /** Códigos OACI de la ruta habitual del indicativo, en orden; `tramo` es el índice del aeropuerto del que salió este tramo. */
  ruta: { escalas: string[]; tramo: number } | null;
};

const INDICATIVO = /^([A-Z]{3})(\d{1,4}[A-Z]{0,2})$/;
const RAD = Math.PI / 180;
/** Distancia sobre la esfera, en kilómetros. */
export function distanciaKm(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const dLat = (b.lat - a.lat) * RAD, dLon = (b.lon - a.lon) * RAD;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371.0088 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function aeropuerto(icao: string): Aeropuerto | null {
  const a = T.aeropuertos[icao];
  return a ? { icao, iata: a[0], nombre: a[1], ciudad: a[2], pais: a[3], lat: a[4], lon: a[5], elev_ft: a[6] ?? 0 } : null;
}

/** La ruta habitual de un indicativo. Si tiene escalas, el tramo es el que menos rodeo le pide a la posición de la aeronave. */
export function rutaHabitual(vuelo: string, lat: number, lon: number): Vista["ruta"] {
  const escalas = T.rutas[vuelo]?.split("-");
  if (!escalas || escalas.length < 2) return null;
  const puntos = escalas.map(aeropuerto);
  if (puntos.some((p) => p === null)) return null;
  let tramo = 0, menor = Infinity;
  for (let i = 0; i + 1 < puntos.length; i++) {
    const a = puntos[i]!, b = puntos[i + 1]!, rodeo = distanciaKm(a, { lat, lon }) + distanciaKm({ lat, lon }, b) - distanciaKm(a, b);
    if (rodeo < menor) { menor = rodeo; tramo = i; }
  }
  return { escalas, tramo };
}

export function vistaDe(a: Aeronave, id: string): Vista {
  const m = a.vuelo ? INDICATIVO.exec(a.vuelo) : null;
  const linea = m ? T.aerolineas[m[1]] : undefined;
  // Sin dígito inicial repetido: «VOI0047» y «VOI47» son el mismo vuelo en el tablero.
  const numero = m ? m[2].replace(/^0+(?=\d)/, "") : null;
  return {
    id, vuelo: m ? a.vuelo : null,
    aerolinea: m && linea ? { codigo: m[1], nombre: linea[0], iata: linea[1] } : null,
    vuelo_comercial: m && linea?.[1] ? `${linea[1]}${numero}` : null,
    tipo: a.tipo, modelo: a.tipo ? T.tipos[a.tipo] ?? null : null,
    lat: a.lat, lon: a.lon, alt_ft: a.alt_ft, en_tierra: a.en_tierra, vel_kt: a.vel_kt, rumbo: a.rumbo, vertical_fpm: a.vertical_fpm,
    posicion_en: a.posicion_en, edad_s: Math.round(a.edad_s * 10) / 10, viva: a.edad_s <= FRESCA_S,
    ruta: m ? rutaHabitual(a.vuelo!, a.lat, a.lon) : null,
  };
}

/** Los aeropuertos que nombra una lista de aeronaves, una sola vez cada uno. */
export function aeropuertosDe(vistas: Vista[]): Record<string, Omit<Aeropuerto, "icao">> {
  const out: Record<string, Omit<Aeropuerto, "icao">> = {};
  for (const v of vistas) for (const icao of v.ruta?.escalas ?? []) if (!out[icao]) { const a = aeropuerto(icao); if (a) { const { icao: _, ...resto } = a; out[icao] = resto; } }
  return out;
}

// El camino de verdad de cada ruta.
//
// El tablero nacional dibuja cada vuelo sobre el camino más corto entre sus dos aeropuertos. Un avión no vuela así: sale por
// donde lo manda la salida de su aeropuerto, sigue aerovías y llega dando la vuelta que le toque. Aquí vive la manera de
// decir cuánto se aparta de la línea recta un vuelo en cada parte de su ruta, y de aprenderlo de vuelos de verdad: los que la
// red de receptores oyó en días anteriores (el archivo diario de adsb.lol, que procesa `scripts/rutas_reales.mjs`).
//
// Cómo se guarda. De cada ruta (origen-destino), el desvío lateral usual, en kilómetros, en cada uno de 24 tramos iguales
// del camino: positivo a la derecha del rumbo, negativo a la izquierda. Es la mediana de los vuelos que se oyeron en ese
// tramo. Donde no se oyó ninguno (hay regiones sin receptores) se une lo que se sabe de un lado con lo que se sabe del otro:
// un avión no vuelve de golpe a la línea recta. Hacia cada aeropuerto baja a cero. Además, la velocidad de crucero usual de
// la ruta y, si se oyó algún vuelo de pista a pista, cuántos minutos dura en el aire.
//
// Sigue siendo una estimación: es por dónde suelen ir los vuelos de esa ruta, no por dónde va el de hoy.

export const TRAMOS = 24;
export type Perfil = {
  /** Vuelos de los que se aprendió algo de esta ruta. */
  n: number;
  /** Desvío lateral usual en cada tramo, en kilómetros (derecha, positivo). Cero donde no se oyó ninguno. */
  desvio: number[];
  /** Cuántos minutos dura en el aire, de mediana, y de cuántos vuelos oídos de pista a pista sale. `null` si de ninguno. */
  dura_min: number | null; n_dura: number;
  /** A qué velocidad sobre el suelo van en crucero los vuelos de esta ruta (km/h, mediana), y de cuántos sale. Cambia con el
   *  viento: de ida no es la misma que de vuelta. `null` si no se midió. */
  vel_kmh: number | null; n_vel: number;
};
export type Punto = { lat: number; lon: number };

const RAD = Math.PI / 180, R_KM = 6371.0088;
const rumbo = (a: Punto, b: Punto) => Math.atan2(Math.sin((b.lon - a.lon) * RAD) * Math.cos(b.lat * RAD), Math.cos(a.lat * RAD) * Math.sin(b.lat * RAD) - Math.sin(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.cos((b.lon - a.lon) * RAD));
const angular = (a: Punto, b: Punto) => 2 * Math.asin(Math.min(1, Math.sqrt(Math.sin(((b.lat - a.lat) * RAD) / 2) ** 2 + Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.sin(((b.lon - a.lon) * RAD) / 2) ** 2)));

/** Dónde cae un punto respecto de la ruta de `a` a `b`: qué fracción del camino lleva (0 en `a`, 1 en `b`; puede salirse) y
 *  cuántos kilómetros se aparta de él (derecha, positivo). */
export function proyectar(a: Punto, b: Punto, p: Punto): { f: number; desvio_km: number } {
  const d12 = angular(a, b), d13 = angular(a, p);
  if (d12 < 1e-9) return { f: 0, desvio_km: 0 };
  const dif = rumbo(a, p) - rumbo(a, b), lateral = Math.asin(Math.max(-1, Math.min(1, Math.sin(d13) * Math.sin(dif))));
  const alLargo = Math.acos(Math.max(-1, Math.min(1, Math.cos(d13) / Math.cos(lateral)))) * (Math.cos(dif) >= 0 ? 1 : -1);
  return { f: alLargo / d12, desvio_km: lateral * R_KM };
}

/** El punto de la ruta de `a` a `b` que queda a la fracción `f`, corrido `desvio_km` hacia su derecha. */
export function desplazar(a: Punto, b: Punto, f: number, desvio_km: number): Punto {
  const d = angular(a, b);
  if (d < 1e-9) return a;
  const f1 = a.lat * RAD, l1 = a.lon * RAD, f2 = b.lat * RAD, l2 = b.lon * RAD;
  const A = Math.sin((1 - f) * d) / Math.sin(d), B = Math.sin(f * d) / Math.sin(d);
  const x = A * Math.cos(f1) * Math.cos(l1) + B * Math.cos(f2) * Math.cos(l2), y = A * Math.cos(f1) * Math.sin(l1) + B * Math.cos(f2) * Math.sin(l2), z = A * Math.sin(f1) + B * Math.sin(f2);
  const p = { lat: Math.atan2(z, Math.sqrt(x * x + y * y)) / RAD, lon: Math.atan2(y, x) / RAD };
  if (Math.abs(desvio_km) < 0.05) return p;
  // Hacia la derecha del rumbo que lleva en ese punto (o hacia la izquierda, si el desvío es negativo).
  const hacia = (f < 0.999 ? rumbo(p, b) : rumbo(a, p)) + (Math.PI / 2) * Math.sign(desvio_km), c = Math.abs(desvio_km) / R_KM, fp = p.lat * RAD;
  const lat = Math.asin(Math.sin(fp) * Math.cos(c) + Math.cos(fp) * Math.sin(c) * Math.cos(hacia));
  return { lat: lat / RAD, lon: p.lon + Math.atan2(Math.sin(hacia) * Math.sin(c) * Math.cos(fp), Math.cos(c) - Math.sin(fp) * Math.sin(lat)) / RAD };
}

/** El desvío usual de un perfil a la fracción `f` del camino: entre el centro de un tramo y el del siguiente, lo que toque; y
 *  en las dos puntas baja a cero, porque el vuelo sale de un aeropuerto y llega al otro. */
export function desvioEn(desvio: number[], f: number): number {
  if (!(f > 0 && f < 1) || desvio.length === 0) return 0;
  const n = desvio.length, x = f * n - 0.5, i = Math.floor(x), t = x - i;
  const v = (k: number) => (k < 0 || k >= n ? 0 : desvio[k]);
  return i < 0 ? v(0) * (f * n * 2) : i >= n - 1 ? v(n - 1) * ((1 - f) * n * 2) : v(i) * (1 - t) + v(i + 1) * t;
}

const mediana = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

/** Lo que se va juntando de una ruta mientras se leen vuelos: de cada tramo, el desvío de cada vuelo que pasó por él. */
export type Acopio = { n: number; porTramo: number[][]; duras: number[]; vels: number[] };
export const acopioVacio = (): Acopio => ({ n: 0, porTramo: Array.from({ length: TRAMOS }, () => []), duras: [], vels: [] });

/** Suma un vuelo al acopio de su ruta: sus puntos (ya proyectados) y, si se le oyó de pista a pista, cuánto duró. */
export function sumarVuelo(ac: Acopio, puntos: { f: number; desvio_km: number }[], dura_min: number | null, vel_kmh: number | null = null): void {
  const mios: number[][] = Array.from({ length: TRAMOS }, () => []);
  for (const p of puntos) if (p.f >= 0 && p.f < 1) mios[Math.floor(p.f * TRAMOS)].push(p.desvio_km);
  let alguno = false;
  mios.forEach((xs, i) => { if (xs.length) { ac.porTramo[i].push(mediana(xs)); alguno = true; } });
  if (!alguno) return;
  ac.n++;
  if (dura_min !== null) ac.duras.push(dura_min);
  if (vel_kmh !== null) ac.vels.push(vel_kmh);
}

/** Llena los tramos sin dato: entre dos que se conocen, lo que va de uno a otro; antes del primero y después del último, lo
 *  que va de cero (el aeropuerto) al más cercano que se conoce. */
export function unir(valores: (number | null)[]): number[] {
  const n = valores.length, sabidos = valores.map((v, i) => (v === null ? -1 : i)).filter((i) => i >= 0);
  if (!sabidos.length) return valores.map(() => 0);
  return valores.map((v, i) => {
    if (v !== null) return v;
    const antes = sabidos.filter((k) => k < i).pop(), despues = sabidos.find((k) => k > i);
    if (antes === undefined) return (valores[despues!]! * (i + 0.5)) / (despues! + 0.5);            // del aeropuerto de salida al primer tramo conocido
    if (despues === undefined) return (valores[antes]! * (n - i - 0.5)) / (n - antes - 0.5);       // del último conocido al aeropuerto de llegada
    return valores[antes]! + ((valores[despues]! - valores[antes]!) * (i - antes)) / (despues - antes);
  });
}

/** El perfil que sale de un acopio: la mediana de cada tramo (unidos los que no tienen dato), y las de la duración y la velocidad. */
export function perfilDe(ac: Acopio): Perfil {
  const vels = ac.vels ?? [];
  return {
    n: ac.n, desvio: unir(ac.porTramo.map((xs) => (xs.length ? mediana(xs) : null))).map((v) => Math.round(v * 10) / 10),
    dura_min: ac.duras.length ? Math.round(mediana(ac.duras) * 10) / 10 : null, n_dura: ac.duras.length,
    vel_kmh: vels.length ? Math.round(mediana(vels)) : null, n_vel: vels.length,
  };
}

// En qué entidad cae un punto, según los contornos del Marco Geoestadístico 2025 del INEGI (src/focos/entidades.ts, que
// genera scripts/focos_entidades.py). Los contornos van simplificados con una tolerancia de 100 metros, estado por estado, así
// que junto a un borde pueden encimarse dos o no cubrir ninguno. La regla es fija:
//   1. Si el punto cae dentro de un contorno, es de esa entidad. Si cae dentro de dos, gana la de clave menor.
//   2. Si no cae dentro de ninguno pero está a 100 metros o menos de alguno, es de la entidad más cercana y se marca `borde`.
//   3. Si no, está fuera de las 32 entidades: otro país o el mar.
// Con esta regla, un punto a más de 200 metros de todo borde recibe la misma entidad que con los contornos íntegros
// (pruebas/focos.test.mjs lo comprueba con 5,500 puntos de control). A 200 metros o menos puede diferir, y es menos que el
// píxel de los instrumentos que detectan los focos (375 m en VIIRS, 1 km en MODIS).
export type Asignada = { clave: string; nombre: string; borde: boolean };
type Caja = [number, number, number, number]; // lon mínima, lat mínima, lon máxima, lat máxima
type Poligono = { caja: Caja; anillos: Float64Array[] };
type Entidad = { clave: string; nombre: string; caja: Caja; poligonos: Poligono[] };
export type Territorio = { edicion: string; tolerancia_m: number; entidades: { clave: string; nombre: string }[]; entidadDe: (lon: number, lat: number) => Asignada | null };

const M_POR_GRADO_LAT = 110_574;
const M_POR_GRADO_LON_ECUADOR = 111_320;

function decodificar(anillo: number[], escala: number): Float64Array {
  const out = new Float64Array(anillo.length);
  let x = 0, y = 0;
  for (let i = 0; i < anillo.length; i += 2) { x += anillo[i]; y += anillo[i + 1]; out[i] = x / escala; out[i + 1] = y / escala; }
  return out;
}
function cajaDe(a: Float64Array): Caja {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < a.length; i += 2) { if (a[i] < x0) x0 = a[i]; if (a[i] > x1) x1 = a[i]; if (a[i + 1] < y0) y0 = a[i + 1]; if (a[i + 1] > y1) y1 = a[i + 1]; }
  return [x0, y0, x1, y1];
}
const une = (a: Caja, b: Caja): Caja => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
const enCaja = (c: Caja, lon: number, lat: number, mx: number, my: number) => lon >= c[0] - mx && lon <= c[2] + mx && lat >= c[1] - my && lat <= c[3] + my;

/** Punto en anillo por cruce de rayos. El anillo va como [lon, lat, lon, lat…] y se cierra solo. */
function enAnillo(a: Float64Array, lon: number, lat: number): boolean {
  let dentro = false;
  for (let i = 0, j = a.length - 2; i < a.length; j = i, i += 2) {
    const xi = a[i], yi = a[i + 1], xj = a[j], yj = a[j + 1];
    if ((yi > lat) !== (yj > lat) && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) dentro = !dentro;
  }
  return dentro;
}
const enPoligono = (p: Poligono, lon: number, lat: number) => enAnillo(p.anillos[0], lon, lat) && !p.anillos.slice(1).some((h) => enAnillo(h, lon, lat));

/** Distancia en metros del punto al anillo, con la escala local de grados a metros (suficiente para decidir 100 m). */
function metrosAlAnillo(a: Float64Array, lon: number, lat: number, kx: number): number {
  let mejor = Infinity;
  for (let i = 0, j = a.length - 2; i < a.length; j = i, i += 2) {
    const ax = (a[j] - lon) * kx, ay = (a[j + 1] - lat) * M_POR_GRADO_LAT, bx = (a[i] - lon) * kx, by = (a[i + 1] - lat) * M_POR_GRADO_LAT;
    const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
    const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l2));
    const px = ax + t * dx, py = ay + t * dy, d2 = px * px + py * py;
    if (d2 < mejor) mejor = d2;
  }
  return Math.sqrt(mejor);
}

let cargado: Promise<Territorio> | null = null;
/** Carga los contornos la primera vez que hacen falta (son 286 KB: no se cargan al arrancar el Worker). */
export function territorio(): Promise<Territorio> {
  cargado ??= import("./entidades").then(({ CODIFICADAS, EDICION, ESCALA, TOLERANCIA_M }) => {
    const entidades: Entidad[] = CODIFICADAS.map(([clave, nombre, poligonos]) => {
      const ps = poligonos.map((anillos) => { const dec = anillos.map((a) => decodificar(a, ESCALA)); return { caja: cajaDe(dec[0]), anillos: dec }; });
      return { clave, nombre, caja: ps.map((p) => p.caja).reduce(une), poligonos: ps };
    }).sort((a, b) => a.clave.localeCompare(b.clave));
    const entidadDe = (lon: number, lat: number): Asignada | null => {
      if (!Number.isFinite(lon) || !Number.isFinite(lat)) return null;
      const kx = M_POR_GRADO_LON_ECUADOR * Math.cos((lat * Math.PI) / 180);
      const mx = TOLERANCIA_M / kx, my = TOLERANCIA_M / M_POR_GRADO_LAT;
      let cerca: { e: Entidad; m: number } | null = null;
      for (const e of entidades) {
        if (!enCaja(e.caja, lon, lat, mx, my)) continue;
        for (const p of e.poligonos) {
          if (!enCaja(p.caja, lon, lat, mx, my)) continue;
          if (enPoligono(p, lon, lat)) return { clave: e.clave, nombre: e.nombre, borde: false };
          for (const a of p.anillos) { const m = metrosAlAnillo(a, lon, lat, kx); if (m <= TOLERANCIA_M && (!cerca || m < cerca.m)) cerca = { e, m }; }
        }
      }
      return cerca ? { clave: cerca.e.clave, nombre: cerca.e.nombre, borde: true } : null;
    };
    return { edicion: EDICION, tolerancia_m: TOLERANCIA_M, entidades: entidades.map(({ clave, nombre }) => ({ clave, nombre })), entidadDe };
  });
  return cargado;
}

// En qué entidad y en qué municipio cae un punto, según los contornos del Marco Geoestadístico 2025 del INEGI
// (src/focos/entidades.ts y src/focos/municipios/, que genera scripts/focos_territorio.py). Los contornos van simplificados con
// una tolerancia de 100 metros, polígono por polígono, así que junto a un borde pueden encimarse dos o no cubrir ninguno.
// La regla es fija y es la misma para las dos capas:
//   1. Si el punto cae dentro de un contorno, es de esa pieza. Si cae dentro de dos, gana la de clave menor.
//   2. Si no cae dentro de ninguno pero está a 100 metros o menos de alguno, es de la pieza más cercana y se marca `borde`.
//   3. Si no, está fuera: otro país o el mar.
// Con esta regla, un punto a más de 200 metros de todo borde recibe la misma pieza que con los contornos íntegros
// (pruebas/focos.test.mjs lo comprueba con 7,000 puntos de control). A 200 metros o menos puede diferir, y es menos que el
// píxel de los instrumentos que detectan los focos (375 m en VIIRS, 1 km en MODIS).
//
// El municipio se busca solo entre los de la entidad ya asignada, para que entidad y municipio nunca se contradigan; si el
// punto no cae en ninguno ni a 100 metros, se le da el más cercano de esa entidad, marcado `borde`.
export type Asignada = { clave: string; nombre: string; borde: boolean };
export type Hallada = { clave: string; borde: boolean };
type Caja = [number, number, number, number]; // lon mínima, lat mínima, lon máxima, lat máxima
type Poligono = { caja: Caja; anillos: Float64Array[] };
type Pieza = { clave: string; caja: Caja; poligonos: Poligono[] };
type Buscar = (lon: number, lat: number, siempre?: boolean) => Hallada | null;
export type Territorio = {
  edicion: string; tolerancia_m: number; entidades: { clave: string; nombre: string }[];
  entidadDe: (lon: number, lat: number) => Asignada | null;
  /** Los municipios de una entidad (se cargan la primera vez que se piden). Devuelve la clave geoestadística de cinco dígitos. */
  municipiosDe: (entidad: string) => Promise<(lon: number, lat: number) => Hallada | null>;
};

const M_POR_GRADO_LAT = 110_574;
const M_POR_GRADO_LON_ECUADOR = 111_320;

/** Decodifica un contorno: base64 → enteros de longitud variable (zigzag + varint) → polígonos con sus anillos en grados. */
function decodificar(texto: string, escala: number): Poligono[] {
  const bin = atob(texto);
  let i = 0;
  const entero = (): number => {
    let z = 0, peso = 1, b: number;
    do { b = bin.charCodeAt(i++); z += (b & 0x7f) * peso; peso *= 128; } while (b & 0x80);
    return z % 2 ? -(z + 1) / 2 : z / 2;
  };
  const poligonos: Poligono[] = [];
  for (let p = entero(); p > 0; p--) {
    const anillos: Float64Array[] = [];
    for (let a = entero(); a > 0; a--) {
      const n = entero(), anillo = new Float64Array(n * 2);
      let x = 0, y = 0;
      for (let k = 0; k < n; k++) { x += entero(); y += entero(); anillo[2 * k] = x / escala; anillo[2 * k + 1] = y / escala; }
      anillos.push(anillo);
    }
    poligonos.push({ caja: cajaDe(anillos[0]), anillos });
  }
  return poligonos;
}
function cajaDe(a: Float64Array): Caja {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < a.length; i += 2) { if (a[i] < x0) x0 = a[i]; if (a[i] > x1) x1 = a[i]; if (a[i + 1] < y0) y0 = a[i + 1]; if (a[i + 1] > y1) y1 = a[i + 1]; }
  return [x0, y0, x1, y1];
}
const une = (a: Caja, b: Caja): Caja => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
const enCaja = (c: Caja, lon: number, lat: number, mx: number, my: number) => lon >= c[0] - mx && lon <= c[2] + mx && lat >= c[1] - my && lat <= c[3] + my;
const pieza = (clave: string, texto: string, escala: number): Pieza => { const poligonos = decodificar(texto, escala); return { clave, caja: poligonos.map((p) => p.caja).reduce(une), poligonos }; };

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

/** Una capa de piezas (entidades, o los municipios de una entidad) con la regla de arriba. Con `siempre`, si el punto no cae en
 *  ninguna ni a la distancia de tolerancia, devuelve la más cercana. Las piezas van ordenadas por clave. */
function capa(piezas: Pieza[], toleranciaM: number): Buscar {
  return (lon, lat, siempre = false) => {
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) return null;
    const kx = M_POR_GRADO_LON_ECUADOR * Math.cos((lat * Math.PI) / 180);
    const mx = toleranciaM / kx, my = toleranciaM / M_POR_GRADO_LAT;
    let cerca: { clave: string; m: number } | null = null;
    for (const e of piezas) {
      if (!enCaja(e.caja, lon, lat, mx, my)) continue;
      for (const p of e.poligonos) {
        if (!enCaja(p.caja, lon, lat, mx, my)) continue;
        if (enPoligono(p, lon, lat)) return { clave: e.clave, borde: false };
        for (const a of p.anillos) { const m = metrosAlAnillo(a, lon, lat, kx); if (m <= toleranciaM && (!cerca || m < cerca.m)) cerca = { clave: e.clave, m }; }
      }
    }
    if (!cerca && siempre) {
      for (const e of piezas) for (const p of e.poligonos) { const m = metrosAlAnillo(p.anillos[0], lon, lat, kx); if (!cerca || m < cerca.m) cerca = { clave: e.clave, m }; }
    }
    return cerca ? { clave: cerca.clave, borde: true } : null;
  };
}

let cargado: Promise<Territorio> | null = null;
/** Carga los contornos la primera vez que hacen falta: no se evalúan al arrancar el Worker. */
export function territorio(): Promise<Territorio> {
  cargado ??= Promise.all([import("./entidades"), import("./entidades-nombres")]).then(([{ CODIFICADAS, EDICION, ESCALA, TOLERANCIA_M }, { ENTIDADES }]) => {
    const nombre = new Map(ENTIDADES);
    const buscar = capa(CODIFICADAS.map(([clave, texto]) => pieza(clave, texto, ESCALA)).sort((a, b) => a.clave.localeCompare(b.clave)), TOLERANCIA_M);
    const municipios = new Map<string, Promise<(lon: number, lat: number) => Hallada | null>>();
    return {
      edicion: EDICION, tolerancia_m: TOLERANCIA_M, entidades: ENTIDADES.map(([clave, n]) => ({ clave, nombre: n })),
      entidadDe: (lon, lat) => { const h = buscar(lon, lat); return h ? { clave: h.clave, nombre: nombre.get(h.clave) ?? h.clave, borde: h.borde } : null; },
      municipiosDe: (entidad) => {
        let m = municipios.get(entidad);
        if (!m) {
          m = import("./municipios/indice").then(async ({ CARGAR }) => {
            const cargar = CARGAR[entidad];
            if (!cargar) return () => null;
            const b = capa((await cargar()).MUNICIPIOS.map(([clave, texto]) => pieza(entidad + clave, texto, ESCALA)).sort((x, y) => x.clave.localeCompare(y.clave)), TOLERANCIA_M);
            return (lon: number, lat: number) => b(lon, lat, true);
          });
          municipios.set(entidad, m);
        }
        return m;
      },
    };
  });
  return cargado;
}

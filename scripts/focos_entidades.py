# /// script
# requires-python = ">=3.11"
# dependencies = ["pyarrow", "shapely>=2.1", "pyproj", "numpy"]
# ///
"""Contornos de las 32 entidades para cruzar cada foco de calor con su estado (src/focos/).

De la capa «ent» del Marco Geoestadístico 2025 del INEGI (áreas geoestadísticas estatales, corte julio de 2025; la misma que
la API custodia íntegra en R2, scripts/mg_2025.py) salen tres archivos:

  - src/focos/entidades.ts: los contornos simplificados con una tolerancia de 100 metros y pasados a longitud y latitud.
    El Worker los usa para decir en qué estado cae cada foco. Con su regla de borde, el desacuerdo posible con los
    contornos íntegros queda a 200 metros o menos de un borde: menos que el píxel del instrumento (375 m en VIIRS, 1 km
    en MODIS), así que el error que introduce es menor que el de la propia posición del foco.
  - src/focos/entidades-nombres.ts: clave y nombre de cada entidad, tal como los da el INEGI.
  - pruebas/datos/focos-puntos.json: puntos de control con el estado que les toca según los contornos ÍNTEGROS del INEGI y
    su distancia al borde más cercano. Las pruebas comparan contra ellos lo que responde el Worker (pruebas/focos.test.mjs).

La simplificación se hace estado por estado sobre la proyección original (ITRF2008, Cónica Conforme de Lambert, EPSG:6372, en
metros). Entre dos estados vecinos quedan por eso franjas de menos de 200 m de ancho que se enciman o que no cubre ninguno;
el Worker las resuelve con una regla fija (src/focos/territorio.ts) y la prueba mide que a más de 200 m de todo borde no hay
un solo desacuerdo.

Uso:  uv run scripts/focos_entidades.py            (o data/.venv/bin/python con pyproj instalado)
Lee data/mg/capas/ent/NN.parquet del repositorio principal; si no están, --capas <carpeta>.
"""
import argparse, glob, json, pathlib, random, sys
import numpy as np, pyarrow as pa, pyarrow.parquet as pq, shapely
from pyproj import Transformer

RAIZ = pathlib.Path(__file__).resolve().parent.parent
TOLERANCIA_M = 100          # tolerancia de la simplificación, en metros
ESCALA = 10_000             # las coordenadas se guardan en diezmilésimas de grado (unos 11 m)
PUNTOS_AL_AZAR = 4_000      # puntos de control repartidos en la caja que contiene al país
PUNTOS_DE_BORDE = 1_500     # puntos de control junto a los bordes, que es donde puede haber desacuerdo
SEMILLA = 20261206
EDICION = "Marco Geoestadístico 2025 (INEGI), áreas geoestadísticas estatales, corte julio de 2025"

def leer(carpeta: pathlib.Path):
    archivos = sorted(glob.glob(str(carpeta / "[0-9][0-9].parquet")))
    if len(archivos) != 32: sys.exit(f"se esperaban 32 archivos de entidad en {carpeta} y hay {len(archivos)}")
    ents = []
    for f in archivos:
        t = pq.read_table(f)
        nombre = t.column("nomgeo").cast(pa.binary()).to_pylist()[0]
        try: nombre = nombre.decode("utf-8")
        except UnicodeDecodeError: nombre = nombre.decode("latin-1")  # el INEGI entrega algunos nombres en Latin-1
        ents.append((t.column("cve_ent").to_pylist()[0], nombre, shapely.from_wkb(t.column("geometria_wkb").to_pylist()[0])))
    return ents

def partes(g): return list(g.geoms) if g.geom_type == "MultiPolygon" else [g]

def codificar(anillo_xy, a_grados):
    """Un anillo en metros → enteros en diezmilésimas de grado: el primer par absoluto y los demás como diferencia."""
    lon, lat = a_grados.transform(anillo_xy[:, 0], anillo_xy[:, 1])
    q = np.column_stack([np.rint(np.asarray(lon) * ESCALA), np.rint(np.asarray(lat) * ESCALA)]).astype(np.int64)
    q = q[np.concatenate([[True], np.any(q[1:] != q[:-1], axis=1)])]          # sin vértices repetidos
    if len(q) > 1 and np.array_equal(q[0], q[-1]): q = q[:-1]                # el anillo se cierra al decodificar
    if len(q) < 3: return None
    d = np.diff(q, axis=0)
    return [int(q[0, 0]), int(q[0, 1]), *[int(v) for v in d.reshape(-1)]]

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--capas", default=str(RAIZ.parent / "datos-mexico-api" / "data" / "mg" / "capas" / "ent"))
    a = ap.parse_args()
    carpeta = pathlib.Path(a.capas)
    if not carpeta.exists(): carpeta = RAIZ / "data" / "mg" / "capas" / "ent"
    ents = leer(carpeta)
    a_grados = Transformer.from_crs("EPSG:6372", "EPSG:4326", always_xy=True)
    a_metros = Transformer.from_crs("EPSG:4326", "EPSG:6372", always_xy=True)

    salida, n_vertices, peor_area = [], 0, 0.0
    for clave, nombre, g in ents:
        s = shapely.simplify(g, TOLERANCIA_M, preserve_topology=True)
        if not shapely.is_valid(s): s = shapely.make_valid(s)
        peor_area = max(peor_area, abs(s.area - g.area) / g.area)
        poligonos = []
        for p in partes(s):
            anillos = [codificar(np.asarray(r.coords), a_grados) for r in [p.exterior, *p.interiors]]
            if anillos[0] is None: continue                                   # un islote que al redondear deja de ser polígono
            poligonos.append([x for x in anillos if x is not None])
            n_vertices += sum((len(x) // 2) for x in poligonos[-1])
        salida.append([clave, nombre, poligonos])
    area_km2 = round(sum(g.area for _, _, g in ents) / 1e6)

    # Puntos de control con el estado exacto (contornos íntegros) y su distancia al borde más cercano.
    geoms = np.array([g for _, _, g in ents], dtype=object)
    arbol = shapely.STRtree(geoms)
    bordes = shapely.union_all(shapely.boundary(geoms))
    rng = random.Random(SEMILLA)
    lon0, lat0, lon1, lat1 = -118.6, 14.3, -86.5, 32.8
    cand = [(rng.uniform(lon0, lon1), rng.uniform(lat0, lat1)) for _ in range(PUNTOS_AL_AZAR)]
    # Junto a los bordes: un punto sobre un borde tomado al azar, corrido hasta 600 m en una dirección al azar.
    lineas = [l for l in (bordes.geoms if hasattr(bordes, "geoms") else [bordes])]
    largos = np.array([l.length for l in lineas]); acum = np.cumsum(largos)
    for _ in range(PUNTOS_DE_BORDE):
        l = lineas[int(np.searchsorted(acum, rng.uniform(0, acum[-1])))]
        p = l.interpolate(rng.uniform(0, l.length)); ang = rng.uniform(0, 2 * np.pi); r = rng.uniform(0, 600)
        lon, lat = a_grados.transform(p.x + r * np.cos(ang), p.y + r * np.sin(ang)); cand.append((lon, lat))
    puntos = []
    for lon, lat in cand:
        lon, lat = round(lon, 5), round(lat, 5)
        x, y = a_metros.transform(lon, lat); pt = shapely.Point(x, y)
        dentro = [ents[i][0] for i in arbol.query(pt, predicate="intersects")]
        puntos.append([lon, lat, dentro[0] if dentro else None, round(float(shapely.distance(pt, bordes)))])

    ts = RAIZ / "src" / "focos" / "entidades.ts"; ts.parent.mkdir(parents=True, exist_ok=True)
    ts.write_text(
        "// GENERADO por scripts/focos_entidades.py. No se edita a mano: se vuelve a generar.\n"
        f"// Fuente: {EDICION}. Contornos simplificados con una tolerancia de {TOLERANCIA_M} m sobre la proyección original\n"
        "// (EPSG:6372) y pasados a longitud y latitud. Cada entidad: [clave, nombre, polígonos]; cada polígono es una lista de anillos\n"
        "// (el primero es el exterior, los demás son huecos); cada anillo es una lista de enteros en diezmilésimas de grado: el primer\n"
        "// par es [longitud, latitud] y los siguientes son la diferencia con el vértice anterior.\n"
        f"export const EDICION = {json.dumps(EDICION, ensure_ascii=False)};\n"
        f"export const TOLERANCIA_M = {TOLERANCIA_M};\n"
        f"export const ESCALA = {ESCALA};\n"
        f"export const AREA_KM2 = {area_km2};\n"
        "export const CODIFICADAS: [string, string, number[][][]][] = "
        + json.dumps(salida, ensure_ascii=False, separators=(",", ":")) + ";\n", encoding="utf-8")
    # Los nombres van aparte para que las rutas públicas no carguen los contornos solo para nombrar una entidad.
    nm = RAIZ / "src" / "focos" / "entidades-nombres.ts"
    nm.write_text(
        "// GENERADO por scripts/focos_entidades.py. No se edita a mano: se vuelve a generar.\n"
        f"// Clave y nombre de las 32 entidades, tal como los da el {EDICION}.\n"
        "export const ENTIDADES: [string, string][] = " + json.dumps([[c, n] for c, n, _ in ents], ensure_ascii=False, separators=(",", ":")) + ";\n", encoding="utf-8")
    fx = RAIZ / "pruebas" / "datos" / "focos-puntos.json"; fx.parent.mkdir(parents=True, exist_ok=True)
    fx.write_text(json.dumps({
        "fuente": EDICION, "generado_por": "scripts/focos_entidades.py", "semilla": SEMILLA,
        "columnas": ["lon", "lat", "entidad según los contornos íntegros (null: fuera de las 32)", "metros al borde de entidad más cercano"],
        "puntos": puntos}, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")

    dentro = sum(1 for p in puntos if p[2]); cerca = sum(1 for p in puntos if p[3] <= 2 * TOLERANCIA_M)
    print(f"entidades: {len(salida)} · polígonos: {sum(len(e[2]) for e in salida)} · vértices: {n_vertices} · área íntegra: {area_km2:,} km²")
    print(f"mayor cambio de área de una entidad al simplificar: {peor_area * 100:.3f} %")
    print(f"{ts.relative_to(RAIZ)}: {ts.stat().st_size:,} bytes")
    print(f"{fx.relative_to(RAIZ)}: {len(puntos)} puntos de control ({dentro} dentro de alguna entidad, {cerca} a {2 * TOLERANCIA_M} m o menos de un borde)")

if __name__ == "__main__":
    main()

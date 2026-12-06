# /// script
# requires-python = ">=3.11"
# dependencies = ["pyarrow", "shapely>=2.1", "pyproj", "numpy"]
# ///
"""Contornos de las 32 entidades y de los 2,478 municipios para decir dónde cae cada foco de calor (src/focos/).

De las capas «ent» y «mun» del Marco Geoestadístico 2025 del INEGI (áreas geoestadísticas estatales y municipales, corte
julio de 2025; las mismas que la API custodia íntegras en R2, scripts/mg_2025.py) salen:

  - src/focos/entidades.ts y src/focos/municipios/NN.ts (uno por entidad): los contornos simplificados con una tolerancia de
    100 metros y pasados a longitud y latitud. El Worker los usa para decir en qué entidad y en qué municipio cae cada foco.
    Con su regla de borde, el desacuerdo posible con los contornos íntegros queda a 200 metros o menos de un borde: menos
    que el píxel del instrumento (375 m en VIIRS, 1 km en MODIS).
  - src/focos/municipios/indice.ts: qué archivo cargar para cada entidad. Los municipios de una entidad solo se cargan cuando
    cae un foco nuevo en ella.
  - src/focos/entidades-nombres.ts y src/focos/municipios-nombres.ts: claves y nombres, tal como los da el INEGI.
  - pruebas/datos/focos-puntos.json: puntos de control con la entidad y el municipio que les tocan según los contornos
    ÍNTEGROS del INEGI y su distancia al borde más cercano de cada capa. Las pruebas comparan contra ellos lo que responde
    el Worker (pruebas/focos.test.mjs).

La simplificación se hace polígono por polígono sobre la proyección original (ITRF2008, Cónica Conforme de Lambert,
EPSG:6372, en metros). Entre dos vecinos quedan por eso franjas de menos de 200 m de ancho que se enciman o que no cubre
ninguno; el Worker las resuelve con una regla fija (src/focos/territorio.ts) y la prueba mide que a más de 200 m de todo
borde no hay un solo desacuerdo.

Cada contorno viaja como texto: los vértices en diezmilésimas de grado (unos 11 m), cada uno como la diferencia con el
anterior, en enteros de longitud variable (zigzag + varint) y en base64. Ocupa una tercera parte que la misma lista escrita
como números.

Uso:  uv run scripts/focos_territorio.py
Lee data/mg/capas/{ent,mun}/NN.parquet del repositorio principal; si están en otro lado, --capas <carpeta de capas>.
"""
import argparse, base64, glob, json, pathlib, random, shutil, sys
import numpy as np, pyarrow as pa, pyarrow.parquet as pq, shapely
from pyproj import Transformer

RAIZ = pathlib.Path(__file__).resolve().parent.parent
TOLERANCIA_M = 100          # tolerancia de la simplificación, en metros
ESCALA = 10_000             # las coordenadas se guardan en diezmilésimas de grado (unos 11 m)
PUNTOS_AL_AZAR = 4_000      # puntos de control repartidos en la caja que contiene al país
PUNTOS_DE_BORDE = 1_500     # puntos de control junto a los bordes de entidad
PUNTOS_DE_BORDE_MUNICIPAL = 1_500  # y junto a los bordes de municipio
SEMILLA = 20261206
EDICION = "Marco Geoestadístico 2025 (INEGI), corte julio de 2025"
GENERADO = "// GENERADO por scripts/focos_territorio.py. No se edita a mano: se vuelve a generar.\n"

def texto(b: bytes) -> str:
    try: return b.decode("utf-8")
    except UnicodeDecodeError: return b.decode("latin-1")  # el INEGI entrega algunos nombres en Latin-1

def leer(carpeta: pathlib.Path, capa: str):
    """[(cve_ent, cve_mun o None, nombre, geometría)] de una capa, en el orden de sus claves."""
    archivos = sorted(glob.glob(str(carpeta / capa / "[0-9][0-9].parquet")))
    if len(archivos) != 32: sys.exit(f"se esperaban 32 archivos en {carpeta / capa} y hay {len(archivos)}")
    filas = []
    for f in archivos:
        t = pq.read_table(f)
        ent = t.column("cve_ent").to_pylist(); mun = t.column("cve_mun").to_pylist() if "cve_mun" in t.column_names else [None] * len(ent)
        nom = [texto(x) for x in t.column("nomgeo").cast(pa.binary()).to_pylist()]
        geo = shapely.from_wkb(np.array(t.column("geometria_wkb").to_pylist(), dtype=object))
        filas += list(zip(ent, mun, nom, geo))
    return sorted(filas, key=lambda r: (r[0], r[1] or ""))

def partes(g): return list(g.geoms) if g.geom_type == "MultiPolygon" else [g]

def varint(n: int, out: bytearray):
    z = (n << 1) ^ (n >> 63)                                    # zigzag: los negativos también quedan chicos
    while z >= 0x80: out.append((z & 0x7F) | 0x80); z >>= 7
    out.append(z)

def cuantizar(anillo_xy, a_grados):
    """Un anillo en metros → vértices enteros en diezmilésimas de grado, sin repetidos y sin el cierre."""
    lon, lat = a_grados.transform(anillo_xy[:, 0], anillo_xy[:, 1])
    q = np.column_stack([np.rint(np.asarray(lon) * ESCALA), np.rint(np.asarray(lat) * ESCALA)]).astype(np.int64)
    q = q[np.concatenate([[True], np.any(q[1:] != q[:-1], axis=1)])]
    if len(q) > 1 and np.array_equal(q[0], q[-1]): q = q[:-1]
    return q if len(q) >= 3 else None

def codificar(g, a_grados):
    """Una geometría (ya simplificada) → (texto base64, vértices). Formato: número de polígonos; por polígono, número de
    anillos (el primero es el exterior, los demás son huecos); por anillo, número de vértices y sus pares (lon, lat) como
    diferencia con el vértice anterior del mismo anillo (el primero, absoluto)."""
    pols = []
    for p in partes(g):
        anillos = [cuantizar(np.asarray(r.coords), a_grados) for r in [p.exterior, *p.interiors]]
        if anillos[0] is None: continue                          # un islote que al redondear deja de ser polígono
        pols.append([a for a in anillos if a is not None])
    out = bytearray(); varint(len(pols), out); n = 0
    for anillos in pols:
        varint(len(anillos), out)
        for q in anillos:
            varint(len(q), out); n += len(q); x = y = 0
            for vx, vy in q: varint(int(vx) - x, out); varint(int(vy) - y, out); x, y = int(vx), int(vy)
    return base64.b64encode(bytes(out)).decode("ascii"), n

def simplificar(geoms):
    s = shapely.simplify(np.array(geoms, dtype=object), TOLERANCIA_M, preserve_topology=True)
    return [g if shapely.is_valid(g) else shapely.make_valid(g) for g in s]

def puntos_de_borde(rng, lineas, n, a_grados):
    """Puntos sobre un borde tomado al azar (con peso por su largo), corridos hasta 600 m en una dirección al azar."""
    acum = np.cumsum(np.array([l.length for l in lineas])); out = []
    for _ in range(n):
        l = lineas[int(np.searchsorted(acum, rng.uniform(0, acum[-1])))]
        p = l.interpolate(rng.uniform(0, l.length)); ang = rng.uniform(0, 2 * np.pi); r = rng.uniform(0, 600)
        out.append(a_grados.transform(p.x + r * np.cos(ang), p.y + r * np.sin(ang)))
    return out

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--capas", default=str(RAIZ.parent / "datos-mexico-api" / "data" / "mg" / "capas"))
    a = ap.parse_args()
    carpeta = pathlib.Path(a.capas)
    if not carpeta.exists(): carpeta = RAIZ / "data" / "mg" / "capas"
    ents, muns = leer(carpeta, "ent"), leer(carpeta, "mun")
    if len(ents) != 32 or len(muns) != 2478: sys.exit(f"se esperaban 32 entidades y 2,478 municipios; hay {len(ents)} y {len(muns)}")
    a_grados = Transformer.from_crs("EPSG:6372", "EPSG:4326", always_xy=True)
    a_metros = Transformer.from_crs("EPSG:4326", "EPSG:6372", always_xy=True)
    dir_focos = RAIZ / "src" / "focos"; dir_mun = dir_focos / "municipios"
    if dir_mun.exists(): shutil.rmtree(dir_mun)
    dir_mun.mkdir(parents=True)
    formato = ("// Cada contorno es un texto en base64: enteros de longitud variable (zigzag + varint) con el número de polígonos; por polígono,\n"
               "// el número de anillos (el primero es el exterior, los demás son huecos); por anillo, el número de vértices y sus pares\n"
               "// (longitud, latitud) en diezmilésimas de grado, cada uno como diferencia con el anterior. Lo decodifica src/focos/territorio.ts.\n")

    # Entidades.
    cod_e = [codificar(g, a_grados) for g in simplificar([g for *_, g in ents])]
    ts_e = dir_focos / "entidades.ts"
    ts_e.write_text(GENERADO
        + f"// Fuente: {EDICION}, áreas geoestadísticas estatales. Contornos simplificados con una tolerancia de {TOLERANCIA_M} m sobre la\n"
        + "// proyección original (EPSG:6372) y pasados a longitud y latitud.\n" + formato
        + f"export const EDICION = {json.dumps(EDICION, ensure_ascii=False)};\nexport const TOLERANCIA_M = {TOLERANCIA_M};\nexport const ESCALA = {ESCALA};\n"
        + f"export const AREA_KM2 = {round(sum(g.area for *_, g in ents) / 1e6)};\n"
        + "export const CODIFICADAS: [string, string][] = " + json.dumps([[e, c] for (e, *_), (c, _) in zip(ents, cod_e)], separators=(",", ":")) + ";\n", encoding="utf-8")
    (dir_focos / "entidades-nombres.ts").write_text(GENERADO
        + f"// Clave y nombre de las 32 entidades, tal como los da el {EDICION}.\n"
        + "export const ENTIDADES: [string, string][] = " + json.dumps([[e, n] for e, _, n, _ in ents], ensure_ascii=False, separators=(",", ":")) + ";\n", encoding="utf-8")

    # Municipios: un archivo por entidad, que el Worker carga solo cuando hace falta.
    cod_m = [codificar(g, a_grados) for g in simplificar([g for *_, g in muns])]
    bytes_mun = 0
    for e, *_ in ents:
        suyos = [[m, c] for (ee, m, _, _), (c, _) in zip(muns, cod_m) if ee == e]
        f = dir_mun / f"{e}.ts"
        f.write_text(GENERADO + f"// Fuente: {EDICION}, áreas geoestadísticas municipales de la entidad {e}. Tolerancia de {TOLERANCIA_M} m.\n"
            + "export const MUNICIPIOS: [string, string][] = " + json.dumps(suyos, separators=(",", ":")) + ";\n", encoding="utf-8")
        bytes_mun += f.stat().st_size
    (dir_mun / "indice.ts").write_text(GENERADO
        + "// Qué archivo trae los municipios de cada entidad. Van uno por uno para que el empaquetador los incluya y el Worker solo\n"
        + "// evalúe el de la entidad que necesita.\n"
        + "export const CARGAR: Record<string, () => Promise<{ MUNICIPIOS: [string, string][] }>> = {\n"
        + "".join(f'  "{e}": () => import("./{e}"),\n' for e, *_ in ents) + "};\n", encoding="utf-8")
    (dir_focos / "municipios-nombres.ts").write_text(GENERADO
        + f"// Clave geoestadística (entidad + municipio, cinco dígitos) y nombre de los 2,478 municipios, tal como los da el {EDICION}.\n"
        + "export const MUNICIPIOS: [string, string][] = " + json.dumps([[e + m, n] for e, m, n, _ in muns], ensure_ascii=False, separators=(",", ":")) + ";\n", encoding="utf-8")

    # Puntos de control: entidad y municipio exactos (contornos íntegros) y distancia al borde más cercano de cada capa.
    g_e = np.array([g for *_, g in ents], dtype=object); g_m = np.array([g for *_, g in muns], dtype=object)
    arbol_e, arbol_m = shapely.STRtree(g_e), shapely.STRtree(g_m)
    borde_e = shapely.boundary(g_e); borde_m = shapely.boundary(g_m)
    arbol_be, arbol_bm = shapely.STRtree(borde_e), shapely.STRtree(borde_m)
    lineas = lambda bordes: [l for b in bordes for l in (b.geoms if hasattr(b, "geoms") else [b])]
    rng = random.Random(SEMILLA)
    cand = [(rng.uniform(-118.6, -86.5), rng.uniform(14.3, 32.8)) for _ in range(PUNTOS_AL_AZAR)]
    cand += puntos_de_borde(rng, lineas(borde_e), PUNTOS_DE_BORDE, a_grados)
    cand += puntos_de_borde(rng, lineas(borde_m), PUNTOS_DE_BORDE_MUNICIPAL, a_grados)
    puntos = []
    for lon, lat in cand:
        lon, lat = round(lon, 5), round(lat, 5)
        pt = shapely.Point(*a_metros.transform(lon, lat))
        de = [ents[i][0] for i in arbol_e.query(pt, predicate="intersects")]
        dm = [muns[i][0] + muns[i][1] for i in arbol_m.query(pt, predicate="intersects")]
        m_e = float(shapely.distance(pt, borde_e[arbol_be.nearest(pt)])); m_m = float(shapely.distance(pt, borde_m[arbol_bm.nearest(pt)]))
        puntos.append([lon, lat, de[0] if de else None, round(m_e), dm[0] if dm else None, round(m_m)])
    fx = RAIZ / "pruebas" / "datos" / "focos-puntos.json"; fx.parent.mkdir(parents=True, exist_ok=True)
    fx.write_text(json.dumps({
        "fuente": EDICION, "generado_por": "scripts/focos_territorio.py", "semilla": SEMILLA,
        "columnas": ["lon", "lat", "entidad según los contornos íntegros (null: fuera de las 32)", "metros al borde de entidad más cercano",
                     "municipio según los contornos íntegros (cinco dígitos; null: fuera)", "metros al borde de municipio más cercano"],
        "puntos": puntos}, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")

    ne, nm = sum(n for _, n in cod_e), sum(n for _, n in cod_m)
    print(f"entidades: 32 · {ne:,} vértices · {ts_e.stat().st_size:,} bytes en {ts_e.relative_to(RAIZ)}")
    print(f"municipios: {len(muns):,} · {nm:,} vértices · {bytes_mun:,} bytes en 32 archivos de {dir_mun.relative_to(RAIZ)} (el mayor, {max(f.stat().st_size for f in dir_mun.glob('[0-9][0-9].ts')):,})")
    print(f"área íntegra de las entidades: {round(sum(g.area for *_, g in ents) / 1e6):,} km² · de los municipios: {round(sum(g.area for *_, g in muns) / 1e6):,} km²")
    print(f"{fx.relative_to(RAIZ)}: {len(puntos)} puntos de control · {sum(1 for p in puntos if p[2])} dentro de alguna entidad · "
          f"{sum(1 for p in puntos if p[3] <= 2 * TOLERANCIA_M)} a {2 * TOLERANCIA_M} m o menos de un borde de entidad · {sum(1 for p in puntos if p[5] <= 2 * TOLERANCIA_M)} de un borde municipal")

if __name__ == "__main__":
    main()

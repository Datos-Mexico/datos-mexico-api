# BITÁCORA — api.datosmexico.org

Formato: fecha · qué se hizo · evidencia · pendiente inmediato.

## 2026-09-19 · F0 inventario
- Legacy: `~/datos-itam/api` (FastAPI, rama `feature/consar-caveat-2009-ahorro`
  con 2 scripts modificados sin commitear — NO tocar). Routers: consar 3167
  líneas, enoe 2717, comparativo 952, enigh 950, demo 493 (basura de prueba).
- Neon `remuneraciones_cdmx`: 56 GB en total. ENOE microdatos ≈ 54 GB (sdem 25,
  coe1 14, coe2 9.4, hog 3.6, viv 2). ENIGH ≈ 1.5 GB (gastoshogar 1 GB).
  CONSAR ≈ 190 MB (precio_bolsa 85 MB / 648k filas, precio_gestion 79 MB / 600k).
  CDMX ≈ 100 MB. Conteos CONSAR: afores 11, tipos_recurso 15, recursos_mensuales
  36,647 (el openapi dice 35,617: desfase a revisar), cat_siefore 28,
  afore_siefore_alias 34.
- Conexión a Neon: `.env.neon` del legacy; el URL trae `ssl=require` y un `$`
  final que rompen psql → normalizar a `sslmode=require` (script en bitácora).
- Cloudflare: cuenta 1f0e02cf… (compartida con Dafel, reparacdmx, etc.), wrangler
  4.40.3 logueado. D1 existentes ajenas: no tocar. `api.datosmexico.org` sin DNS.
- API legacy viva: /openapi.json 200; texto con wording viejo y rutas /demo.

## 2026-09-19 · F1 esqueleto EN LÍNEA
- Stack: Hono 4 + chanfana 3 (OpenAPI 3.1, Swagger en /docs, ReDoc en /redoc,
  /openapi.json) + zod 4, TypeScript estricto, wrangler 4.135. Sin dependencias
  extra. `generateOperationIds: true` es obligatorio (chanfana aborta el deploy
  si una ruta no trae operationId).
- Worker `datosmexico-api` desplegado: https://datosmexico-api.davidfernando.workers.dev
  (/health 200, /docs 200, /redoc 200, /openapi.json 200, / → 302 /docs).
  Quirk: justo tras el primer deploy, /health y /docs dieron 404 «error code
  1042» por ~30 s de propagación; después todo 200.
- D1 `datosmexico-api-consar` creada (id 7a13a6f9-…), binding `DB_CONSAR`.
- Contrato de docs: `docs/legacy/openapi-legacy.json` (106 rutas, 205 schemas,
  34 rutas CONSAR con operationId estilo FastAPI, tag `consar`).

## 2026-09-19 · F2 CONSAR — datos
- Export Neon → CSV (`data/consar/neon-export/`, 36 MB, 22 tablas, 1,413,128
  filas en total). Conteos exactos en `csv_a_sql.py` y en esta bitácora:
  precio_bolsa 648,469 · precio_gestion 600,265 · medida_sensibilidad 50,785 ·
  recursos_mensuales 36,647 · rendimiento 34,894 · cuenta_administrada 20,109 ·
  activo_neto 9,271 · rendimiento_sis 3,285 · traspaso 3,260 · comisiones 2,131 ·
  flujo_recurso 2,040 · activo_neto_agg 1,460 · cuenta_administrada_agg 385 ·
  afore_siefore_alias 34 · cat_siefore 28 · tipos_recurso 15 · pea_cotizantes 15 ·
  afores 11 · cat_metrica_cuenta 11 · cat_metrica_sensibilidad 7 · afore_alias 3 ·
  cat_cuenta_etiqueta_agg 3.
- DDL SQLite traducido del Postgres (`data/consar/schema.sqlite.sql`): 22 tablas,
  PK/UNIQUE/FK idénticas, 31 CHECK traducidos (`EXTRACT(day)` → `substr(fecha,9,2)`,
  `= ANY(ARRAY)` → `IN`). Fechas TEXT ISO, numeric → REAL, boolean → 0/1.
- Prueba local: sqlite3 carga todo, 22/22 conteos idénticos al CSV,
  `PRAGMA foreign_key_check` limpio. Archivo 153 MB.
- Carga remota a D1 en curso (`data/consar/carga-remota.log`).
- Pendiente inmediato: endpoints CONSAR (spec en `docs/legacy/consar-endpoints.md`
  cuando termine de extraerse) y comparador de paridad.
- Carga remota a D1 COMPLETA (08:57–08:58 UTC, ~1 min): 22/22 tablas con conteo
  idéntico al export (verificado con `select count(*)` por tabla en una sola
  llamada multi-sentencia). Quirk D1: un `UNION ALL` con 6 términos falla con
  «too many terms in compound SELECT» (SQLITE_ERROR 7500); usar sentencias
  separadas por `;` en el mismo `--command`. Tamaño D1: 152.7 MB.
- Fidelidad de valores (no solo conteos): `scripts/fidelidad_consar.py` compara
  por tabla sumas de columnas numéricas, min/max de fechas y distintos de textos
  entre Neon y D1; reporte en `docs/paridad/consar-fidelidad-datos.md`.
- Fidelidad Neon ≡ D1: 22/22 tablas verificadas por valores (reporte
  `docs/paridad/consar-fidelidad-datos.md`).

## 2026-09-19 · F2 CONSAR — endpoints (patrón establecido)
- Patrón: una clase `OpenAPIRoute` por endpoint en `src/consar/*.ts`, con
  `operationId` idéntico al legacy (estilo FastAPI), `tags: ["consar"]`, summary
  y description verbatim, respuesta 429 documentada igual («Rate limit
  excedido.»), zod para el esquema de respuesta con los mismos nombres de campo.
  Booleanos de D1 (0/1) se convierten a true/false con `bool()`; fechas viajan
  como TEXT ISO, igual que el JSON del legacy.
- Constantes y caveats del legacy copiados verbatim en `src/consar/constantes.ts`.
- /api/v1/consar/afores y /api/v1/consar/tipos-recurso: paridad de DATOS ✓
  (`docs/paridad/consar-datos.md`) y de DOCUMENTACIÓN ✓ (`docs/paridad/consar-docs.md`,
  2/34). Quirk: tras cada deploy, esperar ~10 s antes de medir (404 transitorio).
- Quirk: Cloudflare responde 403 a urllib con user-agent por defecto; los
  comparadores mandan `user-agent: paridad-datosmexico/1`.
- Rate limiting real (60/min en el legacy vía slowapi) NO está implementado aún
  en el nuevo; queda documentado el 429 y se registra como pendiente (opción:
  binding de rate limiting de Workers).
- Pendiente inmediato: los 32 endpoints CONSAR restantes conforme a
  `docs/legacy/consar-endpoints.md` (extracción en curso).
- Endpoints 3-15 (recursos, comisiones, flujos, traspasos, PEA) EN LÍNEA con
  paridad de datos 52/52 rutas (incluye 404/422 con el mismo `detail`) y
  documentación 15/34. Piezas clave: `redondear()` replica round() de Python
  (empates a par sobre el valor exacto del double); `parseFecha()` replica los
  mensajes de `_parse_fecha`; los errores de validación de chanfana llegan a
  Hono como HTTPException con cuerpo `{errors:[…]}` y se traducen a la lista
  422 de FastAPI (`type/loc/msg/input`).

## 2026-09-19 · F2 CONSAR — COMPLETA (34/34 endpoints)
- Los 34 endpoints de `/api/v1/consar` viven en el Worker. Paridad de DATOS:
  **132/132 rutas idénticas** contra el legacy (`docs/paridad/consar-datos.md`),
  cubriendo series completas, snapshots, ventanas, y todos los 404/422 con el
  mismo `detail`. Paridad de DOCUMENTACIÓN: **34/34** (`docs/paridad/consar-docs.md`):
  summary, description, operationId, tags, parámetros (nombre, requerido,
  descripción, tipo) y forma de la respuesta 200.
- Archivos: `src/consar/{catalogos,recursos,flujos,activo_rendimiento,medidas_cuentas,precios}.ts`
  + `constantes.ts` (todos los caveats verbatim). Utilerías: `lib/{db,errores,fechas,numeros,texto,comun,limites}.ts`.
- Rate limiting: bindings `RL_30`/`RL_60` (namespaces 5030/5060) con los cupos
  exactos del legacy por ruta y el mismo cuerpo 429. Verificado en local (60
  pasan, la 61.ª recibe 429). En producción el contador de Cloudflare es
  aproximado y por servidor dentro de cada centro de datos: ráfagas de 150
  peticiones con conexiones nuevas no lo disparan; ver prueba con keep-alive.
- Quirk: `wrangler dev` con D1 local vacía devuelve 500 en rutas de datos (no
  hay tablas locales); las pruebas de datos se hacen contra remoto.
- Rate limiting verificado en producción con conexión reutilizada (keep-alive):
  80 peticiones a una ruta de 30/min → 24 pasan y 56 reciben 429 con el cuerpo
  del legacy. Con conexiones nuevas por petición el contador se reparte entre
  servidores del centro de datos y no dispara: es la naturaleza «permisiva y
  eventualmente consistente» del binding (documentada por Cloudflare).
- HALLAZGO (no corregido, por paridad de textos): los `description` del legacy
  dicen cobertura «1998-05-01 a 2025-06-01» y «326 puntos», pero los datos
  cargados llegan a **2025-12-01 (332 puntos)**. Los textos están atrasados en
  el legacy; corregirlos en ambos lados es decisión editorial del CEO.

## 2026-09-19 · F3 DOMINIO — api.datosmexico.org EN LÍNEA
- `routes: [{ pattern: "api.datosmexico.org", custom_domain: true }]` → wrangler
  creó el DNS y el certificado. /health, /docs, /openapi.json y
  /api/v1/consar/afores responden 200 en ~0.2 s. workers.dev sigue activo.

## 2026-09-19 · F4/F5 ENIGH y CDMX — arranque
- D1 creadas: `datosmexico-api-enigh` (75a0d706-…) y `datosmexico-api-cdmx`
  (183ddd7e-…); bindings `DB_ENIGH` y `DB_CDMX` en wrangler.jsonc.
- Esquemas Postgres volcados a `docs/legacy/{enigh,cdmx}-postgres-schema.md`
  (columnas, constraints, índices, vistas, vistas materializadas, conteos).
  ENIGH: 17 tablas de datos + catálogos; gastoshogar 5,311,497 filas (la más
  grande). CDMX: personas 246,845 · nombramientos 246,836 · 8 catálogos ·
  vista `v_servidores_publicos` · 5 vistas materializadas `mv_dashboard_*`.
- Herramientas generalizadas: `scripts/ddl_pg_a_sqlite.py <schema>` (orden por
  FK, CHECK traducidos, vistas listadas como comentarios) y
  `scripts/csv_a_sql.py <schema>`.
- Export Neon → CSV de enigh y cdmx en curso (`data/export-enigh-cdmx.log`).
- Contratos de endpoints ENIGH y CDMX en extracción (`docs/legacy/{enigh,cdmx}-endpoints.md`).
- Decisión propuesta: NO migrar `/auth/*`, `/ingest/*`, `/admin/*` ni `/demo/*`
  (escritura, administración y basura de prueba). Pendiente de confirmar con el CEO.
- CDMX cargado en D1: 10/10 tablas con conteo idéntico (personas 246,845;
  nombramientos 246,836). Vistas/matviews pendientes de resolver con el contrato.
- LÍMITE DE D1 DESCUBIERTO: **máximo 100 columnas por tabla** («too many
  columns»). ENIGH tiene 4 tablas anchas: poblacion 185, hogares 148,
  concentradohogar 127, noagro 115. Solución en `ddl_pg_a_sqlite.py`: partir en
  `tabla` (PK + columnas prioritarias que usan los endpoints + resto hasta 100)
  y `tabla_2` (PK + restantes); mapa en `data/enigh/particiones.json`;
  `csv_a_sql.py` reparte las columnas. Los endpoints usan solo la parte 1, con
  los nombres originales. Otros quirks: crear 128 tablas en un solo `--file`
  falla con `{"D1_RESET_DO":true}` → aplicar en partes de 20 sentencias; un
  INSERT de 500 filas anchas excede el tamaño de sentencia (SQLITE_TOOBIG) →
  lotes de ≤500 filas y ≤400 KB. DDL ahora idempotente (IF NOT EXISTS).
- Esquema ENIGH aplicado en remoto: 132 tablas. Carga de datos en curso
  (`data/enigh/carga-remota.log`, primero las 8 tablas de los endpoints).
- ENIGH: 10 endpoints implementados (`src/enigh/endpoints.ts`) con validación
  manual que replica los 422 de Pydantic (`lib/validacion.ts`: pattern, int
  parsing, ge/le, con `ctx`). Summary de FastAPI derivado del nombre de la
  función («Enigh Metadata», etc.). Paridad pendiente de la carga.

## 2026-09-19 · F4 ENIGH y COMPARATIVO — COMPLETOS
- BUG DE CARGA DETECTADO Y CORREGIDO: el convertidor CSV→SQL escribía «09» como
  número → SQLite lo guardaba como 9 (claves de entidad, folios con ceros a la
  izquierda, ubica_geo). Ahora las columnas TEXT del DDL se citan SIEMPRE
  (`csv_a_sql.py` lee los tipos del DDL). Se vaciaron y recargaron enigh y cdmx
  (loader genérico `scripts/cargar_d1.sh <schema> [prioritarias]`: verifica
  conteo antes/después, nunca duplica, parte cada archivo en trozos de 8 MB;
  D1 se queda sin memoria con archivos grandes y con INSERT de 500 filas anchas:
  lote = min(500, 5000/columnas) y ≤ 90 KB por sentencia).
- CONSAR no estaba afectado (sus textos no son numéricos; la fidelidad por
  valores lo confirmó).
- ENIGH: paridad de DATOS 24/24 rutas (incluye 404 y 422 con `ctx` de Pydantic)
  y de DOCUMENTACIÓN 10/10. `::bigint` sobre numeric REDONDEA en Postgres →
  `CAST(ROUND(x) AS INTEGER)`.
- COMPARATIVO: 7 endpoints (`src/comparativo/endpoints.ts`), paridad de DATOS
  7/7 y de DOCUMENTACIÓN 7/7. `percentile_cont` reproducido en
  `lib/estadistica.ts` (posición (n−1)·p + interpolación lineal, igual que
  Postgres); `f"{x:,.0f}"`/`f"{x:.1f}"` en `lib/formato.ts`. Binding RL_20 para
  los cupos de 20/min. Campos `dict` libres se documentan como
  `z.record(z.string(), z.unknown())` (mismo JSON Schema que Pydantic `dict`).
- CDMX: datos cargados 10/10 tablas (recarga limpia). Contrato en
  `docs/legacy/cdmx-endpoints.md` (32 endpoints; 9 son escritura admin y NO se
  migran). Pendiente: implementar los 23 GET.

## 2026-09-19 · F5 CDMX — COMPLETO (23 GET)
- 23 endpoints GET en `src/cdmx/{comun,servidores,sectores_catalogos,dashboard_analytics,personas_nombramientos}.ts`.
  NO se migran los 9 POST/PUT/DELETE administrativos (escritura con JWT).
- Paridad de DOCUMENTACIÓN: 23/23 (servidores 3, sectores 3, catálogos 8,
  dashboard 1, analytics 3, personas 2, nombramientos 2, export 1). Quirks:
  chanfana recorta la barra final de `/servidores/` en el openapi → middleware
  en `/openapi.json` la restituye para las 4 colecciones; `Decimal` de Pydantic
  se documenta como `anyOf[number, string(pattern)]` → `z.union`.
- Paridad de DATOS: 49/55 idénticas; las 6 restantes difieren SOLO por filas
  empatadas en la llave de orden (el legacy no fija desempate; Postgres devuelve
  un orden arbitrario). Verificación por conjuntos en `docs/paridad/cdmx-datos.md`
  (sección «Empates»): mismo conjunto de filas, o diferencias confinadas al
  empate de la frontera cuando un LIMIT/página corta dentro del grupo empatado.
  Para que los empates coincidan con Postgres (AVG sobre numeric exacto), los
  promedios de sueldo se calculan sobre centavos enteros
  (`SUM(ROUND(x*100))/(100*COUNT)`); con AVG sobre REAL dos promedios iguales
  salían distintos en el último bit y rompían RANK/PERCENT_RANK. El nuevo aplica
  desempate determinista.
- Decisiones de fidelidad: `Decimal` → cadena con dos decimales (`dec2`);
  `ORDER BY … ASC NULLS LAST / DESC NULLS FIRST` (Postgres vs SQLite);
  `COUNT(*) FILTER` → `COUNT(CASE …)` (SUM daría NULL en conjuntos vacíos);
  vistas materializadas del dashboard copiadas como tablas con su contenido
  (dependen de CURRENT_DATE del REFRESH del legacy); Cache-Control por prefijo
  igual que el middleware del legacy (`lib/cache.ts`); 307 en colecciones sin
  barra final; bindings RL_5/RL_10/RL_15 para los cupos de export, dashboard y
  stats/compare.
- Divergencias deliberadas (mejoras): `puesto_search` funciona en
  `/servidores/` y `/export/csv` (en el legacy produce 500 por un JOIN
  duplicado) y `puesto_search=` vacío no rompe `/servidores/stats`.
- Pendiente: ENOE (indicadores agregados a D1; microdatos 54 GB → R2), catálogo
  público de datasets, BISE.

## 2026-09-19 · F6 ENOE — agregados COMPLETOS (14/17)
- D1 `datosmexico-api-enoe` (db6e43ac-…): 11 tablas agregadas/catálogos con
  fidelidad 11/11 por valores. Las 5 tablas de microdatos (54 GB) quedan fuera
  de D1 por el límite de 10 GB; van a R2 en la fase siguiente, junto con los
  3 endpoints `/microdatos/{tabla}/list|count|schema`.
- 14 endpoints (`src/enoe/{constantes,endpoints}.ts`): paridad de DATOS 41/41
  rutas (incluye 404/422 con mensajes literales de los helpers del legacy) y
  de DOCUMENTACIÓN 14/17 (los 3 faltantes son los de microdatos).
- Quirks del DDL: casts a enums calificados (`::enoe.etapa_metodologica`) y
  `SUBSTRING(x FROM a FOR b)` en CHECK → el traductor ahora quita todo cast y
  traduce a `substr`. Timestamps de Postgres → isoformat de Python con `Z` y
  microsegundos solo si no son cero (`isoZ`). `cargas`: el CSV tiene un campo
  con salto de línea (wc -l cuenta 479 líneas para 478 filas); la fidelidad por
  conteo real confirma 478.
- ENIGH: fidelidad por valores completada 132/132 (las 4 tablas anchas se
  verifican por trozos de ≤ 90 columnas: D1 también limita el result set a 100
  columnas).

### Estado global al cierre de esta tanda
| Bloque | Endpoints | Paridad datos | Paridad docs |
|---|---|---|---|
| CONSAR | 34 | 132/132 rutas | 34/34 |
| ENIGH | 10 | 24/24 | 10/10 |
| COMPARATIVO | 7 | 7/7 | 7/7 |
| CDMX (GET) | 23 | 49/55 idénticas + 6 solo empates (conjuntos iguales) | 23/23 |
| ENOE (agregados) | 14 | 41/41 | 14/17 |
| **Total** | **88** | | |
No migrados por decisión: auth (3), ingest (1), admin (2), demo (7), catalogos/personas/nombramientos POST/PUT/DELETE (9). Pendientes: microdatos ENOE (3) → R2.

## 2026-09-19 · F7 CATÁLOGO PÚBLICO — primera versión EN LÍNEA
- `GET /api/v1/catalogo/datasets`: qué bases tenemos, fuente, licencia,
  periodicidad, corte más reciente leído en vivo, tablas con filas y columnas.
- `GET /api/v1/catalogo/datasets/{dataset}/esquema`: tablas, columnas (tipo,
  nulabilidad, PK) y relaciones (FK) leídas de D1 → base del visualizador.
- Metadata curada en `src/catalogo/datasets.ts`; conteos con caché de 10 min.

## 2026-09-19 · F6b MICRODATOS ENOE — R2 + puente a Neon
- Decisión (CEO, con costos): los 54 GB de microdatos se guardan en R2 como
  Parquet por tabla y trimestre (`datosmexico-datos/enoe/microdatos/<tabla>/<periodo>.parquet`,
  bucket nuevo solo del observatorio). Costo < 1 USD/mes contra ~40 USD/mes si
  se partieran en varias D1. R2 es además el respaldo permanente y la descarga
  directa para investigadores.
- Pipeline `scripts/microdatos_r2.py`: Neon → CSV comprimido (copia a STDOUT,
  sin shell: la ruta del proyecto lleva espacio) → Parquet con tipos del
  esquema Postgres (códigos con ceros a la izquierda como texto, zstd) →
  verificación de conteo por trimestre contra Neon → subida con wrangler →
  `manifiesto.jsonl` (reanudable). Corriendo en segundo plano
  (`data/enoe/microdatos/pipeline.log`), ~20 s por trimestre de viv.
- Los 3 endpoints `/microdatos/{tabla}/list|count|schema` viven en
  `src/enoe/microdatos.ts` y consultan Neon vía Hyperdrive
  (`datosmexico-neon`, gratis) con el driver `postgres` — PUENTE TEMPORAL.
  Cuando se apague Neon, el origen cambia a R2 SQL (por probar) o a D1 por
  trimestres cargadas desde los mismos Parquet; el contrato no cambia.
- Primera consulta tras inactividad tarda ~6 s (Neon suspende el cómputo);
  después responde en menos de un segundo.
- Paridad microdatos: DATOS 21/21 rutas (ignorando `tiempo_query_ms`, que es
  una medición y no un dato: el nuevo responde en ~160 ms contra ~1,200 ms del
  legacy) y DOCUMENTACIÓN ENOE completa 17/17. Con esto los **91 endpoints
  públicos del legacy están migrados**.
- Pendiente para apagar Neon: habilitar R2 Data Catalog (Iceberg) en el bucket,
  registrar los Parquet como tablas con pyiceberg y probar R2 SQL (COUNT,
  LIMIT/OFFSET, filtros por periodo/ent) contra los mismos casos de paridad.
- BISE (F8): el token del INEGI es personal y no está en ningún archivo
  local (el sitio lo lee de la variable de entorno INEGI_TOKEN). Se solicitó
  al CEO.

## 2026-09-19 — Tokens obtenidos; arranca F8 (Banco de Indicadores del INEGI)
- Token del INEGI: estaba en el correo de registro (registro.api@inegi.org.mx,
  2026-07-25). Guardado en `data/.secretos.env` (ignorado por git) como
  `INEGI_TOKEN`; verificado contra la API.
- Token de Cloudflare `datosmexico-r2-catalog` (Workers R2 Data Catalog: Edit +
  Workers R2 Storage: Edit, todas las cuentas, sin caducidad) creado en el panel
  y guardado como `CF_CATALOG_TOKEN` en el mismo archivo. Verificado con
  `/user/tokens/verify` (activo) y contra el catálogo Iceberg del bucket
  (`/v1/config` responde 200 con el prefijo del almacén).
- Catálogos del BISE descargados a `data/bise/catalogos/`: CL_INDICATOR
  31,817 indicadores, CL_UNIT 223, CL_FREQ 13, CL_TOPIC 272, CL_SOURCE 258,
  CL_NOTE 1,157, CL_UNIT_MULT 6. CL_GEO, CL_PERIOD y CL_OBS_STATUS no existen
  en el servicio (responden HTML); las claves geográficas se toman del marco
  (00 nacional + 01-32) y los estatus de observación se documentan a partir de
  los valores que aparezcan en los datos.
- Límites medidos de la API del INEGI (INDICATOR/.../BISE/2.0):
  - La URL no puede pasar de ~294 caracteres; si se pasa responde una página
    HTML "Página no encontrada" con estado 200 (no un error). Con 33
    geografías caben 4 indicadores de 10 dígitos por petición.
  - Si algún indicador del lote no tiene observación alguna en las geografías
    pedidas: 400 "No se encontraron resultados" cuando ninguno tiene y 401 "No
    autorizado" cuando solo algunos tienen (el 401 no es de autorización).
  - 6 peticiones en paralelo tardan lo mismo que una (~0.8 s).
  - Muestra aleatoria de 40 indicadores × 33 geografías: todos con datos;
    93 observaciones por indicador en promedio (mediana 66, máximo 627);
    estimación del universo nacional + estatal: ~3 millones de observaciones,
    que caben holgadamente en una D1.
- Diseño F8: base `datosmexico-api-bise`. Tablas: catálogos (unidades,
  frecuencias, temas, fuentes, notas, multiplicadores), `indicadores`
  (metadatos del catálogo + los de la serie: frecuencia, tema, unidad,
  multiplicador, nota, fuentes, última actualización del INEGI, estatus,
  conteo de observaciones y primer/último periodo) y `observaciones`
  (indicador, geografía, periodo, valor numérico y valor original como texto,
  excepción, estatus, fuente, nota). Cobertura de esta fase: nacional y 32
  entidades. Los municipios quedan como fase posterior (el mismo mecanismo,
  otro universo de geografías).
- `scripts/bise_descarga.py`: descarga reanudable, 6 hilos, lotes por longitud
  de URL, respuestas crudas comprimidas en `data/bise/crudo/` (respaldo fiel
  de lo que respondió el INEGI) y `data/bise/manifiesto.jsonl` con el estado
  por indicador (`ok` / `sin_datos`). Lanzada en segundo plano; bitácora de
  avance en `data/bise/descarga.log`.
- Prueba del camino para apagar Neon (R2 Data Catalog + R2 SQL), hecha con el
  token nuevo (al que hubo que añadir el permiso "Workers R2 SQL: Read"):
  - pyiceberg 0.12 se conecta al catálogo con solo el token (sin llaves S3:
    el catálogo presta credenciales). Espacio `enoe` creado; el trimestre
    viv 2005T2 (120,251 filas, 25 columnas) se registró como tabla Iceberg
    `enoe.viv_prueba` con `append` en 14 s y se leyó completo en 2.3 s.
    Iceberg escribe sus propios archivos bajo `__r2_data_catalog/`: no reusa
    los Parquet ya subidos (registrar todo duplicaría los ~54 GB; a ~0.015
    USD/GB-mes son ~0.8 USD/mes más; aceptable si se decide ese camino).
  - R2 SQL (POST a api.sql.cloudflarestorage.com): COUNT(*) 11 s en frío y
    1.3 s en caliente; filtro + GROUP BY 1.3 s; **OFFSET no está soportado**
    ("unsupported feature: OFFSET clause is not supported"). Los endpoints
    `/microdatos/{tabla}/list` paginan con offset, así que R2 SQL no cubre el
    contrato tal cual. Opciones: (a) D1 por trimestre cargadas desde los
    Parquet (contrato idéntico, ~54 GB repartidos en varias D1: ~40 USD/mes),
    (b) paginación por llave (`con` > último) sobre R2 SQL, cambiando el
    contrato de `list` en el nuevo (documentado) y dejando Neon solo mientras
    viva el legacy. Decisión pendiente del CEO; la tabla de prueba se
    conserva hasta entonces.
- Descarga BISE terminada en 18 min (6 hilos): 31,039 indicadores con datos,
  778 sin observaciones nacionales ni estatales (el INEGI responde 400 "No se
  encontraron resultados" también pidiéndolos solos; ejemplos: 716967 "Personal
  ocupado total - 488320 Servicios de carga y descarga…", 6204482224 "INC.
  Series originales. Coeficiente de Gini"), 0 errores de red. 44 MB de
  respuestas crudas comprimidas en `data/bise/crudo/`.
- Hallazgo de calidad en la fuente: el INEGI repite observaciones dentro de
  la misma respuesta (misma clave indicador+geografía+periodo dos veces):
  36,462 repeticiones en 300 indicadores; 35,924 idénticas y 538 iguales en
  valor pero distintas en OBS_STATUS (3 vs 1). La carga falló por la llave
  primaria y se resolvió conservando la primera aparición y escribiendo cada
  repetición descartada en `data/bise/duplicados.csv` (auditable). Total
  final: **2,690,682 observaciones** (118,428 con valor nulo y excepción NA,
  -, ND o NS, conservadas con su excepción). Formatos de periodo: `AAAA`
  (1.19 M) y `AAAA/NN` (1.54 M; NN = mes o trimestre según la frecuencia).
- `cargar_d1.sh`: el conteo esperado se calcula ahora por registros CSV y no
  por líneas (las descripciones del INEGI traen saltos de línea; el conteo
  por líneas daba 224/1160/31819 contra 223/1157/31817 reales).

## 2026-09-19 · F8 fase 1 EN LÍNEA — Banco de Indicadores del INEGI
- D1 `datosmexico-api-bise` cargada y verificada: 31,817 indicadores (31,039
  con datos), 2,690,682 observaciones, 7 catálogos; suma de
  `n_observaciones` = filas de `observaciones`; conteos remotos = CSV.
- Cinco endpoints nuevos (tag `inegi`), desplegados y verificados en
  producción contra los archivos de origen (resumen exacto; 5 series
  completas idénticas observación por observación; 404/422 con la forma
  FastAPI del resto de la API; Cache-Control público 1 h; cupo 30/min en la
  serie y 60/min en el resto):
  - `GET /api/v1/inegi/resumen` — cuántos indicadores tenemos y hasta cuándo.
  - `GET /api/v1/inegi/indicadores` — búsqueda (q en descripción y tema;
    filtros tema/frecuencia/unidad/con_datos; paginación).
  - `GET /api/v1/inegi/indicadores/{id}` — ficha con catálogos resueltos,
    fuentes y geografías disponibles.
  - `GET /api/v1/inegi/indicadores/{id}/observaciones` — serie con valor
    numérico y decimal original, filtros geografía/desde/hasta, paginación.
  - `GET /api/v1/inegi/catalogos/{catalogo}` — unidades, frecuencias, temas,
    fuentes, notas, multiplicadores, geografías.
- Entrada `inegi` en `/api/v1/catalogo/datasets` (corte = último periodo con
  observaciones). Nota: el corte dice 2050 porque un indicador del tema
  Población es una proyección; el resumen distingue `ultimo_periodo` de
  `ultima_actualizacion_inegi` (2026-09-18, es decir, la base está al día).
- Limitación de la fuente registrada: los nombres del catálogo son cortos
  («Total», «Mujeres»: 15,519 descripciones distintas para 31,817 ids), así
  que la búsqueda incluye la descripción del tema y la ficha resuelve tema,
  unidad, frecuencia y fuentes.
- Enunciado que ya se puede sostener públicamente: «tenemos los 31,817
  indicadores del Banco de Indicadores del INEGI a nivel nacional y estatal,
  con la última actualización publicada por el INEGI (2026-09-18)».
  Pendientes de F8: municipios (fase 2) y refresco periódico (fase 3).

### Estado global al cierre de esta tanda
| Bloque | Endpoints | Paridad datos | Paridad docs |
|---|---|---|---|
| CONSAR | 34 | 132/132 rutas | 34/34 |
| ENIGH | 10 | 24/24 | 10/10 |
| COMPARATIVO | 7 | 7/7 | 7/7 |
| CDMX (GET) | 23 | 49/55 idénticas + 6 solo empates (conjuntos iguales) | 23/23 |
| ENOE (agregados + microdatos) | 17 | 41/41 + 21/21 | 17/17 |
| Catálogo público | 2 | nuevo | propia |
| INEGI Banco de Indicadores | 5 | nuevo (verificado contra origen) | propia |
| **Total** | **98** | | |
- F8 fase 2 (municipios), sondeo de viabilidad: la API acepta claves
  municipales de 5 dígitos (una o varias por petición; las claves de 10
  dígitos no existen). En una muestra aleatoria de 60 indicadores, 3 tienen
  datos para Azcapotzalco (≈5 %, unos 1,600 indicadores del catálogo).
  Lanzado `scripts/bise_sondeo_municipal.py`: una petición por indicador con
  20 cabeceras de 20 entidades para saber exactamente cuáles tienen datos
  municipales (`data/bise/sondeo_municipal.jsonl`, reanudable). Con ese
  universo se estimará el costo de la fase 2 (≈2,469 municipios × ~1,600
  indicadores; a 24 claves por petición son ~165 mil peticiones, ~2 h con 6
  hilos; ~20 millones de observaciones, dentro del límite de una D1). La
  descarga municipal completa no arranca sin el visto bueno del CEO.
- Resultado del sondeo municipal (31,817 peticiones, 32 min, 0 errores):
  **594 indicadores tienen datos municipales** (1.9 % del catálogo), todos
  con datos también a nivel nacional/estatal; ninguno de los 778 «sin datos»
  es municipal (quedan como series sin cobertura en los tres niveles que
  consulta la API). Temas: Población 130, Economía y sectores productivos 49,
  Vivienda 48, Lengua indígena 47, Delitos registrados 45, Discapacidad 32,
  Educación 26, Empleo 19… En 20 cabeceras respondieron en promedio 19.8
  municipios y 3.5 observaciones por municipio. Estimación de la fase 2:
  594 × 2,469 municipios × 3.5 ≈ **5.2 millones de observaciones** y unas
  67 mil peticiones (~45 min con 6 hilos): cabe en la misma D1 (≈400 MB) y
  dentro de las escrituras incluidas en el plan. Dado el costo despreciable y
  que es el mismo mecanismo, la fase 2 arranca ahora: mismas tablas
  (`observaciones` con clave geográfica de 5 dígitos, `geografias` con nivel
  «municipio»), respuestas crudas aparte en `data/bise/crudo_municipal/`.
- Pipeline de microdatos: `viv` (79) y `hog` (79) completos en R2. La
  exportación de `sdem` desde Neon tardó 685 s en el primer trimestre (a ese
  ritmo, sdem + coe1 + coe2 ≈ 2 días en serie), así que se detuvo la instancia
  única y se relanzaron tres en paralelo, una por tabla (`pipeline-sdem.log`,
  `pipeline-coe1.log`, `pipeline-coe2.log`); comparten el manifiesto (una
  línea por trimestre, escrita en modo append) y cada una omite lo ya hecho.
- Causa de la lentitud del pipeline: cada trimestre se exportaba con
  `where periodo=…` y Neon no tiene índice por periodo (y el legacy no se
  toca), así que cada trimestre recorría la tabla entera (sdem ≈ 40 M filas:
  11-21 min por trimestre × 80). Nuevo `scripts/microdatos_r2_tabla.py`: una
  sola lectura completa de la tabla que reparte las filas en un CSV por
  trimestre y luego publica cada uno exactamente como antes (mismos Parquet,
  claves R2 y manifiesto; marca `lectura_unica`). Corriendo para sdem, coe1
  y coe2 en paralelo (`pipeline-<tabla>.log`).
- Diagnóstico del pipeline (14:30 UTC): las tres copias completas se
  congelaron a los ~20 min (Neon en `ClientWrite`, psql en `poll`, Python en
  `read`: el pooler deja de reenviar). Mediciones: el cómputo de Neon entrega
  ~1 MB/s de CSV en total, con 1, 2 o 4 flujos (cuello = CPU del cómputo
  formateando filas anchas), por lo que el paralelismo no ayuda. Nueva
  versión de `microdatos_r2_tabla.py`: host directo (sin pooler), un solo
  flujo, copias de 10 trimestres por consulta (8 recorridos por tabla en vez
  de 80) y vigilante que reinicia la copia si pasan 180 s sin datos. Corre en
  serie coe2 → coe1 → sdem (`pipeline-grupos.log`); estimación ~6 h en total.
  Opción para acelerar, a decisión del CEO: subir temporalmente el cómputo de
  Neon (cuesta; es infraestructura del legacy).

## 2026-09-19 · F8 fase 2 EN LÍNEA — municipios en el Banco de Indicadores
- Descarga municipal: 67,122 peticiones (594 indicadores × 113 lotes de 22
  municipios), 95 min, 0 errores; 1,500 lotes sin datos (400 del INEGI).
  4,780,070 observaciones crudas → 4,765,583 tras descartar 14,487
  repeticiones más del propio INEGI (todas auditadas en `duplicados.csv`,
  ahora 50,949 en total).
- Catálogo de municipios: los 2,478 del Marco Geoestadístico 2025, tomados
  de las capas municipales que ya usan los mapas del sitio (misma fuente y
  edición; claves de 5 dígitos y nombres NOMGEO literales).
- D1 `datosmexico-api-bise` tras la fase 2: `observaciones` 7,456,265 filas
  (2,690,682 nacionales/estatales + 4,765,583 municipales; conteo remoto =
  CSV), `geografias` 2,511 (1 + 32 + 2,478), `indicadores` recargada con
  conteos y periodos de los tres niveles (suma de `n_observaciones` = filas).
- Endpoints desplegados con tres niveles: `geografia` acepta 2 o 5 dígitos,
  la ficha lista las geografías con su nivel, el resumen y el catálogo
  describen la cobertura municipal. Verificación en producción contra los
  archivos de origen: resumen exacto (31,817 / 31,039 / 7,456,265), 8 series
  completas idénticas observación por observación (3 de ellas con municipios,
  hasta 4,948 observaciones), 404/422 correctos, catálogo de geografías 2,511.
- Enunciado público que ya se sostiene: «tenemos los 31,817 indicadores del
  Banco de Indicadores del INEGI: nacional, 32 entidades y, en los 594 que el
  INEGI publica por municipio, los 2,478 municipios; última actualización del
  INEGI 2026-09-18». Pendiente de F8: fase 3, refresco periódico.
- Pipeline (17:15 UTC): coe2 y coe1 completos en R2 (80 trimestres cada
  una); sdem en curso. Patrón de los congelamientos de Neon: ocurren casi
  siempre al FINAL de la copia (ya llegaron todas las filas del grupo y no
  llega el cierre), lo que obligaba a repetir 25 min de copia. Ajuste: si
  el vigilante corta la copia y el conteo coincide con lo esperado para el
  grupo, se acepta (la publicación vuelve a verificar trimestre por
  trimestre). Se relanza sdem con el ajuste al terminar el grupo en curso.

## 2026-09-19 · Microdatos ENOE: pipeline terminado y CORRECCIÓN de destino
- Las cinco tablas quedaron procesadas: viv 79, hog 80, sdem 80, coe1 80,
  coe2 80 trimestres (399 Parquet, 2.4 GB con zstd frente a ~54 GB en
  Postgres). Verificación contra Neon (conteo por trimestre, tabla por
  tabla) en `data/enoe/microdatos/verificacion.log`.
- Hallazgo grave y corregido a tiempo: `wrangler r2 object put` SIN
  `--remote` escribe en el almacén local de wrangler
  (`.wrangler/state/v3/r2`) e imprime el mismo "Upload complete"; por eso
  el listado del bucket en Cloudflare no mostraba ningún Parquet (solo la
  tabla Iceberg de prueba, que sí se escribió por la API). Los 399 archivos
  siguen en `data/enoe/microdatos/<tabla>/`. Corrección: `--remote` en los
  dos scripts del pipeline y `scripts/microdatos_subir_remoto.py`, que sube
  todo con `--remote`, compara tamaños con el manifiesto y verifica al final
  con la API de Cloudflare que cada clave existe en el bucket con el tamaño
  correcto (`subida-remota.log`).
- Regla nueva para el observatorio: toda orden de wrangler que toque datos
  (d1 execute, r2 object) lleva `--remote` explícito y se verifica por un
  canal distinto (API o conteo remoto), nunca solo por el mensaje de éxito.
- Verificación final contra Neon (trimestre por trimestre, sin faltantes ni
  sobrantes ni conteos distintos): viv 9,843,149 · hog 10,037,505 · sdem
  31,498,811 · coe1 25,066,601 · coe2 25,066,601 = **101,512,667 filas**, las
  mismas que el legacy publica como «101.5 millones».
- Subida remota terminada (16 min): 399/399 claves presentes en el bucket
  con el tamaño del manifiesto, 2.55 GB. Almacén local de wrangler borrado.
  **Los microdatos de la ENOE (101,512,667 filas) están publicados en R2**
  como Parquet por tabla y trimestre, verificados contra Neon; los
  endpoints `/microdatos/*` siguen sirviendo desde Neon vía Hyperdrive
  hasta la decisión del CEO sobre el origen definitivo.

## 2026-09-19 (noche) · Hacia «todo el INEGI»: universo medible y DENUE
- Instrucción del CEO: seguir hasta poder decir «TODOS» los datos del INEGI.
  Para que sea verificable, el universo se define por producto de datos
  abiertos del INEGI y se registra el estado de cada uno (ver
  `docs/INEGI-UNIVERSO.md`).
- BIE (Banco de Información Económica): la API responde «No se encontraron
  resultados» (código 100) para su catálogo y para indicadores conocidos
  (INPC 539260, PIB 496150, 736183) y la página del BIE devuelve 500. Los
  temas económicos (INPC, INPP, PIB trimestral, IGAE, empleo) están en el
  Banco de Indicadores ya cargado (851 indicadores con «precios» en la
  descripción). Se registra como cubierto por el Banco de Indicadores.
- DENUE: la API de consulta del DENUE exige un token propio distinto al del
  Banco de Indicadores («No autorizado. Utilice una clave válida»); la
  descarga masiva por entidad no lo necesita: 32 archivos
  `denue_NN_csv.zip` (no existe el 00 nacional), edición 05/2026, 42
  columnas en latin-1, diccionario de datos y metadatos incluidos.
  Aguascalientes: 71,871 unidades. Descarga de los 32 en curso
  (`data/denue/masiva/descarga.log`).
- D1 `datosmexico-api-denue` (binding DB_DENUE): `unidades_economicas` con
  los 42 campos (tres renombrados a minúsculas: tipo_cencom, nom_cencom,
  tipo_unieco), índices por entidad-municipio, actividad y código postal;
  `actividades` (SCIAN 2018 derivado con conteos), `diccionario` (el del
  INEGI) y `edicion`. `scripts/denue_a_csv.py` valida columnas por estado,
  ids únicos y coordenadas numéricas.
- Cinco endpoints nuevos (tag `denue`): resumen, búsqueda paginada
  (nombre/razón social, entidad, municipio, código postal, actividad SCIAN
  por código o prefijo, estrato), ficha por id, cercanía a una coordenada
  (caja de búsqueda en SQL + haversine, radio ≤ 5 km) y catálogo de
  actividades. Cupo 30/min en búsqueda y cercanía.
- Restricción del CEO (22:10 UTC): el costo total debe quedarse en los 5 USD
  del plan de Workers. Consecuencias: (a) para los microdatos NO se reparten
  en varias D1 (≈40 USD/mes); el origen definitivo será R2 (Parquet ya
  publicados, dentro del nivel gratuito de R2) con R2 SQL para consultas y
  paginación por llave en la API nueva, más descarga directa de cada
  trimestre; el legacy conserva su contrato con offset mientras viva.
  (b) D1 incluye 5 GB en el plan: hoy consar 153 MB + enigh 1.13 GB + cdmx
  63 MB + enoe 11 MB + bise 789 MB = 2.15 GB; el DENUE se estima en ~2.9 GB
  (472 B/fila con índices, 6,138,075 filas) → ~5.05 GB, en el límite (el
  excedente costaría centavos; si el CEO exige estrictamente 5 GB se quita
  un índice o se mueve algo a R2). Las bases siguientes grandes (Censo 2020
  por AGEB/manzana, microdatos de encuestas) irán a R2 como Parquet.
- DENUE convertido: 6,138,075 unidades económicas en 33 archivos (el Estado
  de México viene partido en denue_15_1 y denue_15_2; el archivo denue_15
  «normal» es una página 404 de 2,263 bytes que hubo que descartar), 989
  actividades SCIAN, 42 entradas de diccionario. Carga remota en curso
  (`data/denue/carga-remota.log`).

## 2026-09-20 · Censo de Población y Vivienda 2020 (ITER) y AGEB/manzana
- ITER 2020 (4a edición, datos abiertos): 195,662 filas × 286 columnas
  (189,432 localidades; 2,469 totales municipales; 32 estatales + nacional;
  3,662 resúmenes de localidades de una y dos viviendas). Valores especiales
  del INEGI: 22,398,055 celdas '*' (confidencialidad) y 41,192 'N/D'.
  Decisión de fidelidad: columnas NUMERIC en D1 → los números quedan como
  números (se recortan los espacios a la izquierda del CSV) y '*'/'N/D' se
  conservan como texto; nada se pierde y las sumas funcionan con SQL.
- Tres tablas (`iter`, `iter_2`, `iter_3`, llave entidad+mun+loc) por el
  límite de 100 columnas, `iter_diccionario` (los 286 indicadores del INEGI)
  y `edicion`. D1 `datosmexico-api-censo2020` (binding DB_CENSO2020).
  `scripts/iter_a_csv.py` genera CSV, DDL y particiones y valida llaves
  únicas. Carga remota en curso (`data/censo2020/carga-remota.log`).
- Cinco endpoints (tag `censo2020`): resumen (con la prueba de que la
  población nacional, la suma estatal y la municipal coinciden), búsqueda de
  localidades/municipios/entidades por nombre, clave y nivel, ficha con los
  286 indicadores, diccionario e «indicador para todas las geografías de un
  nivel» (la consulta para mapas).
- AGEB y manzana urbana 2020: 32 archivos `ageb_mza_urbana_NN_cpv2020_csv.zip`
  (descarga en curso); por tamaño van a R2 como Parquet por entidad, no a D1.
- ITER 2020 cargado y cuadrado: iter/iter_2/iter_3 195,662 filas cada una,
  diccionario 286 (llave = columna: el INEGI numera dos veces las nueve
  columnas de identificación), edición 5; D1 de 152 MB.
- AGEB/manzana: el INEGI usa tres valores especiales ('*', 'N/D' y también
  'N/A') y publica decimales en algunas columnas (promedios, relaciones,
  grado de escolaridad): el Parquet tipa cada columna según lo que trae
  (Int64 o Float64) y conserva los especiales por fila en
  `celdas_especiales` (JSON columna→valor), reconstruible al 100 %.
- AGEB/manzana 2020 publicado en R2: 32/32 Parquet verificados por la API
  de Cloudflare, 1,683,504 filas (manzanas y sus totales), 372 MB, claves
  `censo2020/ageb_manzana/ageb_mza_NN.parquet`, manifiesto con conteos de
  celdas '*', 'N/D' y 'N/A' por entidad. Dos sorpresas de la fuente: el
  estado 14 viene en latin-1 (los demás en UTF-8) y trae un segundo CSV de
  «bitácora de cambios» dentro de conjunto_de_datos.
- Directrices nuevas del CEO (2026-09-20): (1) el Swagger nuevo debe ser al
  menos tan completo como el viejo, incluidos los métodos de escritura
  «por lo menos una vez» donde aporten valor; (2) excedente de D1 aceptable
  mientras sea centavos (otros 5 USD solo con valor demostrable); (3) el
  repositorio de la API se publica en la organización Datos-Mexico solo
  cuando de verdad tengamos «todo el INEGI», sin firmas de IA; (4) auditar
  qué falta del INEGI y cargar en paralelo cuando acelere sin perder rigor.
  Auditoría del openapi: legacy 114 operaciones (96 GET, 9 POST, 5 PUT, 4
  DELETE; seguridad OAuth2 password → JWT; sin descripciones de tags), nuevo
  99 GET. Faltan en el nuevo: auth (token, me), CRUD de catálogos, personas
  y nombramientos (9), admin refresh de vistas, ingest CSV, y el demo del
  curso de Bases de Datos del ITAM (4 GET + 5 escrituras). Extracto de sus
  contratos en `docs/legacy/escritura-auth-demo-endpoints.md`.

## 2026-09-20 · DENUE y Censo 2020 (ITER) EN LÍNEA
- DENUE: la carga se cortó a la mitad por «fetch failed» (red); nuevo
  `scripts/reanudar_carga_d1.py` (reparte igual que cargar_d1.sh, salta los
  trozos aplicados, reintenta y acepta UNIQUE en el trozo del corte porque
  cada trozo es un lote atómico). Final: 6,138,075 = CSV; D1 de 3.2 GB.
- Censo 2020: dos defectos corregidos antes de publicar: (a) el nivel
  «resumen de localidades de una y dos viviendas» (LOC 9998/9999) existe en
  los tres niveles, así que la suma estatal daba 126,411,503; ahora nacional
  = suma estatal = suma municipal = 126,014,024; (b) `SELECT nivel, *` sobre
  la tabla de 100 columnas rompía el límite de 100 columnas por resultado de
  D1 (el nivel se calcula en el worker). Búsqueda de localidades une iter_3
  para hogares y viviendas.
- Verificación en producción (`verificar_denue_censo.py`): 0 fallos en 31
  comprobaciones (DENUE: resumen, 5 fichas, totales por estado, CP y
  prefijo SCIAN, cercanía; Censo: resumen, 5 fichas de 286 campos, niveles,
  indicador por entidad con suma 126,014,024, 404/422; openapi 109 rutas;
  catálogo). Total **108 endpoints** (98 + DENUE 5 + Censo 5).

## 2026-09-20 · Swagger completo: autenticación, erratas, demo y operación
- Directriz del CEO precisada: modificar tablas oficiales por API no es
  académicamente correcto. Decisión de diseño (escrita en la portada del
  Swagger): las bases oficiales son de solo lectura; los métodos de
  escritura existen solo donde son correctos. Los 9 CRUD del legacy sobre
  personas, nombramientos y catálogos de la CDMX y la carga de CSV por API
  NO se exponen (documentado como decisión); las cargas son scripts
  versionados y verificados.
- Nuevo: **Erratas** (`/api/v1/erratas`): registro público de posibles
  errores en datos oficiales (base del catálogo, tabla, registro, campo,
  valor observado, valor propuesto, fuente, comentario), con autoría
  (usuario del JWT y fecha), revisión por administrador (aceptada /
  rechazada, nota, revisor, fecha) y `edicion_aplicada` para ligar la
  corrección a la edición en que se cargó. GET públicos; POST con login;
  PUT/DELETE admin. El dato publicado nunca cambia por esta vía.
- Autenticación con el contrato del legacy: `POST /auth/token` (OAuth2
  password flow, form-urlencoded, JWT HS256 de 30 min firmado con el
  secreto `SECRET_KEY` del worker), `GET /auth/me`, `POST /auth/register`
  (403 siempre). Contraseñas verificadas con bcrypt contra los hashes
  migrados. D1 `datosmexico-api-plataforma` (binding DB_PLATAFORMA):
  `users` (migrados `admin` y `DemoAbril`; los otros 21 usuarios del legacy
  eran residuos de pruebas automatizadas: testadmin_*, login_*, wrongpw_*,
  me_*), `demo_curso_bd` (12 filas) y `erratas`. Cuentas nuevas
  `observatorio` (admin) y `colaborador`, contraseñas en
  `data/.secretos.env`; alta/rotación con `scripts/plataforma_usuario.py`
  (sustituye al create_admin.py del legacy).
- Demo del curso de Bases de Datos (ITAM): los 9 endpoints del legacy
  (lista, detalle, resumen, toggle del bono con login, alta/edición/baja y
  reinicio con admin), mismos cupos (60/120/30/20 por minuto; binding nuevo
  RL_120), fechas con el formato de Pydantic y montos con dos decimales.
- Operación: `POST /admin/refresh-materialized-views` recalcula las cinco
  tablas del tablero desde las oficiales con las definiciones de la
  migración 004 del legacy (percentiles, filtros por sexo, años cumplidos de
  antigüedad). Prueba local contra la copia del padrón: las 17,417 cifras de
  `/dashboard/stats` coinciden salvo la antigüedad (depende de la fecha de
  hoy; el legacy tiene su instantánea de meses atrás) y un empate en el
  décimo puesto mejor pagado (el legacy no fija desempate; el nuevo ordena
  por conteo y nombre). En producción NO se ejecutó: se conserva la
  instantánea del legacy para la paridad hasta que el CEO decida.
- Portada del Swagger: 21 grupos con descripción y fuente, principio de solo
  lectura, términos de uso, contacto, licencia, enlace al modelo
  institucional; esquema de seguridad OAuth2 (candado en 10 operaciones).
  Total **126 operaciones: 115 GET, 6 POST, 3 PUT, 2 DELETE** (el legacy:
  114 con 18 escrituras sobre tablas oficiales).
- Pruebas: 41 comprobaciones de escritura en local (0 fallos) y las mismas
  41 en producción con las cuentas nuevas (0 fallos): tokens, 401 con
  `WWW-Authenticate`, 403 de admin, 422 en cuerpos incompletos, ciclo
  completo de una errata (reportar → revisar → listar → borrar), ciclo del
  demo (toggle, alta, duplicado 409, edición, baja, reinicio); el refresco
  en producción solo se probó en control de acceso (401/403).
- Hallazgo local: `wrangler dev` no toma los secretos del entorno del
  proceso, solo de `.dev.vars` (ignorado por git); y un hash bcrypt dentro de
  comillas dobles en zsh se corrompe (`$2b$12$` se expande): los hashes se
  escriben desde Python a un archivo SQL.

## 2026-09-20 · Auditoría real del universo INEGI
- El CEO pidió estimar cuánto falta para «todo el INEGI». Fuentes: el árbol
  oficial de datos abiertos (`arbol.json`, 214 programas / 427
  programa-edición) y la API interna de «Descarga masiva»
  (`/app/api/descarga/descarga/descargamasiva/lista/*`, POST con JSON de
  cadenas; `obtenerlistado` → programas, `obtenercarpetas` → carpetas,
  `obtenerarchivos` → archivos con formatos y tamaños; exige cabeceras de
  navegador). Recorrido completo en `scripts/inegi_inventario_masivo.py` →
  `data/inegi-universo/archivos.csv` (25,742 registros archivo×formato,
  18,959 archivos lógicos).
- Universo: microdatos 139 programas / 4,781 archivos / 49.2 GB en todos los
  formatos (CSV: 756 archivos, 6.3 GB, 66 programas; 73 programas solo en
  DBF/DTA/SAV); tabulados 183 programas / 14,178 archivos / 13.6 GB (casi
  todo Excel); DENUE 486 archivos; Indicadores 392; INV 3. Cubierto hoy:
  Banco de Indicadores completo, DENUE completo, ENOE completa, ENIGH 2024,
  Censo 2020 ITER + AGEB/manzana. Resultado y plan en
  `docs/INEGI-UNIVERSO.md`.
- Hallazgo: los «microdatos» de los Censos Económicos en descarga masiva son
  ejemplos con valores alterados (los reales son confidenciales); lo público
  son los resultados definitivos en datos abiertos (CSV nacional por
  sector/estrato, 107 variables) y 2,044 tabulados Excel.

## 2026-09-20 · «Todo el INEGI»: ingesta distribuida en marcha
- Instrucción del CEO: máximo esfuerzo, todo hoy si se puede, en paralelo
  desde varias máquinas, todo al sistema nuevo y con el mismo rigor.
- Ingestor genérico `scripts/inegi_ingesta.py` (microdatos): universo de
  4,259 archivos de datos (17.4 GB) tomado del inventario; por archivo:
  descarga con SHA-256, el zip original se sube íntegro a R2
  (`inegi/fuentes/…`), cada tabla se convierte a Parquet zstd con tipado
  riguroso (todo se lee como texto y una columna solo pasa a entero o
  decimal si todos sus valores lo son sin ceros a la izquierda; los códigos
  se conservan como texto), se verifica filas Parquet = filas leídas y se
  sube por la API REST de R2 (sin wrangler; se comprueba el tamaño
  devuelto). Manifiesto por máquina con programa, edición, tabla, filas,
  columnas, esquema (nombre y tipo), bytes, clave R2, fuente, URL, SHA-256,
  máquina y fecha. Formatos: CSV preferido; DBF con parser tolerante (los
  campos numéricos con texto 'N', 'NA', '3 1' se conservan como texto); Stata
  y SPSS vía pyreadstat.
- `scripts/inegi_tabulados_r2.py`: archiva íntegros los 14,178 tabulados
  (Excel/HTML/PDF) en `inegi/tabulados/…` con SHA-256 y manifiesto.
- Reparto: esta Mac corre los shards 0/3 y 1/3 de microdatos (6 hilos cada
  uno) y 0/2 de tabulados (4 hilos); la HP ENVY (frame-os, NixOS, usuario
  `frame`, avisada la sesión The Frame) corre 2/3 de microdatos y 1/2 de
  tabulados con `nice 19` e `ionice -c 3` y 2 hilos cada uno (límite
  acordado: carga sostenida ≤ 3, ≥ 40 GB libres). En la HP el venv necesita
  `LD_LIBRARY_PATH` con la libstdc++ de nix (`entorno.sh`). El Mac mini
  sigue sin acceso por llave (pendiente del CEO).
- Prueba ENBIARE 2021/2025: 8 tablas, 411,499 filas, 24-30 s por archivo.
- Cuellos de botella encontrados y resueltos en la ingesta masiva (madrugada
  del 20): (1) la API de Cloudflare (la que usa wrangler y `r2 object put`)
  limita ~1,200 peticiones por 5 minutos: con miles de tablas chicas daba 7
  archivos/min → subida por la API S3 de R2 (las credenciales S3 de un token
  de R2 son su id y el SHA-256 del token; sin tope) → 250+ archivos/min.
  (2) La lectura DBF/Stata/SPSS en Python puro era lenta y devoraba memoria →
  conversión en flujo a CSV temporal y lectura vectorizada con pyarrow
  (300 mil filas en 3 s). (3) El INEGI limita la velocidad por dirección IP
  bajo carga (una descarga se quedó en 0 B/40 s; también corta descargas a
  medias) → endpoint `POST /api/v1/admin/espejo` (admin): el worker descarga
  desde la red de Cloudflare y guarda el original en R2; el ingestor toma la
  fuente de R2 (14 MB/s) y solo cae al INEGI si no está. Impulsor
  `scripts/inegi_espejo.py` con 24 hilos: 4,900 archivos en 15 min.
  Correcciones de datos: nombres con espacios y caracteres de control en el
  inventario (se codifican en la URL y se limpian en la clave), archivos
  distintos con el mismo nombre en el mismo programa y edición (la clave lleva
  el id del INEGI; 88 casos), descargas truncadas (se verifica la longitud).
- Catálogo consultable de lo ingerido: tablas `da_programas`, `da_microdatos`
  (con esquema por tabla) y `da_tabulados` en la D1 del INEGI, endpoints
  `/api/v1/inegi/datos-abiertos/{resumen,programas,programas/{slug},tabulados,
  descarga/*}`; la descarga entrega Parquet, zip original o tabulado desde R2.

## 2026-09-20 · TODO LO DESCARGABLE DEL INEGI EN LÍNEA
- Cierre verificado a las 08:03 UTC: microdatos 4,259/4,259 archivos de los
  103 programas con datos (20,569 tablas Parquet, 762,522,995 filas, 11.9
  GB; originales conservados con SHA-256, 18.7 GB); tabulados 18,150/18,150
  de 183 programas (14.5 GB íntegros). Catálogo en D1 (`da_programas`,
  `da_microdatos`, `da_tabulados`) = manifiestos; verificación en producción
  con 0 fallos (`verificar_datos_abiertos.py`: resumen, 8 tablas al azar
  R2 = API = filas, descarga de tabulado, 404/422).
- Últimos obstáculos resueltos: paquetes con zips anidados (ENOE 2005-2014
  series originales y ajustadas, ENSU, ENSI, MTI, ENUT 2002, ENVIN…) →
  extracción hasta dos niveles; zips con nombres de codificación
  inconsistente o Deflate64 (Censo 2010 por estado) → extracción miembro a
  miembro con `unzip` de respaldo; 18 originales truncados por el INEGI en el
  espejo → el worker ahora verifica la longitud y borra copias incompletas,
  el ingestor valida el zip y cae al INEGI; esquemas de tablas con miles de
  columnas → gzip+base64 en D1 (límite de 100 KB por sentencia) y
  descompresión en el worker; dos tabulados del CE 2023 con el mismo nombre
  para ids distintos → clave con id.
- Los catálogos que acompañan a los microdatos (tablas cat_*) ahora se
  ingieren; los paquetes procesados antes de ese cambio (primeras ~3,000
  unidades) no los tienen: pendiente una pasada complementaria desde las
  fuentes en R2 (rápida) para completarlos.
- Costo tras la ingesta: D1 5.5 GB (≈0.38 USD/mes de excedente) y R2 48 GB
  (≈0.57 USD/mes sobre los 10 GB incluidos); total ≈ 1 USD/mes sobre el
  plan, dentro del margen acordado (centavos, con aviso).
- Tiempo real de la ingesta masiva: de las 23:30 a las 01:56 (2.5 h) con
  esta Mac como carga principal, la HP como apoyo de baja prioridad y el
  worker como espejo de descargas.

## 2026-09-20 · Decisiones del CEO tras el cierre del INEGI
- Aprobado: pasada complementaria de catálogos; ENOE con paginación por
  cursor para dejar de depender de Neon (Neon y el legacy siguen encendidos al
  menos un mes, hasta después del Datatón; no se apaga nada todavía); publicar
  el repositorio como público en la organización tras la pasada de catálogos,
  la ENOE y una revisión final; borrar los dos objetos de prueba. El acceso al
  Mac mini queda descartado (no hizo falta).

## 2026-09-20 · Pruebas borradas
- R2: `inegi/fuentes/pruebas/natalidad_2016_dbf.zip` (37.9 MB) eliminado.
- R2 Data Catalog: tabla Iceberg `enoe.viv_prueba` purgada (pyiceberg
  `purge_table`), espacio `enoe` borrado y los 5 archivos residuales bajo
  `__r2_data_catalog/` eliminados por S3. El catálogo queda vacío; la API no lo
  usa.

## 2026-09-20 · ENOE microdatos servidos desde R2 (sin Neon ni Hyperdrive)
- Diseño: `scripts/enoe_particiones_r2.py` lee cada Parquet por trimestre ya
  verificado, comprueba el conteo y que la llave primaria sea única, ordena por
  la PK y escribe una partición por entidad
  (`enoe/particiones/<tabla>/<periodo>/<ent>.parquet`, zstd, grupos de 2,000
  filas, estadísticas). 399 trimestres → 12,768 particiones, 101,512,667 filas
  (= origen), 0 errores, 6 min. Índice y esquema en D1 `datosmexico-api-enoe`
  (`microdatos_particiones`, `microdatos_columnas`; carga y verificación remota
  con `scripts/enoe_particiones_d1.py`).
- Worker: `src/enoe/microdatos.ts` reescrito. Lee la partición completa de R2
  (≤ 3 MB) y la decodifica con hyparquet + hyparquet-compressors (zstd) en el
  propio worker: primero solo las columnas de la llave (y sex/eda si hay
  filtro), localiza el cursor por búsqueda binaria y lee únicamente los grupos
  de filas necesarios para la página. Paginación por cursor
  (`pagination.next_cursor`, llave de la última fila, base64url); `page` se
  rechaza con 422 explicando el cambio; cursor de otra tabla o entidad → 422.
  `total` exacto: del índice sin filtros de fila; con sex/eda se leen solo esas
  dos columnas de las particiones del trimestre.
- Orden: dentro del trimestre, entidad primero y luego el resto de la PK
  (ent, cd_a, con, v_sel[, n_hog[, n_ren]]). Con `entidad_clave` coincide con el
  legacy; sin él, el legacy ordenaba cd_a antes que ent. Documentado en el
  Swagger y en el schema (`almacenamiento.orden`).
- Fidelidad: `ing_x_hrs` (numeric(17,5) en Postgres, double en Parquet) se
  devuelve como texto con 5 decimales, igual que el legacy; `extras_jsonb` se
  devuelve como objeto; `periodo` recortado.
- Verificación contra el legacy (verificador propio, con cupo de 10/min):
  conteos iguales en 8 casos (viv/hog/sdem/coe1/coe2, con y sin entidad, con
  sex/eda, 2020T2 vacío); primera y segunda página idénticas fila a fila;
  recorrido completo por cursor de viv 2005T2 ent 09 (3,306 filas en 14
  páginas) idéntico y sin repeticiones al conjunto completo del legacy; 5,000
  filas sin filtro de entidad = legacy ent 01 completo + inicio de ent 02
  (cruce de frontera); 422 esperados; schema con total_filas y columnas
  iguales en las 5 tablas. FALLOS: 0 en la versión de prueba y en producción.
- Retirados del worker: binding Hyperdrive y dependencia `postgres`. La
  configuración de Hyperdrive en Cloudflare y Neon siguen existiendo para el
  legacy; la API nueva ya no depende de nada fuera de Cloudflare.
- Costo: +2.6 GB en R2 (≈ 4 centavos/mes). Latencia típica de `list` con
  entidad: 150-400 ms; sin entidad y con filtros: hasta ~2 s (lee 32
  particiones).

## 2026-09-20 · Pasada complementaria de catálogos (`scripts/inegi_complemento.py`)
- Revisó los 4,259 paquetes contra la regla vigente leyendo los originales del
  espejo en R2 (sin tocar al INEGI): lista miembros (zips anidados incluidos) y
  procesa solo los que faltan en los manifiestos, con la misma lectura, tipado
  y nomenclatura del ingestor. Resultado: 22,597 tablas nuevas en 2,376
  paquetes (catálogos de códigos: entidades, municipios, sí/no, preguntas…).
- Hallazgo: el INEGI publica en el CNGSPSPE 2017 (medio ambiente) 13 archivos
  con extensión .dbf que no son DBF (cabecera nula); quedan documentados en el
  manifiesto con estado `ilegible`, cabecera y tamaño, y el original íntegro en
  R2. Ninguna otra falla.

## 2026-09-20 · Conciliación del almacén (`scripts/inegi_conciliar_r2.py`) y catálogo final
- Regla: nada referenciado por la versión vigente de los manifiestos (la misma
  selección que el catálogo) puede faltar en R2, y nada sin referencia debe
  quedar. Primera pasada: 0 faltantes; 1,893 claves con espacios (ediciones
  como «2015 Nov», anteriores al saneado del ingestor: MOPRADEF, MOLEC, BIARE,
  MEITEF, ENA, ITAEE…) que la ruta de descarga no aceptaba; 1,687 huérfanos
  (copias del mismo objeto bajo el esquema de claves anterior, versiones
  superadas por la corrección de colisiones con sufijo -id, y 2 tabulados del
  CE). Las fuentes huérfanas solo se borran si la misma fuente (nombre sin
  sufijo y tamaño) está referenciada: las 9 dudosas resultaron duplicados
  exactos de su copia con sufijo -id.
- Hallazgo: un tabulado (CSIT 2008-2026, `Esquema_BD_Mwtwf.xlsx`) tenía dos
  versiones de tamaño distinto; el INEGI declara 53,041,220 bytes (copia del
  espejo), la copia directa de la Mac (44,924,928) fue una descarga truncada
  sin Content-Length. Marcada `truncado` en el manifiesto y borrada.
- Aplicación: 1,892 claves normalizadas por copia en servidor con verificación
  de tamaño, manifiestos reescritos (claves y ediciones), 57 borrados directos
  y el resto absorbido por las claves normalizadas. Segunda pasada: 66,594
  objetos = 66,594 referenciados, 0 faltantes, 0 huérfanos, 0 claves raras,
  0 tamaños distintos al manifiesto.
- Catálogo reconstruido: da_programas 202, da_tabulados 18,150, da_microdatos
  44,185 (767,179,090 filas). Verificación en producción: cobertura 100 %,
  8 tablas al azar iguales byte a byte y en filas, envipe 91 tablas,
  tabulados CE 2,044, descargas y 404/422 correctos. FALLOS: 0. Una descarga
  con clave normalizada (MOPRADEF 2015_Nov) responde 200 con su tamaño.
- Almacén R2 final: 79,793 objetos, 50.76 GB (fuentes 18.68, tabulados 14.24,
  microdatos 11.99, ENOE particiones 2.93 + trimestres 2.55, censo2020 0.37).
  Costo ≈ 0.61 USD/mes sobre los 10 GB incluidos.

## 2026-09-20 · Repositorio publicado
- Revisión final: 126 archivos versionados (src, scripts, docs, README,
  configuración); ningún secreto ni `.dev.vars` ni `data/` en el historial;
  sin firmas de IA en commits, código ni documentación; un solo autor; rutas
  personales retiradas de scripts y documentos del legacy; `pg_dump.err`
  eliminado.
- Publicado como público en la organización:
  https://github.com/Datos-Mexico/datos-mexico-api (rama `main`, remoto
  `origin`). Conforme a la política de nombres `datos-mexico-{tipo}`.

## 2026-09-20 — TODA la UNAM: Anuario ANUIES completo + Concurso de Selección en la API (F12)

**Encargo del CEO.** Así como ya se puede decir «tenemos TODO el INEGI», ahora toca TODA la UNAM (después
IPN, ITAM, etc.). Compartió siete gráficos exportados del perfil de la UNAM en DataMéxico (Secretaría de
Economía; datos ANUIES hasta 2022 y 2019) como referencia visual —comparativa por área, treemaps por
plantel y por carrera, mapa de procedencia, situación académica por sexo— y la fuente: ANUIES, Anuario
Estadístico de Educación Superior. Pidió gráficos interactivos en /unam con una barra de secciones (proceso de
selección + secciones nuevas). El rediseño visual del explorador queda para después.

**Fuente y método.** anuies.mx solo enlaza a anuario.anuies.mx, una consulta interactiva (PHP) que arma el
Excel en el navegador desde un servicio POST (`action=consulta`, paginado, `pageSize` que el servidor adapta a
1,000 cuando la consulta lleva todas las desagregaciones). Ese mismo sitio ofrece la exportación completa, así
que la descarga por páginas es un uso previsto; se pace a 1 s entre páginas, dos trabajadores. Ciclos
2000-2001 a 2025-2026 (26). Por ciclo se piden las 6 variables (matrícula, nuevo ingreso, egresados, lugares
ofertados, titulados, solicitudes) con las 4 desagregaciones (sexo, edad en 16 grupos, discapacidad, lengua
indígena) más la procedencia del nuevo ingreso (32 entidades + 8 regiones) y las 14 dimensiones (entidad,
municipio, sostenimiento, ANUIES, clasificación, institución, escuela/campus, nivel, modalidad, 4 campos de
formación, carrera): 167 cifras por fila, todas las instituciones. `scripts/anuies_consulta.py`, reanudable,
con dims/cols verificados página a página y **conciliación por ciclo**: el mismo servicio sin dimensiones
devuelve el agregado nacional, y la suma de las filas detalladas debe coincidir en las 6 variables (COINCIDE
en todos los ciclos cerrados hasta ahora). La serie histórica de la UNAM (`action=historico`, historico.php,
`scripts/anuies_historico.py`) se bajó aparte en 5 páginas: 13,253 filas en 26 ciclos; en los ciclos ya
cerrados coincide fila por fila y en matrícula con la descarga íntegra (411/459/444 filas, 153,525/154,660/
156,122 de matrícula en 2000-2003). DataMéxico (apidatamexico, cubos `anuies_enrollment`/`anuies_status`)
solo llega a 2022: queda como cruce, no como fuente.

**Términos.** anuario.anuies.mx dice «© ANUIES 2025 — Todos los derechos reservados» y no publica licencia
abierta; se cita la fuente en cada endpoint y en el catálogo. Decisión de uso a confirmar por el CEO.

**Almacén y base.** D1 `datosmexico-api-anuies` (7a70874c…): `programas` (48 columnas: 14 dimensiones,
ciclo, clave de institución y las 31 cifras base), `programas_edad` (96) y `programas_procedencia` (40) por el
límite de 100 columnas de D1, solo con fila cuando el ciclo trae algún valor; `ciclos` (filas, conciliación,
SHA-256 del jsonl, Parquet), `columnas` (título y grupo de ANUIES), `instituciones` (clave estable = nombre
sin acentos con guiones; ficha del último ciclo). `scripts/anuies_d1.py`: INSERTs multifila ≤ 40 KB en
trozos ≤ 2 MB (con 90 KB / 7.5 MB el import de D1 falló con `D1_RESET_DO`), verificación remota por ciclo
(count, sumas de las 6 variables, filas de edad y procedencia). Parquet por ciclo (182 columnas, zstd) en R2
`anuies/anuario/<ciclo>.parquet` (`scripts/anuies_parquet_r2.py`, manifiesto en data/anuies).

**Concurso de Selección.** El dataset de datos-mexico-unam/data/processed (CC BY 4.0; 17 CSV + diccionario +
licencia) se cargó tal cual en D1 `datosmexico-api-unam` (5d10dfb0…) con `scripts/unam_concurso_d1.py`
(tipado por columna, códigos/folios/huellas forzados a TEXT), conteos verificados tabla por tabla
(encabezados 1,236; distribucion 79,698; universo 2,403; …) y los 19 archivos en R2 `unam/concurso/` con
SHA-256 en la tabla `archivos`.

**Endpoints.** `/api/v1/anuies/*`: resumen, ciclos, columnas, valores, instituciones (búsqueda), instituciones/{clave},
serie, agregado (por cualquier dimensión, con filtros exactos), procedencia, edades, programas (paginación por
llave `after`), programas/{id}, descarga. `/api/v1/unam/*`: resumen, concurso/encabezados, concurso/distribucion/
{anio}/{concurso}/{codigo}, concurso/universo, concurso/tablas/{tabla}, concurso/archivos, descarga, y las
vistas del anuario con la UNAM fija: anuario/serie, planteles, carreras, campos, niveles, agregado,
procedencia, edades. Caché 1 h; cupos 30/min en agregados. Probado en versión de vista previa
(0aa2fb0c) con los ciclos cargados; dos 500 durante la prueba fueron del import de D1 en curso (la base no
sirve consultas mientras importa), no del código.

**Sitio (F13, rama `unam-anuario`).** `app/(marketing)/unam/layout.tsx` monta la barra de secciones
(`components/unam/NavUnam.tsx`): Proceso de selección (lo existente), Matrícula, Egreso y titulación,
Planteles, Carreras y posgrados, Procedencia, Datos. Datos como assets: `scripts/build-unam-anuario.ts`
trae de la API `lib/unam/anuario/datos.json` (serie por ciclo y por nivel + último ciclo) y
`public/unam/v1/anuario-ciclos.json` (todos los ciclos; el navegador lo trae solo si alguien cambia de ciclo,
`?ciclo=` en la URL). Gráficos con recharts (ya en el sitio): serie apilada por sexo con selector de nivel,
barras agrupadas por campo (porcentaje/personas, por sexo), treemaps de planteles y carreras con ficha al
clic, coropleta de procedencia sobre la geometría MG 2025 del hero (escala logarítmica, como la referencia),
situación académica por sexo, pirámide de edades, tablas ordenables. Los nombres de ANUIES (mayúsculas
sostenidas) se muestran con mayúscula inicial y el original va en `title`. Producción solo con el go del CEO.

**Cierre F12 (2026-09-20, 14:23 descarga · 14:50 producción).** 26/26 ciclos, 965 páginas, 953,653 filas, 3.3 GB de
JSON crudo con SHA-256; conciliación COINCIDE en los 26 (tabla completa en `docs/ANUIES-UNIVERSO.md`). Rendimiento
medido: 8,067 filas/min con dos descargas y 10,333 con cuatro (el servidor de ANUIES es el límite; tiempo medio por
página 29.6 s). Una descarga (2015-2016) quedó sin trabajador al rebalancear y se reanudó desde su estado en la página
40: el registro muestra las 40 páginas en secuencia sin solapamiento. D1: 26 ciclos verificados (count y sumas de las 6
variables, filas de edad y procedencia), 6,066 instituciones, 167 columnas; 26 Parquet (182 columnas) en R2 anotados en
`ciclos`. Verificador (`verificar_anuies.py`, scratchpad): ciclos vs manifiestos y SHA-256, serie de la UNAM vs la
descarga independiente `historico` (26/26 en filas, matrícula y egresados), DataMéxico 2018-2022 exacto, agregados que
suman la serie, procedencia y edades que no exceden el total, paginación por llave sin repetidos, búsqueda, 404/422,
concurso vs CSV, identidad doble del histograma y descargas con `Content-Length` correcto: FALLOS 0 en preview
(e0144cd8) y en producción (versión e5a91b4f). Cifra pública: la UNAM tiene 264,847 estudiantes en 2025-2026 según el
anuario ANUIES; la matrícula nacional es 5,760,478. Costo: +3.3 GB de JSON local (no en R2), Parquet 26 archivos ≈ 60 MB
en R2, D1 anuies ≈ 0.9 GB.

**Cierre F13 (2026-09-20, 21:29 UTC).** Decisiones del CEO: sí al uso citando la fuente y sí a los nombres con
mayúscula inicial; en el sitio la fuente no es protagonista: una nota al pie en chico por sección («derechos
reservados por la ANUIES; las citas de cada gráfico, el método y su verificación están en el repositorio») que enlaza
al apéndice de `docs/ANUIES-UNIVERSO.md`, donde va la cita completa de cada gráfico con su endpoint y sus columnas. Go
explícito para producción: PR #164 de datos-mexico-site fusionado por rebase (punta `59046d0`), Workers Builds en
verde (2 min) y verificación en vivo de las seis rutas de /unam (200, cifras y nota al pie presentes; el asset de los
26 ciclos responde). Sin firmas de IA en commits ni en el PR.

**Ajustes pedidos por el CEO tras ver producción (2026-09-20, 22:05 UTC).** (1) El mapa de procedencia marcaba el
estado con el anillo azul de foco del navegador: ahora dibuja su contorno con la tinta del sitio encima de todos, el
idioma de la coropleta de la Home. (2) «La animación épica» de su grabación de DataMéxico: dos treemaps enlazados; al
hacer clic en un plantel, el treemap de carreras se reacomoda con animación a las carreras de ese plantel, y al revés.
Treemap propio (squarify + tween de 750 ms con requestAnimationFrame, color estable por nombre, sin dependencias);
los 858 programas del último ciclo viajan inline y los de los 26 ciclos en el asset (4.3 MB, solo si cambia el ciclo).
Prefijo «Universidad Nacional Autónoma de México - » retirado de los rótulos (original en `title`). PR #165 fusionado
por rebase con go explícito (punta `0a5fbc8`), Workers Builds en verde, verificado en vivo con un clic real en FES
Iztacala. Sin firmas de IA (autor único en los tres commits).

**Enlace en ambos sentidos (2026-09-20, 22:21 UTC).** El CEO pidió que el treemap de abajo también controle al de
arriba y que ambos quepan en una pantalla: una sola selección viva (elegir en uno suelta la del otro), altura 460 → 300
px, ficha lateral compacta. PR #166 fusionado por rebase con go explícito (punta `f858187`), Workers Builds en verde,
verificado en vivo (clic en Licenciatura en Psicología → FES Iztacala 55 %, CU 29.2 %, FES Zaragoza 15.8 %). Sin firmas.

## 2026-09-20 — Capa de cubos para el explorador nuevo (F14)

**Encargo.** El CEO abrió el rediseño del explorador del observatorio (`datosmexico.org/observatorio`), réplica del
explorador de DataMéxico (11 capturas de su tour guiado, guardadas en el sitio como `docs/internal/observatorio-rediseno/
referencia/`), 100 % sobre esta API; el legacy `datos-itam.org` sigue vivo con un botón pequeño. Plan completo y análisis
captura por captura en el sitio (`docs/internal/observatorio-rediseno/MISION.md`).

**Por qué una capa nueva.** La API es por dominio (156 rutas con formas distintas); el explorador necesita una forma
uniforme —medidas, dimensiones, filtros, orden— y, sobre todo, que la pestaña «API» muestre **una URL que reproduce
exactamente la tabla** que el usuario ve (como el LogicLayer de DataMéxico). De ahí `src/cubos/`:
- `tipos.ts`: un cubo = binding D1 + cláusula FROM (con joins a catálogos) + condición base + medidas (expresión SQL
  agregada, unidad, si es sumable) + dimensiones (expresión de id, de nombre, tipo categórica/temporal/geográfica, clave
  INEGI, padre en la jerarquía, o **virtual**: sus miembros son columnas de una tabla ancha).
- `motor.ts`: lee la consulta (`medidas`, `columnas`, `f.<dim>=a|b`, `padres`, `orden`, `sentido`, `limite`), arma
  `SELECT … GROUP BY … ORDER BY … LIMIT n+1` con todos los valores ligados (nada del usuario se interpola: las claves se
  validan contra la definición), despliega dimensiones virtuales y produce JSON o CSV.
- `definiciones/`: 18 cubos en 6 temas (ANUIES 4, ENOE 4, CONSAR 7, Censo 2020 1, CDMX 1, UNAM 1). Invariantes de las
  definiciones se comprueban al arrancar el worker.
- `endpoints.ts`: `GET /api/v1/cubos`, `/{cubo}`, `/{cubo}/miembros`, `/{cubo}/datos`. Caché 1 h; 30/min en datos y miembros.

**Decisiones de método (lo que sumaba mal y cómo quedó).**
- ENOE: las 32 entidades suman exactamente el nacional (2025T1: 58,921,494 ocupados), así que los cubos por entidad
  llevan `nivel = 'entidad'` y el nacional vive en su propio cubo; nunca se suman nacional y entidades en una misma tabla.
  Las tasas van marcadas `sumable: false`.
- Censo 2020: el universo son las localidades; las filas de totales (loc 0000, mun 000) y los agregados 9998/9999
  (repiten población ya contenida en las localidades) quedan fuera; así entidad y país reproducen al INEGI
  (Aguascalientes 1,425,607; país 126,014,024).
- CONSAR: los saldos no se suman entre meses (nota en cada cubo); comisiones y rendimientos se promedian; el
  predeterminado de recursos filtra `sar_total` porque los tipos de recurso se anidan.
- ANUIES: entidad con clave INEGI por correspondencia estática (`entidad_cve`) para el mapa del explorador.

**Lo que D1 no aguantó y la salida.** La primera versión desplegaba las dimensiones virtuales (edad: 16 miembros × 6
medidas; procedencia: 40) con `UNION ALL`, y D1 falló con `too many terms in compound SELECT` y `too many SQL variables`.
Quedó una sola consulta ancha (una columna por miembro × medida) que el worker despliega y ordena. Medido en D1
remoto: ANUIES sin filtro por carrera × ciclo 11.1 s (peor caso; 953k filas → ~200k grupos), por escuela 2.3 s, entidad × ciclo
0.7 s; Censo por localidad 0.7 s; CDMX por puesto 0.3 s; edades 2025-2026 por entidad 0.2 s. Los predeterminados de
ANUIES filtran los últimos cinco ciclos. DENUE no entra aún: entidad × actividad excede el CPU de D1 (`7429`); irá con
tabla preagregada.

**Verificación (`scripts/verificar_cubos.py`, contra wrangler dev --remote).** Catálogo 18/18 con ficha, miembros y
consulta predeterminada; formatos jsonrecords/jsonarrays/csv (BOM, adjunto); claves INEGI de 32 entidades; cruces:
ANUIES 2025-2026 suma de entidades 5,760,478 = ciclo; UNAM 264,847 = /unam/anuario/serie; edades UNAM 264,847 =
/unam/anuario/edades; procedencia 63,446 = /unam/anuario/procedencia; ENOE 32 entidades = nacional; 12 sectores suman
ocupados; Censo entidad y país; CONSAR SAR total 2025-12-01 10,996,258.9 = /consar/recursos/totales; CDMX 246,836
nombramientos; UNAM concurso 2026 licenciatura escolarizado 141,218 presentaron, 178 carreras-plantel; 8 errores
404/422; límite y `limitado`. **FALLOS 0.**

**Producción (2026-09-20).** Commit `7f996b3`, `wrangler deploy` versión `3cdd6f5b`; `scripts/verificar_cubos.py
https://api.datosmexico.org` → **FALLOS 0** (los 18 cubos y todos los cruces); el verificador previo de ANUIES/UNAM
sigue en FALLOS 0. Publicado en github.com/Datos-Mexico/datos-mexico-api. Sin firmas de IA.

**CORS (2026-09-20, tarde).** La pestaña API del explorador muestra los encabezados reales de la respuesta y el navegador
solo dejaba ver `cache-control` y `content-type`: faltaba `Access-Control-Expose-Headers`. Ahora `exposeHeaders: ["*"]`
(peticiones sin credenciales). Desplegado; verificador de cubos en FALLOS 0.

## 2026-09-21 — Fase D del explorador: 24 cubos en 9 temas

**Nuevo.** ENIGH 2024 (`enigh-hogares`: hogares expandidos, ingreso y gasto promedio ponderados por el factor y sus
componentes, por entidad, decil, tamaño de localidad, estrato, clase de hogar y sexo de la jefatura), Banco de Indicadores
del INEGI (`inegi-indicadores`), Censo 2020 completo (`censo2020-caracteristicas` sobre iter_2 y `censo2020-hogares-vivienda`
sobre iter_3, 185 medidas con los títulos del diccionario del INEGI), precios de bolsa de las SIEFOREs (`consar-precios`) y
DENUE (`denue-unidades`) con jerarquía SCIAN sector › subsector › rama › clase y estrato de personal.

**Dos mecanismos nuevos en el motor.** (1) `filtro_obligatorio`: la tabla de observaciones del BISE tiene 7.4 millones
de filas y agruparla entera no es viable; toda consulta exige `f.indicador` (422 con la explicación si falta).
(2) `miembros` con origen propio: los 31,039 indicadores salen del catálogo `indicadores` (134 ms con búsqueda) en lugar de
agrupar la tabla de hechos; las geografías, del catálogo `geografias`.

**DENUE preagregado.** Agrupar las 6,138,075 unidades por entidad × actividad excedía el CPU de D1 (código 7429);
`scripts/denue_resumen_d1.py` hace 32 `INSERT … SELECT` por entidad dentro de D1 (1-6 s cada uno) hacia `denue_resumen`
(603,668 grupos) y comprueba SUM(n) = COUNT(*) = 6,138,075. Los 20 sectores llevan el título oficial del SCIAN 2018;
subsector y rama no tienen nombre en el DENUE (queda dicho en la ficha).

**Censo: qué cuadra y qué no.** En `iter` la población total de cada localidad se publica siempre, y las filas 9998/9999
la repiten: quedan fuera y las sumas reproducen al INEGI exacto (126,014,024). En `iter_2`/`iter_3` el INEGI suprime (*) las
localidades de una y dos viviendas y publica sus cifras agregadas en 9998/9999: esas filas SÍ entran (Aguascalientes: PEA
706,930, HLI 2,539, hogares 386,445 = fila total). Aun así, en 29 entidades la suma queda por debajo de la fila total en
fracciones de punto (hogares en el país: 35,213,375 contra 35,219,141, 0.016 %): cifras suprimidas por confidencialidad en
otras localidades pequeñas que no se publican en ningún renglón. Queda en las notas del cubo y el verificador lo tolera
hasta 0.05 %.

**Verificación.** ENIGH reproduce `/enigh/hogares/by-decil` y `by-entidad` al centavo (decil 1: 16,795.15; Nuevo León
117,033.88; 38,830,230 hogares); BISE población total 2020 país 126,014,024 y CDMX 9,209,944; DENUE 6,138,075 en 20
sectores con nombre; precios 2025-12-31 SB 60-64 en 10 AFOREs. `scripts/verificar_cubos.py` → **FALLOS 0** en local y en
producción.

## 2026-09-21 — Auditoría INEGI del observatorio: los tres errores de rigor, la ruta temática y la ENOE al día

Origen: auditoría adversarial de /observatorio frente al INEGI (informe al CEO, 2026-09-20). Se cubre en orden todo lo
encontrado salvo el refresco automático (pospuesto por decisión del CEO).

**1. Triple conteo en el Banco de Indicadores (corregido).** Sin filtro de nivel, `inegi-indicadores` sumaba país +
entidades + municipios (población 2020: 376,273,161 en vez de 126,014,024). Mecanismo nuevo en el motor:
`Dimension.particion` (`{ implicita_en: [...] }`): toda consulta debe filtrar esa dimensión o llevarla en columnas (o
agrupar por una dimensión que la implica, como geografía); si no, 422 con la explicación. Aplicado a `nivel` del cubo BISE.
Verificado: agrupar por nivel da nacional = suma de entidades = 126,014,024.

**2. Error 500 al pedir los periodos sin indicador (corregido).** La lista de miembros de `periodo` recorría 7.4 millones
de filas. Catálogo nuevo `periodos` en D1 (474 periodos, 7,456,265 observaciones = total exacto; `data/bise/sql/periodos.sql`
derivado de los CSV) y `nivel` desde `(SELECT DISTINCT nivel FROM geografias)`. Además el motor rechaza con 422 (en vez
de intentar el barrido) los miembros de una dimensión sin catálogo cuando falta el filtro obligatorio del cubo.

**3. Cortes del catálogo (corregido).** INEGI decía «2050» (proyecciones de población): ahora es la fecha de la última
actualización publicada por el INEGI entre todos los indicadores (2026-09-18); ENIGH pasa de nulo a «2024» (año de
levantamiento); DENUE de «20/05/2026» a «2026-05-20». Verificador: formatos legibles obligatorios.

**4. Nombres de indicadores con su ruta temática (nuevo).** 17,682 de los 31,039 indicadores con datos comparten el
nombre corto con otro («Total», «Mujeres», «Total nacional»…). El sitio del INEGI los organiza en un árbol de temas que su
API de desarrolladores no publica; lo sirve la API interna del propio sitio (interna_v1_3, métodos `NodosTemas` y
`EstructuraIndicador`, identificados con las peticiones de red del navegador el 2026-09-20; token de cliente público del
sitio, guardado en `data/.secretos.env` como INEGI_TOKEN_WEB, no versionado). `scripts/bise_arbol.py` recorre el árbol
(182 temas en 5 niveles, 25,412 relaciones directas + 5,633 rutas pedidas indicador por indicador; 0 errores, 0 sin ruta;
6 indicadores cuelgan de dos temas) y `scripts/bise_arbol_d1.py` carga `arbol_temas`, `indicador_temas` y las columnas
`indicadores.ruta / tema_arbol / orden_arbol`. En la API: `ruta`, `tema_arbol`, `orden_arbol` en la búsqueda y la ficha
(`ruta_temas` completa), `q` busca también en la ruta, filtro `tema_arbol`, endpoint nuevo `/api/v1/inegi/arbol`, y el
cubo nombra cada indicador «nombre — ruta · n.º posición (unidad)». Límite honesto: el INEGI mismo muestra 2,672 series
del PIB por actividad económica como «Total nacional (Pesos a precios 2013), Estados Unidos Mexicanos, 2021» repetido (lo
comprobé en su sitio); con ruta y unidad siguen coincidiendo 16,625 nombres, y solo la posición los distingue. Queda dicho en
la ficha del cubo y en el resumen (`arbol.indicadores_con_nombre_repetido`).

**5. ENOE al día y exacta (serie recalculada 2005T1-2026T2).** La serie heredada llegaba a 2025T1; el INEGI publica hasta
2026T2 y los CSV de la descarga masiva ya estaban en R2 (datos abiertos). `scripts/enoe_indicadores_inegi.py` recalcula
los 13 indicadores (nacional y 32 entidades), ocupados por sector (rama_est2) y por posición (pos_ocu) para los 85
trimestres desde el SDEM oficial (fac_tri; fac hasta 2020T1; ent o cve_ent desde 2025T3) con dominio 15+ en todos los
conteos y población de 15 y más = PEA + PNEA (clase1 IN (1,2), como la publica el INEGI). Verificación contra el Banco de
Indicadores (6200093963, 6200093960, 6200032077, 6200093954, 6200093973): **2,805 comparaciones por indicador, diferencia
0 en las cinco** (población 15+, PEA, PNEA, ocupados, desocupados; 85 trimestres × 33 geografías). Hallazgo sobre la
serie heredada: estaba 0.7 % por debajo de forma uniforme (2025T1: 58,921,494 ocupados contra 59,001,009 del INEGI) porque
el cargador de DBF descartaba filas repetidas en la llave (ON CONFLICT DO NOTHING) y no acotaba ocupados/desocupados a 15+;
la validación de entonces lo atribuyó a «post-estratificación». Las cuatro tablas de D1 se reemplazaron (1,105 + 35,360 +
33,660 + 11,220 filas; `bound_oficial` y `delta_rel_pct` guardan la cifra del INEGI y la diferencia, 0). Los microdatos
servidos por /enoe/microdatos siguen hasta 2025T1 (particiones desde Neon): extenderlos con los CSV es tarea aparte.

**6. DENUE /resumen (corregido de paso).** Contaba 6.1 millones de filas en cada llamada (18-33 s) y a veces excedía D1
(500). Ahora lee `denue_resumen` (SUM(n) = 6,138,075, 2,478 municipios, estratos idénticos) y se memoriza 30 min: 2.3 s.

**Verificación.** `scripts/verificar_cubos.py` con 13 comprobaciones nuevas (partición, catálogos, ruta, árbol, cortes,
ENOE exacta contra el Banco de Indicadores en 2025T1 y 2026T2) → **FALLOS 0** en la vista previa (a5722d53) y en producción.

## 2026-09-21 — Auditoría INEGI, segunda entrega: registros vitales, seguridad pública y ENIGH completa (11 cubos nuevos, 35 en total)

**Registros vitales (D1 nueva `datosmexico-api-vitales`, `scripts/vitales_d1.py`).** Los 75 archivos anuales de
microdatos que ya estaban en R2 (EDR defunciones 1990-2024, ENR nacimientos 1985-2024; 120,523,123 registros) se
agregan en cinco tablas (defunciones por municipio 691,762 filas; por causa y edad 1,122,995; por causa detallada
349,602; nacimientos por municipio 588,733; por edad de la madre 160,305) y cinco cubos. Decisión clave: todo por lugar de
RESIDENCIA habitual, porque es la base de las series «registradas» del INEGI: por residencia, 2024 cuadra con el Banco
de Indicadores en las 32 entidades y en 2,450/2,450 municipios (defunciones) y 2,443/2,443 (nacimientos); por lugar de
registro u ocurrencia no cuadra ninguna entidad. Verificación completa contra 1002000030-34 y 1002000026-28 (1994-2024,
nacional + entidades + municipios): defunciones totales, por sexo y de menores de un año **76,238 / 75,918 / 75,806 /
60,395 comparaciones, 0 distintas**; nacimientos 76,180 comparaciones, 2 distintas (Solidaridad y Tulum, Quintana Roo,
2008: el INEGI reasignó 239 nacimientos al municipio creado ese año; la suma de ambos coincide). Codificación verificada
contra la columna `edad` (edad_agru 1 = menores de 1 año … 30 = no especificada). Los archivos 1990-1997 usan CIE-9 sin
lista mexicana: los cubos de causa empiezan en 1998. Catálogos de causas del INEGI 2024 re-decodificados de CP437
(«C¢lera» → «Cólera»).

**Seguridad pública (D1 nueva `datosmexico-api-seguridad`, `scripts/seguridad_d1.py`).** ENVIPE: la persona elegida de
18+ y su percepción de inseguridad en colonia, municipio y entidad (ap4_3_1/2/3, fac_ele). Hallazgo metodológico: el
indicador 6200118581 del INEGI («Percepción de la inseguridad») es exactamente el % de «inseguro en su colonia» sobre toda
la población de 18+ incluido «no sabe»: **297/297 comparaciones exactas (±0.005 pp) en 9 ediciones × 33 geografías**.
La edición 2020 se excluye: con ningún factor de la tabla (fac_ele 42.93 %, fac_ele_am 52.01 %) se reproduce el 48.74 %
publicado, y no se publica lo que no cuadra. La **tasa de prevalencia delictiva no se publica**: ninguna reconstrucción
desde el módulo de victimización (TMod_Vic) reprodujo 6200002197 (23,472.5 por 100 mil en 2025; la más cercana, «cualquier
delito», 25,594.7; sin delitos del hogar, 20,180.4). ENSU: % que considera inseguro vivir en su ciudad (bp1_1, fac_sel),
40 trimestres 2016-03 a 2026-06, hasta 90 ciudades; verificado contra el cuadro 1.7 de los tabulados básicos de junio
2026 archivados en el observatorio, emparejando por población de 18+ (los nombres oficiales del cuadro pasan al
catálogo): **91/91 (país + 90 ciudades) exactos en población, seguro e inseguro**. 2013-2015 (piloto) fuera.

**ENIGH completa (sobre D1 existente).** Cuatro cubos nuevos: personas (130,325,969 expandidas), viviendas (38,356,042),
gastos por rubro (5.3 millones de registros, 1,055 claves) e ingresos por fuente (83 claves); sus sumas reproducen las de
cada tabla y las notas explican por qué el G1 (1.71 billones) y las fuentes (2.60 billones) no igualan gasto_mon (1.85) ni
ing_cor (3.02) del concentrado.

**Censos Económicos (no hay cubo).** Los microdatos no son públicos; en la descarga masiva del INEGI no existe el programa;
en el Banco de Indicadores solo hay 80 indicadores con esa fuente (sin nivel municipal), ya consultables en
`inegi-indicadores`; los 2,044 tabulados de los Censos Económicos 1999-2024 están archivados y descargables en
/api/v1/inegi/datos-abiertos (programa `ce`). Los resultados por municipio y rama viven en el SAIC del INEGI: sería un
frente de ingesta aparte.

**Detalles de rigor que salieron al verificar.** (1) `enigh-gastos` sobre los 5.3 millones de registros tardaba 19 s por
consulta: se creó `gastos_resumen` dentro de D1 (32 INSERT … SELECT por entidad; 55,836 filas; SUM(registros) = 5,311,497 y
G1 idéntico al peso). (2) Las claves de residencia 33/34/35 de la EDR/ENR (Estados Unidos, otros países de Latinoamérica,
otros países) faltaban en el catálogo y un JOIN interno perdía 873 nacimientos de 2024: catálogo completo, totales
exactos. (3) El capítulo XXII de la CIE-10 (códigos U: COVID-19) no viene en el capgpo del INEGI: se agrega con su título
oficial. (4) La API de Cloudflare devolvió un «Authentication error [code: 10000]» transitorio a media carga de 2.9
millones de filas: los cargadores ahora reintentan (4 intentos) y reanudan por tabla.

**Verificador.** 13 comprobaciones más (vitales exactas vs Banco de Indicadores incluido Cuauhtémoc 09015; ENIGH; ENVIPE
32 entidades ±0.005; partición de ámbito; ENSU junio 2026 = cuadro 1.7) → **FALLOS 0** en la vista previa (41179ac6) y en
producción (versión 6e810896).

## 2026-09-21 — Tercera entrega de la auditoría: búsqueda con sinónimos, microdatos ENOE 2025T2-2026T2, librería de Python

**Búsqueda con sinónimos (Banco de Indicadores).** La búsqueda era literal: «desempleo» daba una cosa irrelevante y
«desocupación» nada, porque el INEGI dice «población desocupada». Columna nueva `indicadores.busqueda` (descripción +
ruta temática + tema + unidad, sin acentos ni mayúsculas; `scripts/bise_busqueda_d1.py`, 31,817 filas, índice) y
`src/lib/busqueda.ts`: normaliza el texto del usuario y lo amplía con un diccionario de sinónimos del lenguaje común
hacia el vocabulario del INEGI («desempleo» → «desocupada», «natalidad» → «nacimientos», «inflación» → «precios al
consumidor»). Se usa en `/api/v1/inegi/indicadores` (devuelve `terminos`) y en los miembros del cubo (`miembros.buscar`).
«Desempleo» pasa de 1 a 365 indicadores. «Inflación» sigue en 0 porque el INPC no está en el Banco de Indicadores sino
en el BIE (ver abajo).

**Microdatos ENOE 2025T2-2026T2 (`scripts/enoe_particiones_csv.py`).** Hallazgo: el legado cargó los DBF con una llave
(cd_a, ent, con, v_sel[, n_hog[, n_ren]]) que no es única desde 2020T3 (un mismo hogar aparece con dos cuestionarios,
`tipo`) y descartó las repetidas: 2025T1 tiene 423,302 registros SDEM en el CSV oficial y 409,796 en el legado (3.2 %
menos). Comparación 2025T1 CSV vs legado, emparejando por llave + tipo: las cinco tablas coinciden columna por columna en
TODAS las filas del legado (0 diferencias; `ing_x_hrs` solo difiere de formato). Con eso, los trimestres nuevos se
proyectan al esquema del legado (mismas columnas, tipos y anchos de texto con ceros, derivados del propio legado) más la
columna `tipo` como último componente de la llave, conservando todas las filas; el índice `microdatos_particiones` lleva
`llave_extra = 'tipo'` y el worker ordena y pagina con esa llave (cursor de 8 componentes). 25 tablas-trimestre, 800
particiones, conteos = CSV (sdem 2026T2: 417,128). Los trimestres 2005T1-2025T1 siguen siendo los del legado (con sus
filas descartadas), documentado en el esquema; rehacerlos desde los CSV es un frente aparte.

**Librería de Python (datos-mexico-py, PR #19).** `DEFAULT_BASE_URL` pasa a `https://api.datosmexico.org` (0.3.0):
batería de integración 27/27 contra la API nueva. Con eso desaparece la contradicción pública de la ENOE en el cliente;
el sistema anterior (datos-itam.org) sigue sirviendo su serie y no se toca (regla vigente).

**BIE (en curso).** La API de desarrolladores del INEGI responde «No se encontraron resultados» para toda serie del BIE
(probado con ids del árbol, de la tabla de equivalencias y del buscador, áreas 0700 y 00, fuentes BIE y BISE). El sitio
del INEGI sirve el BIE por su API interna (interna_v1_3) con tokens de cliente públicos: `scripts/bie_arbol.py` recorre el
árbol (14 raíces, 89,032 series) y `scripts/bie_descarga.py` baja cada serie por área (JSON-stat). Sigue la carga y la API.

**ENDUTIH 2015-2025 (D1 nueva `datosmexico-api-encuestas`, `scripts/endutih_d1.py`, cubo `endutih-usuarios`, tema
«Tecnologías de la información»).** Personas de 6+ usuarias de internet (p7_1) y de computadora (p6_1) por edición,
entidad, sexo y grupo de edad, con el factor de la persona seleccionada. Verificación: el porcentaje nacional reproduce
los indicadores 6206972693 y 6206972694 en las once ediciones (2024 y 2025 a cuatro decimales; 2017-2019 y 2021 al
decimal con que el INEGI los publica). 2019 no trae entidad (levantamiento reducido) y 2015 no trae sexo ni edad. El uso
de teléfono celular no se publica: ninguna variable reproduce el 84.6 % oficial.

**ENADID 2023 (cubo `enadid-mujeres`, `scripts/enadid_d1.py`).** Mujeres de 15 a 49 años (fac_mod, edad p5_2_1) por
entidad, grupo quinquenal, tamaño de localidad y «alguna vez embarazada» (p5_6). Verificación contra el cuadro 2.1 de los
tabulados oportunos del INEGI (archivados y leídos aquí): 33,709,740 mujeres y 22,000,554 alguna vez embarazadas,
exactos en el total y en los siete grupos de edad. La tasa global de fecundidad (cuadro 2.3) exige la historia de
nacimientos por trienio y no se publica hasta reproducirla.

**Cuellos de botella medidos y corregidos en esta sesión.** (1) Descarga del BIE: con 6 hilos, 150 series/min (10 h);
con 24, ~660/min (2.2 h) sin un solo rechazo del INEGI. (2) Carga a D1: los cargadores reintentan y reanudan por tabla
(la API de Cloudflare devuelve errores 10000 transitorios en cargas largas); las sentencias de 400-500 filas en archivos
de hasta 8 MB siguen siendo la vía (esta versión de wrangler no trae `d1 import`). (3) Consultas: preagregar dentro de D1
(denue_resumen, gastos_resumen) baja de 19-33 s a 2 s; la regla queda: ninguna tabla de hechos mayor de ~1 millón de filas
se agrupa entera en una consulta del explorador.

**ENDIREH 2021 (cubo `endireh-violencia`, `scripts/endireh_d1.py`).** La tabla TB_VD de los microdatos trae, por mujer,
las banderas de violencia que construye el propio INEGI (total, psicológica, física, sexual, económica; escolar, laboral,
comunitaria, familiar, de pareja; a lo largo de la vida y últimos 12 meses) con fac_muj; la edad viene de TSDEM. Se
agregan por entidad y seis grupos de edad y se verifican contra los cuadros 21.1 y 21.2 de «Prevalencia de la violencia»
(archivados): total y cuatro tipos en las 33 geografías, exactos (±0.0005 puntos; el cuadro apila bloques de
estimaciones, coeficientes de variación y errores estándar: vale el primero). 2016 no está en la descarga masiva del INEGI
y 2003-2011 tienen otra estructura: solo 2021.

**Lo que NO se publica de esta ronda, y por qué.** ENSANUT 2018: con el índice de masa corporal calculado de peso y talla
medidos (cn-antropometría, f_antrop) los adultos de 20+ dan 37.7 % de sobrepeso y 37.8 % de obesidad contra 39.1 % y
36.1 % publicados por INSP/INEGI; sin las reglas de depuración del INSP no cuadra y no se publica. Censos nacionales de
gobierno (2018-2019): sus resultados por entidad ya están en el Banco de Indicadores (tema «Gobierno, Seguridad y
Justicia», 4,777 indicadores) y por eso no se duplican en un cubo. Con esta ronda son 10 de los 103 programas con
microdatos los que tienen cubos (ENOE, ENIGH, Censo 2020, EDR, ENR, ENVIPE, ENSU, ENDUTIH, ENADID, ENDIREH), cada uno
exacto contra una cifra publicada por el INEGI; los 93 restantes se descargan completos desde /observatorio/datos-abiertos.

## 2026-09-21 — El BIE completo: el otro banco del INEGI, en la API y en el explorador

**Qué faltaba.** El Banco de Información Económica (inflación, PIB trimestral, IGAE, balanza comercial, coyuntura,
cuentas nacionales, manufacturas, sector externo, finanzas públicas) no estaba: «inflación» daba cero resultados.

**Cómo se obtuvo.** La API de desarrolladores del INEGI responde «No se encontraron resultados» (400, código 100) para
toda serie del BIE, con el mismo token que sí sirve el Banco de Indicadores (probado con ids del árbol, de la tabla de
equivalencias BIE_tabla_equivalencias.xlsx y del buscador del sitio; áreas 0700 y 00; fuentes BIE y BISE). El sitio del
INEGI sirve el BIE con su API interna (interna_v1_3) y dos tokens de cliente públicos que lleva en su JavaScript; se
identificaron los métodos con las peticiones de red del navegador: `NodosTemas` (subtemas), `IndicadoresPorTemaRecursivo`
(series bajo un tema), `CatalogoAreaGeograficaV3` (áreas), `ValorIndicador` (serie completa en JSON-stat) y
`MetadatoIndicador` (unidad, frecuencia, fuentes, estatus de cifras, última actualización).

**Pipeline.** `scripts/bie_arbol.py`: 22,762 temas en 14 raíces; 88,678 series distintas (en el BIE la ruta se toma del
tema hoja en que el INEGI lista la serie). `scripts/bie_descarga.py`: 88,675 series con datos, 3 sin datos, 0 errores; con
6 hilos salían 150 series/min, con 24 hilos 650-800/min (2 h 5 min en total) sin ningún rechazo. `scripts/bie_d1.py`:
8,736,757 observaciones en 154 áreas (00 México, 32 entidades, 38 «otras entidades», 80 municipios, 40 países) y 1,661
periodos; carga a D1 en 48 archivos de 8 MB (4 min) tras dos ajustes medidos: D1 rechaza sentencias largas
(SQLITE_TOOBIG con 500 filas de `series`: tope de 90 KB por sentencia) y el INEGI entrega los valores con separadores de
miles («42,106,336») y códigos «NC» de cifra no disponible (valor nulo, texto conservado).

**Verificación.** Las series de la PEA trimestral del BIE (289244 y 446564) coinciden con el indicador 6200093960 del
Banco de Indicadores en los 85 trimestres 2005T1-2026T2; el INPC subyacente (334452) de agosto de 2026 es el que publica
el INEGI; el verificador prueba resumen, cubo, partición de desglose y búsqueda («inflación» → 175 series). En la API:
`/api/v1/bie/resumen`, `/series` (búsqueda con sinónimos), `/series/{id}`, `/series/{id}/observaciones`, `/arbol`; en
el explorador, el cubo `bie-series` (39 cubos) con partición por desglose (nacional/estatal/municipal/país: los países se
etiquetan «Nacional» en el INEGI y aquí quedan aparte para que no se sumen con México).

## 2026-09-21 — El sistema anterior (api.datos-itam.org) alineado a la serie exacta de la ENOE

Decisión del CEO: el sistema anterior se queda en producción y se alinea, no se apaga. `scripts/enoe_legado_alinear.py`
reemplazó en Neon, en una sola transacción (DELETE + COPY), las cuatro tablas de indicadores con la serie recalculada
2005T1-2026T2 (1,105 + 35,360 + 33,660 + 11,220 filas, antes 1,040 + 33,280 + 31,677 + 10,560 hasta 2025T1) y actualizó
estadisticas_globales. Comprobado en vivo en api.datos-itam.org: 2025T1 ocupados 59,001,009 y PEA 60,491,235 (= INEGI);
2026T2 disponible con las mismas cifras que api.datosmexico.org; cobertura 2005T1-2026T2, 85 trimestres. Desde hoy las
dos APIs y la librería de Python (0.3.0 en PyPI) publican la misma ENOE. Los microdatos del sistema anterior no se tocan.

## 2026-09-21 — Cierre de la auditoría INEGI y traspaso

El CEO dio por validada la auditoría con las cifras de cobertura (BIE 88,678/88,678 series según el propio INEGI; descarga
masiva 4,259/4,259 microdatos y 18,150/18,150 tabulados verificados; 39 cubos, 25 del INEGI) y con las exclusiones
declaradas por su nombre. Todo el estado, los métodos, los quirks y el plan para cerrar cada exclusión quedan en
`docs/TRASPASO-INEGI.md`, punto de entrada de la siguiente sesión (F16 en PLAN.md).

## 2026-09-21 — F16, «tenemos todos los datos del INEGI»: microdatos ENOE 2005T1-2025T1 rehechos desde los CSV oficiales (exclusión 5)

**Qué faltaba.** Los 80 trimestres 2005T1-2025T1 de /enoe/microdatos venían del sistema anterior (Neon), que al cargar los DBF
descartó filas con llave repetida: 101,512,667 filas contra 103,616,567 en los CSV oficiales del INEGI (2.1 % menos), y sin
viv 2005T1.

**Cómo se rehizo.** `scripts/enoe_particiones_csv.py` cubre ahora los 85 trimestres con CSV (nombres `2005trim1`,
`enoe-n-2020-trim3` y `enoe-2023-trim1` del catálogo de datos abiertos) y proyecta cada uno al esquema del legado con tres
reglas medidas: (1) la llave se decide contando en la tabla, no por calendario: única en 2005T1-2020T1 (sin `tipo`), llave +
`tipo` desde 2021T3, y llave + `tipo` + `d_sem` en la ENOE-N mensual 2020T3-2021T2, donde la misma vivienda aparece hasta
tres veces (una por mes) con dos cuestionarios; (2) los anchos de texto se toman del legado del mismo trimestre, porque el
legado guardó cada campo con el ancho del DBF de su año (est_d_tri '260' en 2015 y '0260' en 2025), y fac/est_d/t_loc del
CSV viejo se mapean a fac_tri/est_d_tri/t_loc_tri como hizo el legado; (3) `etapa` es 'clasica' antes de 2020T3.
Particiones nuevas bajo `enoe/particiones-csv/<tabla>/<periodo>/<ent>.parquet` (12,800 objetos, 80 trimestres), sin tocar
las del legado.

**Verificación.** Suma de particiones = filas del CSV = catálogo en las 400 tablas-trimestre; HEAD en R2 12,800/12,800 con
tamaño exacto. Contra el legado completo, emparejando por llave + tipo + d_sem, en 2005T1, 2015T1, 2020T3, 2021T2 y 2025T1
(cinco tablas): 0 filas del legado sin par y 0 columnas con diferencias. Índice D1 apuntado a las particiones nuevas en 76
trimestres (12,160 particiones); en producción sdem 2015T1 pasa de 396,851 a 404,432 (= CSV), viv 2005T1 de 0 a 120,221, y
la paginación por cursor de sdem 2015T1 ent 01 devuelve 13,011 llaves distintas en 14 páginas (= total). Tres procesos en
paralelo, ~50 min; el cuello es el CPU de la proyección (extras_jsonb fila por fila), no la subida.

**Cierre (misma sesión, tras el deploy fdd8cf12).** 2020T3-2021T2 con `llave_extra` compuesta ('tipo,d_sem') cargados al
índice (640 particiones): 80/80 trimestres rehechos en producción; sdem 2020T3 = 296,874 (= CSV) y la paginación por cursor
en ent 01 no repite llaves entre páginas. Las particiones viejas del legado siguen en R2 (borrarlas es decisión del CEO).
2020T2 no tiene microdatos (ETOE telefónica).

## 2026-09-21 — F16: Marco Geoestadístico 2025 íntegro (exclusión 2)

**Qué faltaba.** Solo teníamos la geometría de estados y municipios en el sitio. El INEGI publica el Marco Geoestadístico
2025 (versión por área geoestadística estatal, corte «actualización cartográfica base julio 2025») como un zip nacional de
2.9 GB (upc 794551163061) con 32 zips estatales de 16 capas SHAPE cada uno (entidad, municipio, localidad amanzanada,
localidad rural puntual, AGEB urbana y rural, manzana, caserío disperso, territorio insular, polígono externo y de manzana,
eje de vialidad, frente de manzana, servicios de área, línea y punto) más catálogos CSV y metadatos.

**Cómo se ingirió (`scripts/mg_2025.py`).** La descarga directa del INEGI va a 0.7 MB/s por IP (6 h): se copió por el espejo
del worker (`POST /api/v1/admin/espejo`, 2.9 GB en 12 min) a `inegi/fuentes/marco-geoestadistico/2025/`, y de R2 a local en
40 s. Cada zip estatal se lee con pyogrio (geometría a WKB, atributos tal cual, CRS original ITRF2008 / Cónica Conforme de
Lambert, EPSG:6372) y se escribe un Parquet por capa y estado; después se unen en un Parquet nacional por capa
(`mg/2025/<capa>.parquet`, 2.1 GB en total; frentes de manzana 851 MB, manzanas 539 MB, ejes 324 MB) y se suben junto con
los 32 zips estatales originales y los catálogos CSV del INEGI concatenados a nivel nacional (`mg/2025/catalogos/`). En D1
(datosmexico-api-censo2020): `mg_capas` (16 capas con geometría, campos, objetos y clave R2), `mg_conteos` (objetos por capa
y entidad) y `mg_ediciones`. 32 estados en ~2 min con 4 procesos.

**Verificación.** El propio producto declara sus totales nacionales en `catalogos/contenido.txt`; los ocho coinciden exactos:
2,478 municipios, 51,766 polígonos de localidades amanzanadas, 291,933 puntos de localidades rurales, 367 polígonos
insulares, 17,475 AGEB rurales, 64,808 AGEB urbanas, 2,634,771 manzanas (2,539,214 + 95,557 de caserío disperso) y 32
entidades; el cargador no carga si alguno difiere. Capas sin cifra publicada (ejes 7,224,753; frentes 13,167,925; polígonos
externos 89,310 y 11,199; servicios 229,071 / 544,154 / 458,376) se publican con su conteo y `publicado` nulo.

**API.** `/api/v1/inegi/mg` (resumen con verificación y capas), `/mg/capas/{capa}` (objetos por entidad), `/mg/estados`,
`/mg/descarga/{capa}` (Parquet nacional), `/mg/descarga/estado/{cve_ent}` (zip original) y `/mg/descarga/nacional` (2.9 GB).
Quirk: `unzip` de macOS falla con los nombres acentuados del INEGI («léeme.pdf», «áreas_geoestadísticas…csv»): se extrae con
zipfile de Python.

## 2026-09-21 — F16: catálogos y clasificadores autónomos del INEGI (exclusión 4)

**Qué faltaba.** SCIAN, SINCO, CMO y el Catálogo Único de Claves de Áreas Geoestadísticas no existían como catálogos propios
(el DENUE solo trae las clases con unidades; la ENOE codifica ocupaciones sin catálogo).

**Origen y normalización (`scripts/catalogos_inegi.py`, `data/catalogos/README.md`).** SCIAN 2023, 2018 y 2013 desde los
archivos de «estructura y productos» del visor del INEGI (xlsx; cinco niveles con título, descripción, «incluye»,
«excluye», marca de comparabilidad con Canadá y EE. UU., y el índice de productos: 35,764 / 35,670 / 35,273). SINCO 2019
(edición 2020 con la fe de erratas del 2 de septiembre de 2025) y la CMO histórica se extraen de los PDF, únicos formatos
en que el INEGI los publica (el visor de clasificadores responde «No existe información» para el SINCO); SINCO 2011 desde
las tablas comparativas xlsx (solo códigos y títulos). AGEEML: entidades y municipios de los zips «catálogos completos» y
las localidades vigentes (corte 2026/08) por la API interna del visor (`/app/api/cateml/catuniAPI/EXPLOCAGEML/`, misma
exportación CSV del botón; la descarga masiva `catun_localidad.zip` está al corte 2024/12 y se conserva aparte).

**Verificación (data/catalogos/verificacion.json; el cargador exige que cuadre).** SCIAN 2023: 20 / 94 / 305 / 610 / 1,086
(Síntesis metodológica, upc 889463909682); SCIAN 2018: 20 / 94 / 306 / 615 / 1,084 y SCIAN 2013: 20 / 94 / 303 / 614 / 1,059
(cuadro comparativo del documento SCIAN 2018); SINCO 2019: 9 / 52 / 163 / 490 y SINCO 2011: 9 / 53 / 156 / 468 (documento
SINCO 2019); CMO: 19 grupos principales y 461 grupos unitarios (vol. I, 1.4); AGEEML: 32 / 2,478 / 296,633 (fechas de corte
del propio visor). Cero códigos con padre inexistente. Avisos: el PDF del SINCO repite la clave 971 (se toma el título de la
versión ampliada); 26 categorías residuales sin descripción; 70 títulos de la CMO difieren en acentos entre volúmenes (se
conservan ambos); 9,070 localidades con población «*» o «-» (sin dato) quedan nulas.

**API (D1 nueva `datosmexico-api-clasificadores`, `scripts/clasificadores_d1.py`, tag `clasificadores`).**
`/api/v1/clasificadores` (los 9 catálogos con su verificación), `/clasificadores/{scian|sinco|cmo}` (nivel, versión,
padre, búsqueda, paginado) y `/{codigo}` (ficha con ancestros, hijos, productos u ocupaciones), `/api/v1/geo/entidades`,
`/geo/municipios`, `/geo/localidades` (filtros, paginado) y `/geo/localidades/{cvegeo}`. Quirk de carga: las descripciones
largas del SCIAN exceden el tope de 100 KB por sentencia de D1 con 300 filas: las sentencias se cortan por tamaño (≤ 80 KB).

## 2026-09-21 — F16: DENUE histórico, 25 ediciones 2010-2026 (exclusión 1)

**Qué hay.** La «Descarga masiva» del INEGI (ti=6) publica el DENUE de dos formas: archivos nacionales por sector de
actividad (20 ediciones, 2015 a 05/2026, 484 CSV, 8.2 GB) y archivos por entidad (25 ediciones, desde el DENUE de julio de
2010 hasta 05/2026, 815 CSV, 10.2 GB). Se inventariaron con la API interna de esa página (`obtenerarchivos` con tipoInfo
OTROS, carpeta «Otros|DENUE|Actividad económica|» para los sectoriales y «Otros|DENUE|» con `ag` = entidad para los
estatales), se copiaron ambos juegos íntegros a R2 por el espejo del worker (el INEGI limita la descarga directa a 0.7
MB/s por IP; el espejo copia 968 archivos en 15 min) y se procesaron con `scripts/denue_historico.py` (ámbito `entidad`
por omisión, `DENUE_AMBITO=sector` para el otro): Parquet completo por edición (todas las columnas originales, 6.3 GB,
`denue/historico/<edición>/`) y resumen por edición, entidad, municipio, clase de actividad y estrato de personal ocupado.
En D1 (datosmexico-api-denue): `denue_historico` (municipio × clase × estrato), `denue_hist_entidad`, catálogos de
municipios y actividades por edición, `denue_ediciones` con la verificación. Los archivos por entidad son la fuente de los
cubos porque son los mismos con que se cargó el DENUE vigente (05/2026: 6,138,075 exactos) y los sectoriales de esa misma
edición traen una unidad menos y una repetida.

**Quirks del INEGI, medidos.** 2010 y 2011 no traen clave de municipio ni id (se asigna la clave por nombre con el AGEEML y
los nombres del propio DENUE 2011 y 10/2013; 2,528 pares); 2011 mezcla el formato de 2010 en algunos estados y 2012 cambia
la ortografía de los títulos entre entidades («Nombre de clase dela actividad», «Descripción de estrato»): el lector mapea
por patrón y el Parquet usa la unión de encabezados; en 01/2016 varios archivos pegan el encabezado con la primera fila
(«fecha_alta"6281881,…»); la misma unidad aparece en dos archivos (hasta 311 ids repetidos en 11/2023; se cuenta una
vez); el archivo de la Ciudad de México de 07/2013 trae 214,154 unidades, la mitad de las de 10/2013. Versión del SCIAN:
2007 hasta 10/2013, 2013 hasta 03/2018, 2018 desde 11/2018 (diccionarios de datos de los zips).

**Verificación contra la cifra que el INEGI publicó para cada edición** (comunicados de prensa y documentos
metodológicos, archivados en data/denue/historico/boletines/). Coinciden exactas: 2012 (4,400,943), 2015 (4,926,061),
11/2018 (5,081,192), 05/2021 (5,515,863), 05/2022 (5,528,698) y 05/2026 (6,138,075). Sin cifra exacta publicada: 10/2013, 04/2019, 04/2020 y
11/2021 (el INEGI solo dice «más de 5 millones»). Las 15 restantes difieren entre −1 y +852 unidades (0.00002 % a 0.017 %)
salvo 07/2013 (−214,602, archivo truncado del INEGI) y 05/2024 (+21,661: los archivos por entidad se regeneraron después
del comunicado; los sectoriales de esa edición dan +1). La tabla completa está en `/api/v1/denue/ediciones` (columnas
`publicado`, `diferencia`, `verificado`, `fuente_cifra`). Regla aplicada: los cubos `denue-historico` y
`denue-historico-municipal` incluyen solo las ediciones cuya suma es exacta o sin cifra publicada (`verificado IS NOT 0`);
las demás quedan visibles en el catálogo, en `/api/v1/denue/historico` (serie con la bandera) y descargables en Parquet.
Decisión abierta para el CEO: si las diferencias de una decena de unidades se consideran del INEGI y no nuestras, basta
quitar la condición `donde` de los dos cubos para incluir las 25 ediciones.

## 2026-09-21 — F16: SAIC, los Censos Económicos 2004-2024 por municipio, actividad y estrato (exclusión 7, primera fase en producción)

**Qué es y cómo se descubrió.** El SAIC (www.inegi.org.mx/app/saic/) sirve los resultados de los cinco censos económicos
(años censales 2003, 2008, 2013, 2018, 2023) por área geográfica (nacional, 32 entidades, 2,478 municipios), actividad
(total, 19 sectores, 88 subsectores, 279 ramas, 553 subramas, 905 clases del SCIAN) y estrato de personal ocupado (suma,
0-10, 11-50, 51-250, 251 y más, agrupados por confidencialidad) para 98 variables censales. Sus métodos se identificaron con
las peticiones de red del navegador y el JavaScript de la página: catálogos por GET (`/app/api/saic/{anios,ageos,acteco,
varcen,estrato}/seg/<clave>/<opción>/6/`, árboles con `child`) y datos por POST (`consulta/total/6/` y `consulta/tabla/6/`
con `{anios, ageos, actecos, varcens:[{nom,pos}], stratums, indicators:[], calcs:[], total, orden, desc, page, reg}`; las
variables deben ser hojas, los grupos AA-AI responden «No existe información»; `reg` hasta 1,000).

**Cuello de botella medido y cómo se atacó.** El servidor cobra ~0.65 s por variable y 1,000 filas (98 variables: 11 s por
página en solitario, 66 s con 8 hilos: no paraleliza; con 10 variables 3.8 s, con 1, 0.7 s), así que el costo total es
variables × filas y no se abarata por lotes. `scripts/saic_descarga.py` reordena las 1,660 tareas por valor: nacional y
entidades con todos los niveles y estratos; municipios por sector con todos los estratos; municipios por subsector, rama y
clase con el estrato total; al final subramas y los estratos restantes. Reanudable (manifiesto con el total anunciado por
`consulta/total` y las filas recibidas, que deben coincidir) y corriendo con nohup; el crudo queda en data/saic/crudo/.

**Carga y verificación (`scripts/saic_cargar.py --parquet --subir --cargar`).** Parquet por año censal (todas las variables,
`saic/saic_<año>.parquet` en R2) y D1 (datosmexico-api-censo2020) en dos tablas anchas `saic_a` / `saic_b` (D1 admite 100
columnas), con catálogos de variables, actividades, estratos y entidades y `saic_anios` que declara si el año está completo.
Verificación: las unidades económicas nacionales del SAIC son exactamente las del indicador 5300000001 del Banco de
Indicadores («Unidades económicas. Sector privado y paraestatal») en 2013 (4,230,745) y 2018 (4,800,157); 2023 = 5,468,180
unidades y 27,965,433 personas ocupadas (el Banco de Indicadores aún no publica 2023 de esa serie); las 32 entidades suman
el nacional y los 19 sectores también. En producción: `/api/v1/inegi/saic` (resumen con `completo` por año), `/saic/variables`,
`/saic/actividades`, `/saic/datos` (año y nivel obligatorios; variables a elegir; municipios con `cve_mun=todos`),
`/saic/descarga/{año}` y el cubo `saic-censos` (9 medidas principales; ámbito, nivel y estrato como particiones).
Estado al cierre: 2023, 2018 y 2013 cargados con la fase nacional (2023 también con entidades por sector y subsector);
la descarga sigue en segundo plano y basta repetir `--parquet --subir --cargar` (borrando el Parquet del año) para actualizar.

## 2026-09-21 — F16: ediciones fuera de la «Descarga masiva» (exclusión 6)

**Inventario.** El JS del sitio del INEGI expone `/app/menu/0/<idm>/1` (árbol de programas con el `idBiinegi` de cada
edición: 699 ediciones en 4 subsistemas) y cada edición publica su pestaña «Microdatos» con
`/app/api/descarga/componente/descargamasiva/lista/{totalarchivosdescarga,archivoscompaginacion}` (por `idBiinegi`, o
`proyecto` + `anio` en las estadísticas experimentales). `scripts/inegi_ediciones_programas.py` barrió las 699 ediciones
(408 con microdatos, 4,817 archivos) y `scripts/ensanut_insp_inventario.py` el sitio del INSP (ensanut.insp.mx, descarga
por POST del botón `ArchId<base64>=`). Resultado en `data/inegi/fuera-descarga-masiva.csv`: ENDIREH 2016 ya estaba en la
descarga masiva (el traspaso lo daba por faltante); faltaban 7 ediciones experimentales del INEGI (ETOE, ETCO, ECOVID-ML,
ECOVID-ED 2020; Modelo Estadístico para la continuidad del MCS-ENIGH 2016/2018/2020) y 18 ediciones de la ENSANUT en el
INSP (ENSA 2000, 2006, 2012, MC 2016, 100k 2018, 2018 versión INSP con 36 bases, Continua 2020-2025 y estatales).

**Ingesta y verificación.** `inegi_ingesta.py --extra` (mismas claves R2 y manifiesto; POST para el INSP; preferencia
Stata > CSV > SPSS; latin-1 de respaldo): 513/513 bases, 546 tablas, 38,440,268 filas, 878 MB de originales (ENSANUT
19.7 M filas; modelo MCS-ENIGH 17.9 M). `inegi_verificar_extra.py`: SHA-256 de los 513 originales bajados de R2 =
manifiesto, filas recontadas con otra librería = manifiesto, HEAD y metadatos Parquet en R2 = manifiesto, FALLOS 0.
Catálogo D1 recargado: 207 programas, 44,731 tablas de microdatos (4,772 archivos, 805.6 M filas); visibles en
`/api/v1/inegi/datos-abiertos/programas/{ensanut,etoe,etco,ecovid-ml,ecovid-ed,modelo-estadistico-para-la-continuidad-del-mcs-enigh}`.
Quirks: el campo POST del INSP va vacío (con sufijo `.x` PHP devuelve HTML con 200); `pyreadstat.read_file_in_chunks`
ignora `encoding`; la API de Cloudflare falló una vez al importar (transitorio). **Pendiente del CEO:** el INSP no publica
licencia explícita (sus preguntas frecuentes dicen que el acceso es libre): confirmar la redistribución de sus bases.

## 2026-09-21 — F16: Censos Económicos completos por los datos abiertos (exclusión 7 cerrada) y el cuello de botella del SAIC

**El cuello de botella, medido.** La descarga por la API del SAIC estaba viva pero bloqueada desde las 04:42 (3.5 h con los seis
hilos ociosos en `queue.get`, el principal esperando un futuro que nunca llegó y ninguna conexión abierta: un bloqueo del
`ThreadPoolExecutor`, no de la red). Aun sana, el costo es del servidor: ~0.65 s por variable y 1,000 filas y sin paralelismo
(6 hilos = 1.3× de uno). Medido con `consulta/total`, cada censo tiene ~1.8 M de filas municipales (Oaxaca × clase × estrato:
65,918; Estado de México: 59,126): 12-14 M de filas en total, unas 12,000-14,000 páginas de 66 s = 50-60 horas por el SAIC.
`scripts/saic_vigilar.sh` (reinicia la descarga si no escribe páginas en 40 min) queda para lo que sí conviene bajar por ahí.

**La vía rápida: los mismos datos, en minutos.** La página de los Censos Económicos 2024 publica como «datos abiertos» un zip
por ámbito (nacional + 32 entidades, abreviaturas ags…zac) para las cinco ediciones (2004, 2009, 2014, 2019, 2024), todos en
`/contenidos/programas/ce/2024/datosabiertos/conjunto_de_datos_ce_<ent>_<edición>_csv.zip`: el cuadro completo entidad ×
municipio × actividad (sector…clase) × estrato con las mismas 98 variables del SAIC (claves idénticas: UE, H001A, A131A…) y
más decimales. No están en la descarga masiva (su inventario solo trae los «ejemplos de la base de datos con valores
alterados» de los microdatos) ni en la página de 2019 y anteriores. `scripts/ce_datos_abiertos.py --bajar --parquet
--verificar`: 165 zips (330 MB) en 4 minutos, archivados en R2 (`inegi/fuentes/censos-economicos/<edición>/`, SHA-256 en
`data/saic/abiertos.jsonl`), Parquet por año censal con el esquema del SAIC: 2023 1,923,971 filas (7,370 nacionales, 120,055 de
entidades, 1,796,546 municipales; 79.0 M de valores no nulos), 2018 1,440,375, 2013 1,328,999, 2008 1,252,382, 2003 1,101,202.
Quirks: en 2004 y 2009 la rama 7225 aparece repetida como subrama y clase (se descartan esas filas; la rama queda en su nivel);
los códigos de sector traen espacio final ('11 '); estrato 99 = «agrupados por confidencialidad».

**Verificación celda por celda.** Todo lo que el SAIC entregó por su API (data/saic/crudo: nacional y entidades de los cinco
censos en los seis niveles y seis estratos, más los municipios de Aguascalientes, Baja California y BCS de 2023; 342,587 filas)
se cotejó contra el Parquet: 33,571,526 celdas, 0 filas ausentes, diferencia máxima 0.00055 (el SAIC redondea a 3 decimales y
Q000B, acervo de activos, con doble redondeo: 5253.72949 → 5253.73). Tolerancia fijada en 0.0006; FALLOS 0 en los cinco años.
Además las unidades económicas nacionales siguen siendo las del indicador 5300000001 (2013: 4,230,745; 2018: 4,800,157) y
2003 = 3,005,157 (Censos Económicos 2004).

**Carga (`saic_cargar.py --subir --cargar`).** D1 censo2020: `saic_a`/`saic_b` (98 variables) para nacional y entidades
(2023: 127,425 filas), y `saic_mun` nueva con las nueve variables del cubo (UE, H001A, J000A, A111A, A131A, A221A, Q000A, M000A,
K000A) para los municipios (2023: 1,796,546 filas); las 98 municipales viven en el Parquet de `/api/v1/inegi/saic/descarga/{año}`.
`saic_anios` gana `fuente`, `filas_mun`, `archivos`; `completo` = 1 cuando la fuente son los datos abiertos. El cubo `saic-censos`
une `saic_a` y `saic_mun` (UNION ALL en el FROM); `/api/v1/inegi/saic/datos` sirve las nueve variables para filas municipales
(422 con explicación si se piden otras). Verificador: 5 censos completos con 33 archivos, municipios suman la entidad por sector
(2023 CDMX comercio al por menor, 2003 Oaxaca manufacturas, 2013 Aguascalientes alojamiento), filas municipales por clase y estrato.

## 2026-09-21 — F16: tabulados explorables (exclusión 3): censos de población 2005-2020 y cuentas por sectores institucionales

**Qué se hizo.** `scripts/tabulados_explorables.py --bajar --leer --cargar --verificar URL`: los cuadros publicados en Excel se
leen tal cual y quedan en formato largo (una fila por celda numérica: las categorías de la fila en d1…d5, el encabezado de la
columna con su grupo, el valor y su posición en el cuadro) en la D1 nueva `datosmexico-api-tabulados` (`tab_familias`,
`tab_cuadros` con título, dimensiones, columnas y SHA-256 del archivo, `tab_datos`). Un cubo por familia y endpoints
`/api/v1/inegi/tabulados[/{familia}[/{cuadro}[/archivo]]]`. Familias: **censo2020** (13 libros `cpv2020_b_eum_*.xlsx`, 107 cuadros,
989,963 celdas), **intercensal2015** (15 libros .xls, 108 cuadros, 1,921,002 celdas, con valor, error estándar, límites,
coeficiente de variación y DEFF en la dimensión «Estimador»), **censo2010** (81 cuadros básicos estatales, 733,802 celdas; la
descarga masiva solo archiva el PDF, el .xls se bajó de la misma ruta del sitio del INEGI y se archivó junto al PDF,
`data/tabulados/archivados.jsonl`), **conteo2005** (8 libros .xls, 37 cuadros, 440,893 celdas), **csi-anual** (10 libros
CSI_*.xlsx de la serie 2003-2024 base 2018, 78,269 celdas) y **csi-trimestral** (66 libros CSIT_*.xlsx 2008T1-2026T1, 1,524,839
celdas). Total 5,688,668 celdas de 407 cuadros.

**Cómo se lee sin transformar.** Cuadros de censos: título, bloque de encabezados (la fila que nombra las dimensiones es la
primera con texto en ≥ 2 columnas de dimensión; lo anterior es título: 2005 no deja fila en blanco), subencabezados que pueden ser
números (0, 1, 2 hijos nacidos vivos), fila en blanco, datos; las columnas de dimensión son las de la izquierda cuyos valores son
texto; un encabezado de grupo abarca a la derecha hasta el siguiente y solo se hereda si la columna tiene subencabezado propio
(«Tamaño de localidad › 1-249 habitantes»); las llamadas a nota pegadas («Población total1», «/1») se quitan. Cuentas: fila
«Concepto» con el año abarcando columnas, debajo subperiodo (T1…T4, 6 Meses, 9 Meses, Anual: solo trimestrales), sector (S.xx,
C.0) y lado (Recursos/Pasivos, Usos/Activos); conceptos con sangría de 5 espacios por nivel y código «P.1 - Producción»; el
prefijo basura «__a» de algunos libros trimestrales se quita. Control de no pérdida en cada hoja: celdas numéricas leídas =
celdas numéricas de la hoja (falla si no). Fuera de alcance por formato: Censo 2000 (xls de diseño libre, porcentajes con
etiquetas partidas en dos filas) y 1990/1995 (no están en la descarga masiva); 2010 «ampliado» (estimaciones muestrales) queda
para una segunda pasada con el mismo lector.

**Verificación.** Celdas conocidas contra lo publicado: población total 2020 126,014,024 (= 1002000001), Aguascalientes
1,425,607; Intercensal 2015 = Banco de Indicadores 2015; 2010 112,336,538; 2005 103,263,388; producción P.1 de C.0 en 2003
13,989,250.87 millones (CSI_100); cubo censo2020 con 32 entidades que suman el total; `--verificar URL` coteja 40 celdas al azar
por familia leídas del Excel contra la API. Quirks: D1 rechaza sentencias largas (SQLITE_TOOBIG) con encabezados de 200
caracteres: sentencias de ≤ 60 KB por tamaño, no por filas; «Firewall or VPN blocking the request» transitorio de wrangler.

**Cierre de la sesión (2026-09-21).** Producción: worker c131d59d; `verificar_cubos.py` FALLOS 0 en vista previa y producción
(248 comprobaciones, 50 cubos en 13 temas); `tabulados_explorables.py --verificar` 240/240 celdas al azar iguales al Excel.
D1: censo2020 191 MB → 713 MB, tabulados 1.1 GB (~1.3 USD/mes más). Auditoría de lo publicado en F16 contra el Banco de
Indicadores: defunciones 1990-2024 en las 32 entidades y el país (1,023 cifras) iguales; ENOE ocupados 85/85 trimestres
iguales; Censo 2020 por entidad igual; sin errores de cifra encontrados. Hallazgo de la sesión: las variables municipales
distintas de las unidades económicas están vacías por confidencialidad en unos dos tercios de las filas de cada censo (nota en
el cubo), y el cuadro de población de la Intercensal es «en viviendas particulares habitadas» (119,530,753 ≠ 119,938,473 del
Banco de Indicadores, que incluye viviendas colectivas): ambas cosas son del INEGI, no nuestras, y quedan documentadas.

## 2026-09-21 — F16: tabulados explorables, segunda pasada (nueve familias) y librería de Python 0.4.0

**Tres familias más con el mismo lector** (`tabulados_explorables.py`): **censo2010-ampliado** (77 cuadros de estimaciones del
cuestionario ampliado, 976,950 celdas; el INEGI publica 80, tres —08_21A, 08_22A, 10_01A— no existen en Excel en su sitio),
**censo2020-complementarios** (población sin vivienda, indicadores de Pretoria, escrituras y la matriz origen-destino
2015-2020 entre municipios: 526,012 celdas) y **censo2000** (95 cuadros de la muestra censal, 73,846 celdas). Para el diseño
libre de 2000 el lector aprendió tres cosas sin transformar nada: descartar las líneas de guiones de los encabezados, pegar las
palabras cortadas con guion entre filas («SIN DISCA-» + «PACIDAD») y anteponer la etiqueta partida en dos renglones a la
siguiente fila («IGLESIA DEL DIOS VIVO, COLUMNA Y APOYO» + «DE LA VERDAD, LA LUZ DEL MUNDO»).

**Control nuevo y corrección honesta.** El lector ahora reporta las hojas que no logra convertir en cuadro (antes se saltaban
en silencio). Con eso se vio que la primera carga había omitido hojas con subencabezados numéricos (hijos nacidos vivos,
cuartos): Censo 2020 pasa de 107 a 113 cuadros, Intercensal de 108 a 110, Conteo 2005 de 37 a 41; hoy no queda ninguna hoja
omitida en las nueve familias. Total: 9 familias, 593 cuadros, 7,514,652 celdas; D1 tabulados 1.45 GB.

**Verificación y producción.** Worker 13deb4a8: `verificar_cubos.py` FALLOS 0 (260 comprobaciones; cifras nuevas: población
estimada 2010 111,960,139 del cuadro 01_01A, población 2000 97,014,867 del C2KDI01, población sin vivienda 2020 5,778) y
`--verificar` 360/360 celdas al azar iguales al Excel en vista previa. Explorador en vivo revisado en Chrome: tema «Cuentas
nacionales» y cubos `tabulados-*` visibles sin cambios en el sitio. Librería de Python: PR #21 (`client.inegi`: cubos, tabulados,
Censos Económicos, bancos de indicadores; 0.4.0; ruff, mypy, 241 pruebas y 3 de integración en vivo en verde) esperando merge y
go para PyPI.

## 2026-09-22 — Costos: la factura de septiembre y la regla de escritura en D1

**Lo que cobró Cloudflare (ciclo 22-ago a 21-sep, factura IN-80339144 del 22-sep, 117.27 USD).** 112.00 USD son «D1 - Rows
Written»: 161.94 M de filas escritas en el ciclo, 111.94 M por encima de los 50 M incluidos, a 1 USD por millón. 0.27 USD de
almacenamiento R2 (27.76 GB-mes de promedio, 18 sobre los 10 incluidos) y 5 USD del plan Workers Paid. Todo lo demás
(peticiones 147 k, CPU 1.82 M ms, filas leídas 12.88 B de 25 B incluidas, operaciones R2, KV, colas) quedó dentro de lo
incluido. El almacenamiento D1 aún no aparece cobrado (0.49 GB-mes de promedio porque las bases crecieron al final del
ciclo); con los 9.95 GB actuales serán ≈ 3.7 USD/mes a partir del ciclo que empezó el 22-sep.

**De dónde salieron las 162 M de filas escritas.** De las cargas masivas de F15-F16 entre el 19 y el 21 de septiembre
(DENUE histórico 13.4 M, BIE 8.7 M, BISE municipal, registros vitales, ENIGH, Censos Económicos 7.3 M, tabulados 7.5 M) y de
las recargas: D1 cuenta cada fila insertada y cada entrada de índice, y tres familias de tabulados se cargaron dos veces.
Es un costo de una sola vez por ingesta, no recurrente; el gasto recurrente estimado es ≈ 10-11 USD/mes (plan 5 + D1 ≈ 3.7 +
R2 ≈ 1.8 con 125 GB).

**Regla desde hoy (CEO):** cada carga a D1 cuesta 1 USD por millón de filas (índices incluidos) una vez pasados los 50 M
del mes; por eso (1) nunca recargar una tabla cuyo conteo ya coincide (los cargadores ya lo comprueban: mantenerlo), (2) los
detalles fríos van a Parquet en R2 y a D1 solo lo que consulta el explorador, (3) antes de una ingesta de más de 5 M de filas se
anota aquí el costo esperado, (4) las filas leídas van en 12.9 B/mes (la mitad de lo incluido): vigilar los cubos sin filtro
sobre tablas grandes. Alerta de presupuesto: existe una en el panel; el CEO fija el umbral.

## 2026-10-31 — F17: el pulso del Protocolo DPM en la API

**Qué es.** El Protocolo DPM · Datos Por Minuto (repo público `Datos-Mexico/datos-mexico-dpm`, versión 0.2.0 del mismo día) es el
régimen bajo el cual un sistema declara, mide y presume la frescura de sus datos: tres clases presumibles (DPM ≤ 60 s, DPS ≤ 1 s,
DPMS ≤ 1 ms por periodo observado entre refrescos), los tres relojes de cada dato (fuente, refresco, verificación), la etiqueta que
se cae sola y dos cifras públicas (caudal y usuarios DPM diarios) que solo puede producir el pulso. El pulso vive aquí, en
`/dpm/v1/*`, con su propia base D1 `datosmexico-api-dpm` (regla 1 del plan: una base por dominio, nombres del observatorio).

**Cómo está hecho (`src/dpm/`).** `schema.sql` (sistemas, estados, datos, datos_historial, resumenes, ingestas, usuarios_dia,
clases) y `semilla.sql` (los cuatro sistemas del registro, sin llave). `comun.ts`: clases, umbrales, tiempo (instantes ISO UTC con
milisegundos; días civiles en America/Mexico_City con UTC-6 fijo, sin horario de verano desde 2022), llaves (`dpm_<sistema>_<48 hex>`,
solo se guarda el SHA-256) y validación con la misma forma de error del resto de la API. `evaluacion.ts`: la clase se evalúa al cierre
de T = piso(ahora) − 5 min, porque cinco minutos es la gracia de puntualidad del §4: al evaluar T ya llegó todo lo que puede contar y
lo que llega después es tardío y no reescribe la clase; cobertura (hace falta un resumen puntual anterior a la ventana), peor
intervalo (dentro de cada cubeta, entre cubetas consecutivas incluida la anterior a la ventana, y hasta T), cota de la fuente
declarada, historial de clases con clave (sistema, dato, T): si dos evaluaciones caen en el mismo T, queda el veredicto final de
ese T. El estado de adhesión se evalúa una vez por hora (minuto 5): verificada con resúmenes puntuales en cada uno de los siete
días civiles completos anteriores; vuelve a declarada tras siete días completos sin ninguno. `endpoints.ts`: trece operaciones en
once rutas; `insignia.ts`: SVG servido por el pulso con estado y clase más fina vigente. El worker exporta ahora `{ fetch, scheduled }`
y `wrangler.jsonc` lleva `triggers.crons = ["* * * * *"]`. Caché: lecturas `/dpm/v1` públicas 60 s; escrituras y admin `no-store`.
Límites: los de `/api/v1` (60/min por IP y ruta por omisión).

**Rigor en la recepción.** Un resumen por minuto debe traer `primero` y `ultimo` dentro de su minuto, `intervalo_max_ms` entre el
promedio y el lapso (o 0 con un solo refresco), minuto truncado y no futuro, no más de 24 h de atraso, sin repetidos en el envío y
hasta 1,000 por envío (413). Es puntual si llega dentro de los 5 min posteriores al fin de su minuto; un reemplazo nunca recupera
puntualidad (`puntual = MIN(previo, nuevo)`). Usuarios: solo días completos, no más de 7 días de atraso, datos declarados. Ingestas:
solo datos custodiados; sin verificación se guardan pero no cuentan. Cifras: `null` mientras no haya sistema verificado.

**Verificación.** Batería local (`wrangler dev --test-scheduled`, D1 local): 68 comprobaciones, 0 fallos. Cubre autenticación por
llave (401/404), catálogo, resúmenes puntuales y tardíos, los doce rechazos, evaluación con 75 minutos puntuales (DPM con peor
intervalo 20 s y T = piso − 5 min), cota de la fuente (15 min → fuera de clase), minuto ausente (→ fuera de clase con peor intervalo
80 s) y recuperación, usuarios (declarada no cuenta; verificada sin clase no cuenta; verificada con clase suma 52), caudales (refresco
> 0; ingesta 43,200 obs/h → 1.0 por minuto; sin verificación no cuenta), insignia (SVG con clase; declarada), administración (alta
con llave de un solo uso, 409, rotación invalida la anterior, evaluar), OpenAPI (11 rutas, 13 operaciones, esquema LlaveDPM).
`tsc --noEmit` limpio. Base remota `datosmexico-api-dpm` con esquema y semilla aplicados (4 sistemas en declarada, sin llave).

**Costo.** Un dato en clase escribe 1,440 filas de `resumenes` al día (más índices); diez datos, ≈ 0.5 M filas al mes: dentro de los
50 M incluidos. La compactación a `resumenes_hora` después de 90 días (PULSO.md §10) queda para cuando haya 90 días de datos.

**Pendiente.** Go del CEO para `wrangler deploy` (primer despliegue con cron). Después: emitir llaves con `POST /dpm/v1/sistemas/{s}/llave`
(JWT admin), primer sistema que reporta (ReparaCDMX: Worker del webhook y cron diario de la app), página /dpm en el sitio, insignias en
los tres pies, protocolo 0.3 con la cota de la fuente para fuentes por evento.

## 2026-10-31 — F17 en producción: el pulso del Protocolo DPM

**Go del CEO** («go, despliega validando con rigor»). Antes de integrar: diff sin firmas de IA, `tsc --noEmit` limpio, `wrangler
deploy --dry-run` con los diecisiete bindings y el binding nuevo `DB_DPM`; línea base de producción capturada (/health,
catálogo, CONSAR, cubos, INEGI, erratas, 195 rutas en OpenAPI, /dpm/v1/estado en 404).

**Despliegues.** PR #1 integrado a `main` (`a6b3777`) y desplegado a las 20:56 UTC, versión `571adcbc-7abd-4e69-ae40-184d5104c50e`,
con `schedule: * * * * *`. Verificación: los cinco endpoints de la línea base responden 200 con el mismo cuerpo byte a byte (en el
catálogo solo cambia el campo `generado`); OpenAPI pasa de 195 a 206 rutas (11 de `/dpm`) con el esquema `LlaveDPM`; `/dpm/v1/estado`
200 con `Cache-Control: public, max-age=60`, cuatro sistemas en declarada y todas las cifras en `null`; insignia SVG de
`reparacdmx` con «adhesión declarada»; 404 en insignia y dato inexistentes; 401 en `admin/evaluar` sin JWT. **Hallazgo:**
`POST /dpm/v1/resumenes` sin llave y con cuerpo inválido respondía 422, es decir, validaba antes de exigir la llave. Corregido en el
PR #2 (`40fcd58`: el campo `sistema` se lee primero, se exige la llave y solo entonces se valida el resto; `PROTOCOLO_VERSION`
0.2.1), probado en local (401/401/422/200/413) y desplegado como versión `7a7665a3-ff8e-4d80-a22d-01c3bdfad970`; en producción:
401 sin llave, 401 con llave falsa, 422 con llave real y cuerpo inválido; línea base intacta.

**El cron.** El esquema quedó registrado a las 20:55:59 UTC (leído por la API de Cloudflare), pero no disparó durante unos once
minutos: dos escuchas con `wrangler tail` (150 s y 80 s) no vieron eventos programados y el dato declarado seguía sin evaluar.
Es propagación del Cron Trigger, no defecto: desde las 21:07:14 UTC dispara cada minuto con un desfase fijo de 14.810 s dentro del
minuto (`evaluado_en` 21:07:14.810, 21:08:14.810, …) y `instante_evaluado` avanza un minuto por vez con T = piso(ahora) − 5 min.
Siguió disparando tras el segundo despliegue (21:10, 21:11, 21:12). Una evaluación a demanda con la cuenta administradora
`observatorio` a las 21:06:38 confirmó el camino de evaluación antes de que el cron arrancara.

**Llaves y catálogo.** Se emitieron las cuatro llaves de reporte (una por sistema) escribiendo solo su SHA-256 en
`datosmexico-api-dpm`; las llaves viven en `data/.dpm-llaves.env` (no versionado, permisos 600) y no se han entregado a ningún
sistema todavía. Prueba de autenticación en producción con la llave de ReparaCDMX: dato no declarado → 404 (llave aceptada);
llave falsa → 401. Primer dato declarado en el catálogo del pulso: `datos-mexico/clima-capitales` (Open-Meteo, servido,
`reloj_fuente_ms` null hasta medir la cadencia de la fuente, por lo que queda fuera de clase por construcción), tal como lo dice su
ficha en el registro. Clase vigente: sin ventana, porque nadie reporta resúmenes aún.

**Quirks de operación.** `wrangler tail --format json` imprime objetos JSON con sangría, no una línea por evento. macOS no trae
`timeout`: `perl -e 'alarm N; exec @ARGV'` lo sustituye. En zsh una variable con varios flags de curl no se separa en palabras.

**Estado.** Pulso en producción, protocolo 0.2.1, registro al día (`datos-mexico-dpm` PRs #3 y #4). Cero sistemas verificados,
cero cifras públicas, por regla. Siguiente: entregar su llave a ReparaCDMX e implementar ahí el resumen por minuto y el reporte
diario de usuarios; página /dpm en el sitio; insignias en los pies; protocolo 0.3 (cota de la fuente para fuentes por evento).

## 2026-10-31 — F17: el pulso implementa el protocolo 0.3 (fuentes por evento y vía de entrega)

**Por qué.** ReparaCDMX, primer sistema que reporta (desde las 22:02 UTC de hoy; seis datos declarados, cubetas cada minuto),
tiene fuentes por evento y lleva datos a las personas sin que lo pidan; con la 0.2 quedaba fuera de clase por construcción.
El protocolo 0.3 (PR #5 de `datos-mexico-dpm`) define la cota de una fuente por evento como la peor latencia de entrega
observada en la ventana (o la declarada si no hubo eventos, elevada por el pulso cuando la realidad la supera) y una vía de
entrega cuya clase se mide por la peor latencia del evento a la persona.

**Qué cambia en el pulso (rama `dpm/pulso-0.3`, sin desplegar).** `schema_0_3.sql`: columnas `fuente_tipo`, `latencia_fuente_ms`
y `via` en `datos` y `datos_historial` (más `nota`), y `eventos`, `latencia_fuente_max_ms`, `entregas`,
`latencia_entrega_max_ms` en `resumenes`; `schema.sql` las trae para instalaciones nuevas. Catálogo: `fuente_tipo` y `via`
opcionales con los valores de la 0.2 por omisión (nada declarado cambia de significado); por tipo de fuente se guarda solo el
reloj que corresponde. Resúmenes: `refrescos` admite 0 cuando hay entregas en un dato por vía de entrega; con eventos se
exige `latencia_fuente_max_ms` y con entregas `latencia_entrega_max_ms` (422 si faltan; 422 si `refrescos` = 0 sin entregas
o en un dato por consulta, o con `intervalo_max_ms` ≠ 0). Evaluación: vía de consulta como antes; vía de entrega, W = peor
`latencia_entrega_max_ms` de la ventana y sin entregas = sin ventana (sin requisito de cobertura, porque no hay huecos que
medir); cota por calendario con `reloj_fuente_ms` y por evento con la peor latencia observada o la declarada, que el pulso
eleva al valor observado y anota en `datos_historial` con nota. La ficha pública expone `fuente_tipo` y `via`;
`relojes.fuente_ms` es el periodo o la latencia declarada según el tipo. Versión 0.3.0 en `/dpm/v1/estado`.

**Verificación local.** Batería 0.2 completa 68/68 (regresión) y batería 0.3 19/19: catálogo evento+entrega y compatibilidad
sin campos nuevos, resumen con refrescos 0 y entregas, los cinco rechazos nuevos, DPM por vía de entrega con peor latencia 8 s
sin cobertura, una entrega de 61 s → fuera de clase y vuelta, latencia de la fuente de 70 s observada → fuera de clase con la
declarada elevada y nota en el historial, redeclaración → DPM, sin entregas → sin ventana, latencia declarada null → fuera de
clase, y fuente por evento con vía de consulta (el caso de ReparaCDMX hoy) → DPM con huecos de 20 s y latencia 1.2 s ≤ 3 s.
`tsc --noEmit` limpio.

**Para publicar (con el go).** 1) `wrangler d1 execute datosmexico-api-dpm --remote --file src/dpm/schema_0_3.sql` (once ALTER,
una sola vez); 2) `wrangler deploy`; 3) `GET /dpm/v1/estado` con versión 0.3.0 y los seis datos de ReparaCDMX con
`fuente_tipo` calendario / `via` consulta (lo declarado bajo 0.2 no cambia); 4) ReparaCDMX redeclara sus datos como fuente
por evento con latencia y empieza a reportar `eventos`, `latencia_fuente_max_ms` y, para la respuesta al cliente, entregas.

## 2026-10-31 — El observatorio cumple su propio protocolo: clima custodiado y reportado al pulso

**Decisión.** De la lista de mejoras del cierre del Protocolo DPM, la primera: que Datos México reporte y no solo registre a los
demás. El único dato del observatorio que se mueve en minutos es el clima de las 32 capitales, que el sitio pedía desde el
navegador a Open-Meteo sin custodia ni verificación. Medido antes de escribir código: Open-Meteo declara `current.interval = 900`
en cada respuesta, es decir, publica el estado actual cada 15 minutos. Con esa cota el dato queda fuera de clase por
construcción, y así se publica; lo que gana el observatorio es reportar cada refresco con su verificación y que el pulso lo juzgue.

**Qué se hizo** (`src/clima/`). `capitales.ts` con la misma lista del sitio (32, clave INEGI, Marco Geoestadístico). `refresco.ts`:
cada 5 minutos, desde el disparador programado y antes de evaluar el pulso, un solo pedido para las 32 capitales; verificación al
peso (32 de 32 respuestas, coordenadas dentro de 0.2° de lo pedido, observación fechada por la fuente dentro de la última hora,
intervalo 900); guardado en `clima_actual` (estado actual, 32 filas) y `clima_refrescos` (bitácora de 30 días) en la D1
plataforma; observaciones nuevas = capitales cuyo tiempo de la fuente cambió. Reporte al pulso **como cualquier otro sistema**: por
HTTP, con la llave de Datos México en el secreto `DPM_LLAVE_DATOS_MEXICO`, un resumen por refresco (refrescos 1, observaciones
solo si la verificación pasó) y el catálogo redeclarado cada hora o ante un 404: fuente por calendario de 900,000 ms, custodiado,
con el reloj de la verificación. `endpoints.ts`: `GET /api/v1/clima/actual` (caché 60 s) con relojes y enlace a la ficha del
pulso. Catálogo público: dataset `clima` sobre la D1 plataforma con las demás tablas excluidas.

**Verificación local** (`wrangler dev --test-scheduled`, cron en un minuto múltiplo de 5): 32/32 verificadas para la observación
de las 23:15Z, 32 observaciones nuevas, endpoint con 32 capitales y relojes correctos, `Cache-Control` 60 s. El reporte al pulso
local dio 404 porque el dato no estaba declarado en la D1 local; se agregó la redeclaración ante 404 con reintento. `tsc` limpio.

**Pendiente.** Que el sitio lea el clima de `/api/v1/clima/actual` en lugar de Open-Meteo directo (cambio en el sitio; requiere OK
del CEO). Con eso el dato pasaría de «servido» a custodiado también de cara al visitante.

## 2026-10-31 — F17: el pulso implementa el protocolo 0.4 (comprobación: qué pasa si un sistema miente)

**Por qué.** El pulso juzgaba solo con lo que cada sistema reportaba. La 0.4 (PR #7 de `datos-mexico-dpm`) exige que todo dato
que aspire a clase declare una dirección pública de comprobación, sin llave, que diga cuándo fue su último refresco y cuántos
hubo en la última hora; el pulso la consulta por su cuenta cada diez minutos y publica si coincide con lo reportado.

**Qué cambia (rama `dpm/pulso-0.4`).** `schema_0_4.sql`: `url_comprobacion` en `datos` y `datos_historial`; tabla
`comprobaciones` (instante, resultado, lo visto, lo reportado, detalle). Catálogo: `url_comprobacion` opcional, solo https.
`comprobarCaraPublica` (cada diez minutos, antes de evaluar clases, y en `admin/evaluar`): GET con plazo de 10 s y
`user-agent` del pulso; coincide si el último refresco visto y el reportado distan ≤ 300 s y los refrescos (o entregas, en la
vía de entrega) de la última hora difieren ≤ 20 % con margen absoluto de dos; «no coincide» o «sin respuesta» en otro caso;
historial de 90 días. Evaluación de clase: sin dirección no hay clase (fuera de clase aunque los relojes estén en regla); tres
comprobaciones seguidas distintas de «coincide» también sacan de clase. Lecturas: la ficha del dato trae `comprobacion.url` y la
última comprobación; `GET /dpm/v1/datos/{s}/{d}/comprobaciones` el historial. El clima del observatorio declara su propia
dirección `GET /api/v1/clima/comprobacion` (leída de `clima_refrescos`): comprobar al observatorio con el observatorio es
débil y se dice; vale como ejemplo de contrato y como cara pública fechada por un camino distinto del reporte.

**Verificación local.** Baterías 0.2 (68/68) y 0.3 (19/19) adaptadas a la regla nueva (sus datos declaran dirección) y 0.4
(11/11): http rechazado, https aceptado y visible; con dirección y relojes en regla → DPM; sin dirección, mismos relojes → fuera
de clase; dirección inexistente → «sin respuesta» con detalle, una falla no quita la clase, tres seguidas sí y la ficha muestra la
última; clima contra su propia dirección → «coincide»; endpoint público del clima. Las baterías esperan seis segundos tras cada
cron simulado porque ahora el disparador refresca el clima antes de evaluar y el trabajo sigue en segundo plano. `tsc` limpio.

**Transición en producción.** Al desplegar, los siete datos de ReparaCDMX quedan fuera de clase hasta que declaren su dirección
de comprobación (en curso: endpoint público en `reparacdmx-app` y `url_comprobacion` en el catálogo que manda su webhook). El clima
la trae desde su siguiente redeclaración (cada hora o ante 404).

## 2026-10-31 — Sonda de sismos del SSN: medir si México tiene un dato público que llegue en segundos

**Pregunta.** De la lista de mejoras del protocolo: ¿existe una fuente pública mexicana con cadencia de minutos o segundos que el
observatorio pueda custodiar? Sondeo rápido de candidatos: Open-Meteo publica cada 15 minutos (medido, `current.interval = 900`);
el canal RSS de últimos sismos del SSN (UNAM) lista cada sismo con su hora de origen pero no dice cuándo lo publicó; la página de
demanda real del CENACE es HTML sin cadencia declarada; SINAICA es horaria por naturaleza; Banxico (FIX) es diaria. La única forma
honesta de responder por el SSN es medir: leer el canal cada minuto y anotar, por cada sismo nuevo, cuándo lo vio el observatorio.

**Qué se hizo** (`src/sismos/`). `sonda.ts`: lectura por minuto desde el disparador programado (en paralelo con el clima, antes de
evaluar el pulso), análisis del RSS sin librerías (título «M, lugar»; descripción con Fecha en hora de México, Lat/Lon,
Profundidad), clave = origen UTC + lat + lon, guardado de cada sismo nuevo con `visto_en` y `latencia_s` en `sismos_ssn`, bitácora
de lecturas en `sismos_lecturas` (30 días). Reporte al pulso como el dato `datos-mexico/sismos-ssn`: fuente por evento con
latencia declarada `null` hasta tener una semana de medida (por eso queda fuera de clase, y así se publica), vía de consulta
(una lectura por minuto), custodiado, dirección de comprobación propia; cada minuto un resumen con `refrescos` 1 y, si hubo sismos
nuevos, `eventos` y `latencia_fuente_max_ms` medidos. `endpoints.ts`: `GET /api/v1/sismos/recientes` con los sismos y la mediana,
el p90 y el máximo de latencia **solo de los sismos ocurridos después de la primera lectura** (los que ya estaban en el canal traen
latencia inflada), y `GET /api/v1/sismos/comprobacion`. Dataset `sismos` en el catálogo; los datasets `clima` y `sismos` comparten
la D1 plataforma y cada uno lista solo sus tablas.

**Comprobación (0.4), caso que faltaba.** La primera ronda real de comprobaciones (23:50 UTC) dio «coincide» en conversación,
respuesta al cliente, ofertas y clima, y «sin respuesta» en la bandeja de ReparaCDMX porque su cara pública devolvía
`ultimo_refresco: null` (nunca ha tenido refrescos) y el pulso lo tomaba por respuesta inválida. Ahora: cara pública sin refrescos
(`null` y 0) y sistema sin reportes → «coincide»; cara pública sin refrescos y sistema con reportes → «no coincide» con el detalle.
Batería 0.4 ampliada con el caso.

**Lo que dirá la medida.** En una semana `/api/v1/sismos/recientes` tendrá la latencia real de publicación del SSN. Si la mediana
es de minutos, el dato es por evento con latencia de minutos y seguirá fuera de clase; el valor del hallazgo es decirlo con número.

## 2026-11-09 — Clima oficial: la medición del SMN al frente, el aeropuerto de testigo, el modelo como pronóstico y la entrega en vivo

**Plan del CEO (9-nov).** El clima de las 32 capitales como el dato meteorológico público mejor sustentado de México, a costo
cero: tres fuentes con papeles distintos (medición oficial, testigo independiente, modelo), el error del modelo como indicador
propio y dos datos DPM que no se mezclan: la medición (ajena, fuera de clase por su fuente) y la entrega en vivo (nuestra).

**Paso 1 · medido antes de construir.** (a) Las estaciones automáticas (EMAs) de CONAGUA, que publicaban cada 10 minutos, no
publican: `ConsultaCapas.php` marca 730 de 730 en `emaError`; `GetInfoEMAS_v2`, `GetTablaVariables_v3` y los reportes de 24 h,
semana y 90 días vienen vacíos (curl y navegador, mismo resultado). (b) Lo oficial vivo es la red sinóptica del SMN en WIS2 de
la OMM (`origin|cache/a/wis2/mx-smn/data/core/weather/surface-based-observations/synop`): BUFR 301150 + 307096 de ~66
observatorios, publicados en un lote a H+11 min (17:11:02 y 18:11:04 UTC); el nodo del SMN no responde desde fuera, pero los
cachés globales los sirven por HTTP en dirección determinista ≥ 24 h (NOAA en S3, DWD; `Last-Modified` = llegada al caché). Los
brokers de Météo-France, CMA e INMET aceptan MQTT por WSS. (c) 31 capitales con observatorio a ≤ 8 km (coordenadas de
OSCAR/Surface; las de NOAA ISD apuntan a aeropuertos y están mal); Culiacán 20 km, Mexicali 34 km (Ejido Nuevo León). (d) METAR
vía aviationweather.gov: mediana 16.5 min de la observación a NOAA; Chilpancingo y Xalapa sin aeropuerto útil (85-94 km, >1,200 m
de desnivel). **Decisión del CEO:** medición = sinóptica horaria del SMN + sonda diaria de EMAs (si vuelven, migrar a 10 min).

**Qué se hizo** (`src/clima/`). `bufr.ts` + `bufr-tablas.ts`: decodificador BUFR edición 4 propio (subconjunto de tablas B/D de
la OMM v46 generado por `scripts/clima/generar_tablas_bufr.py`); validado contra ecCodes con `scripts/clima/validar_bufr.py`:
72 mensajes, 15,602 valores, 0 diferencias. `estaciones.ts` (generado por `scripts/clima/generar_estaciones.py`): capital ↔
observatorio OMM ↔ clave climatológica del SMN ↔ aeropuerto testigo, con los récords mensuales de máxima y mínima de cada
observatorio (archivo «Valores extremos» de la Base de Datos Climatológica Nacional, que trae la clave OMM). `sinoptica.ts`:
desde el minuto 8, un centinela por minuto hasta que aparece el lote; luego las faltantes de una vez; repasos a :20/:28/:45, a
H+1 (:05, :20) y H+2 (:35); al minuto 50, relleno de H−23…H−3 (tope 96 archivos por vuelta, la más vieja primero). Cada lectura:
identidad (estación y hora pedidas), SHA-256, mensaje original en base64, `verificacion.ts` (récord del mes, rocío > T, humedad
contra Magnus ±8, rangos físicos, salto 8 °C + 2 °C/h y 6 hPa/h, lectura repetida, testigo con gradiente 6.5 °C/km y tolerancia
4 °C sobre la mediana del par en 30 días —6 °C sin historia—), error del modelo contra el pronóstico congelado de esa hora,
lote por hora (recibidas, faltan, marcadas). `aeropuerto.ts`: METAR cada 5 min (minuto ≡ 2), 26 h al arrancar. `refresco.ts`:
Open-Meteo pasa a llamarse pronóstico, se pide en el punto de cada observatorio y congela la hora siguiente. `envivo.ts`: Durable
Object `ClimaEnVivo` (SQLite, WebSockets en hibernación): estado al conectar, difusión de cada lectura, confirmación del
navegador con visibilidad; latencia = confirmación − lectura guardada, con reloj del servidor; solo páginas visibles cuentan.
`pulso.ts`: `clima-estaciones` (calendario 3,600,000 ms, consulta, custodiado) y `clima-entrega` (evento, latencia de la fuente
0, vía entrega), un resumen por minuto. `emas.ts`: sonda diaria (18:03 UTC). Endpoints: `/api/v1/clima/{estaciones, medicion,
capitales/{clave}, capitales/{clave}/mensaje-original, error-modelo, lotes, sonda-emas, entrega, comprobacion/estaciones,
comprobacion/entrega}` y el WebSocket `/api/v1/clima/en-vivo` (solo orígenes del observatorio y localhost). Esquema aditivo
`src/clima/schema_2.sql`.

**Hallazgo de calidad en la fuente.** Tacubaya (76680) repite temperatura, rocío y humedad entre 17 y 18 UTC (19.8 °C, 12.3 °C,
62 %) mientras la presión y el viento cambian y el aeropuerto sube 4 °C; también 04-06 UTC. Se agregó la marca
«igual-a-la-hora-anterior»: no borra, deja ver.

**Pruebas locales** (wrangler dev + cron real): lote de las 18 UTC detectado a las 18:12 (29/32; Mexicali, Morelia y Monterrey
llegan tarde y entran en los repasos); 17 UTC rellenado 31/32; testigo, error del modelo (caso controlado +1.5 °C, humedad −12,
viento −0.7) y entrega en vivo de extremo a extremo (página visible confirmó en 11 ms; oculta contada aparte; origen ajeno → 403);
reporte al pulso local 200. Auditoría `scripts/clima/auditar.py` contra la API local: 62/62 mediciones con huella correcta,
bytes idénticos a los del otro caché de la OMM, valores iguales a ecCodes y marcas recalculadas iguales.

**Dos lotes por hora.** Con el `Last-Modified` del caché de NOAA en las últimas 23 horas (6 estaciones, 128 archivos): el SMN
publica a H+11 (mediana 11.2 min) y un segundo lote a H+27 (27.1-27.2 min; Monterrey y Mexicali suelen ir ahí). El repaso del
minuto 30 pasó al 28 para recoger el segundo lote en cuanto aparece.

**Costo.** Lecturas externas ~1,300/día (sinóptica ~50/h con centinela y repasos; METAR y modelo 288/día cada uno; EMAs 2/día).
D1: ~70 mil filas/mes. Objeto durable: hiberna entre eventos; se despierta cada minuto para el reporte al pulso. Sin IA.

**Para publicar (con go):** `wrangler d1 execute datosmexico-api-plataforma --remote --file src/clima/schema_2.sql` → deploy
(crea el objeto durable por la migración `clima-en-vivo-v1`) → verificar endpoints, cron y declaración en el pulso.

## 2026-11-09 — Clima: la malla de pronóstico para el mapa en movimiento

**Pedido del CEO.** «Poco emocionante»: un mapa como el de la app del tiempo del iPhone (lluvia animada con línea de tiempo,
de la ciudad al planeta). Fuentes gratuitas comprobadas: pronóstico GFS de la NOAA (NOMADS, hora por hora), nubes reales del
satélite GOES‑East (NASA GIBS, mosaicos con hora, CORS abierto), mapa base OpenFreeMap. México no publica radar abierto: la
lluvia del mapa es pronóstico y así se dice.

**Qué se hizo.** `src/clima/grib.ts`: lector GRIB2 propio (malla latitud‑longitud, empaque simple, que es lo que entrega el
filtro de NOMADS al recortar); validado contra ecCodes con `scripts/clima/validar_grib.py`: 4 archivos, 32 campos, 664,608
valores, 0 diferencias. `src/clima/malla.ts`: cada 10 minutos busca una corrida nueva (00/06/12/18 UTC; HEAD del `.idx` de la
hora 54); al hallarla pide seis horas por minuto (54 pedidos por corrida) con lluvia, temperatura a 2 m, viento a 10 m y nubes,
recorte 4–36° N, 122–82° O (161 × 129 puntos a 0.25°); un byte por punto y variable (lluvia √ escalada, temperatura a ⅓ °C,
viento a 0.5 m/s, nubes a 0.4 %); con las 54 horas arma un archivo comprimido por variable en R2 (`clima/malla/<corrida>/`) y
el manifiesto `clima/malla/actual.json`; conserva la corrida previa y borra lo demás. Endpoints `/api/v1/clima/malla` y
`/api/v1/clima/malla/{corrida}/{variable}` (caché inmutable de 7 días). Corre en su propia tarea de fondo para no atrasar el pulso.

**Pruebas locales.** Corrida 2026110912 completa en 9 vueltas: lluvia 202 KB, temperatura 447 KB, viento 820 KB, nubes 686 KB.
Cotejo contra los valores originales (horas 1, 6, 24, 54, todos los puntos): temperatura ±0.17 °C, viento ±0.25 m/s, nubes
±0.2 %, lluvia dentro del escalón de codificación. CDMX 18 UTC: modelo 20.0 °C contra 19.8 °C medidos.

**Costo.** 216 pedidos al día a la NOAA, ~10 MB en R2, ~60 escrituras R2 por corrida. Cero dinero.

**El mundo (pedido del CEO: «datos vistosos de todo el mundo»).** Segunda malla `mundo`: GFS 1°, planeta entero (360 × 181),
cada 3 horas de la 3 a la 54 (18 pasos, 3 por minuto); el filtro de NOMADS reempaqueta en simple si se le pide recortar al planeta
entero. Las dos mallas comparten proceso (`MALLAS` en `malla.ts`), tabla `clima_malla (malla, corrida)` y prefijo
`clima/malla/<malla>/`; endpoints `/api/v1/clima/malla/{malla}` y `/api/v1/clima/malla/{malla}/{corrida}/{variable}`. Candado por
corrida (`bloqueo_hasta`, 3 min) porque dos vueltas encimadas armaban dos veces y la segunda no hallaba las horas ya limpiadas
(visto en local). La temperatura pasó a `°C = c / 2.2 − 60` (−60 a +55.9): con `c / 3 − 40` la Antártida (hasta −51 °C) se
recortaba en 1,232 puntos. Verificado: mundo, hora 3, los 65,160 puntos: temperatura ±0.23 °C, viento ±0.25 m/s; CDMX, Madrid,
Tokio y Sídney iguales a la NOAA. Tamaños: lluvia 275 KB, temperatura 619 KB, viento 1.2 MB, nubes 638 KB.

**Para publicar (con go):** `wrangler d1 execute datosmexico-api-plataforma --remote --file src/clima/schema_3.sql` → deploy →
esperar la primera corrida de cada malla (≤ 10 min para hallarla, ~9 min para bajarla) → verificar manifiestos y archivos.

## 2026-11-09 — Clima: publicado, y el ritmo de bajada de las mallas

**Publicado (go del CEO «publica»).** API PR #12 (`7e0cafa`, versión `91052c3f`; anterior `f8a75cc7`), `schema_3.sql` en remoto.
Primera corrida (12 UTC) armada a las 20:44 y la siguiente (18 UTC) sola a las 21:54. Sitio PR #177 en producción (`293e2e7`):
la vista previa de la rama falló dos veces por el caché de compilación de Cloudflare (tipografía de Google, `layout.tsx`); el mismo
commit compiló limpio en una rama nueva y la compilación de producción pasó a la primera; guardia posterior en verde. Ficha del
protocolo: dpm PR #15 (`70f9015`).

**Hallazgo.** Cada corrida se bajaba en una sola vuelta (54 + 18 pedidos a la NOAA en un minuto, bajo su límite de 120) y no a
seis por minuto como dice arriba: el tope del ciclo se recalculaba con `listas` ya avanzado. Corregido: el tope se fija antes.
## 2026-11-10 — Clima: el satélite del mapa, guardado por el observatorio

**Por qué.** El mapa pedía el satélite a NASA GIBS en mosaicos PNG: unos 167 por carga (unos 150 KB cada uno, ~25 MB en las tres
horas), y tardaba más de 5 s en llenar los cuadros; el CEO lo vio «no tan fluido». GIBS no ofrece JPEG en mosaicos, pero su WMS sí
arma una sola imagen JPEG por región con los dos satélites juntos (GOES-Oeste y GOES-Este), de 3 a 5 s por imagen y sin caché.

**Qué.** `src/clima/satelite.ts`: cada 5 minutos (minuto 1, 6, 11…) se pregunta a GIBS qué horas ya publicó (cada 10 min, con
huecos) y se piden las que falten de las últimas 3 h, hasta 4 por vuelta, para dos regiones: `mexico` (125°–75° O, 0°–37° N,
1280 × 1021) y `america` (180°–0°, 75° S–75° N, 1280 × 1652). Se exige JPEG completo (FFD8…FFD9) y de más de 40 KB (una imagen sin
datos pesa ~8 KB). Si el del oeste aún no publica esa hora, se espera hasta 45 min; después sale solo con el del este. Se guarda en
R2 con su SHA-256 y 26 h de vida; el manifiesto sale de lo que hay en R2 (dos vueltas a la vez no pierden cuadros).
Endpoints: `GET /api/v1/clima/satelite` (manifiesto) y `GET /api/v1/clima/satelite/{region}/{AAAAMMDDHHMM}` (JPEG, caché permanente).

**Medido (prueba local contra GIBS, 10-nov 00:4x UTC).** 13 cuadros (21:40–23:50 UTC; faltan 23:30 y 00:00 del este en GIBS) en 4
vueltas de 10–12 s; México 233–335 KB, América 244–352 KB. En el navegador: 7 cuadros (uno cada 20 min) en menos de 1 s, el mapa
arranca a 1 s, cero mosaicos a GIBS; 120 cuadros por segundo. Costo: ~288 imágenes/día a GIBS, ~90 MB en R2.

## 2026-11-10 — Clima: auditoría 002 y avisos oficiales del SMN

**Auditoría 002** (documento en `datos-mexico-dpm/auditorias/2026-11-10-datos-mexico-clima.md`; scripts `scripts/clima/auditar.py`
y `scripts/clima/auditar_pulso.py`, solo lectura). Medición al peso 698/698 (bytes iguales a otro caché de la OMM, valores
iguales a ecCodes, marcas iguales); 0 faltantes que estuvieran en la OMM; pulso contra sistema 91/91 minutos; custodia: de la
publicación en la OMM a guardada y verificada, mediana 17 s, máximo 76 s; entrega 35/35 y peor 1.46 s en pulso y componente;
puntualidad 124/124; comprobación de la medición 59/59. **Hallazgo:** la cara pública de la entrega contaba el minuto en curso y
4 de 59 rondas no coincidieron. **Corrección:** cuenta solo minutos cerrados hace más de dos (`src/clima/envivo.ts`).

**Avisos del SMN** (`src/clima/avisos.ts`, `schema_4.sql`). El SMN publica sus avisos en CAP 1.2 con licencia CC BY 4.0 en
`smn.conagua.gob.mx/tools/PHP/feedsmn/cap.php` (índice Atom, ~418 entradas desde el 22 de septiembre; el registro de la OMM
apunta a un servidor que ya no existe). Cada 5 minutos (minuto 3, 8, 13…) se lee el índice siempre fresco (el SMN lo sirve con
caché de un año) y se custodian los mensajes nuevos de las últimas 48 h: el original con su SHA-256 y lo leído (gravedad,
vigencia, semáforo y categoría de ciclón, entidades y polígonos del SMN, que vienen en «lat,lon»). Vigente = no vencido y no
actualizado por un mensaje posterior (`<references>`). `GET /api/v1/clima/avisos` (GeoJSON) y `/api/v1/clima/avisos/{sha256}`
(original). Probado contra el SMN: el original guardado es idéntico byte a byte al del SMN. **Limitación declarada:** el canal no
trae avisos de frente frío desde el 19 de octubre de 2026 (sí están en el sitio web del SMN, en HTML/PDF); el endpoint da la
fecha del último de cada tipo y el sitio lo dice. Costo: ~288 lecturas del índice al día (~14 KB comprimido cada una) y unos
pocos mensajes al día.

**Para publicar (con go):** `wrangler d1 execute datosmexico-api-plataforma --remote --file src/clima/schema_4.sql` → deploy.

## 2026-11-10 — Clima: el satélite, de la NOAA (y GIBS de respaldo)

**Por qué.** GIBS publica GeoColor de 45 a 75 minutos después de la toma; el CEO pidió acercar el mapa a «ahora». La NOAA (NESDIS)
sirve `MERGEDGC_Last_24hr`: GOES-Oeste y GOES-Este ya combinados, un cuadro cada 10 minutos durante 24 h, cada uno con su número
en el catálogo y su hora de toma (`start_time`; el nombre del archivo lleva el FIN de la ventana: «…_1930» es la toma de 19:20).

**Qué.** `src/clima/satelite.ts`: cada vuelta pide el catálogo (30 cuadros más recientes) y, para cada hora que falte, exporta la
imagen exacta (`exportImage` con `lockRasterIds`) en Web Mercator para México y América; si la NOAA no tiene esa hora o no
responde, cae a GIBS como antes (solo después de 40 min). Cada cuadro guarda su fuente (`noaa` o `gibs`) y el manifiesto la dice.
La NOAA agrega ~185 bytes después del cierre del JPEG: se aceptan hasta 1 KB de sobrante y se guarda tal cual.

**Medido (10-nov 19:5x UTC).** Alineación contra GIBS en la misma toma: correlación 0.946 (vecinas a ±10 min: 0.916/0.918),
desplazamiento ≤ 1 px. En el banco de pruebas: 15 cuadros (12 NOAA, 3 GIBS en huecos de la NOAA), 306–318 KB México y
455–478 KB América, ~2 s por imagen. Atraso del más nuevo: 25–35 min tras la toma (GIBS: 45–75).

## 2026-11-11 — Clima: incidente del tablero en el satélite (NOAA)

**Qué pasó.** Desde el despliegue de #17 (10-nov 21:05 UTC), la toma de 23:50 UTC llegó al mapa como un tablero de cuadros
blancos y negros, en México y en América. La NOAA lista en su catálogo una toma que aún no tiene lista y su `exportImage` responde
200 con un JPEG válido (178 y 415 KB) que es un tablero de relleno: pasó el control (JPEG completo, más de 40 KB). Visto en una
prueba local del satélite rápido; confirmado en producción revisando los 30 cuadros vigentes: solo 23:50, en las dos regiones.

**Corrección.** `esTablero()` decodifica el JPEG (jpeg-js) y mira una muestra de 1 de cada 49 píxeles: tablero si más de 30 %
son blanco puro (>240) y más de 30 % negro puro (<15). Probado contra los 30 cuadros de producción (día, atardecer y noche, NOAA
y NASA): marca solo los dos de 23:50; ~35 ms por imagen. Se aplica a la NOAA y a GIBS; un tablero cuenta como falla y se
reintenta en la siguiente vuelta (y GIBS de respaldo después de 40 min).

**Caché.** Los cuadros se sirven con caché permanente (Cloudflare y navegador) por dirección; reemplazar el tablero en la misma
dirección habría dejado el tablero en caché hasta 7 días. Ahora la dirección lleva el inicio de la huella (`?h=`, también en la
clave de la caché del borde): si una hora se vuelve a guardar con otra imagen, cambia la dirección.

**Al publicar (con go del CEO, «publica la corrección»):** deploy; borrar `clima/satelite/{mexico,america}/202611102350.jpg` de R2;
la siguiente vuelta que guarde un cuadro rehace el manifiesto (con `?h=`), y la siguiente vuelve a pedir 23:50 (NOAA, o GIBS de
respaldo si la NOAA sigue sin tenerla).
## 2026-11-10 — Protocolo DPM 0.5.0: la entrega no depende de que alguien esté mirando

**Por qué (CEO).** Con poco público, `clima-entrega` pasó 16 horas «sin ventana» aunque entregaba en menos de un segundo: el
nombre del protocolo sugería que el sistema no estaba vivo. Pedido: resolverlo con inteligencia, sin gastar cómputo.

**Qué.** `src/dpm/evaluacion.ts`: en la vía de entrega, si la hora vigente no tiene entregas, se mide la hora más reciente que sí
las tuvo (60 minutos que terminan con su último minuto con entregas), hasta 24 h atrás (`ENTREGA_ATRAS_MS`); la cota de la fuente
usa esos mismos resúmenes. Sin entregas en 24 h, sin ventana. Se guarda `ventana_hasta` en `datos` y `clases`
(`schema_0_5.sql`); la ficha publica `ventana` {desde, hasta, vigente}. `PROTOCOLO_VERSION` = 0.5.0. Costo: una consulta más por
dato de entrega por minuto, solo cuando la hora vigente está vacía.

**Simulado contra producción (11-nov 00:04 UTC, solo lectura).** Hora vigente sin entregas → hora medida 02:03–03:03 UTC del 10,
6 entregas, peor 610 ms → DPS (hoy: «sin ventana» desde las 04:03 UTC del 10).

**Para publicar (con go):** `wrangler d1 execute datosmexico-api-dpm --remote --file src/dpm/schema_0_5.sql` → deploy.

## 2026-11-11 — Protocolo DPM 0.6.0: la entrega estable se ve estable

**Por qué (CEO).** Con la 0.5.0, un día sin visitas devolvía `clima-entrega` a «sin ventana»: «aunque nadie entre debe verse que
siempre ha sido estable». **Qué.** Sin límite de antigüedad para la hora más reciente con entregas (se quita
`ENTREGA_ATRAS_MS`); la clase cae con la primera entrega tardía y la sostiene que el sistema siga vivo (§7 bis: tres comprobaciones
seguidas fallidas sacan de clase, sin cambios). `PROTOCOLO_VERSION` = 0.6.0. El sitio muestra «estable desde …» (`clase_desde`) y
deja la hora medida como detalle. Costo: cero. El historial ya publicado no se toca.

## 2026-11-11 — Clima: el respaldo de GIBS también cubre los tableros de la NOAA

**Qué pasó.** Desde las 00:30 UTC la NOAA (MERGEDGC) entrega tableros para TODAS sus tomas, no solo las más nuevas. El rechazo de
#19 funcionaba, pero el respaldo de GIBS solo se usaba cuando la NOAA no listaba la hora: si la listaba y daba tablero, esa hora
se quedaba vacía. A las 03:44 UTC producción tenía 5 cuadros (00:10–02:00, todos GIBS) y el más nuevo con 104 min; además cada
vuelta pedía ~17 tomas a la NOAA (34 imágenes) para nada.

**Corrección.** Si la NOAA falla o da tablero en una vuelta, para esa hora se usa GIBS y el resto de la vuelta ya no se le pide a
la NOAA. Probado en banco contra las fuentes reales (03:44 UTC): una sola petición a la NOAA por vuelta y 15 cuadros de GIBS de
00:40 a 03:00 en cuatro vueltas.
## 2026-11-11 — Clima: satélite rápido a demanda (NOAA STAR, cada 5 minutos)

**Por qué.** El CEO pidió acercar el satélite a «ahora» sin gastar si nadie mira. NOAA NESDIS (MERGEDGC) va 25–55 min atrás y
GIBS 45–75; NOAA STAR publica GeoColor de GOES-Este para EE. UU. y México cada 5 minutos, ~5 minutos después de la toma, en un
BigTIFF de 11000 × 4660 (0.009°, WGS84, RGBA, deflate sin predictor, una fila por bloque; 25.8 MB) que se reescribe en cada toma;
su vecino `.sha256` (117 bytes) dice la toma (`AAAADDDHHMM`).

**Qué.** `src/clima/satelite-rapido.ts`: lee la cabecera (64 KB, rango), calcula las ~650 filas que necesita la ventana de México
(125°–75° O, 0°–37° N, Web Mercator 1280 × 1021) y las pide en pedidos de hasta 200 rangos sueltos (`multipart/byteranges`, con
`If-Range` por si el archivo cambia a media lectura); las filas vacías (fuera de la toma, posición 0) no se piden. Descomprime cada
fila (DecompressionStream), toma la columna de cada píxel de salida y codifica JPEG (jpeg-js, calidad 82). Fuera de la toma queda
negro: el mapa lo vuelve transparente y ahí se ve el cuadro normal más reciente. A DEMANDA: lo dispara `GET /api/v1/clima/satelite`
si el último rápido tiene 10 min o más, con candado en `clima_bloqueos` (`schema_5.sql`); la respuesta dice `actualizando` y el
mapa vuelve a preguntar a los 15 s. Sin visitas no se descarga nada. Se guardan en `clima/satelite/rapido/` (26 h) y el manifiesto
los lista (`rapidos`, con `?h=`).

**Medido.** Por cuadro: ~3.2 MB bajados, 1.7 s de reloj, ~0.4 s de CPU (Node), JPEG ~235 KB; ~7 min tras la toma. Ubicación
verificada con luces de ciudades: Monterrey, Guadalajara, Houston, Dallas, Miami, Puebla, Chihuahua a 1–3 px (4–13 km); manchas
metropolitanas grandes a ~6 px. Cobertura: México hasta ~14.6° N (norte de Chiapas).

**Para publicar (con go):** `wrangler d1 execute datosmexico-api-plataforma --remote --file src/clima/schema_5.sql` → deploy → sitio.

## 2026-11-11 — Clima: el satélite rápido en producción pide tramos continuos

**Qué pasó.** Publicado #22 (04:34 UTC, versión `e7a8839b`), ningún cuadro rápido se armó: «el archivo cambió a media lectura o no
dio rangos (200)». Desde la red de Cloudflare, la NOAA responde los pedidos de muchos rangos sueltos con el archivo completo (200)
—en local, desde fuera de Cloudflare, sí respondía 206 multiparte—. Sin efecto visible: el mapa siguió con sus cuadros normales; el
sitio (#185) no se publicó.

**Corrección.** Se intentan los rangos sueltos; si la respuesta no es 206, se corta la descarga y se piden 4 tramos continuos en
paralelo, un solo rango cada uno. Se quitó `If-Range`; cada respuesta se valida contra el tamaño total del archivo de esa toma (el
`/TOTAL` del `Content-Range` de la cabecera): si cambia, otra toma, y se aborta. Probado contra la NOAA (toma 04:31): los dos
caminos dan el mismo JPEG (misma huella); tramos: 10.3 MB y 1.0 s; sueltos: 2.8 MB y 1.8 s.

## 2026-11-11 — Clima: la ficha de cada capital (lo normal, pronóstico oficial, modelo a 10 días, Sol, aire, constancia)

**Por qué (CEO, «dale todos con rigor»).** Pendientes de la sesión anterior: ficha estilo app (24 h, 10 días, UV, viento,
amanecer, calidad del aire), comparar el día con lo normal, mostrar qué observatorios del SMN fallan, publicar el acierto del
pronóstico con 30 días y dejar legible el registro de entregas para la auditoría 003.

**Lo normal** (`scripts/clima/generar_normales.py` → `data/clima/normales.sql`, tablas de `schema_6.sql`; `src/clima/normales.ts`).
Normal climatológica oficial del observatorio (Base de Datos Climatológica Nacional del SMN, emisión 06-nov-2026) y, de su
registro diario, la distribución de la máxima y la mínima de cada día del año (ventana de 15 días, percentiles 0–100).
Medido: 13 de los 32 observatorios no tienen normal 1991-2020 en el catálogo (6 tienen 1981-2010, 7 ninguna; verificado
también por dirección directa); el registro diario tiene huecos largos 2011-2016 en varios. Regla por estación: 1991-2020 si
tiene 24 de 30 años con dato (OMM), si no 1981-2010, si no «referencia» con ≥10 años (no es normal y se dice), si no
«insuficiente» (Chilpancingo, 9 años). Resultado: 21 normal, 10 referencia, 1 insuficiente. Cotejo: la media mensual
recalculada del diario contra la normal oficial, mismo periodo: diferencias de 0.04 a 0.48 °C (Mexicali 0.85, menos años);
días con lluvia con umbral 0.1 mm: mediana |dif| 0.03 días/mes (confirma el umbral).

**Hoy frente a lo normal.** La máxima y la mínima del día vienen de los termómetros del observatorio en la sinóptica (BUFR
012111/012112 con su periodo 004024). Verificado en los mensajes de las 32 capitales (10–11 nov): a las 00 UTC, máxima de
(−12, 0); a las 12 UTC, mínima de (−12, 0); misma convención en todas. Mientras no llega la máxima: mayor lectura horaria
desde las 6:00, marcada «hasta ahora». `extraerExtremos` en `sinoptica-extraer.ts` (función pura, sobre lo ya custodiado).

**Pronóstico oficial del SMN** (`src/clima/pronostico-smn.ts`, `municipios-smn.ts` generado por
`scripts/clima/generar_municipios_smn.py`). Servicio web del SMN: diario a 4 días (method=1, 338 KB gz) y horario a 116 h
(method=3, 7.5 MB gz → 104 MB: se recorre en flujo sin cargarlo). Medido: una emisión al día (cabecera gzip 12:30 UTC, corrida
de 00 UTC); `hloc` es hora del centro para TODOS los municipios (Mexicali y Chetumal empiezan en el mismo 20261109T18) y `dh`
está desfasado (Chihuahua y Mexicali dicen 7): hora UTC = hloc + 6. Las 32 capitales empatan con su municipio a ≤3.3 km. Cada
hora al minuto 19: HEAD y descarga solo si cambió el tamaño (o pasan 26 h). Se guardan TODAS las emisiones
(`clima_smn_hora`, ~3,712 filas al día) para medir su acierto por anticipación (`/api/v1/clima/error-smn`).

**Modelo a 10 días** (`src/clima/modelo-ficha.ts`). Open-Meteo, 14 variables (1.4 llamadas ponderadas). El refresco de cada
5 minutos ya gasta ~9,216 de las 10,000 diarias del plan gratuito: esto solo se pide al abrir una ficha, se sirve guardado una
hora (vieja → se sirve y se renueva detrás) con tope de 400 llamadas ponderadas al día y candado por capital.

**Sol** (`src/clima/sol.ts`). Calculado (NOAA/Meeus). `scripts/clima/cotejar_sol.ts`: diferencia máxima con Open-Meteo 0.24 min.

**Calidad del aire** (`src/clima/aire.ts`, `aire-estaciones.ts` de `scripts/clima/generar_aire_estaciones.py`). SINAICA (INECC),
sin API documentada: `lib/libd/cnxn.php` (POST getUltimosEnvios) y `estacion.php?estId=N` (48 h en `conts`), sin sesión;
datos preliminares sin validar, sin licencia publicada para el tiempo real (el validado está en CC BY 4.0 en datos.gob.mx).
Cada hora al minuto 42: por capital, la candidata más cercana con envío en 6 h y algún contaminante con dato (≤5 km primero,
hasta 15 km, dicho con su distancia), más una de ≤5 km si la primera no mide partículas; hasta 3 páginas por capital. Índice
AIRE Y SALUD de la NOM-172-SEMARNAT-2023 calculado aquí (PM: promedio ponderado de 12 h con horas redondeadas a entero y factor
0.694/0.714; O3, NO2, SO2 de 1 h; CO de 8 h con 6 de 8; cortes de 2026 como «≤»; la peor categoría manda). Sensor pegado (6 h
con el mismo valor) se marca y no entra al índice (San Luis Potosí PM2.5 y SO2, Morelia NO2 y SO2 el 11-nov). Banco contra la
fuente real (11-nov, 00:20 CST): 20 capitales con medición; la categoría calculada coincide con la que publica SINAICA en 9 de
9 comparables (se guarda la publicada en `clima_aire_sinaica` y se coteja en cada lectura). 11 capitales sin medición: se dice;
el modelo CAMS de Open-Meteo se apartó de lo medido entre 0.2 y 2.2 veces y no la sustituye.

**Constancia** (`src/clima/constancia.ts`, `/api/v1/clima/constancia?dias=7`). Sobre `clima_lotes` y `clima_medicion`: horas
vigiladas, llegaron, marcadas, faltaron, rachas, faltas por bloque de 6 h locales, retraso mediano de publicación y una franja
de una letra por hora. Con los datos del 8–11 nov: Morelia 61 %, Colima y Guadalajara 70 %, Hermosillo 77 %; Colima falta sobre
todo de 12 a 18 h y Guadalajara y Morelia de madrugada.

**Acierto del pronóstico.** `/api/v1/clima/error-modelo` trae `cobertura` (primera hora 2026-11-09T20Z; completo el 9-dic a las
20 UTC): antes de 30 días las cifras se marcan «preliminar». `/api/v1/clima/error-smn` mide el pronóstico oficial por
anticipación (0–24, 24–48, 48–72, 72–120 h) con la misma regla; se acumula desde la primera emisión guardada.

**Registro de entregas legible** (auditoría 002, recomendación 1): `/api/v1/clima/entrega/minutos?horas=` (≤35 días) desde el
objeto durable (minuto, entregas, ocultas, peor latencia, reportado; sin datos de visitantes). Retención de `entregas` subida de
8 a 35 días (los minutos solo con ocultas también se podan a los 35).

**Endpoints nuevos:** `/ciudad/{clave}` (todo en un pedido), `/normales/{clave}`, `/normal-hoy`, `/constancia`,
`/pronostico-smn/{clave}`, `/error-smn`, `/entrega/minutos`.

**Para publicar (con go):** `wrangler d1 execute datosmexico-api-plataforma --remote --file src/clima/schema_6.sql` →
`… --remote --file data/clima/normales.sql` (generar antes con `python3 scripts/clima/generar_normales.py <caché>`; ~13.8 mil
filas, una vez) → deploy → verificar: `/normales/09`, `/constancia`, `/ciudad/09`; al minuto 19 la primera emisión del SMN; al
42 la primera vuelta de SINAICA (comprobar que la red de Cloudflare llega a sinaica.inecc.gob.mx).

## 2026-11-11 — Clima: el servidor del SMN falla a ratos desde Cloudflare; cada falla queda registrada

**Qué pasó.** Tras el despliegue de la ficha, el pronóstico por municipios del SMN respondió HTTP 530 a las 07:19 y a las 08:19
UTC (las dos series); a las 10:19 entró la emisión del 10-nov y a las 12:19 la del 11-nov, completas (32 capitales, 128 días y
3,712 horas por emisión), así que no se perdió ninguna. Desde fuera de Cloudflare el mismo servicio respondía 200 con cualquier
identificación. No es exclusivo de esa ruta: el índice de avisos (mismo servidor, cada 5 minutos) tiene huecos en el mismo lapso
(05:28, 05:48, 06:38, 07:23, 08:18, 08:38, 09:03, 10:23) y después (11:08, 11:23, 14:48, 16:13, 16:53): ~12 % de las vueltas
entre el 10 y el 11 de noviembre. Lo que no se sabía era quién fallaba: el código no guardaba el cuerpo ni las cabeceras.

**Corrección.** `src/clima/smn-red.ts` (`pedirSmn`): cada pedido al SMN anota su intento; ante falla de red o 5xx guarda código,
cabeceras y los primeros 400 bytes del cuerpo (un `cf-ray` con «error code: 1xxx» es del borde de Cloudflare; una página de
Apache es del SMN). El pronóstico reintenta una vez a los 15 s (la cabecera HEAD no se reintenta: si falla, se pasa a la descarga)
y deja una fila por vuelta en `clima_consultas` (fuente `pronostico_smn`: resultado de cada serie y, si algo falló, los intentos
de esa serie). El índice de avisos no se reintenta (la vuelta siguiente llega en 5 minutos), pero cada falla queda en
`clima_consultas` (fuente `avisos_falla`); la fila normal `avisos` sigue siendo solo de vueltas buenas. Se descartó pedir por otro
nombre (`wwwsmn.conagua.gob.mx`) o por `http`: los huecos de avisos muestran que falla el servidor entero a ratos, no una ruta.

**Medido.** Seis casos con red simulada (530→200, 530×2, falla de red→200, 404 sin reintento, HEAD 530→descarga, avisos 530 y
200) y una vuelta real contra el SMN desde fuera de Cloudflare (dos series nuevas, 128 + 3,712 filas, 2 pedidos). Las tallas del
archivo de las 12:30 son idénticas a las de las 11:30 (340,883 y 7,571,194 bytes): el SMN vuelve a comprimir el mismo contenido
con otra hora en la cabecera gzip, y la revisión por tamaño lo trata, con razón, como «sin cambio».

**Para revisar:** `SELECT instante, detalle FROM clima_consultas WHERE fuente IN ('pronostico_smn', 'avisos_falla') ORDER BY
instante DESC` — si las fallas traen `cf-ray` y «error code», se escala con Cloudflare; si traen página del SMN, con el SMN.

## 2026-12-03 — Licencia: el archivo que faltaba

**Qué pasó.** El repositorio es público y su documento OpenAPI declara licencia MIT desde el primer commit, el 19 de septiembre de 2026
(F1; `src/index.ts`, `info.license`), pero no tenía archivo `LICENSE`: quien clonaba el código no encontraba los términos. Se notó al armar el pulso
local del Protocolo DPM (`datos-mexico-dpm/pulso-local/`), que descarga este repositorio por commit para correr el pulso tal cual.

**Corrección.** `LICENSE` con el texto MIT, mismo titular y año que el cliente de Python (`datos-mexico-py`). El README lo
enlaza. No cambia nada del worker: no hay despliegue.

**Evidencia.** `diff` del texto contra `datos-mexico-py/LICENSE` desde «Permission is hereby granted»: idéntico.

## 2026-12-03 — Fuentes en vivo: el molde y la primera fuente, aeronaves

**Qué se hizo.** Clima y sismos repiten cada uno las mismas piezas: la ficha del dato, el registro de lecturas, el reporte al
pulso, la declaración en el catálogo y la comprobación. `src/fuentes/molde.ts` las reúne para las fuentes que lleguen; las dos
de producción no se tocaron. Una fuente aporta su ficha (productor, escalón de la jerarquía de fuentes, condiciones de uso, los
tres relojes y el cupo diario) y su lector. El molde pone la cadencia (refresca en los múltiplos de la cadencia, varias veces
por minuto si hace falta), el registro de cada intento (`fuentes_lecturas`), el resumen por minuto, la declaración y la cara
pública (`/api/v1/fuentes`, `/api/v1/fuentes/{dato}/comprobacion`). Receta y reglas: `docs/FUENTES-EN-VIVO.md`.

La primera fuente es `src/aeronaves/`: aeronaves en vuelo a 250 millas náuticas del Zócalo, de adsb.lol (red de receptores
ADS-B de voluntarios, ODbL 1.0), una lectura cada 90 segundos. Escalón 3: no se encontró una publicación oficial mexicana de
posiciones en tiempo real (datos.gob.mx, consultado el 4 de diciembre UTC con «aeronaves», «ADS-B», «tráfico aéreo», «posición
de aeronaves», «SENEAM» y «vuelos tiempo real»: lo más cercano es el monitor mensual del IMT y el movimiento operacional del
AICM). OpenSky se descartó: sus condiciones no permiten usarla en un servicio en vivo sin licencia escrita. No se guardan la
matrícula ni las aeronaves que la fuente marca como militares o con petición de privacidad; se cuentan. Rutas:
`/api/v1/aeronaves/ahora` y `/api/v1/aeronaves/serie`.

**Pruebas.** El repositorio no tenía. `npm test` corre 40, con Node y sin dependencias nuevas: `pruebas/pulso.mjs` carga el
Worker completo con SQLite en memoria y el reloj de la prueba, y las fuentes reportan al pulso de producción, no a una
imitación. Con el reloj corriendo: una fuente de 20 segundos queda «sin ventana» la primera hora y recibe DPM al evaluarse
`T` = 13:01 (declarada a las 12:00), con `W` = 20,250 ms; una de 90 segundos queda fuera de clase con `W` = 90,250 ms; una de
un refresco por minuto no sostiene DPM (`W` = 60,500 ms cuando una lectura tarda medio segundo más que la anterior); si la
fuente se cae tres minutos, la clase se cae y regresa una hora después, y todas las comprobaciones de cara pública coinciden.

**Medido en la fuente real.** Seis lecturas de adsb.lol el 4 de diciembre a las 01:20 UTC: la respuesta llegó con 328 a 688 ms
de antigüedad; 50 aeronaves; la posición mediana tenía 0.3 s y la más vieja, 54 s. Una lectura real por el lector
(`pruebas/en-vivo-aeronaves.mjs`, 01:24:55 UTC): 46 aeronaves guardadas, 2 omitidas, 0 ilegibles, 640 ms. El Worker arrancó en
workerd local con las tablas nuevas y respondió las cuatro rutas; `tsc` y `wrangler deploy --dry-run`, sin errores.

**Hallazgo en lo que ya corre.** La comprobación de sismos (`/api/v1/sismos/comprobacion`) cuenta todas las lecturas de la
última hora, también las fallidas, que no se reportan como refrescos. La tolerancia del pulso lo absorbe; no se tocó.

**Pendiente inmediato.** Nada está en producción. Faltan, con autorización: aplicar `src/fuentes/schema.sql` y
`src/aeronaves/schema.sql` a `datosmexico-api-plataforma`, la llave de adsb.lol (`ADSB_LOL_LLAVE`; sin ella la fuente no se
consulta) y el despliegue. Con la llave gratuita (1,000 pedidos al día) el dato queda fuera de clase por su cadencia; para
aspirar a DPM hacen falta al menos dos refrescos por minuto, que la fuente solo concede con patrocinio.

## 2026-12-06 — Fuentes en vivo: focos de calor de NASA FIRMS, y un error del molde que solo se ve en Workers

**Qué se hizo.** Segunda fuente del molde y la primera por evento: `src/focos/`, los focos de calor que NASA FIRMS publica de
VIIRS (satélites NOAA-20 y NOAA-21, píxel de 375 m) y de MODIS (Aqua, 1 km). Escalón 2: lo publica quien lo produce. No pide
llave: FIRMS deja un CSV por instrumento y región con las detecciones de las últimas 24 horas, y México viene en «Central
America». Cada 5 minutos se pregunta por la versión de los tres archivos (cabeceras) y solo se baja el que cambió; el servidor
no atiende pedidos condicionales, y preguntar es un refresco (`PROTOCOLO.md` §2). Se guardan los focos que caen en alguna de
las 32 entidades; los de otros países y el mar se cuentan. Cada foco nuevo queda con el instante en que el observatorio lo
vio, y la diferencia con el paso del satélite es la latencia que se reporta al pulso; la primera lectura de cada archivo
entra sin latencia, porque no hay con qué compararla. Rutas: `/api/v1/focos/ahora` y `/api/v1/focos/serie`.

El cruce con las entidades (`src/focos/territorio.ts`) usa los contornos del Marco Geoestadístico 2025 que la API ya
custodia, simplificados a 100 m sobre su proyección original y pasados a longitud y latitud por `scripts/focos_entidades.py`
(398 polígonos, 65,464 vértices, 459 KB; se cargan solo cuando un archivo cambió). La regla: dentro de un contorno, esa
entidad; a 100 m o menos de alguno sin caer dentro, la más cercana y marcado `borde`; si no, fuera.

**Leído en la fuente el 6 de diciembre.** FAQ de FIRMS: los satélites pasan en general dos veces al día; las detecciones
quedan disponibles a más tardar 3 horas después del paso, «en la medida de lo posible»; los mapas se actualizan cada 5
minutos y los archivos CSV cada 60; la NASA promueve el intercambio pleno y abierto y pide citar «NASA FIRMS». Página de
descargas: ya no lista a Suomi NPP (su archivo sigue en el servidor, vacío desde el 12 de noviembre) y dice que los datos en
tiempo real (RT, URT) no vienen en estos archivos. Aviso de Earthdata: Terra dejó de observar el 1 de diciembre. Con eso se
declara fuente por evento con 4 horas de latencia (3 de la fuente más 1 del archivo), y queda fuera de clase por su fuente.
Se descartó EONET, el catálogo de eventos naturales de la NASA: su consulta para la caja de México devolvió 474 eventos
abiertos, 471 incendios (459 de IRWIN, de Estados Unidos) y 3 volcanes; el más reciente, del 2 de diciembre.

**Pruebas.** `npm test` pasa de 40 a 61. Del cruce: las 32 capitales caen en su estado, y de 5,500 puntos de control con la
entidad que les dan los contornos íntegros del INEGI, los 4,501 que están a más de 215 m de un borde coinciden todos; de los
999 restantes difieren 201, todos junto a un borde. Del lector: columnas de VIIRS y de MODIS, filas ilegibles, archivo vacío,
archivo que no es el esperado, falla a medias (no se guarda nada). Con el pulso de producción en memoria, 130 minutos: 26
lecturas, 78 preguntas por cabeceras y 5 bajadas; el dato queda fuera de clase con `W` = 300,450 ms; un paso que llega 4 h 11
min después supera las 4 horas declaradas y el pulso sube la latencia a 15,060,000 ms; la comprobación de las 14:00 coincide
(12 vistos, 12 reportados).

**Medido en la fuente real.** `pruebas/en-vivo-focos.mjs`, 19:49:21 UTC: 3,875 filas en los tres archivos; 910 en México
(NOAA-20 458, NOAA-21 420, Aqua 32) en 29 entidades; 2,965 fuera; 0 ilegibles; 2 asignados por cercanía a un borde. Tabasco
230, Veracruz 84, Oaxaca 59. La primera lectura tardó 1,996 ms; la segunda, sin cambios, 748 ms y ninguna bajada. Los archivos
se republicaron a las 19:40:49, 19:42:51 y 19:44:42 UTC, una hora después de las 18:41:25, 18:43:27 y 18:45:19; los de NOAA-20
y Aqua, con el mismo contenido y la misma etiqueta. Un paso de NOAA-21 de las 17:24 UTC, sin focos en México, no estaba en la
versión de las 18:43 y sí en la de las 19:42: llegó entre 1 h 19 min y 2 h 18 min después. Dentro de workerd local
(`wrangler dev`, base local con las tablas nuevas), el disparo de las 20:00:02 UTC leyó los tres archivos en 1,090 ms, guardó
los mismos 910 focos y las dos rutas, el catálogo y la comprobación respondieron con ellos. `tsc` y
`wrangler deploy --dry-run`, sin errores.

**Hallazgo: un error del molde que ya estaba en `main`.** El primer disparo dentro de workerd (19:55:02 UTC) falló: «Illegal
invocation: function called with incorrect `this` reference». El molde entregaba al lector el `fetch` global como propiedad
de un objeto y el lector lo llamaba como `ctx.fetch(…)`: Workers lo rechaza y Node no. Venía así desde #28 y habría hecho
fallar la primera lectura de aeronaves en producción; no se notó porque, sin llave, esa fuente nunca llegó a leer.
Corregido en `cicloDelMinuto` (el `fetch` global va envuelto en una función), con una prueba que imita la regla de Workers:
sin la corrección falla y con ella pasa. Una fuente no se da por probada hasta que lee de verdad dentro de workerd.

**Sin probar.** Una lectura desde la red de Cloudflare. La latencia real de un paso sobre México: la medición del 6 de
diciembre todavía no había visto llegar ninguno al cierre de esta entrada.

**Pendiente inmediato.** Nada está en producción. Faltan, con autorización: aplicar `src/focos/schema.sql` (y los dos esquemas
de #28) a `datosmexico-api-plataforma` y desplegar; focos de calor no pide llave y empieza a leer en cuanto se despliega.
Evaluar el sistema de alerta de incendios de la CONABIO (incendios.conabio.gob.mx) como fuente oficial mexicana. Medir si los
datos en tiempo real de FIRMS, que piden llave, alcanzan a México.

## 2026-12-06 — Focos de calor en producción, y la CONABIO evaluada

**Qué se hizo.** Con autorización del CEO se crearon en `datosmexico-api-plataforma` las tablas de los tres esquemas
(`fuentes_lecturas`; `aeronaves_posiciones` y `aeronaves_lecturas`; `focos_calor` y `focos_archivos`) y se desplegó el Worker
desde `main` (`dd24fba`, versión `c06f7775-b7ae-4a38-b035-efd878fb8683`, 20:16:55 UTC). Antes del despliegue ninguna de esas
tablas existía y el último despliegue era el del 11 de noviembre. Con este entran a producción #27, #28 y #29.

**Evidencia.** Las rutas que ya existían (`/dpm/v1/estado`, `/api/v1/clima/actual`, `/api/v1/sismos/recientes`,
`/api/v1/consar/afores`, `/openapi.json`) respondieron 200 antes y después. La primera lectura de focos desde la red de
Cloudflare fue a las 20:20:14.883 UTC y terminó 366 ms después: los tres archivos, 3,875 filas, 910 focos en las 32
entidades (NOAA-20 458, NOAA-21 420, Aqua 32), 0 ilegibles; los mismos números que la lectura hecha desde fuera una hora
antes. El pulso declaró `datos-mexico/focos-calor` a las 20:20:15 («sin ventana», fuente por evento con 4 horas) y su primera
comprobación de cara pública coincidió (1 visto, 1 reportado). A las 20:29, dos lecturas correctas y ninguna fallida.
Aeronaves quedó inactiva, como se esperaba: falta su llave.

**La CONABIO.** Se evaluó su Sistema de Alerta Temprana de Incendios Forestales como fuente oficial mexicana
(`docs/FUENTES-EN-VIVO.md`). Publica puntos de calor de recepción propia (AVHRR, MODIS, VIIRS) y de GOES-ABI (estos, del
Instituto de Geografía de la UNAM), bajo Creative Commons Reconocimiento – No comercial 2.5; la consulta por fechas pasa por
un captcha y hay un archivo público de las últimas 24 horas que se regenera cada hora. A las 20:28 UTC ese archivo tenía
fecha de las 20:02 y cero puntos, mientras FIRMS tenía 910. Una sola medición: no explica por qué. Ese día no era alcanzable
como fuente.

**Sin probar.** La latencia real de un paso sobre México: todavía no llegaba ninguno al cierre de esta entrada.

**Pendiente inmediato.** Volver a medir el archivo de la CONABIO en otros días y horas. Decidir si el observatorio sirve
datos con licencia no comercial. La sección de la portada del sitio con estos focos está en Datos-Mexico/datos-mexico-site#191,
sin fusionar. Aeronaves: la llave de adsb.lol.

## 2026-12-06 — Focos de calor: el municipio de cada foco, la latencia medida y la copia de Cloudflare

**Qué se hizo.** Cada foco lleva ahora su municipio. `scripts/focos_territorio.py` (antes `focos_entidades.py`) saca de la
capa municipal del Marco Geoestadístico 2025 los contornos de los 2,478 municipios, simplificados a 100 m igual que los de
entidad, y los escribe en un formato compacto: los vértices como diferencias, en enteros de longitud variable y en base64.
Los de entidad bajan así de 459 a 217 KB y los municipales pesan 1.3 MB en 32 archivos, uno por entidad, que el Worker carga
solo cuando cae un foco en esa entidad. El municipio se busca entre los de la entidad ya asignada, con la misma regla de
borde, para que entidad y municipio nunca se contradigan. `focos_calor` gana `municipio` (clave geoestadística de cinco
dígitos) y `municipio_borde`; una base que ya tenía la tabla se pone al día con `src/focos/migracion-municipios.sql`, y los
focos ya guardados reciben su municipio solos, hasta mil por lectura. `/api/v1/focos/ahora` trae el municipio de cada foco y
los 20 municipios con más focos (`por_municipio`), y las dos rutas aceptan `municipio=`.

**Pruebas.** `npm test` pasa de 61 a 69. De 7,000 puntos de control con la entidad y el municipio que les dan los contornos
íntegros del INEGI: los 5,798 que están a más de 215 m de un borde de entidad coinciden en entidad, y los 2,033 que además
están a más de 215 m de un borde municipal coinciden en municipio; de los 1,862 que quedan junto a un borde municipal
difieren 97. El centro de cinco ciudades cae en su municipio (Cuauhtémoc, Guadalajara, Monterrey, Mérida, Centro). La
migración deja una base anterior con las mismas columnas e índices que una nueva.

**Medido en producción: la primera latencia.** El paso de NOAA-21 de las 19:04 a 19:10 UTC fue el primero sobre México que
el observatorio vio llegar. La fuente lo publicó en la versión de su archivo de las 20:42:52 y la lectura de las 20:45:15
lo recogió: 129 focos, con una latencia de 95 a 101 minutos. Dentro de las 3 horas que la fuente declara.

**Hallazgo en producción: la copia de Cloudflare.** A las 21:00:14 UTC el lector recibió una versión anterior del archivo de
NOAA-21 (fecha 19:42:51) quince minutos después de haber leído la nueva. Ocho preguntas seguidas desde fuera de Cloudflare
dieron todas la nueva. La causa está en la documentación de Cloudflare: el `fetch` de un Worker pasa por la caché de su
zona, `.csv` es de las extensiones que guarda por omisión y, sin cabeceras del servidor, una respuesta 200 dura ahí 120
minutos. No se perdió ni se duplicó nada, porque un foco ya guardado no se vuelve a guardar; pero un paso nuevo podía tardar
de más en verse. Corregido: todo pedido a la fuente va con `cache: "no-store"` y el lector no retrocede a una versión con
fecha anterior a la que ya tiene. La prueba reproduce lo ocurrido.

**Dentro de workerd local.** Sobre la base local, que tenía 910 focos sin municipio como la de producción: migración
aplicada, disparo de las 21:00:02 UTC, los 910 recibieron su municipio y entraron 129 nuevos; 251 municipios distintos;
Huimanguillo 81, Centro 42 (los dos de Tabasco), Reforma (Chiapas) 41. El disparo de las 21:05:02, ya con `no-store`,
leyó sin fallas. `tsc` y `wrangler deploy --dry-run`, sin errores; el paquete pasa de 3,145 a 4,101 KiB (1,641 KiB
comprimido).

**Sin probar.** En producción no está nada de esto: ni la migración ni el despliegue. No se midió cuánto cambia el tiempo
de arranque del Worker con el megabyte de contornos.

**Pendiente inmediato.** Con autorización: aplicar `src/focos/migracion-municipios.sql` a `datosmexico-api-plataforma` y
después desplegar, en ese orden; y comprobar en las lecturas siguientes que ya no vuelve una versión vieja.

## 2026-12-06 — Municipios y la corrección de la copia de Cloudflare, en producción

**Qué se hizo.** Con autorización del CEO se fusionó #31, se aplicó `src/focos/migracion-municipios.sql` a
`datosmexico-api-plataforma` y se desplegó el Worker desde `main` (`1516b55`, versión
`3aa80009-6ae5-4404-a660-ee0e9cf61c89`, 21:46:08 UTC), en ese orden.

**Evidencia.** Antes de la migración la tabla tenía 15 columnas, 2 índices y 1,039 focos; después, 17 columnas, 4 índices
y los mismos 1,039 focos, todos sin municipio. El tiempo de arranque del Worker fue de 76 ms con el megabyte de contornos
(antes, 93 ms): no lo empeoró. Las rutas que ya existían respondieron 200 antes y después. La lectura de las 21:50:17 dio
municipio a 1,000 focos y la de las 21:55:15 a los 39 restantes: 1,039 con municipio, 251 municipios distintos, 3 asignados
por cercanía. Los primeros: Huimanguillo 81, Centro 42 y Paraíso 36 (Tabasco), Reforma 41 (Chiapas), José María Morelos 37
(Quintana Roo), Salamanca 27 (Guanajuato).

**La copia de Cloudflare, vista otra vez y corregida.** La última lectura con el código anterior (21:45:15) volvió a recibir
la versión vieja del archivo de NOAA-21: contó 910 focos donde ya había 1,039. Con el código nuevo, la de las 21:50:17
leyó las versiones vigentes de los dos archivos de VIIRS (fechadas 21:40:50 y 21:44:11) y la de las 21:55:15 no vio cambios.

**Sin probar.** Que la corrección aguante varios días: son dos lecturas.

**Pendiente inmediato.** Vigilar un día completo que no vuelva una versión vieja. La portada del sitio y la página `/focos`
están en Datos-Mexico/datos-mexico-site#191, sin fusionar.

## 2026-12-06 — Fuentes en vivo: ECOBICI, la primera fuente externa que entra en clase DPM

**Qué se hizo.** Tercera fuente del molde: `src/ecobici/`. Lee cada 20 segundos el estado de las cicloestaciones de ECOBICI
(Ciudad de México) de la fuente en tiempo real que el sistema publica en su página de datos abiertos, con el estándar GBFS y
sin llave. Guarda solo lo que cambia: el estado vigente de cada estación, una fila por cada cambio y el resumen de cada
lectura. Cada estación queda con su alcaldía, con los mismos contornos del INEGI que usan los focos. Rutas nuevas:
`/api/v1/ecobici/ahora`, `/api/v1/ecobici/serie` y `/api/v1/ecobici/estaciones/{estacion}`. No está desplegada.

**Por qué esta fuente.** Hasta hoy ninguna fuente externa del observatorio estaba en clase: focos de calor, sismos y las
estaciones del clima quedan fuera por su fuente, y aeronaves, por el cupo de la llave gratuita. ECOBICI publica su propio
reloj en cada respuesta (`last_updated` y `ttl`) y no declara cupo. Con eso el protocolo tiene los tres casos: fuera de
clase por la fuente, fuera de clase por el cupo y dentro.

**Lo medido** (7 de diciembre de 2026, de 04:10 a 04:28 UTC; domingo 6 por la noche en la Ciudad de México).
- La fuente declara `ttl` de 10 segundos. En siete lecturas cada 12 segundos, `last_updated` avanzó 11, 11, 22, 11, 12 y 11.
- 677 estaciones y 18,203 anclajes. A las 04:27: 6,153 bicicletas disponibles, 1,193 ancladas no disponibles, 10,853
  anclajes libres y 4 descompuestos; 675 estaciones rentando. En las 677, la capacidad es exactamente la suma de
  bicicletas y anclajes.
- Por alcaldía: Cuauhtémoc 242 estaciones, Benito Juárez 213, Miguel Hidalgo 140, Coyoacán 37, Azcapotzalco 28 y Álvaro
  Obregón 17. Ninguna asignada por cercanía a un borde. El cruce de las 677 tardó 6 ms.
- Tres lecturas reales con `pruebas/en-vivo-ecobici.mjs` (04:27:00, :20 y :40): la fuente se había actualizado 10, 8 y 6
  segundos antes; cambiaron 9 y 15 estaciones; cada lectura tardó de 192 a 451 ms, y la primera, con la ficha, 1,124 ms.

**Decisiones.**
- *Refresco de 20 segundos y no de 30.* Con tres lecturas por minuto, una fallida deja 40 segundos entre refrescos y el
  dato sigue en clase; con dos, una sola falla lo saca.
- *El reloj de la fuente se hace cumplir.* Se declaran 30 segundos (la fuente dice 10; se vio un hueco de 22). Una respuesta
  cuya actualización tiene más de 60 segundos falla como lectura: el observatorio no reporta como dato por minuto lo que la
  fuente dejó de mover.
- *Solo cambios.* Guardar las 677 estaciones en cada lectura serían casi tres millones de filas al día. El último reporte
  de una estación cambia sin que cambie su estado, y eso no se cuenta como cambio.
- *La licencia se dice como es.* La fuente no declara ninguna: el campo del archivo viene vacío y los términos del sitio
  tratan de la renta de bicicletas. La ficha lo publica así.

**Evidencia.** `npm test`: 85 pruebas, todas pasan (69 de antes y 16 que suma esta fuente). Con el pulso de producción
cargado en las pruebas, 68 minutos de lecturas dejan el dato en clase DPM con un peor intervalo de 20,250 ms y la
comprobación coincide (180 refrescos vistos y 180 reportados en la hora); con una lectura fallida de cada tres sigue en
clase (39,750 ms), y un minuto entero sin leer lo saca. `tsc --noEmit` sin errores.

**Lectura de verdad dentro de workerd** (`wrangler dev --local --test-scheduled`, 04:25 UTC): tres lecturas correctas en el
minuto (04:25:02, :20 y :40), la ficha de 677 estaciones leída y cruzada con sus alcaldías dentro de workerd, y las tres
rutas respondiendo: 677 estaciones, 6,148 bicicletas, `Cache-Control: public, max-age=10`, 404 para una estación que no
existe y la cara de comprobación con sus refrescos.

**Sin probar.** La lectura desde la red de Cloudflare (la prueba local sale por la conexión de esta máquina). Un día
completo: cuántas filas de cambios se guardan y si la fuente sostiene su reloj en horas pico. El peso de
`/api/v1/ecobici/ahora`, que con las 677 estaciones ronda los 285 KB sin comprimir.

**Pendiente inmediato.** Crear las tablas de `src/ecobici/schema.sql` en `datosmexico-api-plataforma` y desplegar, con
autorización del CEO. Después de un día en producción, medir el crecimiento de `ecobici_cambios` y decidir si hace falta un
resumen por hora y estación.

## 2026-12-06 — ECOBICI en producción, y el disparador que llega tarde

**Qué se hizo.** Con autorización del CEO se fusionó #33 (`a4a21c1`, 7 de diciembre 04:39 UTC), se crearon las cuatro
tablas de `src/ecobici/schema.sql` en `datosmexico-api-plataforma` (04:40:05 UTC) y se desplegó el Worker desde `main`
(versión `f11a9e78-daa7-4608-bb9e-faac74de0717`, 04:40:11 UTC), en ese orden. El repositorio no tiene verificación
automática: antes de fusionar corrieron las 85 pruebas y `tsc`, y después se revisó producción.

**Evidencia.** Antes: `/api/v1/ecobici/ahora` respondía 404 y no había tablas `ecobici_*`. Después: la primera lectura fue a
las 04:41:16 (677 estaciones, 6,168 bicicletas disponibles; leyó la ficha de las 677 y les puso alcaldía). En los primeros
seis minutos, 18 lecturas, todas correctas, desde la red de Cloudflare. `/api/v1/ecobici/ahora` a las 04:42: 677 estaciones
en seis alcaldías, 6,163 bicicletas, 1,194 ancladas no disponibles, `Cache-Control: public, max-age=10`. `/serie` y
`/estaciones/1` responden 200, y una estación que no existe, 404. Focos, aeronaves, el catálogo de fuentes, el estado del
pulso y `openapi.json` responden 200 como antes; focos leyó a las 04:45:16. El Worker pesa 4,126 KiB (1,647 comprimido) y
arranca en 127 ms.

**El disparador llega tarde.** Las lecturas cayeron en los segundos 16, 20 y 40 de cada minuto, no en 0, 20 y 40: el
disparador de Cloudflare llega unos 16 segundos después del minuto (15.5 a 16.4 en lo visto; con focos ya se veía lo mismo).
El molde lee de inmediato el instante que ya pasó y espera los otros dos. Los intervalos reales entre refrescos fueron de 4,
20 y 36 segundos, no de 20 parejos. El dato sigue dentro del minuto, pero el margen es menor que el de las pruebas: si falla
la lectura del segundo 40, quedan 56 segundos entre refrescos.

**Sin probar.** La clase: el pulso ya registró el dato y a las 04:46 lo tenía «sin ventana»; la decide al cumplirse la
primera hora de reportes. Un día completo, con horas pico.

**Pendiente inmediato.** Leer la clase después de las 05:47 UTC. Decidir si el molde reparte las lecturas de menos de un
minuto desde que llega el disparador, para que queden parejas. Medir en un día cuánto crece `ecobici_cambios`.

## 2026-12-06 — Aeronaves, día por día: el archivo diario de adsb.lol, procesado fuera del Worker

**Qué se hizo.** Cuarta fuente del molde, y la primera cuyo dato no cabe en un Worker. Tres piezas:
- `scripts/aeronaves_dia.mjs`: baja el archivo de un día de adsb.lol (o lee las partes ya bajadas), se queda con lo que pasó
  sobre México y deja `resumen.json`, `corredores.png` e `instante.json`. No instala nada: trae su propio lector del archivo
  y su propio escritor de la imagen.
- `.github/workflows/aeronaves-dia.yml`: lo corre cada madrugada en las máquinas de GitHub y publica los tres archivos en el
  «release» del mes de este repositorio. No usa llaves ni secretos propios. Es la primera receta de GitHub de este repo.
- `src/aeronaves/dia.ts`: la fuente. Pregunta cada 10 minutos por el día de ayer; cuando aparece, comprueba los archivos,
  guarda la imagen y el instante en el almacén y el resumen en la base, y reporta al pulso la latencia desde el cierre del
  día. Rutas: `/api/v1/aeronaves/dias`, `/dias/{fecha}`, `/dias/{fecha}/corredores` y `/dias/{fecha}/instante`.

**Por qué el archivo.** La llave gratuita de adsb.lol da 1,000 consultas al día: una lectura cada 90 segundos de un solo
círculo. El archivo diario no pide llave y trae cada aeronave con un punto cada 4.5 segundos (mediana). Con el día del 5 de
diciembre de 2026 se simuló qué vería una lectura cada tantos segundos: en el AICM, cada 20 segundos se detecta el 97% de
las llegadas y salidas que se ven con el detalle completo; cada 45, el 85%; cada 90, el 68%; cada 180, el 47%.

**Lo medido con el día del 5 de diciembre de 2026** (archivo `v2026.12.05-planes-readsb-prod-0`, 3.05 GB en dos partes,
huellas SHA-256 iguales a las que publica GitHub).
- 56,928 trazas en el mundo; 9,211 aeronaves con alguna posición en la caja que se procesa; 771 omitidas por ser militares o
  tener petición de privacidad; 1,404 distintas sobre las 32 entidades.
- A la vez sobre México: mediana 95, máximo 162 a las 18:31 UTC (12:31, hora del centro).
- Ninguna sobre Sinaloa; casi ninguna sobre Michoacán, Colima, Baja California Sur, Yucatán, Guerrero, Campeche y Chiapas.
- Indicativos: 1,049 de aerolínea, 236 iguales a la matrícula, 101 de otro tipo, 18 sin indicativo.
- El guion tardó 52 segundos en una laptop. La imagen mide 1,584 × 1,055 y pesa 922 KB; el instante, 47 KB; el resumen, 10 KB.
- Con una regla propia se contaron 398 llegadas y 360 salidas en el AICM, y ninguna en el AIFA ni en Toluca, donde la red
  no oye cerca de la pista. No se publican: faltan las coordenadas y elevaciones oficiales y el cotejo con la AFAC.

**Decisiones.**
- *Una imagen y no un millón de puntos.* Los corredores del día son 1.1 millones de puntos de dibujo. Se entregan como una
  imagen transparente en la proyección del mapa, donde cada línea suma luz. El navegador recibe menos de un megabyte.
- *Privacidad desde el guion.* Las matrículas y las direcciones ICAO no salen del guion; el indicativo, solo si es de
  aerolínea; las aeronaves militares o con petición de privacidad no entran en las cuentas ni en el dibujo.
- *Se cuenta con el INEGI y se dibuja con una frontera aproximada.* Las cuentas usan los contornos del Marco Geoestadístico
  2025. El dibujo incluye además el mar que rodea al país y se corta al norte en una línea aproximada, que solo decide qué
  se pinta.
- *Publicar en los «releases» del propio repositorio.* Así el paso entre GitHub y la API no necesita ninguna llave: la
  receta usa el permiso del repositorio y la fuente lee direcciones públicas.
- *Día UTC.* Así viene el archivo. Va de las 18:00 del día anterior a las 18:00, hora del centro, y se dice en cada respuesta.

**Evidencia.** `npm test`: 107 pruebas, todas pasan (85 de antes y 22 nuevas). Las de la fuente usan días hechos por el mismo
guion de producción: si el guion y la fuente dejaran de entenderse, fallan. `tsc --noEmit` sin errores.

**Lectura de verdad dentro de workerd** (`wrangler dev --local --test-scheduled`, 7 de diciembre 05:10 UTC), con el día real
servido desde la misma máquina: preguntó por el 6 de diciembre (404), encontró el 5, bajó los tres archivos y los guardó. La
imagen que devuelve la ruta tiene la misma huella que la que dejó el guion (`76f2fd09…`), con
`Cache-Control: public, max-age=604800, immutable`; un día que no existe responde 404.

**Sin probar.** La receta de GitHub: solo corre desde `main`. Que la fuente lea los «releases» de verdad desde la red de
Cloudflare. Varios días seguidos.

**Pendiente inmediato.** Con autorización del CEO: fusionar, crear la tabla de `src/aeronaves/schema_dia.sql`, desplegar y
lanzar la receta a mano para el primer día. La tarjeta de la portada y la página `/aviones` van en el repositorio del sitio.

## 2026-12-06 — Aeronaves, día por día, en producción

**Qué se hizo.** Con autorización del CEO se fusionaron #34 y #35 (`main` = `d1eb2f5`, 7 de diciembre 05:22 UTC) y, con una
segunda autorización, se creó la tabla de `src/aeronaves/schema_dia.sql` en `datosmexico-api-plataforma` (05:23:37 UTC), se
desplegó el Worker desde `main` (versión `1bb2ae44-6d24-4dcd-bd36-4856f4647fad`, 05:23:45 UTC) y se lanzó a mano la receta de
GitHub para el 5 y el 6 de diciembre, en ese orden. El repositorio no tiene verificación automática: antes de desplegar
corrieron las 107 pruebas en el checkout de despliegue y después se revisó producción.

**La receta, por primera vez.** Corrida `47755993553` (5 de diciembre): de 05:24:03 a 05:26:15. Bajó las dos partes del
archivo (2.00 y 1.05 GB) con la huella comprobada, procesó 56,928 trazas en 114 segundos y dio lo mismo que en la laptop:
1,404 aeronaves sobre México, 771 omitidas, máximo de 162 a la vez a las 18:31 UTC. Corrida `47756328526` (6 de diciembre):
de 05:26:44 a 05:28:39; 54,089 trazas, 1,340 aeronaves sobre México, 821 omitidas, máximo de 157 a las 19:36 UTC, ninguna
sobre Sinaloa. Las dos crearon y llenaron el «release» `aeronaves-2026-12` de este repositorio, público, con tres archivos
por día.

**Evidencia en producción.** Antes: `/api/v1/aeronaves/dias` respondía 404 y no había tabla. Después del despliegue: 200 con
cero días, y `/dias/ultimo`, 404 con su mensaje. A las 05:30:16 UTC la fuente, desde la red de Cloudflare, encontró el 6 de
diciembre y lo recogió: «entró el 2026-12-06: 1340 aeronaves sobre México, hasta 157 a la vez; llegó 5.5 h después de cerrar
el día». `/dias/ultimo` trae sus 1,440 minutos y 31 entidades; la imagen pesa 933,608 bytes, llega como `image/png` con
`Cache-Control: public, max-age=604800, immutable` y su huella es la que declara la cabecera (`e3eb8f42…`); el instante trae
173 aeronaves, 139 con nombre de vuelo de aerolínea, y ningún campo de matrícula ni de dirección ICAO. Un día que no existe
responde 404. ECOBICI (22 de 22 lecturas desde el despliegue), focos, el catálogo y el pulso siguen igual. El Worker pesa
4,144 KiB (1,651 comprimido) y arranca en 76 ms.

**Sin probar.** La corrida programada: la primera es la del 8 de diciembre a las 04:40 UTC. Que la fuente recoja el 5 de
diciembre, que ya está publicado: con el día de ayer en custodia pregunta por un día atrasado en cada lectura, y le toca en
la próxima hora. La clase en el pulso, que a las 05:31 estaba «sin ventana».

**Pendiente inmediato.** Revisar la corrida programada del 8 de diciembre. La portada del sitio y la página `/aviones` están
en Datos-Mexico/datos-mexico-site#194, sin fusionar.

## 2026-12-07 — ECOBICI: el sistema cerrado se dice, y las lecturas se reparten desde que llega el disparador

**Lo que enseñaron las primeras once horas en producción** (7 de diciembre de 2026, de 04:41 a 15:47 UTC).
- 1,998 lecturas y una sola falla (06:29:50 UTC: la fuente tardó más de 10 segundos). En clase DPM sin interrupción desde las
  05:42 UTC, con un peor intervalo de 36.7 a 37.2 segundos. La falla cayó en la lectura del segundo 40 y dejó 56 segundos
  entre refrescos: no sacó al dato de la clase, por cuatro segundos.
- El sistema cierra de noche. A las 06:30:15 UTC (00:30 en la Ciudad de México) 663 estaciones pasaron a «no renta, sí
  recibe»; las bicicletas disponibles bajaron de 6,271 a 112 y las «no disponibles» subieron a más de 7,300. De madrugada la
  fuente marcaba 10 disponibles y 7,510 no disponibles, con 4 estaciones rentando. Abrió a las 11:00:15 UTC (05:00). El
  [horario oficial](https://ecobici.cdmx.gob.mx/horario-y-ubicaciones/) dice lo mismo: de 05:00 a 00:30, los 365 días.
- En la hora pico de la mañana había unas mil bicicletas menos en las estaciones que al abrir: de 6,229 a 5,208 a las 08:48.
  A las 09:47 había 88 estaciones sin bicicletas y 46 sin anclajes libres; 34 de las llenas estaban en Miguel Hidalgo y 30 de
  las vacías en Benito Juárez.
- 31,083 filas de cambios en once horas, con el cierre y la apertura incluidos. La base pasó de 94.4 a 99.5 MB.

**Qué se hizo.** Tres cambios, sin tocar las tablas: los dos primeros son una sola mejora, decir la verdad cuando el sistema
cierra; el tercero, repartir las lecturas.
1. *El sistema cerrado se dice.* `/api/v1/ecobici/ahora` trae `servicio`: si está abierto (renta al menos la mitad de las
   estaciones), cuántas rentan, desde qué lectura está así y el horario que publica ECOBICI. Lo decide lo que reporta la
   fuente, no el reloj. `/serie` dice en cada tramo si estuvo abierto. El registro de cada lectura dice «sistema cerrado» y
   cuenta las bicicletas ancladas en vez de las disponibles.
2. *Los nombres dicen lo que es.* La API llamaba `descompuestas` a lo que la fuente llama `num_bikes_disabled`. De noche son
   todas las bicicletas ancladas, y de día incluyen las de estaciones que no rentan: ahora se llaman `no_disponibles`, y
   `anclajes_descompuestos`, `anclajes_no_disponibles`. Se agrega `ancladas` (disponibles más no disponibles), que es el
   número que no cambia cuando el sistema cierra. **Cambia el nombre de dos campos de una API que lleva doce horas publicada.**
3. *Las lecturas se reparten desde que llega el disparador* (`instantesDelCiclo`, en el molde). Cuando la cadencia cabe un
   número entero de veces en el minuto, las lecturas se cuentan desde el arranque del ciclo y no desde el segundo cero, y la
   última empieza al menos seis segundos antes del fin del minuto. Con el disparador de producción (segundo 16) quedan en 16,
   35 y 54: huecos de 19, 19 y 22 segundos en lugar de 4, 20 y 36. Con una falla, el peor hueco es de 41 segundos en lugar de
   56. Las cadencias de un minuto o más (aeronaves, focos, aeronaves día por día) no cambian.

**Evidencia.** `npm test`: 114 pruebas, todas pasan (107 de antes y 7 nuevas). Siete pruebas que dependían del segundo exacto
de cada lectura cambiaron de valor esperado, y solo en eso: con el disparador a tiempo las lecturas quedan a 20 segundos
justos. Con el disparador 16 segundos tarde, el pulso de producción cargado en las pruebas da clase DPM con un peor
intervalo de 22 segundos, y de 41 si falla la última lectura de cada minuto. `tsc --noEmit` sin errores.

**Lectura de verdad dentro de workerd** (`wrangler dev --local --test-scheduled`, 16:09 UTC), con el disparo en el segundo 16:
lecturas a las 16:09:16.6, 16:09:35.5 y 16:09:54.4. `/ahora`: abierto, 655 de 677 estaciones rentando, 6,015 bicicletas
disponibles, 1,028 no disponibles, 7,043 ancladas.

**Sin probar.** El cierre y la apertura con el código nuevo en producción: hace falta una noche. El reparto con el
disparador real de Cloudflare.

**Pendiente inmediato.** Fusionar y desplegar, con autorización del CEO: no hay tablas que crear. Después, leer en el pulso
el peor intervalo (debe bajar de 37 a unos 22 segundos) y, a las 00:30, que `servicio.abierto` pase a `false`.

## 2026-12-07 — ECOBICI: el sistema cerrado y el reparto de lecturas, en producción

**Qué se hizo.** Con autorización del CEO se fusionó #37 (`a61756b`) a las 16:36:19 UTC y se desplegó a las 16:36:36 UTC
desde el checkout de `main`, con las 114 pruebas pasando ahí mismo. Versión del Worker: `c346c577`; la anterior era
`1bb2ae44`. No hubo tablas que crear.

**Evidencia en producción**, de 16:37:16 a 16:55:15 UTC.
- 55 lecturas de ECOBICI, ninguna fallida. Arrancan en los segundos 15 o 16, 34 o 35 y 54 o 55 de cada minuto. Entre una y
  la siguiente: 19.0 segundos la que menos, 19.5 la mediana y 22.1 la que más. Antes del despliegue el peor intervalo de
  cada minuto era de unos 37 segundos.
- `/api/v1/ecobici/ahora` trae `servicio` (`abierto: true`, 659 de 677 estaciones rentando, abierto desde las 11:00:14 UTC)
  y los totales con los nombres nuevos: 5,951 bicicletas disponibles, 1,078 no disponibles, 7,029 ancladas.
- `/api/v1/ecobici/serie` marca cerrados los tramos de las 06 a las 10 UTC de esa madrugada, leídos todavía con el código
  anterior: lo decide lo que quedó guardado de cada lectura, no la versión que lo leyó.
- Las demás rutas responden igual que antes: `/api/v1/focos/ahora`, `/api/v1/aeronaves/dias/ultimo`, `/api/v1/fuentes` y
  `/dpm/v1/estado`, todas con 200.

**Sin probar.** El peor intervalo que publica el pulso se mide sobre 60 minutos: baja cuando la ventana deja atrás las
lecturas de antes del despliegue (a partir de las 17:37 UTC). El cierre de las 00:30 con este código: hace falta la noche.

**Pendiente inmediato.** Leer el pulso después de las 17:37 UTC y, a las 00:30, que `servicio.abierto` pase a `false`.

## 2026-12-07 — Fuentes en vivo: barcos en el puerto de Veracruz, la primera fuente a la que hay que medirle el retraso

**Qué se buscó** (paso 4 del proyecto final: barcos). Posiciones en vivo, gratis y sin llave, no hay para México: aisstream.io
dice en su portada que ya no crea llaves; AISHub pide aportar una antena propia; lo demás cobra. Se revisaron los puertos
grandes, uno por uno, en su sitio: Manzanillo sirve una copia congelada el 28 de junio de 2021; Altamira, Progreso y Lázaro
Cárdenas publican PDF; Ensenada no actualiza desde agosto de 2025. **Veracruz sí publica su sistema en tablas**, sin llave ni
registro: buques atracados, programados e histórico de doce meses con cada hora al minuto.

**Qué se hizo.** `src/barcos/`: la quinta fuente del molde.
1. *El lector.* Lee la lista de atracados cada 5 minutos (25 KB) y la compara con la anterior. Lee el histórico (2.4 MB) en la
   primera lectura de cada hora y en cuanto la lista cambia, y los programados una vez por hora. Las tablas se leen por el
   nombre de sus columnas: si el puerto quita una, la lectura falla y dice cuál.
2. *El retraso, medido.* El puerto no declara en cuánto tiempo captura cada movimiento. Cada movimiento que aparece en el
   histórico queda con la hora en que el observatorio lo vio; la diferencia se reporta al pulso como latencia de la fuente.
   La ficha declara la latencia como desconocida y el dato queda fuera de clase.
3. *La lista no siempre va al día.* Visto ese día: el TORRENS salió de la lista a las 18:30 UTC y el histórico dice que
   desatracó el 4 de diciembre. `/ahora` da para cada buque la salida que el histórico ya le anota y no lo cuenta como
   atracado.
4. *Los muelles.* El puerto no publica sus coordenadas. `src/barcos/muelles.ts` ubica 51: en la bahía vieja, comparando la
   costa de OpenStreetMap con el largo y el ancho oficiales de cada muelle (Muelle 4: 315 y 380 m medidos; 315.15 y 381.30
   oficiales); en la bahía nueva y el astillero, estimados. Cada respuesta dice cuál es cuál.
5. *Rutas.* `/api/v1/barcos/veracruz/ahora`, `/escalas`, `/resumen` y `/muelles`.
6. *El molde.* Una fuente puede pedir su plazo de lectura en la ficha (`plazo_ms`): el puerto tarda de 6 a 8 segundos en
   entregar el histórico y el plazo de siempre es de 10. La lectura sigue sin poder salir de su minuto.

**Evidencia.** `npm test`: 136 pruebas, todas pasan (114 de antes y 22 nuevas: 20 de barcos, la del plazo en el molde y la
que exige a cada ficha del catálogo que su cadencia quepa en su cupo). `tsc --noEmit` sin errores. Las pruebas leen tres
recortes de los reportes reales del 7 de diciembre.

**Lectura de verdad** (`pruebas/en-vivo-barcos.mjs`, 21:23 UTC): 22 buques en la lista, 2,095 escalas, 8,694 movimientos,
204 programados y 990 buques con medidas, en 20 segundos; todos los muelles de la lista, ubicados; del histórico, solo falta
«ROMPEOLAS PONIENTE» (una escala). Con el histórico de ese día: 22% de las escalas esperó fondeada, con mediana de 43 horas.

**Dentro de workerd, y lo que enseñó.**
- El workerd local **no puede conectarse al servidor del puerto**: «Network connection lost». El servidor (IIS 8.5) solo
  acepta TLS 1.2 con cifrados antiguos (intercambio de llaves RSA con AES-GCM, o ECDHE con AES-CBC) y corta la conexión ante
  un saludo que solo ofrece ECDHE con cifrado autenticado. Probado cifrado por cifrado con `openssl`.
- Desde la red de Cloudflare sí: una sonda de diagnóstico en vista previa (`wrangler dev --remote`, un Worker aparte que solo
  pide una dirección; no toca producción) recibió 200 de los tres reportes: la lista en 1.8 s, el histórico en 6.0 s y los
  programados en 0.9 s. La documentación de Cloudflare lista, entre los cifrados que presenta a un servidor de origen,
  varios de los que el puerto acepta.
- La lectura completa se corrió en workerd local contra una copia de las páginas reales (`BARCOS_URL`, que solo se define
  fuera de producción): la primera lectura guardó las 2,095 escalas y los 8,694 movimientos en una sola transacción; la
  siguiente detectó una salida simulada y midió su retraso (664 segundos); y las cuatro rutas respondieron. De paso se vio
  de verdad el camino de la falla: con el histórico caído, la lista quedó guardada y el histórico entró en la lectura
  siguiente.

**Sin probar.** La fuente dentro de producción: la conexión se probó con la sonda, no con el Worker. El retraso real del
puerto: el lunes 7 a las 21:23 UTC lo último que registraba era del domingo 6 a las 22:09 hora del centro; un vigía local
lo está midiendo. La ubicación de los muelles de la bahía nueva contra un plano oficial con números.

**Pendiente inmediato.** Con autorización del CEO: crear las tablas de `src/barcos/schema.sql` en
`datosmexico-api-plataforma`, fusionar y desplegar. Después, leer en `fuentes_lecturas` que la primera lectura entra completa
y, con uno o dos días de datos, cuánto tarda el puerto en capturar cada movimiento.

## 2026-12-07 — Barcos en el puerto de Veracruz, en producción

**Qué se hizo.** Con autorización del CEO: se crearon las tablas de `src/barcos/schema.sql` en `datosmexico-api-plataforma`
(22:45:24 UTC), se fusionó #39 (`3a38c01`, 22:45:40 UTC) y se desplegó el Worker desde el checkout de `main`, con las 136
pruebas pasando ahí mismo (22:45:51 UTC). Versión `777f63e6`; la anterior era `c346c577`.

**Evidencia en producción.**
- Primera lectura, a las 22:50:14 UTC: 22 buques en la lista de atracados, 2,095 escalas, 8,694 movimientos (todos iniciales),
  204 programados y 990 buques con medidas. Tardó 8 segundos, del disparo a la anotación, con los tres reportes del puerto.
- **El Worker sí se conecta al servidor del puerto desde la red de Cloudflare**, como había mostrado la sonda.
- `/api/v1/barcos/veracruz/ahora`: 22 en la lista, 9 de carga y 13 de servicio, ninguno con salida registrada; un atraque y
  tres salidas en 24 horas; cinco programados para hoy. El último movimiento que registra el puerto es de las 07:34 UTC
  (01:34 del lunes, hora del centro): quince horas sin anotar nada.
- `/escalas`, `/resumen`, `/muelles` y la comprobación del pulso responden 200. El pulso ya conoce el dato
  (`datos-mexico/barcos-veracruz`, por evento, custodiado; todavía sin ventana).
- Las demás fuentes siguieron leyendo: ECOBICI, 17 lecturas de 17 en los primeros seis minutos; focos y aeronaves día por
  día, una de una. `/api/v1/ecobici/ahora`, `/api/v1/focos/ahora`, `/api/v1/aeronaves/dias/ultimo`, `/api/v1/fuentes` y
  `/dpm/v1/estado`, todas con 200.

**Lo que falló en la primera media hora, y el arreglo** (en este mismo cambio, sin desplegar todavía).
- De las cinco primeras lecturas, la de las 23:00 UTC falló: «el puerto de Veracruz respondió 525 al pedir los atracados».
  El 525 lo pone la red de Cloudflare cuando no completa el saludo cifrado con el servidor de origen: es el mismo servidor
  que solo acepta cifrados antiguos. Las otras cuatro entraron. Como esa era la primera lectura de la hora, tampoco se leyó
  el histórico de las 23:00; la regla de «una hora sin leerse» lo recoge a las 23:50.
- Medido enseguida con la sonda de diagnóstico, desde la red de Cloudflare: doce pedidos de la lista, uno cada 3 segundos,
  los doce con 200 (de 0.2 a 1 segundo). El corte es pasajero.
- Arreglo: `pagina()` reintenta una vez, en la misma lectura, cuando la respuesta es un código del 520 al 527 o el pedido se
  cae sin respuesta; cualquier otro error no se reintenta. El detalle de la lectura lo dice («los atracados: al segundo
  intento (el primero, 525)»). Una prueba nueva lo cubre: un corte, dos cortes seguidos, un error que no es corte y el
  histórico. `npm test`: 137 pruebas, todas pasan; `tsc --noEmit` sin errores.

**Sin probar.** Un movimiento visto aparecer en producción: hace falta que el puerto anote uno. La lectura de cada hora. El
reintento en producción: falta desplegarlo y que ocurra otro corte.

**Pendiente inmediato.** Con uno o dos días de lecturas, decir cuánto tarda el puerto en capturar cada movimiento, y con
ese número decidir qué latencia se declara. Confirmar la ubicación de los muelles de la bahía nueva con un plano oficial.

## 2026-12-07 — Barcos: el reintento en producción, y los barcos en el mar vistos por radar

**El reintento, desplegado.** Con autorización del CEO se fusionó #40 (`590ea6e`, 23:23:21 UTC) y se desplegó desde el checkout
de `main` con las 137 pruebas pasando (23:23:30 UTC). Versión `b9cf2601`; la anterior era `777f63e6`. La lectura de las
23:25:16 UTC entró bien; las cuatro rutas de barcos, la comprobación del pulso, ECOBICI, focos, aeronaves, `/api/v1/fuentes` y
`/dpm/v1/estado` respondieron 200. Los checks del PR no registraban (el repositorio no tiene): por eso la verificación completa
en producción. Sin probar: el reintento mismo, que necesita otro corte.

**Qué se buscó después.** Datos de barcos en altamar frente a México, abiertos y sin llave (7 de diciembre de 2026). La
posición en vivo de cada barco está cerrada: aisstream.io no da llaves nuevas, Global Fishing Watch pide una personal, lo demás
cobra. CONAPESCA publica la posición de los pesqueros, pero de 2026 solo ha subido enero y su servidor respondió 403 a un
cliente identificado; no se insistió. Abierto y útil: el radar Sentinel-1 (cada tres días), la boya 42055 de la NOAA en la
bahía de Campeche (cada 10 minutos) y las llegadas por día a 30 puertos mexicanos del FMI (10 días de retraso). El CEO eligió
el radar.

**Qué se hizo.**
1. *El guion* (`scripts/barcos_radar.mjs`): lee la pasada más reciente y las dos anteriores de su misma órbita, separa el mar,
   detecta, descarta lo fijo, mide cada barco y arma el resumen y la imagen para el mapa. Trae su propio lector de GeoTIFF en
   la nube (TIFF clásico y BigTIFF, mosaicos con Zstandard o Deflate, puntos de control): no instala nada.
2. *El flujo* (`.github/workflows/barcos-radar.yml`): cada seis horas; si hay pasada nueva, la publica en los «releases».
3. *La fuente* (`src/barcos/radar.ts`): sexta del molde, escalón 1, por evento. Tabla nueva `barcos_radar_pasadas`
   (`src/barcos/schema_radar.sql`) e imagen en el almacén.
4. *Rutas*: `/api/v1/barcos/veracruz/radar`, `/radar/:pasada` y `/radar/:pasada/imagen`.
5. *De la quinta fuente*: `/api/v1/barcos/veracruz/programados`, y el origen y las toneladas de cada atracado en `/ahora`.

**Evidencia.** `npm test`: 158 pruebas, todas pasan (137 de antes y 21 nuevas: 19 del radar, la de programados y la que exige a
cada ficha del catálogo que su cadencia quepa en su cupo). `tsc --noEmit` sin errores.

**Corrida de verdad** (el guion, en la máquina de desarrollo, 74 segundos): pasada del 7 de diciembre a las 12:17:06 UTC
(Sentinel-1C, órbita 70, descendente), comparada con las del 1 de diciembre y el 25 de noviembre. 15 puntos brillantes en el
mar, uno fijo en las tres pasadas (20.169° N, 96.571° O): 14 barcos, 13 de ellos a menos de 50 km de la boca del puerto y uno a
83 km; 15 barcos el 1 de diciembre y 11 el 25 de noviembre. Largos estimados de 120 a 310 m. Antes del filtro de contraste
salían además Isla de Sacrificios, Isla Verde e Isla de Enmedio (fijas en las tres pasadas) y los arrecifes de Antón Lizardo
(menos de cuatro veces el mar). Imagen para el mapa: 2400 × 2293 px, 389 KB.

**Dentro de workerd** (`wrangler dev --local --test-scheduled`, con `BARCOS_RADAR_PUBLICACION_URL` apuntando a una copia local
de lo que dejó el guion en su corrida de verdad). Sin pasadas en custodia, `/radar/ultima` responde 404 y `/programados`, 200.
En el ciclo de las 02:30 UTC del 8 de diciembre la fuente leyó el índice y recogió la pasada: «entró la pasada
20261207T121652: 14 barcos en el mar, 13 a 50 km o menos del puerto; llegó 14.2 h después de la pasada». `/radar/ultima` la
sirve con sus 14 barcos, las tres pasadas comparadas y el crédito a Copernicus; la imagen sale como `image/webp`, con caché
de una semana, su huella en la cabecera, e idéntica byte por byte a la publicada (398,276 bytes).

**Lo que enseñó.** Una ventana de la red sin IPv4 dejó sin resolver el almacén de imágenes, que solo tiene IPv4: el guion
acepta su dirección a mano. Medir el largo por el borde de la mancha lo inflaba (hasta 340 m); por el reparto del brillo sale
entre 10 y 40 m menos. Doce de los catorce barcos apuntan entre 4° y 31°, que es a la vez la dirección de vuelo del satélite
y la del viento del norte de ese día: no se publica como rumbo.

**Sin probar.** El flujo en GitHub (corre desde `main`: hasta fusionar). La fuente recogiendo una pasada de verdad. La otra
órbita (107, ascendente, 00:31 UTC), que cubre otro pedazo de mar. El largo contra un barco de medida conocida.

**Pendiente inmediato.** Con autorización del CEO: crear la tabla de `src/barcos/schema_radar.sql`, fusionar, desplegar y
correr el flujo a mano una vez para publicar la primera pasada.

## 2026-12-08 — Barcos por radar: en producción la API; el flujo no pudo leer desde las máquinas Linux de GitHub

**Lo desplegado.** Con autorización del CEO («ok dale», 02:38 UTC del 8 de diciembre de 2026): se creó la tabla
`barcos_radar_pasadas` en `datosmexico-api-plataforma` (02:39:53 UTC), se fusionó #41 (`e93bad1`, 02:40:05 UTC) y se
desplegó desde el checkout de `main` (158 pruebas antes de desplegar; versión `914f2eec`, 02:40:15 UTC; la anterior,
`b9cf2601`). El repositorio no tiene checks: se hizo la verificación completa en producción.

**Verificación en producción.** Responden 200: `/api/v1/barcos/veracruz/programados` (20 buques; el primero, a las 05:00
UTC), `/radar`, `/ahora` (22 atracados, con origen y toneladas: «ORION OCEAN, SINGAPUR, baja 3,631 t»), `/escalas`,
`/resumen`, `/muelles`, la comprobación de `barcos-radar-veracruz`, `/api/v1/ecobici/ahora`, `/api/v1/focos/ahora`,
`/api/v1/aeronaves/dias/ultimo`, `/api/v1/fuentes` y `/dpm/v1/estado`. `/radar/ultima` responde 404: todavía no hay pasadas.
Después del despliegue todas las fuentes siguieron leyendo sin fallas. En su primer ciclo (03:00:15 UTC) la fuente del radar
anotó «todavía no hay pasadas del radar publicadas», que no es una falla.

**Lo que falló.** El flujo `barcos-radar.yml`, corrido a mano (02:40 y 02:44 UTC), terminó las dos veces en «el archivo
respondió 409»: el almacén de las imágenes rechazó la lectura. El guion pedía el permiso de lectura una sola vez y no miraba
la respuesta; sin permiso, el almacén rechaza todo y no dice por qué. Desde la máquina de desarrollo el mismo pedido sí
entrega el permiso.

**El diagnóstico.** Se corrigió el guion para comprobar el permiso, esperar y volver a pedirlo (hasta ocho veces, como el
cliente oficial del servicio) y decir qué contestó; y al flujo se le agregó un ensayo, que procesa y no publica. El ensayo
desde la rama, en una máquina Linux de GitHub (02:48 UTC, región westus3): ocho pedidos en tres minutos, los ocho con
`HTTP 502: {"error":"Backend returned 400."}`. No es un límite pasajero: el servicio no les entrega el permiso a esas
máquinas (las tres corridas, en westus y westus3). Su documentación solo dice que el trato depende de dónde viene el pedido.

**El arreglo.** El flujo corre en una máquina Mac de GitHub (`macos-latest`), que sale a internet por otra red. Ensayo
desde la rama (03:21 UTC, `macos-26-arm64`): el permiso llegó a la primera y la pasada del 7 de diciembre se procesó en 41
segundos, con los mismos 14 barcos (13 a menos de 50 km) y una imagen de 398,276 bytes, el mismo tamaño que la de la
máquina de desarrollo. No se publicó nada. El repositorio es público: esas corridas no cuestan.

**La otra órbita.** Se procesó en la máquina de desarrollo la pasada del 4 de diciembre a las 00:31 UTC (Sentinel-1D,
órbita 107, ascendente), comparada con las del 28 y el 22 de noviembre: 13 barcos (11 a menos de 50 km del puerto), un punto
fijo descartado, 67 segundos, imagen de 403 KB. La huella cubre el puerto y el mar frente a él. Dos de los 13 miden 20 y
30 m: por debajo de los 50 m el largo es poco fiable. En la orilla norte de la imagen queda una cuña de mar más clara.

**Lo que se descartó.** Pasarle a la máquina Linux un permiso pedido desde otro lado: sería saltarse el rechazo del
servicio. Correrlo en un equipo propio: pide guardar ahí una llave para publicar, y la máquina Mac de GitHub lo hace sin
llaves.

**Evidencia.** `npm test`: 162 pruebas, todas pasan (158 de antes y 4 nuevas, del permiso). `tsc --noEmit` sin errores.

**Sin probar.** El flujo publicando de verdad (corre desde `main`: hasta fusionar). La fuente recogiendo esa pasada. El largo
contra un barco de medida conocida.

**Pendiente inmediato.** Fusionar, correr el flujo a mano para publicar la primera pasada, comprobar que la fuente la recoge
y publicar el sitio.

## 2026-12-08 — Barcos por radar: la primera pasada, publicada y en el sitio

**El arreglo, en `main`.** Con autorización del CEO («acepto tu recomendación con calidad […] dale de una antes de publicar
para tener calidad», 8 de diciembre de 2026): se fusionó #42 (`f69bb44`, 03:23:53 UTC). No toca la API desplegada: no hubo
despliegue. El repositorio no tiene checks. La recomendación aceptada era correr el radar en un equipo propio; al prepararlo
se vio que eso pedía guardar ahí una llave para publicar, y que una máquina Mac de GitHub lo hace sin llaves ni instalar nada.
Se hizo así y se le informó.

**La primera pasada.** El flujo, corrido a mano desde `main` (03:24:00 UTC, `macos-latest`, 44 segundos): pasada
`20261207T121652`, 14 barcos en el mar, 13 a menos de 50 km del puerto. Publicó `20261207T121652.radar.webp` (398,276 bytes)
y `20261207T121652.resumen.json` en el «release» `barcos-radar-2026-12`, y el índice en `barcos-radar`. La imagen publicada
es idéntica, byte por byte, a la de la máquina de desarrollo (SHA-256 `da9818abad2d…`).

**La fuente la recogió sola.** Ciclo de las 03:30:15 UTC: «entró la pasada 20261207T121652: 14 barcos en el mar, 13 a 50 km
o menos del puerto; llegó 15.2 h después de la pasada». En producción: `/api/v1/barcos/veracruz/radar` responde 200;
`/radar/ultima` da la pasada con sus 14 barcos, las tres comparadas (11, 15 y 14) y el crédito a Copernicus; la imagen sale
como `image/webp`, 398,276 bytes, con caché de una semana, su huella en la cabecera e idéntica a la publicada.

**El sitio.** Se fusionó `datos-mexico-site#197` (`6f76fa6`, 03:32:40 UTC); su compilación y su verificación después del
despliegue pasaron (03:36 UTC). Revisado en datosmexico.org, en escritorio y en celular: la portada (primer cuadro y página
entera), la sección en sus dos escenas y `/barcos` en sus dos escenas. Sin errores de página, sin recursos fallidos y sin
desborde a lo ancho.

**Lo que enseñó.** Un guion que pide un permiso y no mira la respuesta falla lejos de la causa: el almacén dijo 409 y el
problema estaba un paso antes. Probar el flujo en GitHub antes de fusionar habría mostrado la falla: un flujo ya puede
correrse desde su rama si existe en `main`, y con el ensayo no publica nada.

**Sin probar.** La corrida programada (la siguiente, a las 06:25 UTC). Una pasada nueva recogida sin intervención: la
próxima es la del 10 de diciembre a las 00:31 UTC, de la otra órbita. El largo contra un barco de medida conocida.

**Pendiente.** En la imagen de la órbita 107 queda una cuña de mar más clara en la orilla norte. Dos barcos de esa órbita
miden 20 y 30 m: decidir si por debajo de 50 m se publica el largo.

## 2026-12-08 — Quién usa el observatorio: lecturas de asistentes y personas, contadas en la puerta

**Por qué.** El CEO fijó para qué nació el observatorio: responder preguntas genuinas de la gente, también cuando se las
hace a un asistente, y poder decir quién lo usa. El protocolo ya pide una de las dos cifras (usuarios DPM diarios, §7) y
Datos México no la reportaba: su ficha decía que contar personas «exigiría un identificador anónimo en el navegador, y esa
decisión es del CEO».

**Lo que se revisó antes de tocar nada.** El protocolo (§2, §3, §4, §6, §7, §8), el pulso (`POST /dpm/v1/usuarios`: un
conteo por día completo, hasta siete días atrás, con su método; «nunca identificadores»), el molde, la entrega en vivo del
clima («sin datos de visitantes: ni conexiones ni direcciones») y el sitio. En Cloudflare (AI Crawl Control, últimos siete
días hasta el 7 de diciembre): 12 mil lecturas de robots de inteligencia artificial en datosmexico.org; de ellas, 597 de
`ChatGPT-User`, el agente que OpenAI usa cuando una persona le pregunta algo.

**Lo que se comprobó en producción, solo mirando.** Con `wrangler tail` sobre el Worker del sitio, anotando de cada visita
de un robot solo su familia y la categoría que le pone Cloudflare: `request.cf.verifiedBotCategory` llega en el plan
gratuito, y una visita real de `ChatGPT-User` (06:16:10 UTC) llegó marcada «AI Assistant»; Bing, «Search Engine Crawler».

**Qué se hizo** (`src/uso/`, sin cambiar ninguna ruta ni fuente existente).
- Séptima fuente del molde, `asistentes-lecturas`: escalón 1, por evento. La lectura se anota una sola vez, cuando ocurre; la
  cuenta se pone al día dos veces por minuto (ver «Eficiencia», abajo). Solo entran
  las visitas que Cloudflare verifica como de un asistente. Se guarda cuándo, en qué sitio, qué asistente y qué ruta, sin la
  consulta.
- Personas: una huella por pedido que sirve solo ese día (SHA-256 de dirección y navegador con sal al azar); al cerrar el día
  se cuenta, se borran huellas y sal, y el número se reporta al pulso. Nada en el navegador. El día en que se enciende no se
  reporta.
- `contarUso` anota después de responder; si anotar falla, la respuesta ya salió.
- Rutas `/api/v1/uso/asistentes`, `/api/v1/uso/asistentes/serie` y `/api/v1/uso/personas`. Tablas nuevas `uso_*`
  (`src/uso/schema.sql`).

**Evidencia.** `npm test`: 177 pruebas, todas pasan (163 de antes y 14 nuevas). `tsc --noEmit` sin errores. Con el pulso de
producción en memoria, una hora de lecturas: clase DPM, peor intervalo 30 s, 81 eventos reportados, latencia máxima 15.25 s,
todas las comprobaciones coinciden. Dentro de workerd (`wrangler dev --local --test-scheduled`): cuatro visitas de dos
personas dejaron dos huellas de 64 caracteres y una sal, sin dirección ni navegador en la base; un programa y un falso
ChatGPT no contaron; el ciclo de las 06:47 UTC, ya con la versión eficiente, contó dos veces (06:47:02 y 06:47:32) y tomó dos
lecturas anotadas doce segundos antes («la más antigua esperó 12.2 s»); las tres rutas responden y están en el documento
público.

**Eficiencia.** El CEO pidió que el diseño fuera eficiente por naturaleza y preguntó por la cuenta cada 20 segundos (8 de
diciembre de 2026). Se revisó dónde había trabajo de más y se quitó: 1) la cuenta bajó de tres a dos veces por minuto, que es
lo mínimo que sostiene la clase «por minuto» (el protocolo exige que nunca pasen más de 60 segundos entre dos latidos; con uno
por minuto, un disparador un segundo tarde ya lo rompe); 2) cada cuenta es una sola sentencia que marca y devuelve lo marcado,
así que cuando no hay lecturas nuevas no lee ni escribe ninguna fila (antes eran dos sentencias, y entre una y otra podía
colarse una lectura); 3) el cierre de cada día se revisa una vez por hora, no cada diez minutos, y sale con una sola consulta
cuando no hay nada que hacer. En ninguna parte interviene un modelo de inteligencia artificial: es código del observatorio.

**Decisiones que son del CEO.** El método para contar personas (huella del día en el servidor, nada en el navegador) y el
texto que lo explique en el aviso de privacidad del sitio. Contar también a quien solo recibe el clima en vivo exigiría
tocar la entrega del clima; no se tocó.

**Sin probar.** En producción. Una visita real de un asistente a la API (las observadas fueron al sitio). El conteo de
personas con tráfico real.

**Pendiente inmediato.** Con autorización: crear las tablas de `src/uso/schema.sql`, fusionar y desplegar. Después, el Worker
del sitio, que anota en la misma tabla, y la ficha de Datos México en el protocolo.

## 2026-12-08 — Quién usa el observatorio, en producción: la primera lectura real de un asistente

**Autorización.** El CEO, el 8 de diciembre de 2026: «decide con calidad máxima, acepto tus recomendaciones y cuando esté
listo publica y continúa con lo que sigue» (la API y el Worker del sitio) y, después de ver la página, «ok dale» (la página
`/uso` y la ficha en el protocolo).

**Orden en que se publicó (UTC).**

| Hora | Qué |
|---|---|
| 06:48:50 | Tablas de `src/uso/schema.sql` creadas en `datosmexico-api-plataforma`. |
| 06:48:53 | `#44` fusionado (`3cc3526`). |
| 06:49:07 | API desplegada, versión `46e6febe`. |
| 06:58:57 | Sitio: `datos-mexico-site#201` (su Worker anota las lecturas en la misma tabla) y `#202` (mapa del sitio e índice para asistentes al día); versión `220eb4d0`. Las páginas siguen saliendo de la caché. |
| 07:03:15 | **Primera lectura real contada**: ChatGPT leyó la portada de datosmexico.org porque alguien le preguntó algo. |
| 07:07:14 | El cierre de personas corre por primera vez y fija desde cuándo se cuenta. El 7 de diciembre queda cerrado como día a medias y no se reporta. |
| 07:11:07 | Sitio: `#203`, la página `/uso` (`aba50a1`); construcción y verificación automática correctas a las 07:15. |
| 07:11:18 | Protocolo: `datos-mexico-dpm#21`, la ficha de Datos México con las siete fuentes de diciembre y el método de usuarios (`6b57862`). |

Este repositorio no tiene comprobaciones automáticas al fusionar, así que la verificación en producción fue completa: las
tres rutas de uso responden y están en el documento público, el dato `asistentes-lecturas` quedó declarado en el pulso y las
fuentes anteriores siguieron leyendo sin fallas.

**Cómo va, cuatro horas y media después (11:26 UTC).** Nueve lecturas, todas de ChatGPT: siete a la portada, una a
`/publicaciones/salario-minimo-2026` y una a la ficha de una carrera de la UNAM. El dato está en clase **DPM**. 555 latidos de
la cuenta, ninguno fallido.

**Pendiente.** El primer día completo de personas es el 9 de diciembre: se cierra y se reporta al pulso el 10, hacia las
06:07 UTC.

## 2026-12-08 — El conector para asistentes: cuatro herramientas sobre la API, por Model Context Protocol

**Por qué.** Es el tercer paso de lo que el CEO fijó como propósito: que la pregunta que alguien le hace a su asistente («¿dónde
está el hospital público más cercano?») llegue al observatorio, se responda con un dato que dice de dónde viene, y se cuente.
Hasta hoy un asistente solo podía leer páginas. Con el conector le pregunta a la API.

**Lo que se revisó antes de tocar nada.**
- La especificación de MCP. La revisión vigente es la **2026-07-28** y cambió de fondo: ya no hay saludo ni sesiones, cada
  pedido lleva su versión y sus capacidades, `server/discover` es obligatorio y las cabeceras repiten el cuerpo. Se leyeron
  sus páginas de transporte, versiones, descubrimiento, herramientas y cambios, y el esquema oficial de cuatro revisiones.
- La API: sus 258 rutas, el límite de peticiones, la caché y la cuenta de uso. Cuáles rutas devuelven nombres de personas.
- El directorio del INEGI, que es de donde sale la pregunta del hospital. Aquí estuvo el hallazgo (abajo).

**Lo que se hizo** (`src/mcp/`, `src/uso/conector.ts`; documento: [`CONECTOR.md`](CONECTOR.md)).
- `POST /mcp`: un mensaje por pedido, una respuesta JSON, sin estado. Atiende la revisión vigente y, en la misma dirección,
  a los clientes de las tres anteriores.
- Cuatro herramientas de solo lectura: `buscar_datos` (el índice sale del documento que la propia API publica),
  `consultar`, `lugares_cerca` y `bicicletas_cerca`. Ninguna calcula un dato: leen rutas que ya existen, dentro del propio
  Worker, sin salir a la red.
- La cuenta: una fila por llamada (cuándo, qué herramienta, cómo se llama el programa, si hubo datos), publicada en
  `/api/v1/uso/conector`. Los argumentos no se guardan nunca: pueden traer la ubicación de una persona.
- De lo que ya existía se tocaron tres cosas, las tres acotadas: el permiso de navegador de `/mcp` (POST), una marca en el
  límite de peticiones para no cobrar dos veces lo que una herramienta lee por su cuenta, y la tabla nueva en el esquema de uso.

**El hallazgo: la búsqueda por cercanía del directorio recorre toda la tabla salvo con un código exacto.** Los índices de
`unidades_economicas` son por código de actividad, por entidad y municipio, y por código postal (`EXPLAIN QUERY PLAN` contra
producción). Con un código de seis dígitos la ruta usa el índice; con uno más corto, con solo un nombre o sin filtro, lee los
6.1 millones de filas: unos dos segundos por pedido, sea cual sea el radio. Cuatro pedidos así seguidos, hechos al probar,
bastaron para que la ruta contestara 500 durante unos segundos. El conector se diseñó para no hacerlo nunca: busca siempre por
códigos exactos, resuelve las palabras contra el clasificador del propio directorio y no busca las ocho actividades con más
de 100 mil establecimientos (abarrotes tardó 18 segundos). La ruta pública sigue como estaba.

**Decisiones que son del CEO.**
1. Publicarlo.
2. Las rutas que devuelven nombres de servidores públicos quedaron fuera del conector (siguen en la API). Abrirlas es suya.
3. Un índice por código y posición en la tabla del directorio haría rápida la búsqueda por cercanía, también en la ruta
   pública, y levantaría el límite de las ocho actividades. Es un cambio en una base de 6.1 millones de filas: no se hizo.

**Cómo se comprobó.** 222 pruebas (45 nuevas), `tsc` limpio. Los resultados, contra las interfaces del esquema oficial de las
cuatro revisiones: así apareció que el `id` de un pedido no puede ser nulo. El cliente oficial de MCP (SDK de TypeScript
1.24.3, que ya estaba en la máquina) conectado al conector en el motor de Cloudflare en local: saludo, lista, llamadas y
cierre sin errores. Las herramientas, contra los datos reales de producción, solo leyendo: los hospitales públicos más
cercanos al Zócalo en 1.3 segundos.

**Sin probar.** En producción. Con un asistente real (ChatGPT, Claude). Con un cliente oficial de la revisión vigente: el SDK
a la mano habla hasta 2025-11-25, y la vigente se probó con pedidos escritos según la especificación.

**Pendiente inmediato.** Con autorización: crear la tabla `uso_conector`, fusionar, desplegar y verificar en producción.
Después, en el sitio: decir que el conector existe (índice para asistentes y la página `/uso`).

## 2026-12-08 — El conector para asistentes, en producción; y el índice que hizo rápida la búsqueda por cercanía

**Autorización.** El CEO, el 8 de diciembre de 2026, a las preguntas numeradas del reporte (¿publico el conector?; ¿dejo fuera
las rutas con nombres de servidores públicos?; ¿hago el índice del directorio, en un cambio aparte?): «ok dale».

**El conector (UTC).** 11:50:56, tabla `uso_conector` creada en `datosmexico-api-plataforma`. 11:51:09, `#45` fusionado
(`75e240c`). 11:51:35, API desplegada, versión `0cecd3fa`. Este repositorio no tiene comprobaciones automáticas al fusionar:
la verificación en producción fue completa.

| Qué se comprobó en producción | Resultado |
|---|---|
| `server/discover` y `tools/list` | Las cuatro revisiones, las cuatro herramientas en su orden, con lo que la revisión vigente exige. |
| `lugares_cerca`, «hospitales del sector público» cerca del Zócalo | 1.1 s. El más cercano, el Hospital Dr. Gregorio Salas, a 690 m. Edición del directorio: 05/2026. |
| `bicicletas_cerca` | 0.25 s, con un dato de 5 segundos de antigüedad. |
| `buscar_datos` («¿tembló hoy?») y `consultar` | La ruta de sismos primero; la lectura, con su fuente y su dirección para citarla. |
| Lo que no se ofrece | Una ruta con nombres de personas, una latitud fuera de México: se dice, y por qué. |
| Errores del protocolo | Cabecera distinta: 400 y `-32020`. Versión que no se habla: 400 y `-32022`, con las que sí. Método que no existe: 404 y `-32601`. GET: 405. Origen que no es una dirección: 403. |
| Navegador | El permiso previo deja pasar POST y las cabeceras del protocolo; el permiso de origen sale una sola vez. |
| El cliente oficial de MCP (SDK 1.24.3) | Saludo, lista, llamadas, `ping` y cierre contra producción, sin errores. |
| La cuenta | Las llamadas de verificación no se contaron. Una llamada con otro nombre sí quedó escrita; era de prueba y se borró, así que la cuenta pública arrancó en cero. |
| Lo que ya existía | Trece rutas de la API, el documento público (259 rutas) y el permiso de solo lectura de la API, iguales. Las fuentes en vivo siguieron leyendo sin fallas y sus clases en el pulso no cambiaron. |

**Sin probar.** Con un asistente real: falta conectarlo en ChatGPT o en Claude y hacerle una pregunta.

**El índice del directorio.** `idx_ue_act_pos` sobre `unidades_economicas (codigo_act, latitud, longitud)`.
- Antes: se anotó el punto de restauración de la base (`000002dd-00000000-0000513b-cdecd599b747ad96446cf339dd9a2ee4`, 11:56:13).
  La base no cambia entre ediciones (cero escrituras en 24 horas), así que restaurarla no pierde nada.
- 11:56:24, la sentencia. A los 35 segundos la API de Cloudflare contestó un error: «D1 DB storage operation exceeded
  timeout which caused object to be reset» (código 7429). No se repitió. Al mirar la base, el índice estaba creado: la
  sentencia terminó del lado de la base aunque la respuesta venció. La base pasó de 3.82 a 4.02 GB.
- Comprobado: el índice tiene 6,138,075 entradas, una por establecimiento; la misma búsqueda da lo mismo por el índice viejo
  y por el nuevo (229 farmacias en un cuadro del Centro, mismos extremos) leyendo 2,502 filas en lugar de 67,920; la base lo
  elige sola para la búsqueda de la ruta («USING COVERING INDEX idx_ue_act_pos»), sin `PRAGMA optimize`, que en una tabla de
  este tamaño no se corrió. Los 2,775 hospitales generales públicos siguen ahí y las rutas del directorio responden.
- La ruta pública, en vivo: farmacias a 5 km, de 3.5 s a 0.19 s; abarrotes, de 18 s a 0.27 s.
- Costo: una fila escrita por cada fila indexada (6.1 millones, dentro de los 50 millones mensuales que incluye el plan o,
  si ya se hubieran gastado, unos 6 dólares) y 0.2 GB de almacenamiento.
- Los índices quedaron escritos en `src/denue/indices.sql`, con cómo se creó este.

**Lo que cambia en el conector (este cambio).** Ya no hace falta el tope de abundancia: `lugares_cerca` busca cualquier
actividad, también las ocho más abundantes. 222 pruebas.

**Lo que se vio y no se tocó.** La base del directorio leyó 972 millones de filas en 24 horas para 1,751 consultas: la ruta
pública, sin código exacto, recorre los 6.1 millones de filas. Un segundo índice, por posición, lo arreglaría. Es decisión
del CEO.

**Pendiente inmediato.** Con autorización: fusionar y desplegar este cambio. En el sitio, decir que el conector existe.

## 2026-12-08 — Vuelos del AICM: la octava fuente, escrita y probada con el tablero de verdad; sin publicar

**Qué es.** El tablero público de salidas y llegadas del Aeropuerto Internacional de la Ciudad de México
(`https://www.aicm.com.mx/pasajeros/vuelos`), leído completo cada 5 minutos: `src/vuelos/`. Responde lo que la gente
pregunta de un vuelo —¿va a tiempo?, ¿ya aterrizó?, ¿de qué sala sale?— y guarda lo que el tablero no guarda: en qué lectura
se vio cada cambio. Rama `fuente/vuelos-aicm`.

**Lo que se midió antes de escribir** (8 de diciembre de 2026, hora del centro). Cuarenta minutos con la primera página cada
2 minutos (21 lecturas, ninguna falla) y ocho lecturas completas de las 6:14 a las 9:30:
- La ventana va de unos 75 minutos atrás a unos 60 adelante: de 62 a 72 salidas en cuatro páginas y de 22 a 40 llegadas en dos.
- Trae la hora programada, no la real: un vuelo demorado conserva su hora y cambia de estatus. Cuatro estatus vistos:
  «A TIEMPO», «CERRADO», «ATERRIZO», «DEMORADO».
- Una salida pasó a «CERRADO» con una mediana de 7 minutos después de su hora; una llegada a «ATERRIZO», 5 después.
- Cada página le toma al servidor del aeropuerto unos 6 segundos. Con `busca=` en la dirección, WordPress redirige y cuesta un
  pedido más; sin el signo de igual, como en los enlaces del propio sitio, no.
- El sitio responde igual a un programa que se presenta con su nombre.

**Cómo quedó.**
- Una lectura es el tablero completo: la primera página de cada sentido y luego las demás, de dos en dos como mucho. Si una
  página falla, no se guarda nada.
- Cada vuelo es una fila (hora programada, sentido, número). Cada cambio de estatus, sala, terminal o ciudad queda con dos
  instantes: cuándo empezó la lectura anterior y cuándo terminó la que lo vio. Entre los dos ocurrió.
- Un vuelo se da por salido del tablero cuando falta en dos lecturas seguidas: mientras se leen las páginas el tablero se
  mueve y un vuelo puede cambiar de página sin ser visto.
- Solo se escribe lo que cambió: en una lectura sin novedades, una fila.
- Tres rutas: `/api/v1/vuelos/aicm` (el tablero de la última lectura), `/api/v1/vuelos/aicm/vuelo/{vuelo}` (cada aparición de
  un vuelo y sus cambios) y `/api/v1/vuelos/aicm/dia` (un día: vuelos, demorados, y los minutos entre la hora programada y la
  lectura que vio cerrar cada salida y aterrizar cada llegada; lo visto después de un hueco de lecturas no entra).
- Por evento y sin latencia declarada: fuera de clase. El conector para asistentes la encuentra sola, porque su índice sale
  del documento de la API; se agregó el puente de «avión» y «aerolínea» hacia «vuelo».

**Cómo se comprobó.** 245 pruebas (22 nuevas, con un aeropuerto de mentira y dos recortes del tablero real), `tsc` limpio.
Cinco lecturas de verdad entre las 15:48 y las 16:00 UTC, todas correctas: dos con `pruebas/en-vivo-vuelos.mjs` y tres dentro
de workerd con el disparador 16 segundos tarde. De 97 a 105 vuelos en cinco a siete páginas, de 21 a 30 segundos cada una,
nunca más de dos pedidos abiertos. Entre dos lecturas seguidas: seis vuelos entraron, AM614 pasó a «CERRADO» y AA2006 a
«ATERRIZO».

**Decisiones que son del CEO.**
1. Publicarla. El sitio del AICM no tiene términos de uso y su `robots.txt` solo excluye `/wp-admin/`, pero su pie dice
   «© 2026 AICM. Todos los derechos reservados». La ficha lo dice tal cual.
2. La cadencia. Cada 5 minutos son entre 1,700 y 2,000 páginas al día, y de cada 5 minutos unos 45 segundos de trabajo del
   servidor del aeropuerto. Cada 10 minutos costaría la mitad y dejaría cada cambio acotado en 10 minutos.

**Sin probar.** Desde la red de Cloudflare. La tarde y la noche (más páginas: con siete, la lectura termina hacia el segundo
45 del minuto), la madrugada (a la 1:10 el sitio decía estar en mantenimiento), el cruce de la medianoche y otros estatus. Un
observador ligero sigue tomando una lectura cada media hora hasta la madrugada del 9 de diciembre para verlo.

**Visto de paso, sin tocar.** workerd avisa que la cabecera `user-agent` de la fuente de aeronaves por día lleva un carácter
que no es ASCII («el día publicado»).

**Pendiente inmediato.** Con autorización: crear las tablas de `src/vuelos/schema.sql` en la base `datosmexico-api-plataforma`,
fusionar, desplegar y verificar en producción. Después, la página en el sitio.

## 2026-12-08 — Vuelos del AICM: las decisiones del CEO

**Autorización.** El CEO, el 8 de diciembre de 2026, a las preguntas numeradas del reporte (¿publico la fuente de vuelos, con
el aviso de derechos del pie del sitio a la vista?; ¿cada 5 minutos o cada 10?; ¿publico `#46`?; ¿creo el segundo índice del
directorio?): «sin derechos de aicm, no es necesario, si dale ok».

**Cómo se leyó.** La fuente se publica. La ficha no reproduce el aviso de derechos del pie del sitio. Lee cada 5 minutos, que
era lo recomendado. Sí a `#46` (fusionado a las 17:44:39 UTC, `284b181`) y al segundo índice del directorio, que va después y
aparte.

**Qué dice ahora la ficha.** Lo que se comprobó: el sitio del AICM no publica condiciones ni una licencia para reutilizar el
tablero, no tiene página de términos de uso y su `robots.txt` solo excluye `/wp-admin/`. Se usa con crédito a la fuente.
245 pruebas con `#46` ya dentro, `tsc` limpio.

**Pendiente inmediato.** Crear las tablas de `src/vuelos/schema.sql` en `datosmexico-api-plataforma`, fusionar, desplegar y
verificar en producción. Después, el segundo índice del directorio y la página en el sitio.

## 2026-12-08 — Vuelos del AICM y `#46`, en producción; el segundo índice del directorio no se creó, y por qué

**Lo que se hizo (UTC).** 17:44:39, `#46` fusionado (`284b181`). 17:45:41, las tres tablas de `src/vuelos/schema.sql`, creadas
en `datosmexico-api-plataforma`. 17:45:53, `#47` fusionado (`cec8d5d`). 17:46:29, API desplegada, versión `8e9d90cd`. Este
repositorio no tiene comprobaciones automáticas al fusionar: la verificación en producción fue completa. El observador de
media hora se detuvo antes del despliegue: lo que el tablero haga de tarde, de noche y de madrugada queda desde ahora en el
registro de la fuente.

| Qué se comprobó en producción | Resultado |
|---|---|
| La primera lectura, desde la red de Cloudflare | De 17:50:15 a 17:50:42 (27.1 s): 49 salidas y 62 llegadas en 7 páginas. |
| La segunda | De 17:55:15 a 17:55:42 (26.9 s): 50 salidas y 64 llegadas en 7 páginas. Entraron 5 vuelos y hubo 4 cambios: AM1051 y VB1323 pasaron a «ATERRIZO», AM1048 y VB1182 a «CERRADO», cada uno con sus dos instantes (17:50:15 y 17:55:42). |
| `/api/v1/vuelos/aicm` | El tablero de la última lectura, con su antigüedad en segundos; el filtro de llegadas demoradas dio cuatro vuelos. |
| `/api/v1/vuelos/aicm/vuelo/AM1051` | Su entrada al tablero y su paso a «ATERRIZO», con la lectura de cada uno. Un número mal escrito: 422, con el ejemplo. |
| `/api/v1/vuelos/aicm/dia` | 50 salidas y 66 llegadas vistas; 7 demorados; dos cierres y dos aterrizajes medidos. Un día mal escrito: 422. |
| El catálogo de fuentes | Ocho fuentes. La de vuelos: escalón 2, por evento, sin latencia declarada, una lectura cada 5 minutos, y la licencia como quedó decidida. |
| El pulso | La ficha existe y la comprobación responde. A los seis minutos su clase era `sin-ventana`; con la primera hora de lecturas, a las 18:51, el pulso la fijó en `fuera-de-clase`, y su comprobación coincide con lo reportado. |
| El documento de la API | 262 rutas; las tres de vuelos, dentro. |
| El conector, con el cliente oficial de MCP | «¿Ya aterrizó mi vuelo en el aeropuerto de la Ciudad de México?» da primero `/api/v1/vuelos/aicm`, y `consultar` la lee. `lugares_cerca` con abarrotes en Guadalajara, que antes topaba: 0.9 s, sin error. Farmacias y hospitales públicos cerca del Zócalo: menos de 0.1 s. |
| Lo que ya existía | Las otras seis fuentes activas siguieron leyendo sin una falla y sus clases en el pulso no cambiaron. |

**El segundo índice del directorio no se creó.** Estaba autorizado, pero la razón con que se propuso era equivocada, y se
detuvo antes de escribir nada. La entrada anterior decía que la base del directorio leía cientos de millones de filas porque
la ruta de cercanía, sin código exacto, recorre todo el directorio, y que un índice por posición lo arreglaría. Al ir a
crearlo, la base contestó «D1 DB is overloaded» y se miró qué la cargaba (`wrangler d1 insights`, las doce consultas más
pesadas de cada periodo):

| Qué recorre el directorio completo | Últimos 7 días | Últimas 24 horas |
|---|---|---|
| El listado por código corto (`codigo_act LIKE`), la cuenta y la página | 891 consultas, 4,244 millones de filas (54 %) | — |
| El listado por nombre (`q`), la cuenta y la página | 472 consultas, 2,696 millones (34 %) | 170 consultas, 1,031 millones (88 %) |
| La cercanía sin código exacto | 11 consultas, 68 millones (0.9 %) | 10 consultas, 61 millones (5 %) |

El índice por posición habría costado 6.1 millones de filas escritas y 0.2 GB para aliviar menos del 1 % de la carga de la
semana. La sobrecarga duró alrededor de un minuto; la base volvió sola. La corrección quedó también en `docs/CONECTOR.md`.

**Lo que sí la arreglaría.** El código corto, sin índice nuevo: pedirlo como un rango (`codigo_act >= '4641' AND codigo_act
< '4642'`) deja que la base use el índice que ya tiene. Comprobado con `EXPLAIN QUERY PLAN`, sin ejecutar nada: la cuenta
pasa de recorrer el índice entero a leer solo las filas de ese código. La página, además, tiene que ordenar lo que encuentra:
con un código de dos dígitos puede no convenir y hay que medirlo antes. El nombre es otra cosa: buscar «contiene» no usa
ningún índice, y cada pedido recorre el directorio dos veces. Las salidas son un índice de texto o dejar de contar el total
exacto en esas búsquedas. Es decisión del CEO.

**La primera hora (17:50 a 18:55 UTC).** 14 lecturas, ninguna falla. De 100 a 114 vuelos en 6 o 7 páginas, de 17.8 a 27.1
segundos cada una. Entraron 52 vuelos, salieron 48 y hubo 53 cambios: 22 llegadas pasaron de «A TIEMPO» a «ATERRIZO» y 18
salidas a «CERRADO»; 2 vuelos pasaron a «DEMORADO», 4 demorados aterrizaron o cerraron y 1 volvió a «A TIEMPO»; 6 cambios de
sala. Las demás fuentes, sin una falla en esa hora.

**Pendiente.** La tarde, la noche, la madrugada y el cruce de la medianoche, en el registro. La página de vuelos en el sitio
está escrita y espera validación visual (`datos-mexico-site#205`); la ficha del protocolo, en `datos-mexico-dpm`.

## 2026-12-08 — Aeronaves en vivo, a pedido: cómo hacer de clase los vuelos sin gastar (rama `aeronaves/en-vivo`, sin fusionar)

Lo pidió el CEO ese día, con el tablero del aeropuerto ya en producción: «antes de publicar creo podemos mejorar tanto el
grafico como la frecuencia de los datos para que sean verdaderamente de DPM DPMS DPS etc […] sin gastar obvio y siendo
eficiente», y después, con dos capturas de un mapa comercial de vuelos: «genuinamente quisiera este a ese nivel o mejor y
gratis sin anuncions diciendo aerolinea etc todo».

- **Lo que se concluyó.** El tablero no puede ser de clase (no dice cuándo cambia y leerlo cada minuto sería abusar de su
  servidor). La señal de cada aeronave sí. La red que ya se usa da 1,000 pedidos al día con su llave gratuita: alcanzan para
  DPM solo si se lee mientras alguien mira. DPS pide una antena propia o un plan de paga, y no se presume.
- **Lo que se hizo.** Un objeto durable (`AeronavesEnVivo`) que lee cada 20 segundos mientras alguna página mira y entrega
  por WebSocket; la latencia se mide con la regla estricta (lo más viejo que la persona tuvo en pantalla). Aerolínea, modelo
  y ruta habitual salen de una tabla de dominio público, guardada en el Worker. Detalle en `docs/FUENTES-EN-VIVO.md`, «La
  novena fuente».
- **Evidencia.** `npm test`: 259 pruebas, todas correctas (245 antes). Entre las nuevas: una hora con alguien mirando y el
  pulso de producción fija DPM, con la comprobación coincidiendo; dos lecturas fallidas seguidas y el dato sale de clase
  solo. Con aeronaves de verdad, en `wrangler dev`: 17 lecturas sin falla, latencia mediana 30.4 s y máxima 35.4 s.
- **Lo que cambia al desplegar.** Una clase nueva de objeto durable (migración `aeronaves-en-vivo-v1`), tres rutas de lectura
  y una de WebSocket, y un reporte más al pulso por minuto (no hace nada sin entregas). `aeronaves-centro` deja de poder
  encenderse con solo poner la llave.
- **Pendiente.** La llave de adsb.lol, que pide el CEO por formulario. El visto bueno del CEO para fusionar y desplegar.

## 2026-12-08 — El tablero nacional de vuelos: 35 aeropuertos, sin llaves ni permisos (rama `vuelos/nacional`, sin fusionar)

Al ver el mapa hecho con la señal de las aeronaves, el CEO descartó pedir la llave de la red y pidió armarlo con los tableros
de los aeropuertos, como se hace con el AICM, para todo México. Se evaluaron los sitios de ASUR, GAP, OMA y los demás (tabla en
`docs/FUENTES-EN-VIVO.md`): los tres grupos piden autorización escrita para republicar. Decisión del CEO: se publica, con
crédito a cada aeropuerto, como parte de la iniciativa de datos abiertos del observatorio; sin cartas de permiso, sin antena
por ahora, y aceptando que la posición de cada avión sea una estimación.

- **Lo que se hizo.** Un lector por grupo, el emparejamiento de la salida de un vuelo con su llegada en el otro aeropuerto, y
  la ruta `/api/v1/vuelos/mexico`. Los tableros se leen solo mientras alguien mira. La posición de cada avión es una
  estimación con las dos horas, y cada respuesta lo dice.
- **Lo que no se hizo, y por qué.** No se sacan posiciones de buscadores ni de rastreadores comerciales: están protegidos
  contra robots y esas protecciones no se evaden. Las lecturas siguen identificadas como el observatorio.
- **Evidencia.** `npm test`: 276 pruebas, todas correctas (259 antes). Primera lectura completa de verdad: 35 aeropuertos de
  35, 874 vuelos en los tableros, 203 en el aire.
- **Pendiente.** El visto bueno del CEO para fusionar y desplegar (crea la tabla `vuelos_mx_tableros`). La rama sale de
  `aeronaves/en-vivo` y lleva sus cambios; lo de la señal de las aeronaves queda apagado mientras no haya llave.

## 2026-12-08 — El tablero nacional: medir para mejorar, y su entrada al Protocolo DPM (rama `vuelos/nacional`, sin fusionar)

El CEO pidió mejorar la calidad en serio y que el dato entre al protocolo. Se midió antes de cambiar nada.

- **Cuánto se equivoca la posición estimada.** Contra la posición real de 47 de esos vuelos: 140 km de mediana, y el dibujo
  iba 5 minutos atrasado. La causa eran las horas, no la ruta: la hora programada de llegada va adelantada (32 minutos en el
  AICM). Se cambió la cuenta para que mande la salida y la física del vuelo. Vuelto a medir con 46 vuelos: 116 km de mediana,
  65 cuando el origen dijo que despegó, 58 con los dos tableros; sin atraso.
- **Qué puede ser de clase.** Solo ASUR le pone hora a cada despegue y a cada aterrizaje. Se leyó Cancún y Mérida cada 30
  segundos durante 45 minutos: 2 de 2 despegues y 2 de 5 aterrizajes se vieron dentro del minuto; los otros tres aterrizajes,
  entre 2 y 9 minutos después de la hora que el tablero les puso. Entra al protocolo como `vuelos-asur-entrega`, medido de
  extremo a extremo; la clase la fija el pulso, y con esos números será fuera de clase en las horas con un aviso tardío.
- **Lo que se hizo.** Lectura cada 30 segundos donde hay un vuelo por salir o por llegar (solo mientras alguien mira), los
  avisos de despegue y aterrizaje, su entrega por WebSocket y su reporte al pulso.
- **Evidencia.** `npm test`: 285 pruebas, todas correctas (276 antes).
- **Lo que sigue.** Aprender del archivo diario el camino de verdad de cada ruta, y medir cada noche el error del día.

## 2026-12-08 — El camino de verdad de cada ruta (rama `vuelos/nacional`, sin fusionar)

Aceptado por el CEO: que el mapa deje la línea recta y dibuje cada vuelo por donde suelen ir los de su ruta.

- **De dónde se aprende.** Del archivo diario de adsb.lol (ODbL 1.0, sin llave), el mismo de `aeronaves-dia`: 6,326 vuelos de
  aerolínea del 6 y el 7 de diciembre, 851 rutas. De cada ruta: cuánto se aparta de la línea recta en 24 tramos, su velocidad
  de crucero y, de 75, cuánto dura de pista a pista. `scripts/rutas_reales.mjs` y `src/vuelos/camino.ts`.
- **Lo que se vio.** De la Ciudad de México a Cancún, hasta 80 km al sur de la línea recta. A Tijuana se va a 765 km/h y se
  vuelve a 934: la duración ya no sale de una velocidad fija.
- **Medido contra posiciones reales.** El error de la estimación quedó entre 70 y 90 km de mediana según la hora (116 antes;
  140 al principio), y el desvío lateral en 22 km (46 antes). En los mismos vuelos, por la línea recta habrían sido 74 km y por
  el camino aprendido fueron 59.
- **Cada noche.** La corrida de `aeronaves-dia` deja además el archivo de rutas del día. Regenerar el modelo sigue a mano.
- **Evidencia.** `npm test`: 295 pruebas, todas correctas (285 antes).

## 2026-12-09 — El tablero nacional de vuelos, en producción

**Autorización.** El turno anterior pedía dos cosas al CEO: el «validado» del mapa y la orden de publicar `#50` y después
`datos-mexico-site#207`. Respondió «go dale». Se leyó como las dos, y solo para vuelos: `#48`, `datos-mexico-site#204` y
`datos-mexico-dpm#22` no se tocaron.

**Antes de publicar.** Se revisó que no hubiera atribución a IA en los commits, títulos, descripciones ni contenido de las
propuestas. Un ajuste: el paso de rutas de `aeronaves-dia` ya no puede detener la publicación del día si falla (`79a867a`).
`wrangler deploy --dry-run`: 5,088 KiB (1,923 comprimido). Versión que estaba en producción: `8e9d90cd`.

**La API.** 01:55:04 UTC: tabla `vuelos_mx_tableros` creada en `datosmexico-api-plataforma`. 01:55:24: fusionado `#50`
(`73b5c29`). El repositorio no tiene checks: la verificación completa en producción era obligatoria. Las 295 pruebas
corrieron sobre el commit de `main` y después `npm run deploy`: versión `5dc000bb`, arranque en 157 ms, con los objetos
durables `AeronavesEnVivo` (apagado: no hay llave) y `VuelosEnVivo`.

**Evidencia en producción.** Antes, `/api/v1/vuelos/mexico` y `/api/v1/vuelos/entrega` respondían 404. Después responden 200
las cuatro rutas nuevas. Siguen en 200 el tablero del AICM, las fuentes, el pulso, aeronaves, clima, barcos, censo, ANUIES y
el conector con sus cuatro herramientas. Las lecturas automáticas siguieron sin fallas, salvo una de `barcos-veracruz` (el
servidor del puerto respondió 525, como otras veces).

**Con alguien mirando.** Un navegador de verdad desde las 02:00:36 UTC. ASUR (9 aeropuertos) y OMA (13) quedaron leídos en el
primer minuto. GAP (12), entre las 02:02:34 y las 02:08:41. En once minutos: 25 lecturas, 499 pedidos, ninguna falla; de
115 a 142 vuelos en el aire.

**El pulso.** `vuelos-asur-entrega` quedó declarado con el primer reporte. Primer aviso con hora del aeropuerto: el
tablero de Veracruz le puso las 01:49 al despegue de un vuelo y lo dio por despegado entre las 02:02:02 y las 02:02:32:
814 segundos de la hora del tablero a la pantalla. Clase de esa hora: fuera de clase. Es lo que la medición de la víspera
anticipaba, y el CEO lo sabía antes de publicar.

**El sitio.** 02:05:12 UTC: fusionado `datos-mexico-site#207` (`7b3e48a`); su compilación y la «Verificación después del
despliegue» pasaron (02:09:16). Revisado en datosmexico.org/vuelos, en escritorio y en celular: el mapa, la ficha de un vuelo
(con el camino de 30 vuelos de verdad), los datos de abajo (35 de 35 aeropuertos leídos), sin errores de página y sin
desborde a lo ancho. La portada, `/clima`, `/uso`, `/barcos` y `/llms.txt` responden 200.

**Lo que enseñó.**
- **El primer llenado de GAP tarda ocho minutos.** Cada lectura tiene un tope de 40 pedidos; ASUR y OMA, que se leen cada
  30 y 60 segundos, se llevan casi todo, y a GAP le toca un aeropuerto por lectura. Quien llega después de un rato sin
  nadie mirando ve primero dos tercios de los aeropuertos. Pendiente: vaciar ese atraso en lecturas seguidas.
- **Antes del primer reporte, la página pedía al pulso un dato que no existía** y el navegador lo anotaba como error (404).
  Pasó una vez, en la publicación; con el dato declarado ya no ocurre.
- **`/api/v1/catalogo/datasets` es lenta.** Recién desplegado dio un 500 y un tiempo agotado; después, 200 en 9 a 16
  segundos. Este cambio no toca esa ruta. Pendiente: ver por qué tarda.

## 2026-12-09 — El primer llenado del tablero nacional, arreglado y en producción

**Autorización.** El reporte de la publicación traía la propuesta `#51` y la pregunta de si se desplegaba. El CEO respondió
«Dale con el arreglo».

**El arreglo.** El tope de 40 pedidos por lectura se repartía por lo más que cada aeropuerto podía costar (GAP, 12; ASUR, 4),
y casi todos cuestan 2. Ahora se reparte por lo que costó leer cada uno la última vez, y si alguno cuesta más de lo esperado,
los que ya no caben esperan a la lectura siguiente. No cambia la base de datos ni cada cuánto se lee cada aeropuerto.

**En `main` y en producción.** 02:23:03 UTC: fusionado `#51` (`db7005d`); el repositorio no tiene checks. 298 pruebas sobre el
commit de `main` y `npm run deploy`: versión `ece24185` (la anterior, `5dc000bb`), arranque en 124 ms.

**Evidencia en producción.** Las rutas de vuelos, el tablero del AICM, las fuentes, el pulso, clima, aeronaves, barcos y el
conector responden 200. Había una persona mirando desde las 02:21 UTC, después de diez minutos sin nadie. Con el código
anterior, GAP entró de a un aeropuerto por lectura (02:22:47 y 02:23:15). Con el nuevo, desplegado a las 02:23:37, entraron
seis en la lectura de las 02:23:44 y los cuatro que faltaban en la de las 02:24:14: los 35 aeropuertos al día 40 segundos
después del despliegue, sin una falla. ECOBICI y las lecturas de asistentes siguieron sin fallas.

**Sin medir.** Un arranque en frío completo con el código nuevo (desde que llega la primera persona): el despliegue cayó a
media lectura de alguien que ya miraba. En la prueba son tres lecturas.

## 2026-12-09 — La portada con el mapa de vuelos, y los pendientes cerrados

**Autorización.** El CEO pidió que el mapa de vuelos reemplazara a la tarjeta de aeronaves de la portada, o se integrara con
ella. Con la propuesta y sus capturas a la vista respondió: «ok publica Y adelante con lo que recomiendes para no dejar
pendientes». Se leyó como la orden de publicar la portada y de cerrar, con el criterio de quien ejecuta, los tres pendientes
que el reporte anterior le había listado: la ficha del protocolo, el conector en `/uso` y esta bitácora. La validación
visual de `/uso` la hizo quien ejecuta, con capturas, y así se le reportó.

**La portada (`datos-mexico-site#208`, `fb98b98`, 02:52:28 UTC).** La tarjeta de aviación de la portada es el mapa de vuelos
en vivo, y la que estaba (los corredores de un día entero, medidos por antenas) pasó a `/vuelos` como puerta a `/aviones`.
Se lee solo mientras alguien mira, y en la portada mirar es tener la tarjeta en pantalla: en producción, «mirando» pasó de 1
a 2 con la tarjeta a la vista y volvió a 1 al subir; antes de bajar, el mapa no está montado y no hay pedidos. Al entrar a la
vista con un tercio de la tarjeta, el dibujo repasa los últimos 25 minutos en segundo y medio: el 12.6 % del lienzo cambia en
0.4 segundos. La compilación y la verificación después del despliegue pasaron (02:57:00). Revisado en datosmexico.org, en
escritorio y en celular: la primera pantalla (sin cambios), la tarjeta, `/vuelos` y `/aviones`; sin errores de página y sin
desborde a lo ancho.

**La ficha del protocolo (`datos-mexico-dpm#22`, `b2f297e`, 03:00:39 UTC).** Con `vuelos-aicm`, `vuelos-asur-entrega` y las
clases de la lectura del pulso de las 02:59 UTC: `clima-entrega`, DPS; `ecobici-estaciones` y `asistentes-lecturas`, DPM.
`vuelos-asur-entrega` sigue fuera de clase: en su última hora, un tablero dio por despegado un vuelo 37 minutos después de
la hora que él mismo le puso.

**El conector en `/uso` (`datos-mexico-site#204`, `2c3a879`, 03:06:47 UTC).** Al día con `main`. Un ajuste antes de fusionar:
mientras el conector no tenga llamadas, la cuenta se dice con una frase y no con tres ceros. Compilación y verificación
después del despliegue, correctas (03:12). En producción: la sección del conector, su cuenta y `llms.txt` con la dirección.

**Un cabo suelto, a la vista.** `aeronaves-entrega` quedó declarado en el pulso con el despliegue del tablero nacional,
aunque su fuente está apagada (no hay llave, y se decidió no pedirla): `src/aeronaves/pulso.ts` declara cada hora sin mirar
si la fuente está activa. En el pulso aparece «sin ventana», y la ficha lo dice. El pulso no tiene cómo dar de baja un
dato; quitarlo es borrar su fila a mano, y eso no se hizo. Pendiente: que el CEO decida si se queda así o se borra.

**Sin medir.** Un arranque en frío completo del tablero nacional con el reparto nuevo: cada vez que se intentó había alguien
mirando.

## 2026-12-09 — El arranque en frío del tablero nacional, medido

Quedaba sin medir. A las 03:16 UTC nadie miraba desde hacía cinco minutos y medio y los 34 aeropuertos estaban vencidos
(ASUR y OMA, leídos hacía 6 minutos; GAP, hacía 10 u 11). Un navegador de verdad abrió la portada y bajó a la tarjeta de
vuelos a las 03:16:11. Según `vuelos_mx_tableros`: OMA quedó leído desde las 03:16:17 y ASUR desde las 03:16:19, en la primera
lectura; cuatro aeropuertos de GAP, a las 03:16:48, en la segunda; los otros ocho, entre las 03:17:11 y las 03:17:14, en la
tercera. **Los 34, en 63 segundos y tres lecturas**, como en la prueba. Con el reparto anterior, el primer llenado de GAP
había tardado ocho minutos.

## 2026-12-09 — El catálogo deja de contar en cada consulta, y el dato apagado lo dice en el pulso (rama `catalogo/cuentas-guardadas`)

**Autorización.** Al CEO se le preguntaron dos cosas: si el dato apagado se borraba del pulso o se dejaba marcado, y si se
arreglaba la lentitud del catálogo. Respondió «adelante con lo que recomiendes». Lo recomendado y hecho: no borrar a mano el
registro del pulso, marcar el dato como apagado en su propia declaración, y arreglar el catálogo.

**El catálogo.** `/api/v1/catalogo/datasets` tardaba de 9 a 16 segundos, y recién desplegado llegó a dar un 500. La causa:
contaba las filas de cada tabla de cada base, una base tras otra, en cada consulta que caía en un proceso nuevo; el caché
era por proceso. Contar es recorrer la tabla entera, y varias tienen millones de filas. Ahora las cuentas y el corte de cada
conjunto se guardan en `catalogo_conteos` (`src/catalogo/schema.sql`, `src/catalogo/conteos.ts`): vigentes un día (diez
minutos en lo que cambia cada minuto), y cuando vencen se responde con lo guardado y se vuelve a contar después de
responder, una sola vez aunque lleguen varias consultas. Cada conjunto dice de cuándo son sus cuentas (`contado_en`). La
primera vez se cuenta todo a la vez y no en fila.

**El dato apagado.** `aeronaves-entrega` quedó declarado en el pulso el 9 de diciembre aunque su fuente no opera. No se borra:
el pulso no tiene baja de datos, y quitar a mano una fila del registro de un protocolo que existe para que nada se diga sin
respaldo es justo lo que no debe hacerse. Desde ahora, con la fuente apagada, la propia declaración lo dice en su nombre y
en su fuente; si algún día hay llave, vuelve sola a la de siempre.

**Evidencia.** `npm test`: 304 pruebas, todas correctas (298 antes). `tsc --noEmit` y `wrangler deploy --dry-run`, sin errores.

**Sin probar.** En producción.

## 2026-12-09 — El catálogo, en producción: la siembra falló dos veces, y por qué ya no se cuenta todo de golpe

**En `main` y en producción.** 03:28:41 UTC: tabla `catalogo_conteos` creada. 03:28:57: fusionado `#53` (`76ebb1e`); el
repositorio no tiene checks. 304 pruebas sobre el commit de `main` y `npm run deploy`: versión `57c47285`.

**Lo que pasó al sembrar.** La primera consulta contó los quince conjuntos a la vez y falló a los 6.3 segundos con un 500;
alcanzó a guardar trece. La segunda falló en 0.15 segundos. La tercera contó los dos que faltaban (ENIGH, 133 tablas, y el
banco de indicadores del INEGI) y respondió bien en 4.9 segundos. Desde entonces: 200 en 0.18 a 0.26 segundos, con los quince
conjuntos, 311 tablas y 62,366,735 filas. El esquema de un conjunto, 200 en 0.5 segundos; uno que no existe, 404.

**El error fue mío.** Contar todo a la vez era la manera de que la primera vez no tardara, y fue justo lo que sobrecargó
las bases. Y lo mismo iba a pasar cada día, al vencer todas las cuentas juntas. Corregido en la rama
`catalogo/recuento-suave`: lo que falta se cuenta un conjunto tras otro, y de lo vencido se vuelve a contar uno solo por
consulta, el que más lo necesita. Lo demás se responde con lo guardado, que dice de cuándo es.

**Evidencia.** `npm test`: 304 pruebas, todas correctas.

**Sin ver todavía.** `aeronaves-entrega` se declara una vez por hora, en el minuto 27: su marca de «apagado» aparece en el
pulso a partir de las 04:27 UTC.

## 2026-12-09 — El catálogo, corregido y medido en producción

**En `main` y en producción.** 03:32 UTC: fusionado `#54` (`0c43502`); el repositorio no tiene checks. 304 pruebas sobre el
commit de `main` y `npm run deploy`: versión `e8693999` (la anterior, `57c47285`).

**Evidencia.** El catálogo responde 200 en 0.13 a 0.8 segundos (antes, de 9 a 16), con los quince conjuntos. Las rutas de
vuelos, el tablero del AICM, las fuentes, el pulso, clima, aeronaves, barcos y el conector responden 200; las lecturas
automáticas, sin una falla en la última hora.

**El recuento de lo vencido, visto.** Sismos y clima, que cambian cada minuto, vencieron a las 03:39:31. La consulta de las
03:39:42 respondió con lo guardado y volvió a contar solo sismos (03:39:43); la de las 03:39:51, solo clima; la de las
03:39:59 ya traía las dos cuentas nuevas (clima pasó de 303,535 a 303,540 filas). El DENUE, con 22 millones de filas, no se
tocó: sus cuentas valen un día.

**Sin ver todavía.** La marca de «apagado» de `aeronaves-entrega` en el pulso: se declara en el minuto 27 de cada hora, así
que aparece a partir de las 04:27 UTC. Y el recuento de un conjunto grande al vencer su día.

## 2026-12-09 — La entrada del mapa de vuelos, publicada; y la marca de «apagado», vista en el pulso

**Lo que pidió el CEO.** Que en los primeros segundos, «aunque sea simulado», los aviones se vieran con más movimiento, y que
la animación se viera de primera. Al verla en la máquina de desarrollo pidió dos segundos más, y con eso la dio por buena.
La orden de publicar llegó aparte: «Publica».

**Lo que se publicó (`datos-mexico-site#209`, `26f904c`, 04:53:16 UTC).** Al quedar a la vista, el mapa repasa la última hora
en unos seis segundos: cada vuelo recorre su ruta como una estela de luz (de 40 minutos de largo, a lo más), los aviones
entran de oeste a este, cada uno da un destello al llegar y la estela se recoge a la de siempre; los rótulos aparecen al
final. Mientras dura, un letrero dice lo que es: «repaso de la última hora». Es un repaso acelerado de por dónde venía cada
vuelo según sus horas; después, todo queda como estaba. En la tarjeta de la portada ocurre cada vez que entra a la vista;
en `/vuelos`, al cargar. Con «reducir movimiento» no hay repaso.

**Evidencia en producción.** La compilación y la verificación después del despliegue pasaron (04:58). En datosmexico.org, en
la tarjeta de la portada: el 9 % del lienzo cambia en el primer medio segundo, el movimiento sigue hasta los 8.6 segundos y
a los 10 ya está asentado; el letrero se ve mientras dura el repaso y se va. En `/vuelos`, la entrada arranca al cargar, con
su letrero. Sin errores de página y sin desborde a lo ancho.

**La marca de «apagado», vista.** A las 04:59 UTC el pulso ya dice de `aeronaves-entrega`: «…entregadas a quien las mira
(apagado)», con su porqué en la fuente. Sigue «sin ventana».

**El tablero nacional, en sus primeras tres horas.** 257 lecturas y 4,761 pedidos a los aeropuertos, con una sola falla, que
se recuperó sola en la lectura siguiente: los 35 aeropuertos, leídos bien.


## 2026-12-09 — Protocolo 0.7.0 en el pulso: el ritmo de cada dato y su toma (rama `dpm/ritmo-y-toma`)

**Lo que pidió el CEO.** Que el protocolo diga, además de qué tan fresco llega un dato, cuántos datos trae y dónde se
conecta cualquiera para recibirlo; y que quede la estructura funcionando, sin diseño todavía. La medida de la frescura no
cambia.

**Lo que cambia en el pulso.**
- **Toma** (`toma_url` en el catálogo, https o wss; `src/dpm/schema_0_7.sql`): la dirección pública donde cualquiera recibe
  el dato. Es opcional y no interviene en la clase. Una dirección sin cifrar se rechaza con 422.
- **Ritmo**: cuántos datos por segundo trajo el dato mientras fluyó, en la misma hora de su clase. De cada resumen puntual
  se toman los eventos, si los hubo, o las observaciones nuevas; la suma se divide entre los segundos de los minutos que
  reportaron. Se calcula al leer la ficha, con una consulta más por dato; no toca la evaluación de clases.
- **`GET /dpm/v1/tomas`**: un renglón por dato con toma, con su clase, su ventana y su ritmo, y cuántos no la publican.
- `toma` y `ritmo` salen también en `/dpm/v1/datos/{sistema}/{dato}` y en `/dpm/v1/estado`. `PROTOCOLO_VERSION` = 0.7.0.
- Los datos del observatorio que tienen ruta pública declaran su toma: los siete del molde (`ruta_toma` en su ficha) y, por
  fuera de él, `clima-capitales`, `clima-estaciones` y `sismos-ssn`. Las entregas en vivo (`clima-entrega`,
  `vuelos-asur-entrega`, `aeronaves-entrega`) quedan sin toma: su enchufe solo atiende a las páginas del observatorio.

**Evidencia.** 313 pruebas, nueve nuevas en `pruebas/dpm-ritmo-toma.test.mjs` contra el pulso cargado en memoria: la toma se
declara, se publica y se puede quitar; el ritmo sale de eventos u observaciones, no se diluye con los minutos sin reporte,
no cuenta lo tardío y se conserva con la hora de la clase cuando el dato deja de entregar; `/tomas` y `/estado` lo dicen.
Dentro de workerd, con una base local nueva y un sistema de prueba: declarar con toma (200), toma sin cifrar (422), un
resumen con 128 eventos y cero observaciones (aceptado, puntual), `/tomas` y `/estado` con la versión 0.7.0.

**Publicado el 2026-12-10, 01:21 UTC** (go de David en ese turno: «Sí, publica todo»). Orden: texto de la norma
(`datos-mexico-dpm#26`) → este cambio (#57, `62ee9f8`) → migración `schema_0_7.sql` aplicada a `datosmexico-api-dpm` (dos
columnas nuevas; antes se comprobó que no existían y que el pulso seguía respondiendo con ellas y el código anterior) →
deploy desde la copia principal (versión `ff9990e0-a37f-42c1-bfa2-e2b60004e637`). Los repositorios no tienen revisiones
automáticas, así que la revisión se hizo a mano en producción: `/dpm/v1/estado` dice 0.7.0 y trae `ritmo` y `toma` por
dato; `/dpm/v1/tomas`, las fichas de los cuatro sistemas, historial, comprobaciones, insignias, usuarios y OpenAPI
responden 200; los reportes de Datos México y ReparaCDMX siguieron entrando y la evaluación por minuto siguió corriendo
(último reporte y última evaluación posteriores al deploy). Las fuentes del observatorio se volvieron a declarar solas, cada
una en su minuto de la hora, y a las 02:13 UTC el pulso listaba doce tomas (diez del observatorio y dos de BPM
Stream, que ese mismo día declaró `emision-en-vivo`; con una persona oyendo un set, el pulso le dio a la emisión clase DPS a las 01:42 UTC
y a los latidos clase DPM a las 01:48 UTC).

**Pendiente.** Abrir a terceros las entregas en vivo del observatorio (hoy solo a sus páginas) para que también tengan toma;
enseñar el ritmo y la toma en `datosmexico.org/dpm`.

## 2026-12-10 — La serie del pulso: lo que llegó minuto a minuto, el día por horas y los cambios de clase (rama `dpm/serie`)

**Para qué.** Las vistas en vivo del protocolo (la serie de láminas «La telaraña», todavía en boceto) pintaban cada dato con
el promedio de su última hora (`ritmo`). Con eso una luz no era un dato real, y no había forma de ver el día: cuándo fluye
un dato, cuándo calla, a qué hora cambió de clase. El pulso ya tenía todo eso guardado; faltaba una lectura que lo entregara.

**Qué.** `GET /dpm/v1/serie`, solo de lectura. Entrega, sin juicio, lo que cada sistema reportó: los resúmenes de los últimos
15 minutos (con el primer y el último instante de cada uno y si llegó puntual), el total de cada hora de las últimas 24 y los
cambios de clase de ese día, con la clase vigente al empezarlo. `datos` cuenta cada minuto con la regla del ritmo: los
eventos de la fuente, si se reportaron, o las observaciones nuevas. No cambia ninguna clase ni ninguna ruta existente, y no
sustituye a `/estado`, que sigue siendo la única fuente de las cifras del protocolo (así quedó escrito en `PULSO.md` §9,
`datos-mexico-dpm#32`).

**Barata a propósito.** La primera versión contaba el día recorriendo la tabla entera: medido en la base real, 155,224 filas
leídas por consulta, y creciendo. Ahora las consultas van por el índice del minuto (`INDEXED BY resumenes_minuto`): 16,755
filas para las 23 horas ya cerradas y 842 para la hora en curso. Además cada parte se calcula una sola vez por su plazo, mire
quien mire, en la caché del borde: la respuesta, 20 s; la hora en curso y las clases, 60 s; las horas cerradas, una vez por
hora. Si nadie la pide, no cuesta nada. Consecuencia que se dice en la propia ruta: un resumen que llegue tarde a una hora ya
cerrada aparece en la siguiente.

**Pruebas.** `pruebas/dpm-serie.test.mjs`, tres: los 15 minutos con sus instantes y la regla del ritmo, el día por horas y
los cambios de clase contra el historial del dato (incluido que de antes de la ventana solo viaja la clase vigente). 316 en
total, y tipos revisados. La caché del borde no existe en el arnés de pruebas: se ensayó aparte con el Worker corriendo en
local (la segunda lectura devolvió la misma respuesta guardada).

**Publicado el 2026-12-10, hacia las 07:02 UTC** (go de David en ese turno: «Sí, publica»). Orden: este cambio (#59,
`1d4d801`) → deploy desde la copia principal (versión `134370e9-e273-45ac-8126-62cdceb48d59`) → el contrato
(`datos-mexico-dpm#32`). Sin revisiones automáticas en los repositorios, la revisión se hizo a mano en producción: la ruta
responde 200 con `cache-control: public, max-age=20` y abierta a cualquier origen; la segunda lectura sale de la caché; trae
119 resúmenes de 14 datos en sus 15 minutos, 348 totales de 24 datos en 24 horas y 42 renglones de clase; la clase más
reciente de cada dato en la serie es la misma que da `/estado` (25 de 25); `/estado` y `/tomas` siguen respondiendo igual
(0.7.0, 5 sistemas, 28 datos). La suma de `datos` del día (156,502) no es el caudal de `/estado` (136,471 observaciones), y
está bien que no lo sea: BPM Stream reporta eventos y entregas, que la regla del ritmo cuenta y el caudal de refresco no.

**Pendiente.** Enseñar la serie en el sitio cuando la telaraña pase del boceto (con validación visual de David).

## 2026-12-10 — La serie también dice las entregas y cuánto tardó la más lenta (rama `dpm/serie-entregas`)

**Para qué.** La serie decía cuántos datos llegaron en cada hora, pero no cuánto tardó en llegarle algo a una persona. Para
un dato por vía de entrega esa es la cifra que la gente entiende (por ejemplo, la respuesta a un cliente), y el pulso ya la
tenía guardada minuto a minuto.

**Qué.** `GET /dpm/v1/serie` suma lo que los sistemas ya reportan. En cada minuto: `eventos`, `entregas` y sus dos latencias.
En cada hora: `eventos`, `entregas`, la latencia de la entrega más lenta, los minutos con entregas y, de esos, en cuántos la
más lenta tardó un minuto o menos. No cambia ninguna clase ni ninguna ruta; los campos anteriores siguen igual. Las partes
guardadas en la caché cambiaron de nombre para no mezclar la forma anterior con la nueva. Descrito en `PULSO.md` §9
(`datos-mexico-dpm#33`).

**Sin costo nuevo.** Son columnas de más en las mismas consultas, con el mismo índice: medido en la base real antes de
publicar, 17,861 filas para el día por horas y 234 para los minutos, como antes.

**Publicación.** Con el sí de David: `datos-mexico-api#61` (`dd771aa`) y `datos-mexico-dpm#33` (`2a5347f`), desplegado como
`05d13479-1889-42bc-bf1f-44d966de6a75`. Una prueba nueva; 317 en total. Estos repositorios no tienen revisiones
automáticas: se revisó a mano en producción. La serie responde 200 con los campos nuevos en todas sus filas (350 de hora y
128 de minuto); `/estado` y `/tomas` responden igual (0.7.0, 5 sistemas, 28 datos). Tres sistemas reportan entregas hoy:
BPM Stream, Datos México y ReparaCDMX.

**A la vista.** Con esto quedan públicas, hora por hora, cuántas respuestas a clientes salieron de ReparaCDMX y la espera
más larga (se cuenta desde el último mensaje del cliente, así que un seguimiento horas después cuenta como espera larga).
David lo decidió sabiéndolo.

## 2026-12-11 — Protocolo 0.8.0 en el pulso: una emisión está al aire aunque nadie la reciba (rama `dpm/0.8-emision-al-aire`)

**Por qué.** El protocolo 0.7.0 decía «una emisión existe cuando alguien la recibe» y el pulso rechazaba el minuto de una
emisión sin entregas. El set de BPM Stream suena sin parar desde el 9 de diciembre, pero el pulso solo sabía de él en los
minutos con una pantalla abierta: en siete días le contaba un solo día con reporte. David lo señaló como falso frente a
lo que pasa («no porque no haya alguien en vivo escuchando significa que no están los pulsos al mismo ritmo») y decidió
la regla: lo que el canal emite cuenta todo el tiempo como **emitido**; las **mediciones nuevas** solo entran cuando
alguien comparte. Dos cifras separadas.

**Qué cambia en el pulso.**

- `POST /dpm/v1/resumenes`: un dato por vía de entrega puede reportar un minuto con `refrescos` = 0, `entregas` = 0 y
  `eventos` > 0 (lo que la emisión sacó en ese minuto). Un minuto que no trae refrescos, entregas ni eventos sigue en 422,
  y en un dato por vía de consulta nada cambia.
- El ritmo de un dato por entrega que reportó en la hora vigente es el de esa hora, aunque su clase venga de su última
  hora con entregas o aún no tenga ninguna (antes, sin ventana no había ritmo).
- La versión que dice `/estado` pasa a 0.8.0.

**Qué no cambia.** La clase sigue saliendo de entregas reales a personas (sin nadie conectado, el dato conserva la de su
última hora con entregas). El caudal sigue contando solo observaciones: lo emitido lleva `observaciones` = 0 y no entra.
La comprobación de cara pública compara lo mismo (último instante reportado y entregas de la hora).

**Pruebas.** Tres nuevas contra el pulso cargado en memoria (`pruebas/dpm-ritmo-toma.test.mjs`, «una emisión al aire»):
el minuto sin nadie conectado se acepta y el vacío no; tras una hora con entregas y hora y media sin nadie, la clase se
conserva, el ritmo es el de la hora vigente y la cara pública coincide; una emisión que nadie ha recibido queda sin
ventana, con ritmo, y el caudal no se mueve. 320 de 320.

**Pendiente.** Sin desplegar. Va antes que el receptor de BPM Stream, que es quien empieza a reportar así.

## 2026-12-12 — El pulso avisa por correo cuando un dato deja de coincidir (rama `dpm/aviso-si-un-dato-deja-de-coincidir`)

**Por qué.** El 12 de diciembre la emisión de BPM Stream estuvo fuera de clase de las 00:25 a las 07:45 UTC. El pulso hizo
lo suyo: su comprobación de cara pública marcó «no coincide» 46 veces seguidas y le quitó la clase a la tercera. Pero no
se lo dijo a nadie, y la vigilancia externa (`datos-mexico-dpm`, `tools/vigilancia.mjs`) solo revisa que el pulso evalúe;
además GitHub la corre cada nueve horas (mediana de 40 corridas), no cada diez minutos como está programada. La falla era
del receptor de BPM Stream (su declaración pasaba del tope de texto del pulso; corregido allá, `bpm-stream#30`); lo que
faltaba aquí era el aviso.

**Qué cambia en el pulso.**

- `src/dpm/avisos.ts`: cuando la cara pública de un dato falla tres comprobaciones seguidas (`COMPROBACION_FALLAS`), el
  pulso manda un correo a quien lo opera. Uno por racha: sale en la tercera falla y no se repite mientras dure; si el dato
  vuelve a coincidir y falla de nuevo, es otra racha. Dice el dato, la clase que tenía («el pulso lo saca de clase» o «no
  estaba en clase»), lo que vio el pulso y dónde están sus comprobaciones. Varios datos que fallan en la misma
  comprobación van en un solo correo.
- No avisa lo que no es falla: un dato que pierde la clase por su reloj mientras su cara pública dice lo mismo que
  reportó (la bandeja de ReparaCDMX cambia de clase una decena de veces al día) no manda nada.
- `rachasQueEmpiezan` (`src/dpm/evaluacion.ts`) corre dentro del ciclo, después de la comprobación de cada diez minutos y
  solo si alguna no coincidió. Si el aviso falla, el ciclo sigue.
- `POST /dpm/v1/admin/aviso` (administración): manda ese mismo correo marcado como prueba, para comprobar que llega sin
  esperar a una falla.
- Enlace de envío `AVISOS` en `wrangler.jsonc` y la dirección de destino en el secreto `AVISOS_PARA` (no va en el
  repositorio, que es público). Sin alguno de los dos no se manda nada: el pulso local en Docker no avisa.

**Costo.** Cero: Cloudflare no cobra los envíos a una dirección de destino verificada de la misma cuenta. Remitente
`avisos@datosmexico.org`.

**Pruebas.** Siete nuevas contra el pulso cargado en memoria (`pruebas/dpm-avisos.test.mjs`): una emisión en clase cuyo
sistema deja de reportar manda un solo correo, en la tercera comprobación, y no lo repite en una hora más; al volver a
coincidir y fallar otra vez manda otro; un dato por consulta que ya había perdido la clase por su reloj lo dice así; un
dato que se queda quieto de verdad no avisa; sin destino no se manda nada; dos datos van en un correo; el aviso de prueba
va marcado y su ruta pide llave. 327 de 327, tipos, y el empaquetado en seco reconoce el enlace (`env.AVISOS`).

**Pendiente.** Sin desplegar. Para publicar: poner el secreto (`npx wrangler secret put AVISOS_PARA`, con una dirección de
destino ya verificada en el enrutamiento de correo de la cuenta), `npm run deploy` desde `main`, y `POST
/dpm/v1/admin/aviso` para ver llegar el correo de prueba. Probado dentro de workerd con el enlace de correo local de
wrangler (arma el mensaje y lo entrega, con acentos); falta ver la entrega de verdad, de Cloudflare al buzón.

## 2026-12-12 — El aviso del pulso, publicado y revisado en producción

Con el visto bueno de David. `main` = `6063873` (#64). Secreto `AVISOS_PARA` puesto por tubería (la dirección es un destino
ya verificado en el enrutamiento de correo de la cuenta) y `npm run deploy` desde el checkout principal: versión
`45477d82`, 09:20 UTC.

**Revisado en producción.** `/dpm/v1/estado`: 0.8.0, cinco sistemas, 28 datos, ocho en clase, evaluando al minuto; `/tomas`,
`/serie`, `/api/v1/ecobici/ahora`, `/api/v1/focos/ahora`, `/health` y `/docs` responden 200. `POST /dpm/v1/admin/aviso` sin
llave responde 401; con la sesión del administrador respondió `{"aviso":"enviado"}` a las 09:25 UTC: Cloudflare aceptó el
correo de prueba.

**Pendiente.** Que David confirme que el correo de prueba llegó a su buzón (aquí solo consta que salió). El primer aviso
de verdad saldrá con la próxima racha de tres comprobaciones sin coincidir.

## 2026-12-12 — Envío de correo activado en datosmexico.org

Con el visto bueno de David («activa el envío»). Hasta hoy el dominio solo recibía correo (enrutamiento hacia un buzón
verificado); para responder a nombre de Datos México hacía falta poder enviar.

**Qué se hizo.** `npx wrangler email sending enable datosmexico.org` (17:03 UTC). Cloudflare agregó los registros del
remitente: `cf-bounce.datosmexico.org` (MX y SPF), la llave `cf-bounce._domainkey.datosmexico.org` (DKIM) y
`_dmarc.datosmexico.org` con `p=reject`, que antes no existía. `mail.datosmexico.org` conserva su propia política
(`p=none`), así que el boletín no cambia.

**Revisado.** Primer envío desde `equipo@datosmexico.org` aceptado por Cloudflare y recibido en el buzón del equipo.
`POST /dpm/v1/admin/aviso` respondió `{"aviso":"enviado"}` a las 17:05 UTC y el aviso de prueba llegó: la alarma del
pulso sigue funcionando con el envío activo.

**A tener en cuenta.** Con `p=reject`, un correo que diga venir de `@datosmexico.org` y no salga firmado por este
dominio será rechazado por quien lo reciba. Cualquier servicio nuevo que envíe con ese remitente tiene que salir por
Cloudflare o firmar con una llave publicada en el dominio.

## 2026-12-14 — La red de cada sistema, en `/dpm/red/<sistema>`

Con el visto bueno de David («Adelante con A, B»: publicar la red, cambiar el enlace de las insignias y enlazar los
niveles entre sí). Hasta hoy la insignia de cada sitio llevaba a la página del protocolo; ahora lleva a una página que
enseña al sistema: cómo nacen sus datos y cómo llegan al pulso.

**Qué se hizo.** `#67`: una sola página para todos los sistemas (`publico/dpm/red/`), servida por el worker en
`/dpm/red/<sistema>` (`src/dpm/red.ts`), fuera del contrato `/dpm/v1`. Lee la ficha del sistema, la serie y las tomas.
Cada dato es una neurona; cada punto, un registro que su toma publica ahora o una observación de su última hora; los
tres nudos de su axón, sus tres relojes; cada luz, una observación del último minuto completo de la serie. Un dato
cuya clase se sostiene con una hora vieja (`ventana.vigente: false`) lo dice a la vista. Desplegado a las 23:32 UTC,
versión `10cd9a67` (la anterior, `45477d82`). El worker lleva por primera vez un enlace de archivos (`ARCHIVOS`), con
todo pedido pasando primero por el worker: ninguna otra ruta cambia.

**Revisado en producción.** Las cinco redes responden 200 (`bpm-stream`, `datos-mexico`, `reparacdmx`, `indepar`,
`networkalert`); un sistema que no existe, 404; `/dpm/red`, 302 a la página del protocolo; `/dpm/red/index.html`,
`/index.html` y `/red.js`, 404. `/openapi.json`, la insignia y `/api/v1/clima/entrega` responden idénticos a antes del
despliegue. Vista en Chrome: sin errores en consola, tipografías cargadas, acercamiento con el detalle de cada punto.

**Lo que se revisó antes (A).** El pulso no tiene fallas: los 26 datos con comprobación coinciden. La emisión de BPM
Stream en «por minuto» y los cero usuarios de Datos México del 13-dic son lecturas correctas de las reglas (0.6.0: sin
nadie a quien entregar, la clase se sostiene con la última hora con entregas). Tres de los nueve datos en clase la
sostienen así: `emision-en-vivo`, `clima-entrega` (hora del 12-dic) y `vuelos-asur-entrega` (hora del 9-dic).

**Insignias.** Ya llevan a su red: bpm-stream.com (`bpm-stream#50`), reparacdmx.com (`reparacdmx-landing`, `main`
`2b60a3c`) y datosmexico.org (`site#215`, que además enlaza la insignia de cada sistema en `/dpm`). INDEPAR tiene su
solicitud abierta (`INDEPAR#618`): ahí el merge es de David. Network Alert no muestra la insignia en su sitio.
`INSIGNIA.md` y la guía de adhesión dicen el destino nuevo (`datos-mexico-dpm#42`).

**Pendiente.** Los encabezados de la página y de su programa salen sin `charset` (la página lo declara en su primera
línea y se lee bien); añadirlo en el siguiente cambio del worker. Sin probar: Safari y teléfono.

## 2026-12-14 — La red lee tomas en CSV y arma por minuto lo que no tiene registros

Con el visto bueno de David («publica los tres»). `#69`, desplegado a las 02:00 UTC del 15, versión `355a813d` (la
anterior, `10cd9a67`). Solo cambian los archivos de la página (`publico/dpm/red/`).

**Qué cambió.** Una toma puede ser una tabla en CSV: la red la lee y cada renglón es un punto, nombrado por lo que es y
su mes. Donde el sistema no publica registros, cada rama del árbol es un minuto de los que trae `/dpm/v1/serie`, con su
hora y cuántas observaciones le contó el pulso, y cada luz sale de un punto de su minuto. Hasta 3,000 puntos por dato.

**Revisado en producción.** INDEPAR declaró ese mismo día su conjunto público como toma de `panorama-sar`
(`INDEPAR#620`): su red pasó de vacía a 2,932 puntos y al acercarse cada uno dice su afore, su mes y su cifra. BPM Stream
muestra sus ramas por minuto. Sin errores en consola; `/dpm/v1/estado`, `/health`, `/openapi.json` y la insignia
responden 200.

**Ese mismo día, fuera de este repositorio.** BPM Stream empezó a reportar usuarios (`bpm-stream#51`): el mayor número
de reproductores que recibieron la emisión en un mismo minuto del día, un mínimo comprobable; su primer reporte será el
del 15-dic. El pulso lo sumará al total público cuando BPM Stream quede verificada.

## 2026-12-14 — ReparaCDMX declara su Base de Reparaciones; cada punto de la red dice su registro

Con el visto bueno de David («dale», a registrar la base abierta de reparaciones como el octavo dato de ReparaCDMX).

**Qué se hizo.** El sitio de ReparaCDMX declaró en el pulso el dato `reparacdmx/base-reparaciones` (02:11 UTC del 15),
con su toma: `https://reparacdmx.com/api/datos/reparaciones` (154 reparaciones, CC BY 4.0). Lo declara el sitio que la
publica (`reparacdmx-landing`, `scripts/dpm-declarar.mjs`), con la llave de reporte del sistema; el sistema que atiende a
los clientes no se tocó. No reporta refrescos: el dato queda sin clase. `#71` (versión `7d9fb37f`, la anterior
`355a813d`): en la red, al tocar un punto que es un registro, la ficha enseña sus campos tal como se publican.

**Revisado en producción.** `/dpm/v1/sistemas/reparacdmx` lista ocho datos; la red de ReparaCDMX pasó de 35 puntos a
más de 150 y, de cerca, cada reparación dice aparato, marca, falla, causa, resultado y precio. Ficha y registro del
protocolo al día (`datos-mexico-dpm#43`).

## 2026-12-15 — El Diario Oficial de la Federación, primera fuente de la biblioteca

Con el visto bueno de David («OK, publica y después continúa bajando los días anteriores. Intenta obtener los últimos 10
años»; y para lo anterior a 2025, «puedes tener menos frecuencia si ya es mucha data… tampoco escatimes»).

**Publicado.** `#75` (`82c1f4f`, versión `450e121d`, 02:46 UTC del 15): la fuente `dof-diario`. Tablas `dof_notas`,
`dof_ejemplares` y `dof_dias` creadas antes en `datosmexico-api-plataforma`. Primera lectura en producción a las 02:50 UTC:
57 notas del 14 de diciembre (31 publicaciones y 26 avisos) y el ejemplar matutino (6.1 MB, 156 páginas, firma verificada).
El PDF que sirve `/api/v1/dof/ejemplar/2026-12-14/MAT` tiene la misma huella SHA-256 que el que publica el DOF
(`3d0a9db0…a3db478`). El pulso declaró el dato.

**Lo que se aprendió en producción.** El DOF entrega a unos 0.5 MB/s (6.1 MB en 11 s desde la red de Cloudflare) y hay
ejemplares de decenas de MB (el matutino del 28 de diciembre de 2016 pesa 86.7 MB): no caben en el minuto de una lectura ni,
enteros, en la memoria de un Worker. Y el DOF mueve los ejemplares viejos a otra carpeta (`repo=repositorio/`). De ahí el
cambio siguiente: la lectura solo anuncia; el custodio y el relleno bajan por partes y piden al DOF la dirección exacta.

**Publicado después.** `#76` (`c0f8fd9`, versión `59fb6985`, 03:04 UTC del 15), con `dof_relleno`, `dof_faltantes` y
`dof_pendientes` creadas antes. Relleno arrancado a las 03:05:49 UTC: del 13 de diciembre de 2026 hacia atrás, hasta el
1 de enero de 2016, un turno por minuto. En sus primeros seis minutos recorrió hasta el 4 de diciembre: 10 ejemplares,
80.6 MB, todas las firmas verificadas, sin fallas.

**Un error, corregido.** La lectura de las 03:10:16 UTC contó como suyos cinco ejemplares que acababa de bajar el relleno y
reportó al pulso 6 observaciones donde solo había una. Desde la corrección, la lectura solo cuenta los ejemplares de ayer y
de hoy. Lo ya reportado no se reescribe: queda dicho aquí.


## 2026-12-15 — Las personas que reciben un dato en vivo también se cuentan

Pedido de David (14 de diciembre, noche): «quiero contar a todos los del día… todos los datos posibles… en todos los
sistemas», y después, «sigue con lo de Datos México». El observatorio solo contaba a quien recibía ECOBICI; quien miraba el
clima, el tablero de vuelos o las aeronaves en vivo quedaba fuera («es un conteo corto»), y por eso reportaba entre 0 y 5
personas al día. El protocolo dice que quien recibe un dato por entrega cuenta igual que quien lo consulta (§5, §7).

**Qué cambia.**

- `DATOS_CONTADOS` (`src/uso/personas.ts`) suma las tres entregas en vivo: `clima-entrega`, `vuelos-asur-entrega` y
  `aeronaves-entrega`. Una conexión cuenta cuando se acepta (101): en ese momento la página recibe lo último que hay. Sigue
  siendo solo desde una página del observatorio y sin robots verificados (`usoDe`, `src/uso/medio.ts`).
- De nadie se guarda nada nuevo. La huella es la misma (SHA-256 de la sal del día, la dirección y el navegador) y se borra
  igual al cerrar. Lo que se agrega a cada huella es qué datos recibió: una marca por dato (`uso_personas.datos`, 1 = ECOBICI,
  2 = clima, 4 = vuelos, 8 = aeronaves). Una persona sigue siendo un renglón al día.
- Al cerrar el día queda, además del total, cuántas personas hubo con cada combinación de datos (`uso_dias.combinaciones`).
  Con eso se puede contar con exactitud a «quien recibió al menos un dato en clase» sin conservar ninguna huella.
- El reporte al pulso ya no manda una lista fija de datos. Le pregunta al pulso el historial de clase de cada dato que alguien
  recibió (`/dpm/v1/datos/datos-mexico/<dato>/historial`), seis minutos después de terminar el día, y reporta a quienes
  recibieron alguno que sí tuvo clase, con esos datos. Si ninguno la tuvo, reporta a todos los que recibieron algo y el pulso
  no los suma. Así una persona que solo vio un dato sin clase no entra a la cifra pública por la clase de otro dato.
- `/api/v1/uso/personas` dice, de cada día, el total (`personas`), lo que se le dijo al pulso (`reportadas`) y por cuáles datos.

**Base.** `src/uso/schema_2.sql`: una columna en `uso_personas` y tres en `uso_dias`. Se aplica antes de publicar el código;
el código anterior sigue funcionando con ellas (lo que anota queda marcado como ECOBICI, que es lo que contaba).

**Pruebas.** `pruebas/uso.test.mjs`: 19 (5 nuevas): qué conexión cuenta y cuál no, un renglón por persona con sus marcas, la
regla de la clase por día, el reporte exacto con un pulso de mentira (un dato en clase, dos, ninguno, el pulso sin contestar)
y los días que dejó la versión anterior. Juego completo: 367 de 367.

**Límite que se dice.** Se cuenta la conexión aceptada, no que la persona haya tenido la pestaña a la vista: es la misma
vara que con ECOBICI, donde cuenta el pedido respondido. La clase de una entrega sí sale solo de entregas a páginas visibles.

**Publicado** (con el «publica» de David; 14 de diciembre, 21:52 del centro de México; 15 de diciembre, 03:52 UTC).

| Hora (UTC) | Qué |
|---|---|
| 03:51 | Antes de tocar nada: `main` (`9491623`) era lo publicado (`874a8c98`), sin otra solicitud abierta y sin nadie conectado a las tres entregas. |
| 03:51 | `src/uso/schema_2.sql` aplicado en `datosmexico-api-plataforma`: una columna en `uso_personas`, tres en `uso_dias`. La huella que ya había ese día quedó marcada como ECOBICI; los siete días cerrados, intactos. |
| 03:52 | `#79` unido (`8b90889`, un solo commit sobre `9491623`) y desplegado: versión `d573b354`. |
| 03:53 | Los seis sistemas siguieron reportando al pulso en el minuto siguiente (protocolo 0.10.0). |
| 03:54 | Conexión de prueba contra producción, como la de una página del observatorio: al clima dejó un renglón con marca 2; al tablero de vuelos, el mismo renglón pasó a 6. Desde otro sitio, 403 y nada. Desde una vista previa (`*.workers.dev`) la conexión se acepta y no cuenta. La huella de la prueba se borró: quedó la única que había. |
| 04:00 | Sitio `#218` en producción: `/uso` ya no dice que queda fuera quien solo recibe el clima en vivo. Ficha del sistema al día (`datos-mexico-dpm#47`). |

El 14 de diciembre queda con las entregas en vivo contadas solo desde las 21:52: ese día puede contar de menos, nunca de
más. El primer día completo con ellas es el 15, que se cierra y se reporta el 16 a las 00:07.


## 2026-12-15 — Las leyes federales, segunda fuente de la biblioteca (construida, sin publicar)

Pedido de David: «Continúa con lo que sigue. Las leyes federales, con su historial de reformas, una página en el sitio».

**Qué es.** La fuente `leyes-federales` (`src/leyes/`): la lista de leyes vigentes de la Cámara de Diputados, el texto vigente
de cada una (cada texto nuevo se suma sin borrar el anterior) y su historia completa de su página de reformas, con cada
documento guardado tal cual. Cada entrada de la historia se liga al DOF de su fecha que el observatorio ya guarda: la nota
con el mismo título y el ejemplar firmado en la página donde empieza. Detalle en `docs/FUENTES-EN-VIVO.md`, «La duodécima
fuente».

**Lo que se leyó para construirla (15 de diciembre de 2026).** La lista (321 leyes) y las 324 páginas de reformas, una por
segundo, más una cabecera de cada uno de los 321 PDF: 270 MB en total, el más grande de 19 MB. El lector entiende las 324:
3,738 entradas, 4,782 documentos, todas con fecha y sin un enlace propio sin leer. La Cámara responde 304 a un pedido con su
ETag y no tiene `robots.txt`. Su compilación se declara «de carácter informativo»: se dice en la ficha.

**Pruebas.** `pruebas/leyes.test.mjs`: 15, con una Cámara de mentira que copia la forma de la real. Juego completo: 383 de 383.
Lectura de verdad en workerd: igual huella que la Cámara para la LFT.

**Para publicar** (solo con el sí de David): las tablas de `src/leyes/schema.sql` en `datosmexico-api-plataforma`, fusionar y
`npm run deploy`. La primera carga corre sola, a cuatro pedidos por minuto.

**Publicado** (con el «dale» de David; 15 de diciembre, 05:0x UTC). Tablas de `src/leyes/schema.sql` creadas antes en
`datosmexico-api-plataforma`; `#81` fusionado (`54085f6`) y desplegado (versión `eaba23bd`). El pulso declaró el dato a las
05:19:15 UTC.

**Las dos primeras lecturas fallaron.** A las 05:10 y a las 05:15 UTC la red de Cloudflare no logró conectarse con el sitio de
la Cámara («respondió 522»), aunque desde fuera abría. Una sonda temporal en la red de Cloudflare (Dallas, en modo de
vista previa, sin desplegar nada) sí llegó a las 05:20. Quedaron como fallas en el registro, sin reportarse como refrescos.
La lectura de las 05:20:16 UTC entró: 321 leyes, todas nuevas, y el custodio empezó a bajar a cuatro por minuto (12 textos en
los primeros tres minutos, sin reintentos). El texto de la Ley de Uniones de Crédito que sirve la API tiene la misma huella
SHA-256 que el PDF de la Cámara (`3db723c0…`). Si el 522 se repite, se verá aquí: `/api/v1/leyes/cobertura` y el registro
de lecturas.


## 2026-12-15 — Las leyes, artículo por artículo (construido, sin publicar)

Pedido de David: «dale, arranca con la 1 y luego la 2» (la 2: buscar dentro de las leyes, artículo por artículo).

**Qué es.** Del .doc que la Cámara publica junto al PDF de cada ley, el texto vigente dividido en artículos, con las notas de
reforma de la Cámara leídas: qué reformó, adicionó o derogó cada decreto, por fecha del DOF. Rutas nuevas: los artículos de una
ley, cada artículo con sus reformas y su DOF, y el buscador en todas las leyes (FTS5, sin acentos). La ficha de cada ley dice,
de cada entrada de su historia, qué artículos tocó. Detalle en `docs/FUENTES-EN-VIVO.md`, «Artículo por artículo».

**Comprobado** con los .doc reales de las 321 leyes: ninguna falla de lectura, ninguna ley sin artículos, ningún número
repetido; 42,935 artículos y 49,553 notas de reforma; un solo hueco, que es de la propia ley (LFDA, artículo 135).
Pruebas: `pruebas/leyes-articulos.test.mjs` (11, con un .doc de mentira hecho en la prueba y la Ley Federal del Mar real) y una
de punta a punta en `pruebas/leyes.test.mjs`. Juego completo: 395 de 395.

**Para publicar** (solo con el sí de David): `src/leyes/schema_articulos.sql` en `datosmexico-api-plataforma`, fusionar y
`npm run deploy`. Las leyes ya guardadas se dividen solas, veinte anotadas por lectura y a lo más cuatro cosas por minuto.


## 2026-12-15 — El relleno del DOF se detuvo en el 4 de agosto de 2026: una nota con otra fecha

Desde las 05:5x UTC el relleno del histórico no avanzó: el índice del SIDOF del 4 de agosto de 2026 trae 160 notas y una,
la 5795472 (una convocatoria de la CNBV, página 246 del matutino), dice ser del 3 de agosto; en el índice del 3 no está. La
lectura del índice rechazaba cualquier nota con otra fecha, así que el día se reintentaba cada hora sin pasar.

**Qué cambia.** Una nota que dice otro día se guarda en el día y la edición donde la pone el índice (ahí está impresa), y el
relleno lo anota. Solo se rechaza el índice si la mayoría de sus notas son de otro día: eso sí sería un índice equivocado.
Prueba nueva en `pruebas/dof.test.mjs`.


## 2026-12-15 — Los reglamentos de las leyes federales (construido, sin publicar)

Pedido de David: «acepto tus recomendaciones en ese orden… arranca con los siete puntos»; el primero, los reglamentos.
Los 151 reglamentos de la Cámara (`regla.htm`) entran a la biblioteca como las leyes: texto vigente, historia, documentos,
artículos y buscador, cada uno ligado a su ley y su historia al DOF por la nota que lo nombra. Detalle en
`docs/FUENTES-EN-VIVO.md`, «Los reglamentos». Pruebas: 401 de 401. Para publicar: `src/leyes/schema_reglamentos.sql` antes del
código.


## 2026-12-15 — Los indicadores para cálculos legales y fiscales (construido, sin publicar)

Segundo de los siete puntos de la biblioteca. Del DOF: los 25 indicadores que publica cada día (tipo de cambio FIX, UDI, TIIE,
CPP, CCP) con su historia desde 2003; del texto de sus notas, el INPC, la UMA y los salarios mínimos, cada valor con la frase
que lo dice; y dos cálculos: el factor de actualización del 17-A del CFF y la tasa de recargos de la Ley de Ingresos. Detalle
en `docs/FUENTES-EN-VIVO.md`, «La decimotercera fuente». Pruebas: 413 de 413.

**Para publicar** (solo con el sí de David): `src/indicadores/schema.sql` en `datosmexico-api-plataforma`, fusionar y
`npm run deploy`, y declarar `dof-indicadores` en el pulso. La historia de los indicadores tarda unas dos horas y media; el
INPC de años anteriores llega conforme el relleno del DOF baja a 2003.


## 2026-12-15 — Indicadores publicados; avisos de reforma (construido, sin publicar)

**Publicado** con el «dale, publica» de David: `src/indicadores/schema.sql` en remoto, `#89` (`6cda1fe`) y el ajuste `#90`
(`e2d88a7`, versión `4e1f7c59`): D1 rechaza patrones de LIKE de más de 50 bytes («LIKE or GLOB pattern too complex»), por eso
la tasa de mora salía vacía; y las notas del INPC del día 20 no traen texto en el SIDOF. A las 21:50 UTC: 32 de 600 pares de
historia, INPC de abril a noviembre de 2026, UMA 2026, recargos con mora 2.07 %. Sitio `#227` en producción.

**Tercer punto, avisos de reforma.** Detalle en `docs/FUENTES-EN-VIVO.md`, «Los avisos de reforma». Pruebas: 419 de 419.
Para publicar: `src/avisos/schema.sql` en remoto antes del código. El correo (suscripción por ley) queda para después: guarda
direcciones de personas y pide revisar el aviso de privacidad.


## 2026-12-15 — Avisos publicados; comparar versiones por artículo (construido, sin publicar)

**Publicado** con el «dale, publica los avisos» de David: `src/avisos/schema.sql` en remoto, `#91` (`8decc5f`, versión
`516b0f14`); los avisos se llenaron solos con el índice guardado. Sitio `#228` (`bd46296`): al fusionar, la revisión automática
del sitio aún no terminaba; la compilación de producción salió bien y se revisó en vivo (/leyes con «Avisos del Diario Oficial»
y RSS por ley).

**Cuarto punto, comparar versiones.** Detalle en `docs/FUENTES-EN-VIVO.md`, «Comparar versiones, artículo por artículo».
Pruebas: 422 de 422. Para publicar: `src/leyes/schema_versiones.sql` en remoto antes del código.


## 2026-12-15 — Comparar versiones publicado; la Resolución Miscelánea Fiscal (quinto punto)

David pidió completar la biblioteca sin pedirle permiso en cada paso. Publicado: `schema_versiones.sql` en remoto, `#92`
(`5ad6920`, versión `c2fb116c`) y el sitio `#229` (`21406a5`). Ninguna ley había cambiado desde el 15-dic.

Quinto punto, la Miscelánea: detalle en `docs/FUENTES-EN-VIVO.md`, «La Resolución Miscelánea Fiscal». Dependencia nueva:
`unpdf` 2.2.3 (pdf.js para servidores), fija; el Worker pasa de 2.0 a 2.6 MB comprimido. Pruebas: 426 de 426.
## 2026-12-15 — Pulso 0.12.0: todo lo que pasa se cuenta (construido, sin publicar)

El protocolo pasó a llamarse Datos Por México (`datos-mexico-dpm#51`, 0.11.0) y su principio a «todo lo que pasa se cuenta, y
cada cifra dice cómo se midió». Este cambio lo lleva al pulso. Pruebas: 438 de 438 (`pruebas/dpm-todo-se-cuenta.test.mjs`).

- **Personas y caudal:** cuentan todos los sistemas adheridos desde su primer reporte; cada cifra dice cuánto viene de
  sistemas verificados. `/estado` trae `personas` y `latido` (datos por segundo de la última hora, lo medido aparte de lo
  emitido o calculado). `usuarios_dpm_diarios` se conserva y dice lo mismo que `personas`.
- **Cada dato** dice su `cadencia` en palabras («cada 5 minutos»), si está `al_dia` con su fuente y el `motivo` por el que no
  tiene clase. La página de la red lo muestra en lugar de «fuera de clase».
- **Consulta a demanda** (`a_demanda` en el catálogo): una pantalla que se refresca solo mientras alguien la mira conserva
  la clase de su hora más reciente con una racha medida, como la entrega desde la 0.6.0.
- **Insignia:** muestra la clase desde que el pulso la confirma, con adhesión declarada o verificada.
- **Datos México** le reporta al pulso a todas las personas del día (`src/uso/personas.ts`); el sitio marcará a quien abre
  una página (`MARCA_PAGINA`).

Para publicar: `src/dpm/schema_0_12.sql` en `datosmexico-api-dpm` **antes** del código (la evaluación escribe sus columnas).


## 2026-12-15 — Miscelánea publicada; sentencias de la Suprema Corte (sexto punto)

Publicado: `src/rmf/schema.sql`, `#94` (`84f8516`, versión `9abdaa40`) y el sitio `#230` (`5327911`). La Miscelánea para 2026
quedó con 1,219 reglas en producción; el custodio sigue con las demás publicaciones, una por minuto.

Sexto punto: las sentencias de la Corte publicadas en el DOF. Detalle en `docs/FUENTES-EN-VIVO.md`, «Las sentencias de la
Suprema Corte publicadas en el DOF». El Semanario Judicial no se puede leer (protección contra robots). Pruebas: 445 de 445.


## 2026-12-16 — Miscelánea 2023 y 2024; leyes estatales (séptimo punto)

Las resoluciones de 2023 y 2024 vienen en un PDF con sus anexos (48 MB) y quedaban sin leer: `#100` (`170f740`) las lee hasta sus
transitorios. Séptimo punto, leyes estatales, empezando por Nuevo León: detalle en `docs/FUENTES-EN-VIVO.md`, «Las leyes de los
estados».


## 2026-12-16 — Atasco de las leyes estatales: un renglón trabó el divisor de artículos

Desde las 00:26 UTC el custodio de leyes estatales no avanzó. La Ley Orgánica de la Fiscalía de la Ciudad de México trae
«Artículo 39.BIS» pegado al pie «I N S T I T U T O D E I N V E S T I G A C I O N E S…»: la expresión de artículos
(`\s*[-–]?\s*` antes de cada sufijo, con `[A-ZÑ]` entre los sufijos) probaba millones de combinaciones y el turno se cortaba
antes de anotar el error, así que la misma ley se reintentaba sin fin. Arreglos: la expresión ya no es ambigua y admite a lo
más tres sufijos (la ley se divide en 0.18 s); el lector de PDF toma como orillas de la página sus renglones más altos y más
bajos por posición (ese pie va en el archivo antes que el cuerpo); y los custodios de leyes estatales, Miscelánea y sentencias
anotan el intento antes de leer, para que un documento que corte el turno no detenga a los demás.

## 2026-12-16 — 22 estados más: 25 de 32

Un lector común para los congresos que publican sus leyes en tabla o en bloques (`src/estatales/tablas.ts`) y la fuente de cada
uno (`src/estatales/congresos.ts`): Aguascalientes, Baja California, Baja California Sur, Campeche, Chiapas, Chihuahua, Durango,
Guerrero, Hidalgo, Michoacán, Nayarit, Oaxaca, Puebla, Querétaro, Quintana Roo, Sonora, Tabasco, Tamaulipas, Tlaxcala, Veracruz,
Yucatán y Zacatecas, unas 4,700 leyes. Probado contra las listas reales guardadas el 16 de diciembre. Lo que falta y por qué: en
`docs/FUENTES-EN-VIVO.md`, «Las leyes de los estados».

## 2026-12-16 — Morelos: 26 de 32

Del Marco Jurídico de la Consejería Jurídica del Gobierno del Estado (el sitio del Congreso no liga sus leyes): la Constitución,
los códigos (sin los de conducta o ética de cada dependencia) y las leyes. Su lista se pagina de 10 en 10 y repite unas leyes entre
páginas y esconde otras: se lee lo que muestra, 136 de sus 142 leyes. Las listas fallidas ya se reintentan en una hora (#106).

## 2026-12-16 — Estado de México y Sinaloa: 28 de 32

Estado de México: Legistel, el portal de legislación del Gobierno del Estado (Constitución, 246 leyes y 9 códigos en su copia
archivada de diciembre de 2025; el sitio no responde desde la red del Mac). Sinaloa: el servicio de leyes de la Gaceta
Parlamentaria del Congreso (152 leyes estatales y 21 de ingresos), con sus archivos en el puerto 3001. Revisado y descartado: el
Orden Jurídico Nacional tiene a todos los estados, pero al día solo hasta 2024.

## 2026-12-16 — Guanajuato: 29 de 32

Del H. Congreso: Constitución (la fila más reciente de su historial, reforma del 6 de noviembre de 2026), 109 leyes y 6 códigos.
Su robots.txt cierra `/uploads` de su propio servidor; los archivos que liga para descargar están en otro servidor
(`congreso-gto.s3.amazonaws.com`) que no pone restricción: se leen. Coahuila se revisó otra vez: su servidor rechaza (403) la
paginación de su lista fuera del navegador, y no se rodea. Faltan San Luis Potosí, Colima y Coahuila.

## 2026-12-16 — Leyes estatales más rápido

Con 29 estados y 4,903 leyes en lista, dos leyes por minuto tardaban casi dos días. Ahora hasta ocho por turno, de estados
distintos, sin empezar una nueva pasados 45 segundos; y el Worker tiene hasta 120 s de CPU por invocación (`limits.cpu_ms`),
porque el minuto reparte su CPU entre todos los custodios y leer PDF pesa.

## 2026-12-16 — Baja California completa

Su Constitución (reforma del 27 de noviembre de 2026) y sus 4 códigos salen al elegirlos en el selector de su página de leyes
(ASP.NET; se manda la página con su estado, sin galleta de sesión). Ya están con sus 166 leyes.
Medido: con ocho por turno, una tras otra, salían unas cinco por minuto (cada ley tarda unos 10 s en bajar y leerse). Ahora hasta
16 por turno, cuatro a la vez.

## 2026-12-16 — Leyes estatales mal divididas: cuatro formatos nuevos

Revisión de calidad de las primeras leyes de los estados nuevos: el Código Civil de Puebla salía con 2 artículos, el de Chiapas
con 65, el Código de Procedimientos Contenciosos de Guerrero con 19 y el Administrativo de Chihuahua con 8. Causas y arreglos en
el divisor (`src/leyes/articulos.ts`, el mismo de las leyes federales): Puebla escribe «Artículo 1» solo en su renglón; Chiapas
abrevia «ART. 12.-» y su PDF pega artículos a la nota de reforma anterior («(F. DE E., P.O. …) ART. 29.-»); Chihuahua agrupa
«ARTICULO 1 al 72. Derogados.»; Guerrero antepone el decreto de su última reforma, que cita artículos sueltos (la ley empieza
ahora en el «artículo 1» con la serie 1, 2, 3… más larga, con huecos cortos). Un sufijo de una letra ya no se come una palabra en
mayúsculas («ART. 2o.- DOS.»). Resultado: 3,566, 3,060, 188 y 445 artículos. Comparado con el divisor anterior en 10 leyes
federales (CFF, LISR, LFT, CPEUM, CCF, LIVA, LGS, Ley de Amparo, CNPP, LGSM): idénticas. Las leyes estatales ya leídas se
vuelven a dividir. Nayarit: «Electoral del Estado de Nayarit (Ley).» → «Ley Electoral del Estado de Nayarit».

## 2026-12-16 — Los criterios del SAT (Anexos 7 y 3 de la Miscelánea)

Lo que faltaba del quinto punto: los criterios normativos (Anexo 7) y no vinculativos (Anexo 3), criterio por criterio, armados
de la compilación de enero y de cada modificación posterior. 2026: 257 criterios, exactos contra el contenido de cada anexo.
Detalle en `docs/FUENTES-EN-VIVO.md`, «La Resolución Miscelánea Fiscal». Para publicar: `src/rmf/schema_criterios.sql` en remoto
y después el Worker.

## 2026-12-16 — Notas demasiado grandes para el SIDOF: su Word

Los anexos 3, 7, 14, 22 y 29 de la Miscelánea para 2025 (nota 5746628) quedaban «sin texto»: el SIDOF responde
`tamanioExcesivo: true` y no manda su contenido, y la nota no liga PDF. Su Word (14.6 MB) está en
`https://sidof.segob.gob.mx/dof/sidof/documentos/doc/<código>` (el que ofrece su página; robots.txt no lo cierra). El custodio
de la Miscelánea lo baja, lo guarda en R2 con su huella (`formato: doc` en sus archivos; `/api/v1/rmf/archivos/{nota}/{n}` lo
sirve como Word) y lo lee con el lector de .doc. De ahí, los criterios de 2025: Anexo 7, 149 vigentes y 23 derogados; Anexo 3,
73 y 7. Las publicaciones «sin texto» se vuelven a leer.

## 2026-12-16 — Revisión de calidad de las leyes estatales: cinco formatos más

Barrido de constituciones y códigos con menos de 40 artículos. Arreglos en el divisor: Morelos marca los artículos reformados
con asterisco («ARTICULO *1.-»); Sinaloa escribe «Art. 1º El Estado…» (tras «º» y mayúscula empieza el texto); Michoacán pega
el artículo a su nota de reforma («(REFORMADO, P.O. …) ARTICULO 3o. Son…»: se separa tras el paréntesis); Puebla pega la nota
al pie al número («Artículo 3532» es el 35 con su nota 32: si el número salta más de 50 y un principio suyo sigue la serie, se
toma ese); y la Constitución de Baja California Sur numera sin la palabra «Artículo» («1o.- El Estado…»; se usa si esa serie es
de diez o más y más del doble que la de «Artículo», que aquí solo traen los transitorios). Resultado: Constitución de Morelos 2 →
185, Código Familiar de Morelos 2 → 917, Constitución de Sinaloa 7 → 176, Constitución de Baja California Sur 14 → 181, Código
Penal de Puebla 36 → 629, Código Fiscal de Michoacán 22 → 179. Las 10 leyes federales de control, idénticas. Las estatales ya
leídas se vuelven a dividir.
Segundo barrido (mismo día): en muchos PDF el «Artículo 1» queda pegado al encabezado anterior («Objeto de la Ley Artículo 1.
…», «Capítulo I Principios del Procedimiento Artículo 1. …», «REFORMADA P.O. 7648 SPTO. I 23-DICIEMBRE-2015 Artículo 1. …») y
la ley entera caía en el encabezado. Se separa si lo de antes tiene a lo más 160 letras, no cierra una oración (palabra de cuatro
o más minúsculas y su punto) y no termina en una palabra que cite («al», «del», «conforme»…); y «Artículo l°» (ele por uno) se
lee como 1. Código de Procedimientos Penales de Chiapas 14 → 567, Código de Procedimientos Civiles de Oaxaca 7 → 1,000, Ley de
Educación de Quintana Roo 0 → 164, Código Fiscal de Tabasco 3 → 217, Código Penal de Tabasco 2 → 414. Federales de control,
idénticas. Quedan sin texto los PDF escaneados (Código de Procedimientos Civiles de Yucatán, 30 MB de imágenes): sin OCR.

## 2026-12-16 — Criterios del SAT de años anteriores

Hasta 2022 los anexos 3 y 7 no separan vigentes y derogados: sus apartados van por letra («A. Criterios del CFF») y el cuerpo
empieza en el segundo apartado A. En enero de 2023 se publicó la «Modificación al Anexo 7 de la RMF para 2022» (sin ordinal): cada
año se arma con sus publicaciones y las del año siguiente, y de cada anexo se toma el año que dice su encabezado. Las notas del
SIDOF vacías que sí tienen Word (`existeDoc`), como los anexos de enero de 2021, se leen de su Word. 2022: Anexo 7, 165 criterios;
Anexo 3, 75; más la modificación de enero de 2023.
Las notas de 2021 ligan su PDF con dirección relativa («/2021/SHCP/SHCP_ANEXOSRM_110120.pdf»): ahora se reconocen como de
dof.gob.mx, con lo que se leen la Resolución de 2021 y sus anexos que estaban «sin texto». Y una nota sin PDF ni texto que el
SIDOF marca con Word (`existeDoc`) se lee de su Word.

## 2026-12-16 — Leyes estatales: cada minuto las suyas

Con las leyes pesadas (PDF grandes de servidores lentos) un turno retenía el turno único varios minutos y los minutos siguientes
se saltaban: de 16 por minuto bajó a unas 2. Ahora el turno único es solo para leer listas; las leyes se reservan al elegirlas
(intento anotado y su reintento en el futuro, en un solo lote), así cada minuto lee las suyas aunque el anterior siga; cada
descarga tiene a lo más dos minutos, y las que no alcanzaron a empezar se liberan para el minuto siguiente.

## 2026-12-16 — Avisos de reforma por correo

Con el sí de David («los avisos de reforma por correo, está bien haz un aviso de privacidad, arranca»): `src/avisos/correo.ts`.
Alta en el sitio (correo, ley o «todas», casilla del aviso de privacidad /privacidad#avisos) → correo de confirmación → desde la
confirmación, un correo por cada aviso nuevo de esa ley (los anteriores no), con su baja de un clic (RFC 8058). Datos personales
en la base aparte del boletín (`datosmexico-newsletter`, enlace `DB_CORREOS`; `src/avisos/schema_correo.sql`), tokens guardados
como SHA-256; envío por el correo de Cloudflare (enlace `CORREO`) desde avisos@datosmexico.org. A lo más 3 correos de
confirmación al día por correo y ley; alta limitada a 5 por minuto por dirección IP; la respuesta del alta es la misma esté o no
suscrito el correo. Rutas: POST `/api/v1/avisos/correo`, `/confirmar`, `/baja`.

## 2026-12-16 — Las tesis del TFJA

Con el sí de David («Sobre la jurisprudencia, OK»): solo las tesis de la Revista del TFJA (jurisprudencias, precedentes y
criterios aislados), ligando al PDF oficial y sin guardarlo ni servirlo. Una lista por época al día y un número por minuto;
cada número cotejado con su índice. Detalle en `docs/FUENTES-EN-VIVO.md`. Para publicar: `src/tfja/schema.sql` en remoto y
después el Worker.
Ajustes del mismo día: desde 2026 la cabeza de página es «56 Precedente Pleno» y el pie llega pegado («142Tribunal Federal de
Justicia Administrativa»): se quitan. Después de cada precedente la Revista publica un extracto de la sentencia («C O N S I D E
R A N D O : …»): va aparte, en `sentencia` (también texto judicial), y los datos quedan en a lo más 3 mil letras. Noviembre de
2026: 37 de 37. Columna nueva con `src/tfja/schema_2.sql` en remoto; los números ya leídos se vuelven a leer.

## 2026-12-16 — Los 500 de cada minuto: el buscador de leyes estatales saturaba la base

Medido en producción la noche del 15 al 16: ráfagas de 500 en todas las lecturas a la vez (clima, sismos, focos, barcos,
bicis, leyes), de unos segundos, entre el segundo 23 y el 31 de varios minutos. El registro del Worker dice la causa:
`D1_ERROR: D1 DB is overloaded. Too many resources consumed within a 10 second window` (también en «leyes custodio» y «dof
relleno»). `wrangler d1 insights` de la última hora: una sola consulta, `DELETE FROM est_fts WHERE estado = ? AND clave = ?`,
380 veces, 105 millones de filas leídas y 195 s; la siguiente, 5 s. `est_fts` es FTS5 y `estado` y `clave` son UNINDEXED: ese
borrado recorre el buscador entero, y el custodio lo hacía con cada ley, también con las que lee por primera vez.

- `src/estatales/custodio.ts`: lo del buscador solo se borra si la ley ya tenía artículos guardados. Una ley nueva no
  recorre nada. El recorrido queda para cuando cambia una ley ya guardada. El mismo patrón está en `leyes_articulos_fts`,
  `rmf_fts`, `scjn_fts` y `tfja_fts`, pero son tablas chicas y solo se tocan cuando cambia un documento; no se tocaron.
- `src/lib/ultimo-bueno.ts`: la última respuesta buena de cada lectura pública se guarda en el borde (Cache API). Mientras
  tiene menos de su `max-age` se entrega sin consultar (`x-guardado: fresco`); si la consulta da 5xx y hay copia reciente, sale
  la copia y se dice (`x-guardado: respaldo`, `Warning: 110`). No toca lo que no declara caché pública, lo que lleva
  autorización, las conexiones en vivo ni las comprobaciones y tomas del pulso. Una copia no gasta cupo del límite de pedidos.

Pruebas: 502 de 502 (7 nuevas de la compuerta; la de leyes estatales cuenta los borrados del buscador: 0 en siete leyes
nuevas, 1 en la que cambia). Para publicar: solo el Worker; no hay esquema nuevo.

## 2026-12-16 — Los otros buscadores: el borrado ya no los recorre sin necesidad

El mismo patrón que saturó la base con las leyes estatales (borrar de un buscador FTS5 por una columna UNINDEXED lo recorre
entero) estaba en cinco lugares más. Eran tablas chicas y borrados raros, pero crecen. Ahora cada uno pregunta antes, por una
llave o un índice, si había algo guardado (`hay` en `src/lib/db.ts`) y solo entonces borra:

- `leyes_articulos_fts` (leyes federales): si la ley ya tenía artículos.
- `scjn_fts` (sentencias): si la sentencia ya tenía su texto en el almacén (`texto_r2`, que se anota en el mismo lote).
- `tfja_fts` (tesis del TFJA): si ese número de la Revista ya tenía tesis.
- `rmf_fts` (reglas de la miscelánea, en la resolución y en cada modificación): si la publicación ya tenía su texto.
- `rmf_criterios_fts` (criterios): si el año ya tenía criterios armados.

Lo que se lee por primera vez no recorre nada; lo que se vuelve a leer borra lo suyo una vez, como antes. Queda pendiente el
caso de fondo de `est_fts`: cuando cambia una ley estatal ya guardada el borrado sigue recorriendo el buscador (cientos de
miles de filas); para quitarlo hay que ligar cada fila del buscador con la de su artículo (por `rowid`) y rehacer el buscador
una vez.

Pruebas: 502 de 502; las de cada custodio cuentan los borrados (0 en la primera lectura, 1 al releer) y que no queden
repetidos en el buscador. Para publicar: solo el Worker.

## 2026-12-16 — Búsquedas que fallaban con más de cien resultados

Al comprobar en producción lo publicado en #127 salió un error que no era de ese cambio: `/api/v1/sentencias?q=…` respondía
500 con cualquier palabra común. En el registro: `D1_ERROR: too many SQL variables`. D1 admite a lo más 100 variables por
consulta, y esas rutas mandaban una por cada resultado hallado. Buscando el mismo patrón salieron cinco rutas:

| Ruta | Qué pasaba |
|---|---|
| `/api/v1/sentencias?q=` | 500 con más de 100 sentencias halladas (cualquier palabra común) |
| `/api/v1/rmf/{año}/criterios?q=` | lista vacía, sin error: «ley» o «impuesto» decían 0 de 257 |
| `/api/v1/dof/notas?limite=` | 500 con notas de más de 100 días distintos |
| `/api/v1/estados/buscar?limite=` | 500 con `limite` de 51 a 100 |
| `/api/v1/rmf/buscar?limite=` | 500 con `limite` de 51 a 100 |

Y una que iba a fallar: la ficha de un artículo con más de 98 reformas (el 73 constitucional lleva 83).

Arreglo: la lista va en una sola variable, como JSON (`EN_LISTA`, `EN_PARES` y `listaJson` en `src/lib/db.ts`). Comprobado
en la base real, solo con lecturas: con 150 a 257 valores cada consulta devuelve todo y busca por su llave o su índice.

Por qué no lo vieron las pruebas: el SQLite de casa admite miles de variables. La base de mentira (`pruebas/d1.mjs`) tiene
ahora el mismo tope de 100, y cada ruta su prueba con más de cien resultados; las seis fallaban antes del arreglo.

Lo que queda: los cubos dicen aceptar 500 valores por filtro y con más de cien responden 504 (con su explicación); y en
criterios un fallo de la consulta se sigue leyendo como «no hay» (por eso este salió callado).

Pruebas: 508 de 508. Para publicar: solo el Worker.

## 2026-12-16 — Tres búsquedas de sentencias seguidas saturaban la base

Al verificar #128 en producción, una tanda de peticiones respondió 500 en rutas que funcionaban. Reproducido con el registro
abierto: tres búsquedas de sentencias en ocho segundos y la base responde «D1 DB is overloaded. Too many resources consumed
within a 10 second window» durante unos cinco segundos. En esa ventana falla toda lectura que no tenga copia en el borde
(las que la tienen respondieron bien: la compuerta de la última respuesta buena hizo su trabajo). Ya pasaba antes de hoy.

Medido en la base real, solo con lecturas, buscando «ley»:

| Búsqueda | Antes | Ahora |
|---|---|---|
| Sentencias (50 resultados) | 2.5 s | 0.33 s: ordenar 0.08 s y 50 fragmentos 0.25 s |
| Leyes estatales con filtro de estado («transparencia», cdmx) | 1.2 s, 7 608 filas leídas | 0.14 s, 1 575 |
| Leyes estatales sin filtro | 0.41 s, 228 952 filas leídas | 0.48 s, 99 |
| Leyes federales | 0.27 s, 41 962 filas leídas | 0.07 s, 199 |

Dos causas:

- En sentencias cada trozo del buscador es el texto entero de una sentencia (hasta 800 000 letras), y armar su fragmento lo
  recorre completo. Se armaban 300 por búsqueda. Ahora primero se pide el orden, sin fragmentos, y los fragmentos se arman
  solo de las sentencias que se entregan (50 si no se pide otra cosa, 200 a lo más).
- `ORDER BY bm25(tabla)` hace leer cada fila hallada para ordenarla; `ORDER BY rank` es el mismo orden hecho por el buscador.
  Mismo resultado en las cuatro mediciones (mismas filas, mismas letras).

Lo que queda: una búsqueda de sentencias con `limite=200` sigue costando cerca de 1 s; para bajarla habría que partir cada
sentencia en trozos chicos y rehacer su buscador. TFJA, reglas y criterios no se tocaron: son tablas chicas y no se midieron.

Pruebas: 508 de 508; la de sentencias cuenta de cuántas se arma fragmento (130 y 5, las entregadas). Para publicar: solo el
Worker.

## 2026-12-16 — Búsquedas ligeras: lo que se vio en producción

Publicado #129 (versión `6cd60300-02a1-499c-9785-4339290a2d28`). Con el registro abierto, la misma secuencia que saturaba la
base (tres búsquedas de sentencias en tres segundos, con lecturas ligeras entre ellas): todo 200, ningún «overloaded», 40
eventos sin un 500.

El tiempo completo de la ruta en el servidor, que es más que la suma de las consultas medidas por separado (0.33 s):

| Búsqueda de sentencias | Antes | Ahora |
|---|---|---|
| 50 resultados («amparo», «controversia», «inconstitucionalidad») | 1.6 a 2.9 s | 0.47 a 0.73 s |
| 200 resultados («ley») | 2.9 s | 2.0 s |

No se probó una ráfaga mayor que tres búsquedas seguidas.

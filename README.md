# datos-mexico-api

API pública del observatorio [Datos México](https://datosmexico.org): `https://api.datosmexico.org`.
Documentación interactiva en [`/docs`](https://api.datosmexico.org/docs) (Swagger), [`/redoc`](https://api.datosmexico.org/redoc) y
[`/openapi.json`](https://api.datosmexico.org/openapi.json).

## Qué sirve

| Dominio | Contenido | Prefijo |
|---|---|---|
| CONSAR | Ahorro para el retiro: cuentas, recursos, rendimientos, comisiones, por AFORE y periodo | `/api/v1/consar/*` |
| ENIGH | Ingreso y gasto de los hogares (INEGI), tabulados y microdatos agregados | `/api/v1/enigh/*` |
| CDMX | Nómina y servidores públicos del Gobierno de la Ciudad de México | `/api/v1/servidores/*`, `/api/v1/sectores/*`, … |
| ENOE | Indicadores laborales trimestrales 2005T1-2026T2 (nacional y por entidad, recalculados desde los microdatos oficiales y exactos contra el Banco de Indicadores del INEGI) y los microdatos completos 2005T1-2026T2 (111 millones de filas, paginados por cursor; desde 2025T2 con todas las filas de los CSV oficiales) | `/api/v1/enoe/*` |
| INEGI Banco de Indicadores | Los 31,817 indicadores con sus observaciones nacionales, estatales y municipales, el árbol temático del INEGI (182 temas) que da a cada indicador su ruta y búsqueda sin acentos con sinónimos | `/api/v1/inegi/*` |
| INEGI BIE | Banco de Información Económica: las 88,675 series económicas del INEGI (INPC, PIB, IGAE, comercio exterior, coyuntura, cuentas nacionales…) por área geográfica, 8.7 millones de observaciones, con su árbol temático (22,762 temas) y búsqueda con sinónimos | `/api/v1/bie/*` |
| INEGI datos abiertos | Catálogo y descarga de todos los microdatos (4,259 archivos de 103 programas, convertidos a Parquet con sus catálogos y sus originales) y de los 18,150 tabulados de 183 programas | `/api/v1/inegi/datos-abiertos/*` |
| DENUE | Las 6,138,075 unidades económicas, con búsqueda por cercanía | `/api/v1/denue/*` |
| Censo 2020 | Indicadores por localidad (ITER) y por AGEB y manzana | `/api/v1/censo2020/*` |
| ANUIES | Anuario Estadístico de Educación Superior completo: 6,066 instituciones, 26 ciclos (2000-2001 a 2025-2026), 953,653 programas-ciclo con 167 cifras cada uno, por sexo, edad, discapacidad, lengua indígena y procedencia | `/api/v1/anuies/*` |
| UNAM | Concurso de Selección a licenciatura (distribución de aciertos por carrera-plantel, encabezados oficiales, universo, cobertura, cronología; CC BY 4.0) y la UNAM en el Anuario ANUIES | `/api/v1/unam/*` |
| Cubos | La capa que consume el explorador del observatorio (datosmexico.org/observatorio): 39 cubos con medidas y dimensiones sobre ANUIES, ENOE, CONSAR, Censo 2020, registros vitales (defunciones 1990-2024 y nacimientos 1985-2024), DENUE, ENIGH, ENDUTIH, ENADID, ENDIREH, percepción de inseguridad (ENVIPE y ENSU), CDMX, UNAM y los dos bancos del INEGI (Banco de Indicadores y BIE); consulta agregada con filtros, jerarquías y descarga JSON/CSV desde una URL que reproduce cada tabla | `/api/v1/cubos/*` |
| Erratas | Registro público de erratas detectadas en las fuentes, con revisión | `/api/v1/erratas/*` |
| Clima | Clima actual de las 32 capitales estatales custodiado desde Open-Meteo (fuente de 15 minutos, refresco cada 5, verificado 32 de 32) y reportado al pulso como el dato `datos-mexico/clima-capitales` | `/api/v1/clima/*` |
| Sismos | Sismos recientes del SSN (UNAM) leídos del canal RSS una vez por minuto, con la latencia medida entre el origen y su publicación: la sonda del Protocolo DPM | `/api/v1/sismos/*` |
| Aeronaves | Aeronaves en vuelo a 250 millas náuticas de la Ciudad de México, leídas cada 90 segundos de adsb.lol, una red de receptores ADS-B de voluntarios (ODbL 1.0). Escalón 3 de la jerarquía de fuentes: no se encontró una publicación oficial mexicana de estas posiciones en tiempo real. Sin matrículas ni aeronaves militares o con petición de privacidad | `/api/v1/aeronaves/*` |
| Aeronaves, día por día | El cielo de cada día sobre México, del archivo diario de adsb.lol (ODbL 1.0), procesado por el observatorio con un guion público: aeronaves distintas sobre las 32 entidades, cuántas a la vez en cada minuto, por entidad, la imagen de los corredores del día y el instante de más tráfico. Escalón 3. Dato diario, fuera de clase por su fuente. Sin matrículas ni direcciones ICAO; indicativo solo de aerolínea; sin aeronaves militares o con petición de privacidad | `/api/v1/aeronaves/dias/*` |
| Focos de calor | Las anomalías térmicas que detectan sobre México los instrumentos VIIRS (NOAA-20 y NOAA-21) y MODIS (Aqua), de NASA FIRMS. Escalón 2 de la jerarquía de fuentes: lo publica quien lo produce. Un foco no es necesariamente un incendio. Fuente por evento y fuera de clase: los satélites pasan en general dos veces al día; el observatorio pregunta cada 5 minutos y mide cuánto tarda la fuente en entregar cada paso. Cada foco va con su entidad según el Marco Geoestadístico 2025 del INEGI | `/api/v1/focos/*` |
| ECOBICI | Bicicletas y anclajes disponibles en cada cicloestación de ECOBICI (Ciudad de México), leídos cada 20 segundos de la fuente pública en tiempo real del sistema (GBFS). Escalón 2 de la jerarquía de fuentes: lo publica el propio sistema. La fuente declara su propio reloj (se republica cada 10 segundos) y no da historia: el observatorio guarda cada cambio de estado de cada estación. Cada respuesta dice si el sistema está abierto: de 00:30 a 05:00 no presta bicicletas. Cada estación va con su alcaldía según el Marco Geoestadístico 2025 del INEGI. La fuente no declara licencia; se usa con crédito | `/api/v1/ecobici/*` |
| Barcos, por radar | Barcos en el mar frente a Veracruz, vistos por el radar del satélite Sentinel-1 (Copernicus) cada tres días: dónde está cada uno, a cuántos km del puerto y cuánto mide, con la imagen del radar. Lo procesa un guion público en GitHub (`scripts/barcos_radar.mjs`). | `/api/v1/barcos/veracruz/radar` |
| Uso | Quién usa el observatorio, contado en su propia puerta y sin identificar a nadie: las lecturas que un asistente de inteligencia artificial hace a nombre de una persona (las verifica Cloudflare) y las personas distintas que cada día recibieron un dato en clase, y las llamadas al conector para asistentes. Tres cuentas que nunca se suman. | `/api/v1/uso/asistentes`, `/api/v1/uso/asistentes/serie`, `/api/v1/uso/personas`, `/api/v1/uso/conector` |
| Conector para asistentes | La puerta por la que un asistente de inteligencia artificial le pregunta al observatorio mientras contesta (Model Context Protocol): cuatro herramientas de solo lectura sobre esta misma API (buscar datos, leer una ruta, establecimientos cerca de un punto, bicicletas cerca de un punto). Sin llave; no guarda nada de quien pregunta. [`docs/CONECTOR.md`](docs/CONECTOR.md) | `POST /mcp` |
| Barcos | Buques atracados en el puerto de Veracruz y las horas de cada escala (llegada, espera fondeado, atraque, salida), de los reportes públicos del sistema del puerto (MEDI-PORT, ASIPONA Veracruz): la lista cada 5 minutos, el histórico y los programados cada hora. Escalón 2 de la jerarquía de fuentes. No trae posiciones: dice en qué muelle está cada buque. Fuera de clase: el puerto no declara en cuánto tiempo captura cada movimiento, y el observatorio lo mide | `/api/v1/barcos/veracruz/*` |
| Vuelos | Salidas y llegadas del Aeropuerto Internacional de la Ciudad de México (AICM), de su tablero público, leído completo cada 5 minutos: aerolínea, vuelo, hora programada, destino u origen, terminal, sala y estatus. Escalón 2 de la jerarquía de fuentes. El tablero no trae la hora real ni dice cuándo cambió cada cosa: el observatorio anota en qué lectura vio cada cambio. Fuera de clase: el aeropuerto no declara en cuánto tiempo actualiza el tablero. No es la estadística oficial de puntualidad | `/api/v1/vuelos/aicm*` |
| Fuentes en vivo | El catálogo de las fuentes que usan el molde ([`docs/FUENTES-EN-VIVO.md`](docs/FUENTES-EN-VIVO.md)): quién produce cada dato, en qué escalón cae, bajo qué condiciones se usa y sus tres relojes; y la cara pública con la que el pulso comprueba lo reportado | `/api/v1/fuentes/*` |
| Pulso DPM | El pulso del [Protocolo DPM · Datos Por México](https://github.com/Datos-Mexico/datos-mexico-dpm): los sistemas adheridos reportan resúmenes por minuto, ingestas y personas por día; el pulso calcula por reloj la clase de cada dato (DPM, DPS o DPMS; lo más lento se dice con su cadencia), las personas atendidas, el latido y el caudal, y sirve la insignia viva. Corre cada minuto con un disparador programado | `/dpm/v1/*` |
| Catálogo | Qué bases hay, su origen, su esquema y su fecha de corte | `/api/v1/catalogo/*` |

Las bases oficiales son de solo lectura a través de la API. La única escritura pública es el reporte de erratas
(requiere cuenta); los reportes al pulso DPM exigen la llave de reporte de cada sistema adherido; las demás escrituras son
administrativas o de la tabla de demostración del curso.

## Principios

- **Fidelidad a la fuente.** Cada valor se conserva como lo publica la institución; los códigos con ceros a la
  izquierda se guardan como texto; una columna solo se promueve a número si todos sus valores lo son.
- **Verificación medible.** Cada carga se verifica por conteo de filas contra el origen; los originales del INEGI se
  conservan con su SHA-256; la paridad con la API anterior se probó ruta por ruta (`docs/paridad/`).
- **Sin motor externo.** Todo vive en Cloudflare: Workers (Hono + chanfana), D1 (SQLite) para catálogos y tablas
  consultables, R2 para archivos Parquet y originales. Los microdatos de la ENOE se leen directamente de particiones
  Parquet en R2 desde el worker.
- **Bitácora.** Cada decisión técnica, cuello de botella y verificación está en `docs/BITACORA.md`.

## Estructura

```
src/            worker (TypeScript): un módulo por dominio, cubos/ (capa declarativa del explorador), dpm/ (pulso del Protocolo DPM: esquema, evaluación, rutas, insignia), fuentes/ (el molde de las fuentes en vivo), más lib/ (auth, límites, caché, errores)
pruebas/        pruebas con Node, sin dependencias: cargan el Worker completo con SQLite en memoria y ponen a las fuentes en vivo a reportar al pulso de producción
scripts/        ingesta y verificación (Python: pyarrow, boto3; zsh para cargas a D1); `focos_territorio.py` genera los contornos de entidades y municipios para los focos de calor; `aeronaves_dia.mjs` procesa el archivo diario de aeronaves (lo corre GitHub cada madrugada)
data/           (no versionado) exportes, manifiestos, secretos locales
docs/           BITACORA.md, PLAN.md, FUENTES-EN-VIVO.md, INEGI-UNIVERSO.md, paridad/ (comparación con el legacy), legacy/ (contratos originales)
wrangler.jsonc  bindings: bases D1, bucket R2, límites por ruta
```

## Desarrollo

```
npm install
npm run check          # tsc --noEmit
npm test               # pruebas de las fuentes en vivo (Node 24 o posterior; no salen a la red)
npx wrangler dev       # local; los datos viven en remoto, usar --remote para consultarlos
npx wrangler deploy
```

Secretos del worker (`SECRET_KEY`; `ADSB_LOL_LLAVE` para la fuente de aeronaves, que sin ella no se consulta) con `wrangler secret put`; en local, `.dev.vars`. Los scripts de ingesta leen
`data/.secretos.env` (token del INEGI, token de Cloudflare, credenciales S3 de R2); ninguno de esos archivos se versiona.

## Manifiestos y reproducibilidad

Cada tabla publicada tiene una línea en un manifiesto (`data/inegi/manifiesto-*.jsonl`, `data/enoe/particiones/manifiesto.jsonl`, …)
con origen, filas, esquema, tamaño, clave en R2, hash del original, máquina y fecha. El catálogo en D1 se reconstruye
desde los manifiestos (`scripts/inegi_catalogo_d1.py`) y el almacén se concilia contra ellos (`scripts/inegi_conciliar_r2.py`):
nada referenciado puede faltar y nada sin referencia debe quedar.

## Licencia y uso

Los datos pertenecen a sus fuentes (INEGI, CONSAR, Gobierno de la Ciudad de México, ANUIES, UNAM) bajo sus términos de uso; el dataset del Concurso de Selección de la UNAM es del observatorio (CC BY 4.0). El código de
este repositorio se publica como contribución académica del observatorio bajo licencia MIT ([`LICENSE`](LICENSE)), la que
ya declara el documento OpenAPI de la API; términos de uso del servicio en `https://datosmexico.org/privacidad`.

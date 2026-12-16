import { Hono } from "hono";
import { cors } from "hono/cors";
import { fromHono } from "chanfana";
import { ZodError } from "zod";
import { HTTPException } from "hono/http-exception";
import { DESCRIPCION, TITULO, VERSION } from "./descripcion";
import type { Context } from "hono";
import { Salud } from "./endpoints/salud";
import { Afores, TiposRecurso } from "./consar/catalogos";
import { RecursosComposicion, RecursosImssVsIssste, RecursosPorAfore, RecursosPorComponente, RecursosSerie, RecursosTotales } from "./consar/recursos";
import { ComisionesSerie, ComisionesSnapshot, FlujosSerie, FlujosSnapshot, PeaCotizantesSerie, TraspasosSerie, TraspasosSnapshot } from "./consar/flujos";
import { ActivoNetoAgregado, ActivoNetoSerie, ActivoNetoSnapshot, RendimientosSerie, RendimientosSistema, RendimientosSnapshot } from "./consar/activo_rendimiento";
import { CuentasSerie, CuentasSistema, CuentasSnapshot, MedidasSerie, MedidasSnapshot, MetricasCuenta, MetricasSensibilidad } from "./consar/medidas_cuentas";
import { PreciosComparativo, PreciosGestionComparativo, PreciosGestionSerie, PreciosGestionSnapshot, PreciosSerie, PreciosSnapshot } from "./consar/precios";
import { ActividadAgro, ActividadJcf, ActividadNoagro, EnighMetadataEndpoint, EnighValidaciones, GastosByRubro, HogaresByDecil, HogaresByEntidad, HogaresSummaryEndpoint, PoblacionDemographics } from "./enigh/endpoints";
import { ActividadCdmxVsNacional, AportesVsJubilaciones, Bancarizacion, DecilServidoresCdmx, GastosCdmxVsNacional, IngresoCdmxVsNacional, TopVsBottom } from "./comparativo/endpoints";
import { ExportCsv, ServidorDetalle, ServidoresLista, ServidoresStats } from "./cdmx/servidores";
import { CatNivelesSalariales, CatPuestos, CatSectores, CatSexos, CatTiposContratacion, CatTiposNomina, CatTiposPersonal, CatUniversos, SectorStats, SectoresCompare, SectoresLista } from "./cdmx/sectores_catalogos";
import { BrechaEdad, DashboardStatsEndpoint, PuestosRanking, SectoresRanking } from "./cdmx/dashboard_analytics";
import { NombramientoDetalle, NombramientosLista, PersonaDetalle, PersonasLista } from "./cdmx/personas_nombramientos";
import { cacheControl } from "./lib/cache";
import { CatalogoEntidades, CatalogoEtapas, CatalogoIndicadores, EnoeHealthEndpoint, EnoeMetadataEndpoint, EntidadRanking, EntidadSerie, EntidadSnapshot, NacionalSerie, NacionalSnapshot, PosicionSerie, PosicionSnapshot, SectorSerie, SectorSnapshot } from "./enoe/endpoints";
import { CatalogoDatasets, CatalogoEsquema } from "./catalogo/endpoints";
import { InegiCatalogo, InegiArbol, InegiIndicador, InegiIndicadores, InegiObservaciones, InegiResumen } from "./inegi/endpoints";
import { BieArbol, BieObservaciones, BieResumen, BieSerie, BieSeries } from "./bie/endpoints";
import { DatosAbiertosDescarga, DatosAbiertosPrograma, DatosAbiertosProgramas, DatosAbiertosResumen, DatosAbiertosTabulados } from "./inegi/datos_abiertos";
import { DenueActividades, DenueCerca, DenueEdiciones, DenueHistorico, DenueHistoricoDescarga, DenueResumen, DenueUnidad, DenueUnidades } from "./denue/endpoints";
import { CensoIndicador, CensoIndicadores, CensoLocalidad, CensoLocalidades, CensoResumen } from "./censo2020/endpoints";
import { AuthMe, AuthRegister, AuthToken } from "./auth/endpoints";
import { ErrataBorrar, ErrataDetalle, ErrataReportar, ErrataRevisar, ErratasLista } from "./erratas/endpoints";
import { DemoBorrar, DemoCrear, DemoEditar, DemoEstudiante, DemoEstudiantes, DemoReset, DemoResumen, DemoToggleBono } from "./demo/endpoints";
import { AdminRefrescarTablero } from "./cdmx/operacion";
import { AdminEspejo } from "./admin/espejo";
import { ClasificadorCmo, ClasificadorCmoCodigo, ClasificadorScian, ClasificadorScianCodigo, ClasificadorSinco, ClasificadorSincoCodigo, ClasificadoresLista, GeoEntidades, GeoLocalidad, GeoLocalidades, GeoMunicipios } from "./clasificadores/endpoints";
import { MgCapa, MgDescargaCapa, MgDescargaEstado, MgDescargaNacional, MgEstados, MgResumen } from "./inegi/mg";
import { SaicActividades, SaicDatos, SaicDescarga, SaicResumen, SaicVariables } from "./inegi/saic";
import { TabuladosArchivo, TabuladosCuadro, TabuladosCuadros, TabuladosFamilias } from "./inegi/tabulados";
import { MicrodatosCount, MicrodatosList, MicrodatosSchema } from "./enoe/microdatos";
import { AnuiesAgregado, AnuiesCiclos, AnuiesColumnas, AnuiesDescarga, AnuiesEdades, AnuiesInstitucion, AnuiesInstituciones, AnuiesPrograma, AnuiesProgramas, AnuiesProcedencia, AnuiesResumen, AnuiesSerie, AnuiesValores } from "./anuies/endpoints";
import { UnamAnuarioAgregado, UnamAnuarioCampos, UnamAnuarioCarreras, UnamAnuarioEdades, UnamAnuarioNiveles, UnamAnuarioPlanteles, UnamAnuarioProcedencia, UnamAnuarioSerie, UnamConcursoArchivos, UnamConcursoDistribucion, UnamConcursoEncabezados, UnamConcursoTabla, UnamConcursoUniverso, UnamDescarga, UnamResumen } from "./unam/endpoints";
import { CuboDatos, CuboFicha, CuboMiembros, CubosCatalogo } from "./cubos/endpoints";
import { DpmAvisoDePrueba, DpmDato, DpmDatoComprobaciones, DpmDatoDeclarar, DpmDatoHistorial, DpmEstado, DpmEvaluar, DpmIngestas, DpmInsignia, DpmResumenes, DpmSistema, DpmSistemaAlta, DpmSistemaLlave, DpmSerie, DpmTomas, DpmUsuariosLectura, DpmUsuariosReporte, cicloPulso } from "./dpm/endpoints";
import { servirRed } from "./dpm/red";
import { ClimaAvisoOriginal, ClimaAvisos, ClimaMalla, ClimaMallaArchivo, ClimaSatelite, ClimaSateliteCuadro } from "./clima/endpoints";
import { actualizarMallas } from "./clima/malla";
import { actualizarSatelite } from "./clima/satelite";
import { custodiarAvisos } from "./clima/avisos";
import { ClimaCiudad, ClimaConstancia, ClimaEntregaMinutos, ClimaErrorSmn, ClimaNormales, ClimaNormalHoy, ClimaPronosticoSmn } from "./clima/endpoints-ficha";
import { actualizarPronosticoSmn } from "./clima/pronostico-smn";
import { custodiarAire } from "./clima/aire";
import { ClimaActual, ClimaCapital, ClimaComprobacion, ClimaComprobacionEntrega, ClimaComprobacionEstaciones, ClimaEntrega, ClimaErrorModelo, ClimaEstaciones, ClimaLotes, ClimaMedicion, ClimaMensajeOriginal, ClimaSondaEmas } from "./clima/endpoints";
import { custodiarSinoptica } from "./clima/sinoptica";
import { custodiarAeropuertos } from "./clima/aeropuerto";
import { sondearEmas } from "./clima/emas";
import { reportarClimaOficial } from "./clima/pulso";
import { ClimaEnVivo, conectarEnVivo } from "./clima/envivo";
import { SismosComprobacion, SismosRecientes } from "./sismos/endpoints";
import { leerSismos } from "./sismos/sonda";
import { FuentesCatalogo, FuentesComprobacion } from "./fuentes/endpoints";
import { FUENTES } from "./fuentes/catalogo";
import { contarUso } from "./uso/medio";
import { cerrarDias } from "./uso/personas";
import { UsoAsistentes, UsoAsistentesSerie, UsoConector, UsoPersonas } from "./uso/endpoints";
import { atender as atenderConector } from "./mcp/servidor";
import { AeronavesAhora, AeronavesSerie } from "./aeronaves/endpoints";
import { AeronavesDia, AeronavesDiaCorredores, AeronavesDiaInstante, AeronavesDias } from "./aeronaves/dia-endpoints";
import { AeronavesEnVivo, conectarAeronaves } from "./aeronaves/envivo";
import { AeronavesComprobacionEntrega, AeronavesEntrega, AeronavesEntregaMinutos } from "./aeronaves/vivo-endpoints";
import { reportarAeronavesEntrega } from "./aeronaves/pulso";
import { FocosAhora, FocosSerie } from "./focos/endpoints";
import { DofCobertura, DofDia, DofEjemplar, DofHoy, DofNotas, DofSerie } from "./dof/endpoints";
import { rellenarDof } from "./dof/relleno";
import { custodiarPendientes } from "./dof/custodio";
import { completarTitulosPlanos } from "./dof/fuente";
import { LeyArticulo, LeyArticulos, LeyDocumento, LeyFicha, LeyTexto, LeyesBuscar, LeyesCobertura, LeyesLista, LeyesReformas } from "./leyes/endpoints";
import { custodiarLeyes } from "./leyes/custodio";
import { Actualizacion, IndicadorEnFecha, IndicadorSerie, IndicadoresCobertura, IndicadoresHoy, Inpc, Recargos, SalarioMinimo, Uma } from "./indicadores/endpoints";
import { rellenarIndicadores } from "./indicadores/dof";
import { leerNotasDeValores } from "./indicadores/notas";
import { Avisos, AvisosAtom, DofNotasAtom } from "./avisos/endpoints";
import { ArticuloVersiones, LeyCambios, LeyesCambiosRecientes } from "./leyes/versiones";
import { RmfArchivo, RmfBuscar, RmfCriterio, RmfCriterios, RmfEjercicio, RmfEjercicios, RmfRegla, RmfReglas } from "./rmf/endpoints";
import { custodiarRmf } from "./rmf/custodio";
import { TfjaResumen, TfjaRevistas, TfjaTesis, TfjaTesisLista } from "./tfja/endpoints";
import { custodiarTfja } from "./tfja/custodio";
import { SentenciaFicha, SentenciaTexto, Sentencias } from "./sentencias/endpoints";
import { custodiarSentencias } from "./sentencias/custodio";
import { EstadoArchivo, EstadoArticulo, EstadoLey, EstadoLeyes, Estados, EstadosBuscar } from "./estatales/endpoints";
import { custodiarEstatales } from "./estatales/custodio";
import { avisarReformas } from "./avisos/avisos";
import { AvisosCorreoBaja, AvisosCorreoConfirmar, AvisosCorreoSuscribir, enviarAvisosPorCorreo } from "./avisos/correo";
import { EcobiciAhora, EcobiciEstacion, EcobiciSerie } from "./ecobici/endpoints";
import { BarcosVeracruzAhora, BarcosVeracruzEscalas, BarcosVeracruzMuelles, BarcosVeracruzProgramados, BarcosVeracruzResumen } from "./barcos/endpoints";
import { BarcosRadarImagen, BarcosRadarPasada, BarcosRadarPasadas } from "./barcos/radar-endpoints";
import { VuelosAicmAhora, VuelosAicmDia, VuelosAicmVuelo } from "./vuelos/endpoints";
import { VuelosComprobacionEntrega, VuelosEntrega, VuelosEntregaMinutos, VuelosMexico } from "./vuelos/nacional-endpoints";
import { VuelosEnVivo, conectarVuelos } from "./vuelos/envivo";
import { reportarVuelosEntrega } from "./vuelos/pulso";
import { cicloDelMinuto } from "./fuentes/molde";
import { refrescarClima, CLIMA_CADA_MIN } from "./clima/refresco";
import { ErrorHttp, respuestaError } from "./lib/errores";
import { limitadorDe, limitarPeticiones, marcarPropio } from "./lib/limites";
import { ultimoBueno } from "./lib/ultimo-bueno";

export type Env = {
  DB_CONSAR: D1Database;
  DB_ENIGH: D1Database;
  DB_CDMX: D1Database;
  DB_ENOE: D1Database;
  DB_BISE: D1Database;
  DB_DENUE: D1Database;
  DB_VITALES: D1Database;
  DB_SEGURIDAD: D1Database;
  DB_BIE: D1Database;
  DB_ENCUESTAS: D1Database;
  DB_CENSO2020: D1Database;
  DB_PLATAFORMA: D1Database;
  DB_ANUIES: D1Database;
  DB_UNAM: D1Database;
  DB_CLASIFICADORES: D1Database;
  DB_TABULADOS: D1Database;
  DB_DPM: D1Database;
  SECRET_KEY: string;
  /** Protocolo DPM: llave con la que el observatorio reporta su propio dato (clima) al pulso. */
  DPM_LLAVE_DATOS_MEXICO?: string;
  DPM_PULSO_URL?: string;
  /** Fuentes en vivo: dirección pública de esta API en la declaración de cada dato. Solo se define fuera de producción. */
  API_URL_PUBLICA?: string;
  /** Aeronaves día por día: de dónde se recogen los días ya procesados. Solo se define fuera de producción. */
  AERONAVES_PUBLICACION_URL?: string;
  /** Barcos: de dónde se piden los reportes del puerto de Veracruz. Solo se define fuera de producción. */
  BARCOS_URL?: string;
  /** Barcos por radar: de dónde se recogen las pasadas ya procesadas. Solo se define fuera de producción. */
  BARCOS_RADAR_PUBLICACION_URL?: string;
  /** Aeronaves: llave de adsb.lol (gratuita, por formulario). Sin ella la fuente no se consulta. */
  ADSB_LOL_LLAVE?: string;
  /** Aeronaves: «1» gasta el cupo de la llave en una lectura cada 90 segundos todo el día (`aeronaves-centro`) en vez de en las
   *  lecturas a pedido (`aeronaves-entrega`). No se define: el cupo no alcanza para las dos. */
  AERONAVES_CADA_90S?: string;
  /** Aeronaves en vivo: permite leer adsb.lol sin llave (500 pedidos al día por dirección). Solo se define fuera de producción. */
  ADSB_LOL_SIN_LLAVE?: string;
  /** Entrega en vivo del clima (Durable Object con WebSockets en hibernación). */
  CLIMA_EN_VIVO: DurableObjectNamespace<ClimaEnVivo>;
  /** El tablero nacional de vuelos en vivo: lee los tableros solo mientras alguien mira y entrega cada aviso por WebSocket. */
  VUELOS_EN_VIVO: DurableObjectNamespace<VuelosEnVivo>;
  /** Aeronaves en vivo: lee la fuente solo mientras alguien mira y entrega cada lectura por WebSocket. */
  AERONAVES_EN_VIVO: DurableObjectNamespace<AeronavesEnVivo>;
  DATOS: R2Bucket;
  /** Avisos del pulso por correo (src/dpm/avisos.ts): el enlace de envío y, en un secreto, a quién. Sin alguno de los dos no se avisa. */
  AVISOS?: { send(mensaje: unknown): Promise<unknown> };
  /** Avisos de reforma por correo (src/avisos/correo.ts): el envío a quien se suscribió y su base aparte (datosmexico-newsletter). */
  CORREO?: { send(mensaje: { to: string; from: { email: string; name: string }; replyTo?: string; subject: string; text: string; html: string; headers?: Record<string, string> }): Promise<unknown> };
  DB_CORREOS?: D1Database;
  AVISOS_PARA?: string;
  /** Archivos de la página «la red de cada sistema» (publico/dpm/red/): solo salen por la ruta /dpm/red de src/dpm/red.ts. */
  ARCHIVOS?: Fetcher;
  RL_5: RateLimit;
  RL_10: RateLimit;
  RL_15: RateLimit;
  RL_20: RateLimit;
  RL_30: RateLimit;
  RL_60: RateLimit;
  RL_120: RateLimit;
  RL_600: RateLimit;
};
export type AppContext = Context<{ Bindings: Env }>;

const app = new Hono<{ Bindings: Env }>();
// El conector para asistentes se usa con POST: su permiso va antes que el general, que solo deja leer.
app.use("/mcp", cors({ origin: "*", allowMethods: ["POST", "OPTIONS"], exposeHeaders: ["*"], maxAge: 86400 }));
// Los avisos por correo: el sitio manda el alta, la confirmación y la baja desde el navegador.
const DESDE_EL_SITIO = cors({ origin: ["https://datosmexico.org", "https://www.datosmexico.org", "http://localhost:3001"], allowMethods: ["POST", "OPTIONS"], allowHeaders: ["content-type"], maxAge: 86400 });
app.use("/api/v1/avisos/correo", DESDE_EL_SITIO);
app.use("/api/v1/avisos/correo/*", DESDE_EL_SITIO);
app.use("*", cors({ origin: "*", allowMethods: ["GET", "OPTIONS"], exposeHeaders: ["*"] }));
// Quién usa el observatorio: se anota con la respuesta ya entregada (asistentes que leen a nombre de una persona y personas que
// reciben un dato en clase). Va antes que lo demás para ver el estado final de cada respuesta.
app.use("/api/v1/*", contarUso);
app.use("/dpm/v1/*", contarUso);
// La última respuesta buena de cada lectura pública, guardada en el borde: se entrega sin consultar mientras está vigente y
// sirve de respaldo si la consulta falla. Después de contar (una copia entregada es una persona atendida) y antes del límite
// (una copia no cuesta consulta). Ver src/lib/ultimo-bueno.ts.
app.use("/api/v1/*", ultimoBueno());
app.use("/dpm/v1/*", ultimoBueno());
app.use("/api/v1/*", limitarPeticiones);
app.use("/api/v1/*", cacheControl);
app.use("/dpm/v1/*", limitarPeticiones);
app.use("/dpm/v1/*", cacheControl);

// chanfana recorta la barra final de las rutas de colección en el documento OpenAPI; el legacy las publica con barra.
const CON_BARRA = ["/api/v1/servidores", "/api/v1/sectores", "/api/v1/personas", "/api/v1/nombramientos"];
app.use("/openapi.json", async (c, next) => {
  await next();
  const doc = (await c.res.clone().json()) as { paths: Record<string, unknown> };
  const paths: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(doc.paths)) paths[CON_BARRA.includes(k) ? k + "/" : k] = v;
  c.res = new Response(JSON.stringify({ ...doc, paths }), { status: c.res.status, headers: c.res.headers });
});

const openapi = fromHono(app, {
  docs_url: "/docs",
  redoc_url: "/redoc",
  openapi_url: "/openapi.json",
  openapiVersion: "3.1",
  generateOperationIds: true,
  raiseOnError: true,
  schema: {
    info: {
      title: TITULO,
      version: VERSION,
      description: DESCRIPCION,
      contact: { name: "Observatorio Datos México", url: "https://datosmexico.org", email: "equipo@datosmexico.org" },
      license: { name: "MIT", url: "https://opensource.org/licenses/MIT" },
      termsOfService: "https://datosmexico.org/privacidad",
    },
    externalDocs: { description: "Modelo institucional del observatorio", url: "https://datosmexico.org/modelo" },
    servers: [{ url: "https://api.datosmexico.org", description: "Producción" }],
    tags: [
      { name: "consar", description: "CONSAR — Sistema de Ahorro para el Retiro: recursos, comisiones, flujos, traspasos, activo neto, rendimientos, cuentas y precios de las SIEFOREs. Fuente: CONSAR vía datos.gob.mx." },
      { name: "enigh", description: "ENIGH 2024 Nueva Serie — microdatos completos y agregados que reproducen el comunicado oficial. Fuente: INEGI." },
      { name: "comparativo", description: "Cruces entre el padrón de servidores públicos de la CDMX y la ENIGH." },
      { name: "servidores", description: "Padrón de remuneraciones de servidores públicos de la Ciudad de México: búsqueda y estadísticas. Solo lectura." },
      { name: "sectores", description: "Sectores del padrón CDMX: lista, estadísticas y comparación." },
      { name: "catalogos", description: "Catálogos del padrón CDMX (sexos, puestos, contratación, personal, nómina, universos, sectores, niveles salariales). Solo lectura." },
      { name: "dashboard", description: "Tablero del padrón CDMX a partir de tablas derivadas (mv_dashboard_*)." },
      { name: "analytics", description: "Rankings y brechas del padrón CDMX." },
      { name: "personas", description: "Personas del padrón CDMX. Solo lectura: las correcciones se reportan en Erratas." },
      { name: "nombramientos", description: "Nombramientos del padrón CDMX. Solo lectura: las correcciones se reportan en Erratas." },
      { name: "export", description: "Exportación CSV del padrón CDMX." },
      { name: "enoe", description: "ENOE 15+ — indicadores laborales trimestrales por entidad y microdatos completos (101.5 millones de filas). Fuente: INEGI." },
      { name: "inegi", description: "Banco de Indicadores del INEGI completo: 31,817 indicadores a nivel nacional, estatal y municipal, al día con la última actualización publicada." },
      { name: "inegi-datos-abiertos", description: "Todos los microdatos y tabulados de la descarga masiva del INEGI: microdatos en Parquet con tipado riguroso y el zip original conservado, tabulados archivados íntegros, todo con manifiesto (SHA-256, filas, esquema) y avance medible contra el inventario oficial." },
      { name: "clasificadores", description: "Catálogos y clasificadores del INEGI: SCIAN 2023/2018/2013 con productos, SINCO 2019/2011, CMO histórica y el Catálogo Único de Claves de Áreas Geoestadísticas (32 entidades, 2,478 municipios, 296,633 localidades con coordenadas). Cada uno verificado contra los conteos publicados por el INEGI." },
      { name: "denue", description: "DENUE — las 6,138,075 unidades económicas del país con sus 42 campos (edición 05/2026) y las 25 ediciones históricas 2010-2026 por edición, entidad, municipio, clase y estrato. Fuente: INEGI." },
      { name: "censo2020", description: "Censo de Población y Vivienda 2020 — 286 indicadores por localidad, municipio y entidad (ITER); AGEB y manzana en archivos Parquet. Fuente: INEGI." },
      { name: "anuies", description: "Anuario Estadístico de Educación Superior (ANUIES) completo: todas las instituciones del país, 2000-2001 a 2025-2026, programa por programa (matrícula, nuevo ingreso, egresados, lugares, titulados y solicitudes por sexo, edad, discapacidad, lengua indígena y procedencia). Fuente: anuario.anuies.mx." },
      { name: "unam", description: "Todo lo que tenemos de la UNAM: el Concurso de Selección a licenciatura (distribución de aciertos por carrera-plantel, encabezados oficiales, universo, cobertura, cronología; dataset del observatorio, CC BY 4.0) y la UNAM en el Anuario ANUIES ciclo por ciclo." },
      { name: "cubos", description: "Cubos del explorador del observatorio (datosmexico.org/observatorio): una capa uniforme de medidas y dimensiones sobre las bases del catálogo, con consulta agregada en JSON o CSV y una URL que reproduce cada tabla." },
      { name: "catalogo", description: "Qué bases tenemos, hasta cuándo llegan, con qué se verificaron y su esquema. Lo que no está aquí, no lo tenemos." },
      { name: "clima", description: "Clima actual de las 32 capitales estatales, custodiado por el observatorio desde Open-Meteo (fuente de 15 minutos; refresco cada 5) y reportado al pulso del Protocolo DPM como el dato datos-mexico/clima-capitales." },
      { name: "sismos", description: "Sismos recientes del Servicio Sismológico Nacional (UNAM), leídos del canal RSS una vez por minuto con la latencia medida entre el origen y su publicación: la sonda del Protocolo DPM para saber si México tiene un dato público que llegue en segundos." },
      { name: "fuentes", description: "Las fuentes en vivo que el observatorio va a buscar, custodia y reporta al pulso del Protocolo DPM: quién produce cada dato, en qué escalón de la jerarquía de fuentes cae, bajo qué condiciones se usa y sus tres relojes. Y la cara pública con la que el pulso comprueba lo reportado." },
      { name: "uso", description: "Quién usa el observatorio, contado por el propio observatorio en su puerta. Tres cuentas que nunca se suman: las lecturas que un asistente de inteligencia artificial hace a nombre de una persona, las personas distintas que cada día recibieron un dato en clase, y las llamadas al conector para asistentes (`/mcp`). Sin identificar a nadie." },
      { name: "aeronaves", description: "Aeronaves en vuelo a 250 millas náuticas de la Ciudad de México, leídas cada 90 segundos de adsb.lol, una red de receptores ADS-B de voluntarios (ODbL 1.0). Escalón 3 de la jerarquía de fuentes: no se encontró una publicación oficial mexicana de estas posiciones en tiempo real. No se publican matrículas ni aeronaves militares o con petición de privacidad. Además, día por día: el archivo diario de la misma red, procesado por el observatorio (aeronaves distintas sobre México, cuántas a la vez en cada minuto, por entidad, y la imagen de los corredores del día)" },
      { name: "dof", description: "El Diario Oficial de la Federación, de la Secretaría de Gobernación: el índice de cada día (todas las notas de la edición matutina, vespertina y extraordinaria, con su código del DOF, la dependencia que publica y la página donde empieza) y el ejemplar completo de cada edición en PDF, guardado sin cambios con la firma electrónica del DOF y su huella SHA-256. Escalón 2 de la jerarquía de fuentes: es la publicación oficial misma. Fuente por evento y fuera de clase: el índice se lee cada 5 minutos del servicio SIDOF y se mide cuánto tarda el observatorio en tener cada ejemplar desde su firma. Primera fuente de la biblioteca de documentos oficiales." },
      { name: "indicadores", description: "Los indicadores que publica el Diario Oficial de la Federación (tipo de cambio para solventar obligaciones en dólares, UDI, TIIE a sus plazos, TIIE de fondeo, CPP y CCP), del servicio SIDOF de la Secretaría de Gobernación, tal como los publica el DOF, desde 2003. Los produce el Banco de México; el DOF es la publicación con la que valen para la ley. Escalón 2. Del texto de las notas del DOF, el INPC de cada mes y quincena, la UMA de cada año y los salarios mínimos generales, cada uno con la frase de la nota que lo dice; con ellos, el factor de actualización del artículo 17-A del Código Fiscal. Y la tasa de recargos del año, leída del texto de la Ley de Ingresos de la Federación que guarda la biblioteca." },
      { name: "estados", description: "Las leyes de los estados, de la compilación que publica cada congreso estatal: su lista, el Word o PDF de cada ley guardado tal cual con su huella, y su texto artículo por artículo, con buscador. Empieza por Nuevo León." },
      { name: "sentencias", description: "Las sentencias de la Suprema Corte de Justicia de la Nación publicadas en el Diario Oficial (acciones de inconstitucionalidad, controversias constitucionales y otras): encabezado, puntos resolutivos y votación tal cual, las leyes federales que nombran, texto completo y buscador." },
      { name: "tfja", description: "Las tesis del Tribunal Federal de Justicia Administrativa de su Revista mensual: jurisprudencias y precedentes de la Sala Superior y criterios aislados de las salas regionales, con su materia, rubro, texto y datos, cotejadas con el índice de cada número. Con buscador." },
      { name: "rmf", description: "La Resolución Miscelánea Fiscal de cada año, del Diario Oficial: la resolución, sus modificaciones y sus anexos (cada PDF guardado tal cual, con su huella), y su texto regla por regla; cada regla con lo que le hizo cada modificación, como lo publicó el DOF. Con buscador." },
      { name: "avisos", description: "Avisos de reforma: cada nota del Diario Oficial que reforma, expide, abroga o corrige una ley o un reglamento federal de la biblioteca, el mismo día que el DOF la publica, en JSON y como canal Atom (RSS) por ley. Y el canal Atom de cualquier búsqueda en el DOF (/api/v1/dof/notas.xml)." },
      { name: "leyes", description: "Las leyes federales vigentes, de la compilación de la Cámara de Diputados (LeyesBiblio): la lista, el texto vigente de cada ley en PDF guardado sin cambios con su huella SHA-256 (y cada texto nuevo que la Cámara publique, sin borrar el anterior), y la historia de cada una: la publicación original, cada decreto de reforma, cada fe de erratas, cada sentencia de la Suprema Corte y cada actualización de cantidades, con sus documentos. Cada entrada de la historia se liga al Diario Oficial de la Federación de su fecha, que el observatorio guarda con su firma. Escalón 2 de la jerarquía de fuentes, con la advertencia de la propia Cámara: su compilación es de carácter informativo y la publicación oficial es el DOF. Fuente por evento: la lista se pregunta cada 5 minutos y se mide cuánto tarda el observatorio en tener cada texto nuevo. Segunda fuente de la biblioteca de documentos oficiales." },
      { name: "focos", description: "Focos de calor detectados por satélite sobre las 32 entidades, de NASA FIRMS (VIIRS en NOAA-20 y NOAA-21, MODIS en Aqua). Escalón 2 de la jerarquía de fuentes: lo publica quien lo produce. Un foco es una anomalía térmica en un píxel, no necesariamente un incendio. Fuente por evento y fuera de clase: los satélites pasan en general dos veces al día y la fuente publica cada paso a más tardar unas horas después; el observatorio pregunta cada 5 minutos y mide esa latencia. Cada foco va con su entidad según el Marco Geoestadístico 2025 del INEGI." },
      { name: "ecobici", description: "Bicicletas y anclajes disponibles en cada cicloestación de ECOBICI (Ciudad de México), leídos cada 20 segundos de la fuente pública en tiempo real del sistema (GBFS). Escalón 2 de la jerarquía de fuentes: lo publica el propio sistema. La fuente no da historia: la serie de cambios por estación existe desde que el observatorio la guarda. La fuente no declara licencia; se usa con crédito." },
      { name: "barcos", description: "Buques atracados en el puerto de Veracruz y las horas de cada escala (llegada, espera fondeado, atraque, salida), leídos de los reportes públicos del sistema del puerto (MEDI-PORT, de la ASIPONA Veracruz): la lista de atracados cada 5 minutos, y el histórico y los programados una vez por hora. Escalón 2 de la jerarquía de fuentes: lo publica la administración del puerto. No trae posiciones: dice en qué muelle está cada buque. No es un dato por minuto: el puerto no declara en cuánto tiempo captura cada movimiento, y el observatorio mide ese retraso. Aparte, los barcos en el mar frente al puerto, vistos por el radar del satélite Sentinel-1 (Copernicus) cada tres días: escalón 1, la medición es del satélite y la detección, del observatorio." },
      { name: "vuelos", description: "Salidas y llegadas del Aeropuerto Internacional de la Ciudad de México (AICM), leídas de su tablero público cada 5 minutos: aerolínea, número de vuelo, hora programada, destino u origen, terminal, sala y estatus. Escalón 2 de la jerarquía de fuentes: lo publica el aeropuerto. El tablero no trae la hora real ni dice cuándo cambió cada cosa: el observatorio anota en qué lectura vio cada cambio de estatus y de sala. No es un dato por minuto ni la estadística oficial de puntualidad." },
      { name: "dpm", description: "El pulso del Protocolo DPM · Datos Por México (github.com/Datos-Mexico/datos-mexico-dpm): los sistemas adheridos reportan resúmenes por minuto, ingestas y personas por día; el pulso calcula por reloj la clase de cada dato (DPM, DPS o DPMS; lo más lento se dice con su cadencia), las personas atendidas, el latido y el caudal, y sirve la insignia viva. Toda cifra del protocolo sale del pulso." },
      { name: "erratas", description: "Registro público de posibles errores en datos oficiales: quién lo reportó, qué se observó, qué se propone, revisión y edición en que se corrigió. El dato publicado nunca cambia por esta vía." },
      { name: "auth", description: "Autenticación OAuth2 (password flow → JWT). Las cuentas las provisiona el observatorio; el registro público está deshabilitado." },
      { name: "admin", description: "Operación: recálculo de tablas derivadas a partir de las oficiales. Solo administradores." },
      { name: "demo", description: "Demo del curso de Bases de Datos (ITAM, sección 001): tabla pedagógica, no oficial." },
      { name: "demo-admin", description: "Administración de la tabla del curso. Solo administradores." },
    ],
  },
});

openapi.get("/health", Salud);
openapi.get("/api/v1/catalogo/datasets", CatalogoDatasets);
openapi.get("/api/v1/catalogo/datasets/:dataset/esquema", CatalogoEsquema);
// Cubos del explorador (capa declarativa sobre las bases; ver src/cubos/)
openapi.get("/api/v1/cubos", CubosCatalogo);
openapi.get("/api/v1/cubos/:cubo", CuboFicha);
openapi.get("/api/v1/cubos/:cubo/miembros", CuboMiembros);
openapi.get("/api/v1/cubos/:cubo/datos", CuboDatos);
openapi.get("/api/v1/consar/afores", Afores);
openapi.get("/api/v1/consar/tipos-recurso", TiposRecurso);
openapi.get("/api/v1/consar/recursos/totales", RecursosTotales);
openapi.get("/api/v1/consar/recursos/por-afore", RecursosPorAfore);
openapi.get("/api/v1/consar/recursos/por-componente", RecursosPorComponente);
openapi.get("/api/v1/consar/recursos/imss-vs-issste", RecursosImssVsIssste);
openapi.get("/api/v1/consar/recursos/composicion", RecursosComposicion);
openapi.get("/api/v1/consar/recursos/serie", RecursosSerie);
openapi.get("/api/v1/consar/comisiones/serie", ComisionesSerie);
openapi.get("/api/v1/consar/comisiones/snapshot", ComisionesSnapshot);
openapi.get("/api/v1/consar/flujos/serie", FlujosSerie);
openapi.get("/api/v1/consar/flujos/snapshot", FlujosSnapshot);
openapi.get("/api/v1/consar/traspasos/serie", TraspasosSerie);
openapi.get("/api/v1/consar/traspasos/snapshot", TraspasosSnapshot);
openapi.get("/api/v1/consar/pea-cotizantes/serie", PeaCotizantesSerie);
openapi.get("/api/v1/consar/activo-neto/serie", ActivoNetoSerie);
openapi.get("/api/v1/consar/activo-neto/snapshot", ActivoNetoSnapshot);
openapi.get("/api/v1/consar/activo-neto/agregado", ActivoNetoAgregado);
openapi.get("/api/v1/consar/rendimientos/serie", RendimientosSerie);
openapi.get("/api/v1/consar/rendimientos/snapshot", RendimientosSnapshot);
openapi.get("/api/v1/consar/rendimientos/sistema", RendimientosSistema);
openapi.get("/api/v1/consar/metricas-sensibilidad", MetricasSensibilidad);
openapi.get("/api/v1/consar/medidas/serie", MedidasSerie);
openapi.get("/api/v1/consar/medidas/snapshot", MedidasSnapshot);
openapi.get("/api/v1/consar/metricas-cuenta", MetricasCuenta);
openapi.get("/api/v1/consar/cuentas/serie", CuentasSerie);
openapi.get("/api/v1/consar/cuentas/snapshot", CuentasSnapshot);
openapi.get("/api/v1/consar/cuentas/sistema", CuentasSistema);
openapi.get("/api/v1/consar/precios/serie", PreciosSerie);
openapi.get("/api/v1/consar/precios/snapshot", PreciosSnapshot);
openapi.get("/api/v1/consar/precios/comparativo", PreciosComparativo);
openapi.get("/api/v1/consar/precios-gestion/serie", PreciosGestionSerie);
openapi.get("/api/v1/consar/precios-gestion/snapshot", PreciosGestionSnapshot);
openapi.get("/api/v1/consar/precios-gestion/comparativo", PreciosGestionComparativo);
openapi.get("/api/v1/enigh/metadata", EnighMetadataEndpoint);
openapi.get("/api/v1/enigh/validaciones", EnighValidaciones);
openapi.get("/api/v1/enigh/hogares/summary", HogaresSummaryEndpoint);
openapi.get("/api/v1/enigh/hogares/by-decil", HogaresByDecil);
openapi.get("/api/v1/enigh/hogares/by-entidad", HogaresByEntidad);
openapi.get("/api/v1/enigh/poblacion/demographics", PoblacionDemographics);
openapi.get("/api/v1/enigh/gastos/by-rubro", GastosByRubro);
openapi.get("/api/v1/enigh/actividad/agro", ActividadAgro);
openapi.get("/api/v1/enigh/actividad/noagro", ActividadNoagro);
openapi.get("/api/v1/enigh/actividad/jcf", ActividadJcf);
openapi.get("/api/v1/comparativo/ingreso/cdmx-vs-nacional", IngresoCdmxVsNacional);
openapi.get("/api/v1/comparativo/decil-servidores-cdmx", DecilServidoresCdmx);
openapi.get("/api/v1/comparativo/aportes-vs-jubilaciones-actuales", AportesVsJubilaciones);
openapi.get("/api/v1/comparativo/actividad-cdmx-vs-nacional", ActividadCdmxVsNacional);
openapi.get("/api/v1/comparativo/gastos/cdmx-vs-nacional", GastosCdmxVsNacional);
openapi.get("/api/v1/comparativo/bancarizacion", Bancarizacion);
openapi.get("/api/v1/comparativo/top-vs-bottom", TopVsBottom);
// CDMX: servidores, sectores, catálogos, dashboard, analytics, personas, nombramientos, export
openapi.get("/api/v1/servidores/", ServidoresLista);
openapi.get("/api/v1/servidores/stats", ServidoresStats);
openapi.get("/api/v1/servidores/:servidor_id", ServidorDetalle);
openapi.get("/api/v1/sectores/", SectoresLista);
openapi.get("/api/v1/sectores/compare", SectoresCompare);
openapi.get("/api/v1/sectores/:sector_id/stats", SectorStats);
openapi.get("/api/v1/catalogos/tipos-contratacion", CatTiposContratacion);
openapi.get("/api/v1/catalogos/tipos-personal", CatTiposPersonal);
openapi.get("/api/v1/catalogos/tipos-nomina", CatTiposNomina);
openapi.get("/api/v1/catalogos/universos", CatUniversos);
openapi.get("/api/v1/catalogos/sectores", CatSectores);
openapi.get("/api/v1/catalogos/sexos", CatSexos);
openapi.get("/api/v1/catalogos/niveles-salariales", CatNivelesSalariales);
openapi.get("/api/v1/catalogos/puestos", CatPuestos);
openapi.get("/api/v1/dashboard/stats", DashboardStatsEndpoint);
openapi.get("/api/v1/analytics/puestos/ranking", PuestosRanking);
openapi.get("/api/v1/analytics/sectores/ranking", SectoresRanking);
openapi.get("/api/v1/analytics/brecha-edad", BrechaEdad);
openapi.get("/api/v1/personas/", PersonasLista);
openapi.get("/api/v1/personas/:persona_id", PersonaDetalle);
openapi.get("/api/v1/nombramientos/", NombramientosLista);
openapi.get("/api/v1/nombramientos/:nombramiento_id", NombramientoDetalle);
openapi.get("/api/v1/export/csv", ExportCsv);
// ENOE (agregados; los microdatos van a R2 en otra fase)
openapi.get("/api/v1/enoe/health", EnoeHealthEndpoint);
openapi.get("/api/v1/enoe/metadata", EnoeMetadataEndpoint);
openapi.get("/api/v1/enoe/catalogos/indicadores", CatalogoIndicadores);
openapi.get("/api/v1/enoe/catalogos/entidades", CatalogoEntidades);
openapi.get("/api/v1/enoe/catalogos/etapas-metodologicas", CatalogoEtapas);
openapi.get("/api/v1/enoe/indicadores/nacional/serie", NacionalSerie);
openapi.get("/api/v1/enoe/indicadores/nacional/snapshot", NacionalSnapshot);
openapi.get("/api/v1/enoe/indicadores/entidad/serie", EntidadSerie);
openapi.get("/api/v1/enoe/indicadores/entidad/snapshot", EntidadSnapshot);
openapi.get("/api/v1/enoe/indicadores/entidad/ranking", EntidadRanking);
openapi.get("/api/v1/enoe/ocupados/por-sector/snapshot", SectorSnapshot);
openapi.get("/api/v1/enoe/ocupados/por-sector/serie", SectorSerie);
openapi.get("/api/v1/enoe/ocupados/por-posicion/snapshot", PosicionSnapshot);
openapi.get("/api/v1/enoe/ocupados/por-posicion/serie", PosicionSerie);
openapi.get("/api/v1/enoe/microdatos/:tabla/list", MicrodatosList);
openapi.get("/api/v1/enoe/microdatos/:tabla/count", MicrodatosCount);
openapi.get("/api/v1/enoe/microdatos/:tabla/schema", MicrodatosSchema);

// Banco de Indicadores del INEGI (nuevo; no existe en el legacy)
openapi.get("/api/v1/inegi/resumen", InegiResumen);
openapi.get("/api/v1/inegi/indicadores", InegiIndicadores);
openapi.get("/api/v1/inegi/indicadores/:id", InegiIndicador);
openapi.get("/api/v1/inegi/indicadores/:id/observaciones", InegiObservaciones);
openapi.get("/api/v1/inegi/catalogos/:catalogo", InegiCatalogo);
openapi.get("/api/v1/inegi/arbol", InegiArbol);
openapi.get("/api/v1/bie/resumen", BieResumen);
openapi.get("/api/v1/bie/series", BieSeries);
openapi.get("/api/v1/bie/series/:id", BieSerie);
openapi.get("/api/v1/bie/series/:id/observaciones", BieObservaciones);
openapi.get("/api/v1/bie/arbol", BieArbol);

// Datos abiertos del INEGI ingeridos (microdatos en Parquet + tabulados archivados, con manifiesto)
openapi.get("/api/v1/inegi/datos-abiertos/resumen", DatosAbiertosResumen);
openapi.get("/api/v1/inegi/datos-abiertos/programas", DatosAbiertosProgramas);
openapi.get("/api/v1/inegi/datos-abiertos/programas/:programa_slug", DatosAbiertosPrograma);
openapi.get("/api/v1/inegi/datos-abiertos/tabulados", DatosAbiertosTabulados);
openapi.get("/api/v1/inegi/datos-abiertos/descarga/*", DatosAbiertosDescarga);

// DENUE (Directorio Estadístico Nacional de Unidades Económicas; nuevo)
openapi.get("/api/v1/denue/resumen", DenueResumen);
openapi.get("/api/v1/denue/unidades", DenueUnidades);
openapi.get("/api/v1/denue/unidades/cerca", DenueCerca);
openapi.get("/api/v1/denue/unidades/:id", DenueUnidad);
openapi.get("/api/v1/denue/actividades", DenueActividades);
openapi.get("/api/v1/clasificadores", ClasificadoresLista);
openapi.get("/api/v1/clasificadores/scian", ClasificadorScian);
openapi.get("/api/v1/clasificadores/scian/:codigo", ClasificadorScianCodigo);
openapi.get("/api/v1/clasificadores/sinco", ClasificadorSinco);
openapi.get("/api/v1/clasificadores/sinco/:codigo", ClasificadorSincoCodigo);
openapi.get("/api/v1/clasificadores/cmo", ClasificadorCmo);
openapi.get("/api/v1/clasificadores/cmo/:codigo", ClasificadorCmoCodigo);
openapi.get("/api/v1/geo/entidades", GeoEntidades);
openapi.get("/api/v1/geo/municipios", GeoMunicipios);
openapi.get("/api/v1/geo/localidades", GeoLocalidades);
openapi.get("/api/v1/geo/localidades/:cvegeo", GeoLocalidad);
openapi.get("/api/v1/inegi/tabulados", TabuladosFamilias);
openapi.get("/api/v1/inegi/tabulados/:familia", TabuladosCuadros);
openapi.get("/api/v1/inegi/tabulados/:familia/:cuadro", TabuladosCuadro);
openapi.get("/api/v1/inegi/tabulados/:familia/:cuadro/archivo", TabuladosArchivo);
openapi.get("/api/v1/inegi/saic", SaicResumen);
openapi.get("/api/v1/inegi/saic/variables", SaicVariables);
openapi.get("/api/v1/inegi/saic/actividades", SaicActividades);
openapi.get("/api/v1/inegi/saic/datos", SaicDatos);
openapi.get("/api/v1/inegi/saic/descarga/:anio", SaicDescarga);
openapi.get("/api/v1/inegi/mg", MgResumen);
openapi.get("/api/v1/inegi/mg/estados", MgEstados);
openapi.get("/api/v1/inegi/mg/capas/:capa", MgCapa);
openapi.get("/api/v1/inegi/mg/descarga/nacional", MgDescargaNacional);
openapi.get("/api/v1/inegi/mg/descarga/estado/:cve_ent", MgDescargaEstado);
openapi.get("/api/v1/inegi/mg/descarga/:capa", MgDescargaCapa);
openapi.get("/api/v1/denue/ediciones", DenueEdiciones);
openapi.get("/api/v1/denue/historico", DenueHistorico);
openapi.get("/api/v1/denue/historico/descarga/:edicion", DenueHistoricoDescarga);

// Censo de Población y Vivienda 2020, ITER (nuevo)
openapi.get("/api/v1/anuies/resumen", AnuiesResumen);
openapi.get("/api/v1/anuies/ciclos", AnuiesCiclos);
openapi.get("/api/v1/anuies/columnas", AnuiesColumnas);
openapi.get("/api/v1/anuies/valores", AnuiesValores);
openapi.get("/api/v1/anuies/instituciones", AnuiesInstituciones);
openapi.get("/api/v1/anuies/instituciones/:clave", AnuiesInstitucion);
openapi.get("/api/v1/anuies/serie", AnuiesSerie);
openapi.get("/api/v1/anuies/agregado", AnuiesAgregado);
openapi.get("/api/v1/anuies/procedencia", AnuiesProcedencia);
openapi.get("/api/v1/anuies/edades", AnuiesEdades);
openapi.get("/api/v1/anuies/programas", AnuiesProgramas);
openapi.get("/api/v1/anuies/programas/:id", AnuiesPrograma);
openapi.get("/api/v1/anuies/descarga/*", AnuiesDescarga);
openapi.get("/api/v1/unam/resumen", UnamResumen);
openapi.get("/api/v1/unam/concurso/encabezados", UnamConcursoEncabezados);
openapi.get("/api/v1/unam/concurso/distribucion/:anio/:concurso/:carrera_codigo", UnamConcursoDistribucion);
openapi.get("/api/v1/unam/concurso/universo", UnamConcursoUniverso);
openapi.get("/api/v1/unam/concurso/tablas/:tabla", UnamConcursoTabla);
openapi.get("/api/v1/unam/concurso/archivos", UnamConcursoArchivos);
openapi.get("/api/v1/unam/descarga/*", UnamDescarga);
openapi.get("/api/v1/unam/anuario/serie", UnamAnuarioSerie);
openapi.get("/api/v1/unam/anuario/planteles", UnamAnuarioPlanteles);
openapi.get("/api/v1/unam/anuario/carreras", UnamAnuarioCarreras);
openapi.get("/api/v1/unam/anuario/campos", UnamAnuarioCampos);
openapi.get("/api/v1/unam/anuario/niveles", UnamAnuarioNiveles);
openapi.get("/api/v1/unam/anuario/agregado", UnamAnuarioAgregado);
openapi.get("/api/v1/unam/anuario/procedencia", UnamAnuarioProcedencia);
openapi.get("/api/v1/unam/anuario/edades", UnamAnuarioEdades);
openapi.get("/api/v1/censo2020/resumen", CensoResumen);
openapi.get("/api/v1/censo2020/localidades", CensoLocalidades);
openapi.get("/api/v1/censo2020/localidades/:entidad/:mun/:loc", CensoLocalidad);
openapi.get("/api/v1/censo2020/indicadores", CensoIndicadores);
openapi.get("/api/v1/censo2020/indicadores/:columna", CensoIndicador);

// Clima custodiado (dato del observatorio bajo el Protocolo DPM)
openapi.get("/api/v1/clima/actual", ClimaActual);
openapi.get("/api/v1/clima/comprobacion", ClimaComprobacion);
openapi.get("/api/v1/clima/estaciones", ClimaEstaciones);
openapi.get("/api/v1/clima/medicion", ClimaMedicion);
openapi.get("/api/v1/clima/capitales/:clave", ClimaCapital);
openapi.get("/api/v1/clima/capitales/:clave/mensaje-original", ClimaMensajeOriginal);
openapi.get("/api/v1/clima/error-modelo", ClimaErrorModelo);
openapi.get("/api/v1/clima/error-smn", ClimaErrorSmn);
openapi.get("/api/v1/clima/ciudad/:clave", ClimaCiudad);
openapi.get("/api/v1/clima/normales/:clave", ClimaNormales);
openapi.get("/api/v1/clima/normal-hoy", ClimaNormalHoy);
openapi.get("/api/v1/clima/constancia", ClimaConstancia);
openapi.get("/api/v1/clima/pronostico-smn/:clave", ClimaPronosticoSmn);
openapi.get("/api/v1/clima/lotes", ClimaLotes);
openapi.get("/api/v1/clima/sonda-emas", ClimaSondaEmas);
openapi.get("/api/v1/clima/entrega", ClimaEntrega);
openapi.get("/api/v1/clima/entrega/minutos", ClimaEntregaMinutos);
openapi.get("/api/v1/clima/comprobacion/estaciones", ClimaComprobacionEstaciones);
openapi.get("/api/v1/clima/comprobacion/entrega", ClimaComprobacionEntrega);
openapi.get("/api/v1/clima/malla/:malla", ClimaMalla);
openapi.get("/api/v1/clima/malla/:malla/:corrida/:variable", ClimaMallaArchivo);
openapi.get("/api/v1/clima/satelite", ClimaSatelite);
openapi.get("/api/v1/clima/avisos", ClimaAvisos);
openapi.get("/api/v1/clima/avisos/:sha256", ClimaAvisoOriginal);
openapi.get("/api/v1/clima/satelite/:region/:tiempo", ClimaSateliteCuadro);
// Entrega en vivo: WebSocket hacia el objeto durable. Solo desde las páginas del observatorio (y desarrollo local): las
// confirmaciones de los navegadores son la medida de la latencia, no se aceptan de cualquier origen.
app.get("/api/v1/clima/en-vivo", async (c) => {
  if (c.req.header("upgrade")?.toLowerCase() !== "websocket") return respuestaError(426, "Se espera una conexión WebSocket");
  const origen = c.req.header("origin") ?? "";
  let host = "";
  try { host = new URL(origen).hostname; } catch { /* sin origen */ }
  const permitido = host === "datosmexico.org" || host.endsWith(".datosmexico.org") || host.endsWith(".workers.dev") || host === "localhost" || host === "127.0.0.1";
  if (!permitido) return respuestaError(403, "Origen no permitido para la entrega en vivo");
  return conectarEnVivo(c.env, c.req.raw);
});
openapi.get("/api/v1/sismos/recientes", SismosRecientes);
openapi.get("/api/v1/sismos/comprobacion", SismosComprobacion);
openapi.get("/api/v1/fuentes", FuentesCatalogo);
openapi.get("/api/v1/fuentes/:dato/comprobacion", FuentesComprobacion);
openapi.get("/api/v1/uso/asistentes", UsoAsistentes);
openapi.get("/api/v1/uso/asistentes/serie", UsoAsistentesSerie);
openapi.get("/api/v1/uso/personas", UsoPersonas);
openapi.get("/api/v1/uso/conector", UsoConector);
openapi.get("/api/v1/aeronaves/ahora", AeronavesAhora);
openapi.get("/api/v1/aeronaves/serie", AeronavesSerie);
openapi.get("/api/v1/aeronaves/entrega", AeronavesEntrega);
openapi.get("/api/v1/aeronaves/entrega/minutos", AeronavesEntregaMinutos);
openapi.get("/api/v1/aeronaves/comprobacion/entrega", AeronavesComprobacionEntrega);
// Aeronaves en vivo: WebSocket hacia su objeto durable. Como la del clima, solo desde las páginas del observatorio (y
// desarrollo local): cada página que mira hace que se lea la fuente, y sus confirmaciones son la medida de la latencia.
app.get("/api/v1/aeronaves/en-vivo", async (c) => {
  if (c.req.header("upgrade")?.toLowerCase() !== "websocket") return respuestaError(426, "Se espera una conexión WebSocket");
  let host = "";
  try { host = new URL(c.req.header("origin") ?? "").hostname; } catch { /* sin origen */ }
  const permitido = host === "datosmexico.org" || host.endsWith(".datosmexico.org") || host.endsWith(".workers.dev") || host === "localhost" || host === "127.0.0.1";
  if (!permitido) return respuestaError(403, "Origen no permitido para la entrega en vivo");
  return conectarAeronaves(c.env, c.req.raw);
});
openapi.get("/api/v1/aeronaves/dias", AeronavesDias);
openapi.get("/api/v1/aeronaves/dias/:fecha", AeronavesDia);
openapi.get("/api/v1/aeronaves/dias/:fecha/corredores", AeronavesDiaCorredores);
openapi.get("/api/v1/aeronaves/dias/:fecha/instante", AeronavesDiaInstante);
openapi.get("/api/v1/dof/hoy", DofHoy);
openapi.get("/api/v1/dof/dia/:fecha", DofDia);
openapi.get("/api/v1/dof/ejemplar/:fecha/:edicion", DofEjemplar);
openapi.get("/api/v1/dof/notas.xml", DofNotasAtom);
openapi.get("/api/v1/dof/notas", DofNotas);
openapi.get("/api/v1/estados", Estados);
openapi.get("/api/v1/estados/buscar", EstadosBuscar);
openapi.get("/api/v1/estados/:estado", EstadoLeyes);
openapi.get("/api/v1/estados/:estado/leyes/:clave", EstadoLey);
openapi.get("/api/v1/estados/:estado/leyes/:clave/archivo", EstadoArchivo);
openapi.get("/api/v1/estados/:estado/leyes/:clave/articulos/:articulo", EstadoArticulo);
openapi.get("/api/v1/sentencias", Sentencias);
openapi.get("/api/v1/sentencias/:nota", SentenciaFicha);
openapi.get("/api/v1/sentencias/:nota/texto", SentenciaTexto);
openapi.get("/api/v1/rmf", RmfEjercicios);
openapi.get("/api/v1/rmf/buscar", RmfBuscar);
openapi.get("/api/v1/rmf/archivos/:nota/:n", RmfArchivo);
openapi.get("/api/v1/rmf/:anio", RmfEjercicio);
openapi.get("/api/v1/rmf/:anio/reglas", RmfReglas);
openapi.get("/api/v1/rmf/:anio/reglas/:regla", RmfRegla);
openapi.get("/api/v1/rmf/:anio/criterios", RmfCriterios);
openapi.get("/api/v1/tfja", TfjaResumen);
openapi.get("/api/v1/tfja/tesis", TfjaTesisLista);
openapi.get("/api/v1/tfja/tesis/:clave", TfjaTesis);
openapi.get("/api/v1/tfja/revistas", TfjaRevistas);
openapi.get("/api/v1/rmf/:anio/criterios/:clave", RmfCriterio);
openapi.get("/api/v1/avisos.xml", AvisosAtom);
openapi.get("/api/v1/avisos", Avisos);
openapi.post("/api/v1/avisos/correo", AvisosCorreoSuscribir);
openapi.post("/api/v1/avisos/correo/confirmar", AvisosCorreoConfirmar);
openapi.post("/api/v1/avisos/correo/baja", AvisosCorreoBaja);
openapi.get("/api/v1/dof/serie", DofSerie);
openapi.get("/api/v1/dof/cobertura", DofCobertura);
openapi.get("/api/v1/indicadores", IndicadoresHoy);
openapi.get("/api/v1/indicadores/recargos", Recargos);
openapi.get("/api/v1/indicadores/cobertura", IndicadoresCobertura);
openapi.get("/api/v1/indicadores/inpc", Inpc);
openapi.get("/api/v1/indicadores/uma", Uma);
openapi.get("/api/v1/indicadores/salario-minimo", SalarioMinimo);
openapi.get("/api/v1/indicadores/actualizacion", Actualizacion);
openapi.get("/api/v1/indicadores/:clave", IndicadorSerie);
openapi.get("/api/v1/indicadores/:clave/:fecha", IndicadorEnFecha);
openapi.get("/api/v1/leyes", LeyesLista);
openapi.get("/api/v1/leyes/reformas", LeyesReformas);
openapi.get("/api/v1/leyes/cobertura", LeyesCobertura);
openapi.get("/api/v1/leyes/buscar", LeyesBuscar);
openapi.get("/api/v1/leyes/cambios", LeyesCambiosRecientes);
openapi.get("/api/v1/leyes/:clave", LeyFicha);
openapi.get("/api/v1/leyes/:clave/texto", LeyTexto);
openapi.get("/api/v1/leyes/:clave/documentos/:archivo", LeyDocumento);
openapi.get("/api/v1/leyes/:clave/articulos", LeyArticulos);
openapi.get("/api/v1/leyes/:clave/articulos/:articulo", LeyArticulo);
openapi.get("/api/v1/leyes/:clave/articulos/:articulo/versiones", ArticuloVersiones);
openapi.get("/api/v1/leyes/:clave/cambios", LeyCambios);
openapi.get("/api/v1/focos/ahora", FocosAhora);
openapi.get("/api/v1/focos/serie", FocosSerie);
openapi.get("/api/v1/ecobici/ahora", EcobiciAhora);
openapi.get("/api/v1/ecobici/serie", EcobiciSerie);
openapi.get("/api/v1/ecobici/estaciones/:estacion", EcobiciEstacion);
openapi.get("/api/v1/barcos/veracruz/ahora", BarcosVeracruzAhora);
openapi.get("/api/v1/barcos/veracruz/escalas", BarcosVeracruzEscalas);
openapi.get("/api/v1/barcos/veracruz/resumen", BarcosVeracruzResumen);
openapi.get("/api/v1/barcos/veracruz/muelles", BarcosVeracruzMuelles);
openapi.get("/api/v1/barcos/veracruz/programados", BarcosVeracruzProgramados);
openapi.get("/api/v1/barcos/veracruz/radar", BarcosRadarPasadas);
openapi.get("/api/v1/barcos/veracruz/radar/:pasada", BarcosRadarPasada);
openapi.get("/api/v1/barcos/veracruz/radar/:pasada/imagen", BarcosRadarImagen);
openapi.get("/api/v1/vuelos/mexico", VuelosMexico);
openapi.get("/api/v1/vuelos/entrega", VuelosEntrega);
openapi.get("/api/v1/vuelos/entrega/minutos", VuelosEntregaMinutos);
openapi.get("/api/v1/vuelos/comprobacion/entrega", VuelosComprobacionEntrega);
// El tablero nacional en vivo: WebSocket hacia su objeto durable, solo desde las páginas del observatorio (y desarrollo local).
app.get("/api/v1/vuelos/en-vivo", async (c) => {
  if (c.req.header("upgrade")?.toLowerCase() !== "websocket") return respuestaError(426, "Se espera una conexión WebSocket");
  let host = "";
  try { host = new URL(c.req.header("origin") ?? "").hostname; } catch { /* sin origen */ }
  const permitido = host === "datosmexico.org" || host.endsWith(".datosmexico.org") || host.endsWith(".workers.dev") || host === "localhost" || host === "127.0.0.1";
  if (!permitido) return respuestaError(403, "Origen no permitido para la entrega en vivo");
  return conectarVuelos(c.env, c.req.raw);
});
openapi.get("/api/v1/vuelos/aicm", VuelosAicmAhora);
openapi.get("/api/v1/vuelos/aicm/dia", VuelosAicmDia);
openapi.get("/api/v1/vuelos/aicm/vuelo/:vuelo", VuelosAicmVuelo);

// Pulso del Protocolo DPM (ruta propia /dpm/v1, contrato en datos-mexico-dpm/PULSO.md)
openapi.get("/dpm/v1/estado", DpmEstado);
openapi.get("/dpm/v1/tomas", DpmTomas);
openapi.get("/dpm/v1/serie", DpmSerie);
openapi.get("/dpm/v1/sistemas/:sistema", DpmSistema);
openapi.post("/dpm/v1/sistemas", DpmSistemaAlta);
openapi.post("/dpm/v1/sistemas/:sistema/llave", DpmSistemaLlave);
openapi.get("/dpm/v1/datos/:sistema/:dato", DpmDato);
openapi.put("/dpm/v1/datos/:sistema/:dato", DpmDatoDeclarar);
openapi.get("/dpm/v1/datos/:sistema/:dato/historial", DpmDatoHistorial);
openapi.get("/dpm/v1/datos/:sistema/:dato/comprobaciones", DpmDatoComprobaciones);
openapi.post("/dpm/v1/resumenes", DpmResumenes);
openapi.post("/dpm/v1/ingestas", DpmIngestas);
openapi.get("/dpm/v1/usuarios", DpmUsuariosLectura);
openapi.post("/dpm/v1/usuarios", DpmUsuariosReporte);
openapi.get("/dpm/v1/insignia/:archivo", DpmInsignia);
openapi.post("/dpm/v1/admin/evaluar", DpmEvaluar);
openapi.post("/dpm/v1/admin/aviso", DpmAvisoDePrueba);
// La red de cada sistema: página para personas, fuera del contrato /dpm/v1 (a ella lleva la insignia de cada sitio).
app.get("/dpm/red", servirRed);
app.get("/dpm/red/*", servirRed);

// Erratas (registro público de observaciones sobre datos oficiales; las bases oficiales son de solo lectura)
openapi.get("/api/v1/erratas", ErratasLista);
openapi.post("/api/v1/erratas", ErrataReportar);
openapi.get("/api/v1/erratas/:id", ErrataDetalle);
openapi.put("/api/v1/erratas/:id", ErrataRevisar);
openapi.delete("/api/v1/erratas/:id", ErrataBorrar);

// Autenticación (mismo contrato que el legacy)
openapi.post("/api/v1/auth/register", AuthRegister);
openapi.post("/api/v1/auth/token", AuthToken);
openapi.get("/api/v1/auth/me", AuthMe);

// Operación (recalcula tablas derivadas a partir de las oficiales; no modifica datos publicados)
openapi.post("/api/v1/admin/refresh-materialized-views", AdminRefrescarTablero);
openapi.post("/api/v1/admin/espejo", AdminEspejo);

// Demo del curso Bases de Datos (tabla pedagógica, no oficial)
openapi.get("/api/v1/demo/estudiantes", DemoEstudiantes);
openapi.get("/api/v1/demo/resumen", DemoResumen);
openapi.get("/api/v1/demo/estudiantes/:id", DemoEstudiante);
openapi.put("/api/v1/demo/estudiantes/:id/toggle-bono", DemoToggleBono);
openapi.post("/api/v1/admin/demo/estudiantes", DemoCrear);
openapi.put("/api/v1/admin/demo/estudiantes/:id", DemoEditar);
openapi.delete("/api/v1/admin/demo/estudiantes/:id", DemoBorrar);
openapi.post("/api/v1/admin/demo/reset", DemoReset);

// Esquema de seguridad (candado en el Swagger): OAuth2 password flow contra /api/v1/auth/token
openapi.registry.registerComponent("securitySchemes", "OAuth2PasswordBearer", { type: "oauth2", flows: { password: { tokenUrl: "/api/v1/auth/token", scopes: {} } } });
// Llave de reporte de un sistema adherido al Protocolo DPM (Authorization: Bearer dpm_<sistema>_…)
openapi.registry.registerComponent("securitySchemes", "LlaveDPM", { type: "http", scheme: "bearer", description: "Llave de reporte del sistema adherido; la emite un administrador del observatorio." });
// Rutas de colección sin barra final: 307 hacia la ruta con barra, como Starlette.
for (const col of ["servidores", "sectores", "personas", "nombramientos"]) {
  app.get(`/api/v1/${col}`, (c) => { const u = new URL(c.req.url); u.pathname += "/"; return c.redirect(u.toString(), 307); });
}
app.get("/", (c) => c.redirect("/docs", 302));

// El conector para asistentes de inteligencia artificial (Model Context Protocol): cuatro herramientas de solo lectura sobre
// esta misma API. Lee las rutas dentro del propio Worker, sin salir a la red. Qué es y cómo se conecta: docs/CONECTOR.md.
app.all("/mcp", (c) => atenderConector(c.req.raw, {
  db: c.env.DB_PLATAFORMA,
  ahora: new Date(),
  despues: (tarea) => c.executionCtx.waitUntil(tarea),
  limitar: async (clave, cupo) => { const l = limitadorDe(c.env, cupo); return l ? (await l.limit({ key: clave })).success : true; },
  leer: (ruta, opciones) => {
    // La ruta que eligió quien llama gasta el cupo de esa ruta para su dirección, igual que si la pidiera directo. Las que una
    // herramienta decide por su cuenta ya se cobraron en la puerta del conector.
    const cabeceras = new Headers({ accept: "application/json" });
    const direccion = c.req.header("cf-connecting-ip");
    if (direccion) cabeceras.set("cf-connecting-ip", direccion);
    const interno = new Request(new URL(ruta, c.req.url), { headers: cabeceras });
    return Promise.resolve(app.fetch(opciones?.propia ? marcarPropio(interno) : interno, c.env, c.executionCtx));
  },
}));

app.onError(async (err, c) => {
  if (err instanceof ErrorHttp) return respuestaError(err.status, err.detail, err.headers);
  // chanfana envuelve los errores de validación en una HTTPException de Hono cuyo cuerpo
  // trae {errors:[{code,message,path}]}. Se traduce a la forma de FastAPI (422, lista type/loc/msg/input).
  if (err instanceof HTTPException && err.res) {
    type CuerpoChanfana = { errors?: { message: string; path: string[] }[] };
    let cuerpo: CuerpoChanfana | null = null;
    try { cuerpo = (await err.res.clone().json()) as CuerpoChanfana; } catch { cuerpo = null; }
    if (cuerpo?.errors) {
      const detalles = cuerpo.errors.map((e) => {
        const faltante = /received undefined|required/i.test(e.message);
        return { type: faltante ? "missing" : "value_error", loc: e.path, msg: faltante ? "Field required" : e.message, input: null };
      });
      return respuestaError(422, detalles);
    }
    return err.res;
  }
  if (err instanceof ZodError) {
    const detalles = err.issues.map((i) => ({ type: "value_error", loc: i.path.map(String), msg: i.message, input: null }));
    return respuestaError(422, detalles);
  }
  console.error(err);
  return respuestaError(500, "Internal Server Error");
});

// El objeto durable de la entrega en vivo del clima se exporta desde el módulo principal (wrangler.jsonc → durable_objects).
export { ClimaEnVivo, AeronavesEnVivo, VuelosEnVivo };

// El worker atiende HTTP y, cada minuto, el pulso del Protocolo DPM (wrangler.jsonc → triggers.crons).
export default {
  fetch: app.fetch,
  scheduled(ev: ScheduledController, env: Env, ctx: ExecutionContext) {
    const ahora = new Date(ev.scheduledTime);
    // Clima custodiado: cada 5 minutos, antes de evaluar el pulso, para que el refresco del minuto entre puntual.
    const clima = ahora.getUTCMinutes() % CLIMA_CADA_MIN === 0 ? refrescarClima(env, ahora).then((r) => console.log("clima", JSON.stringify(r))) : Promise.resolve();
    // Sonda de sismos del SSN: cada minuto, en paralelo con el clima; mide la latencia de publicación del SSN.
    const sismos = leerSismos(env, ahora).then((r) => console.log("sismos", JSON.stringify(r)));
    // Clima oficial: la medición del SMN (cada minuto decide si consulta), el testigo METAR cada 5 minutos (desfasado del
    // pronóstico), la sonda de EMAs una vez al día y el reporte al pulso de la medición y de la entrega en vivo.
    const m = ahora.getUTCMinutes();
    const oficial = custodiarSinoptica(env, ahora).then(async (r) => { if (r.consultas) console.log("clima oficial", JSON.stringify(r)); const p = await reportarClimaOficial(env, ahora, r); if (p !== "nada que reportar") console.log("clima oficial pulso", p); });
    const aeropuertos = m % 5 === 2 ? custodiarAeropuertos(env, ahora).then((r) => console.log("clima aeropuertos", JSON.stringify(r))) : Promise.resolve();
    const emas = ahora.getUTCHours() === 18 && m === 3 ? sondearEmas(env, ahora).then((r) => console.log("clima sonda EMAs", JSON.stringify(r))) : Promise.resolve();
    // Mallas de pronóstico del mapa animado (GFS de la NOAA, México y mundo): unas horas por minuto mientras haya corrida nueva.
    const malla = actualizarMallas(env, ahora).then((r) => { if (r !== "nada") console.log("clima malla", r); });
    ctx.waitUntil(Promise.allSettled([clima.catch((e) => console.error("clima", e)), sismos.catch((e) => console.error("sismos", e)), oficial.catch((e) => console.error("clima oficial", e)), aeropuertos.catch((e) => console.error("clima aeropuertos", e)), emas.catch((e) => console.error("clima EMAs", e))]).then(() => cicloPulso(env, ahora)).catch((e) => console.error("pulso DPM", e)));
    // Fuentes en vivo del molde: cada una en su propio hilo, porque una cadencia de menos de un minuto espera dentro del
    // disparo y no debe atrasar la evaluación del pulso. El ciclo nunca lanza.
    for (const f of FUENTES) ctx.waitUntil(cicloDelMinuto(env, f, ahora).then((r) => { if (r.intentos || r.pulso.startsWith("declarado")) console.log("fuente", JSON.stringify(r)); }).catch((e) => console.error("fuente", f.ficha.dato, e)));
    // El relleno del histórico del DOF: un turno por minuto mientras haya días pendientes (src/dof/relleno.ts). Va aparte: un
    // ejemplar grande tarda decenas de segundos en bajar y no debe atrasar nada más.
    ctx.waitUntil(rellenarDof(env, ahora).then((r) => { if (r !== "nada") console.log("dof relleno", r); }).catch((e) => console.error("dof relleno", e)));
    // Los ejemplares del día que la lectura del DOF anunció: se bajan aquí, fuera del minuto de la lectura (src/dof/custodio.ts).
    ctx.waitUntil(custodiarPendientes(env, ahora).then((r) => { if (r !== "nada") console.log("dof custodio", r); }).catch((e) => console.error("dof custodio", e)));
    // Las notas del DOF guardadas antes de la búsqueda sin acentos: su título en plano, de dos mil en dos mil.
    ctx.waitUntil(completarTitulosPlanos(env.DB_PLATAFORMA).then((n) => { if (n) console.log("dof títulos en plano", n); }));
    // Los textos, las páginas de reformas y los documentos de las leyes que la lectura anotó: de uno en uno, a lo más cuatro
    // por minuto (src/leyes/custodio.ts).
    // Los indicadores del DOF hacia atrás, hasta 2003: veinte días por minuto (src/indicadores/dof.ts).
    ctx.waitUntil(rellenarIndicadores(env, ahora).then((r) => { if (r !== "nada") console.log("indicadores relleno", r); }).catch((e) => console.error("indicadores relleno", e)));
    // El INPC, la UMA y los salarios mínimos, del texto de sus notas del DOF: tres notas por turno (src/indicadores/notas.ts).
    ctx.waitUntil(leerNotasDeValores(env, ahora).then((r) => { if (r !== "nada" && r !== "ocupado") console.log("indicadores notas", r); }).catch((e) => console.error("indicadores notas", e)));
    // Las leyes de los estados: la lista de un estado cada 6 horas y hasta dos leyes por minuto (src/estatales/custodio.ts).
    ctx.waitUntil(custodiarEstatales(env, ahora).then((r) => { if (r !== "nada" && r !== "ocupado") console.log("estatales", r); }).catch((e) => console.error("estatales", e)));
    // Las sentencias de la Suprema Corte publicadas en el DOF: hasta tres por minuto (src/sentencias/custodio.ts).
    ctx.waitUntil(custodiarSentencias(env, ahora).then((r) => { if (r !== "nada" && r !== "ocupado") console.log("sentencias", r); }).catch((e) => console.error("sentencias", e)));
    // La Resolución Miscelánea Fiscal: una publicación del DOF por minuto (src/rmf/custodio.ts).
    ctx.waitUntil(custodiarRmf(env, ahora).then((r) => { if (r !== "nada" && r !== "ocupado") console.log("rmf", r); }).catch((e) => console.error("rmf", e)));
    // Las tesis del TFJA: la lista de su Revista una vez al día y un número por minuto (src/tfja/custodio.ts).
    ctx.waitUntil(custodiarTfja(env, ahora).then((r) => { if (r !== "nada" && r !== "ocupado") console.log("tfja", r); }).catch((e) => console.error("tfja", e)));
    // Avisos de reforma: las notas del DOF que llegaron, comparadas con las leyes y los reglamentos (src/avisos/avisos.ts).
    // Y, en seguida, el correo a quien se suscribió a los avisos de esa ley (src/avisos/correo.ts).
    ctx.waitUntil(avisarReformas(env, ahora).then((r) => { if (r !== "nada") console.log("avisos", r); }).catch((e) => console.error("avisos", e))
      .then(() => enviarAvisosPorCorreo(env, ahora)).then((r) => { if (r !== "nada") console.log("avisos por correo", r); }));
    ctx.waitUntil(custodiarLeyes(env, ahora).then((r) => { if (r !== "nada") console.log("leyes custodio", r); }).catch((e) => console.error("leyes custodio", e)));
    // Avisos de vuelos: los minutos con entregas que su objeto durable ya cerró. Sin nadie mirando no hay nada que reportar.
    ctx.waitUntil(reportarVuelosEntrega(env, ahora).then((p) => { if (p !== "nada que reportar") console.log("vuelos en vivo pulso", p); }).catch((e) => console.error("vuelos en vivo pulso", e)));
    // Aeronaves en vivo: los minutos con entregas que su objeto durable ya cerró. Sin nadie mirando no hay nada que reportar.
    ctx.waitUntil(reportarAeronavesEntrega(env, ahora).then((p) => { if (p !== "nada que reportar") console.log("aeronaves en vivo pulso", p); }).catch((e) => console.error("aeronaves en vivo pulso", e)));
    // La malla va aparte: sus pedidos a la NOAA tardan segundos y no deben atrasar la evaluación del pulso.
    ctx.waitUntil(malla.catch((e) => console.error("clima malla", e)));
    // Cuadros del satélite (NASA GIBS) cada 5 minutos, también aparte: cada imagen tarda de 3 a 5 segundos en armarse.
    // Avisos oficiales del SMN (CAP) cada 5 minutos, desfasados del satélite.
    if (m % 5 === 3) ctx.waitUntil(custodiarAvisos(env, ahora).then((r) => { if (r.nuevos || r.fallas.length) console.log("clima avisos", JSON.stringify(r)); }).catch((e) => console.error("clima avisos", e)));
    // Pronóstico oficial del SMN por municipio: se revisa cada hora (minuto 19) y se descarga solo si cambió (una vez al día).
    // Calidad del aire (SINAICA): cada hora al minuto 42, cuando ya enviaron casi todas las redes (la mayoría a los :10, CDMX a los :31).
    if (m === 42) ctx.waitUntil(custodiarAire(env, ahora).then((r) => console.log("clima aire", JSON.stringify(r))).catch((e) => console.error("clima aire", e)));
    if (m === 19) ctx.waitUntil(actualizarPronosticoSmn(env, ahora).then((r) => { if (r.some((x) => x.estado !== "sin cambio")) console.log("clima pronostico smn", JSON.stringify(r)); }).catch((e) => console.error("clima pronostico smn", e)));
    if (m % 5 === 1) ctx.waitUntil(actualizarSatelite(env, ahora).then((r) => { if (r !== "nada") console.log("clima satelite", r); }).catch((e) => console.error("clima satelite", e)));
    // Personas que recibieron un dato en clase: una vez por hora se mira si hay un día que cerrar o un conteo que reportar al
    // pulso. Casi siempre no lo hay, y es una sola consulta.
    if (m === 7) ctx.waitUntil(cerrarDias(env, ahora).then((r) => { if (r.length) console.log("uso personas", JSON.stringify(r)); }).catch((e) => console.error("uso personas", e)));
  },
};

// Pruebas de los indicadores del DOF (src/indicadores/). El servicio SIDOF es de mentira y tiene la forma del real (los
// indicadores del 15 de diciembre de 2026 y del 2 de enero de 2003, leídos ese día). Nada sale a la red.
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { montar } from "./pulso.mjs";
import { DOF_INDICADORES, INDICADORES_BASE, interpretarIndicadores, numeroDe, rellenarIndicadores, tipoPorClave } from "../src/indicadores/dof.ts";
import { leerTasasDeRecargos } from "../src/indicadores/endpoints.ts";
import { FUENTES } from "../src/fuentes/catalogo.ts";
import { cabeEnElCupo } from "../src/fuentes/molde.ts";

const item = (codIndicador, codTipoIndicador, fecha, valor) => ({ codIndicador, codTipoIndicador, fecha, valor });
const respuesta = (lista) => ({ messageCode: 200, response: "OK", ListaIndicadores: lista });
const DIA_15 = [item(40214, 158, "15-12-2026", "19.8735"), item(40192, 159, "15-12-2026", "8.983470"), item(40215, 165, "15-12-2026", "6.5147%"), item(40216, 166, "15-12-2026", "6.5492%"), item(40217, 174, "15-12-2026", "6.5995%"), item(40218, 175, "15-12-2026", "6.26%")];

describe("lo que se entiende de los indicadores del SIDOF", () => {
  test("cada valor con su indicador, su fecha, el texto del DOF y su número; los que el DOF no nombra quedan fuera", () => {
    const v = interpretarIndicadores(respuesta([...DIA_15, item(1, 999, "15-12-2026", "1")]), "2026-12-15");
    assert.deepEqual(v.map((x) => [x.tipo, x.fecha, x.valor_texto, x.valor]), [[158, "2026-12-15", "19.8735", 19.8735], [159, "2026-12-15", "8.983470", 8.98347], [165, "2026-12-15", "6.5147%", 6.5147], [166, "2026-12-15", "6.5492%", 6.5492], [174, "2026-12-15", "6.5995%", 6.5995], [175, "2026-12-15", "6.26%", 6.26]]);
    assert.deepEqual(interpretarIndicadores(respuesta([]), "2026-12-13"), []);
    assert.deepEqual(interpretarIndicadores({ messageCode: 200 }, "2026-12-13"), []);
    assert.throws(() => interpretarIndicadores({ messageCode: 500 }, "2026-12-13"), /messageCode 200/);
    assert.deepEqual([numeroDe("9%"), numeroDe("10.4393"), numeroDe("—")], [9, 10.4393, null]);
    assert.deepEqual([tipoPorClave("dolar").codigo, tipoPorClave("udis").unidad], [158, "pesos por UDI"]);
  });
  test("las tasas de recargos, del texto del artículo de la Ley de Ingresos", () => {
    const texto = "En los casos de prórroga para el pago de créditos fiscales se causarán recargos:\nI.\tAl 1.38 por ciento mensual sobre los saldos insolutos, y\nII.\tCuando de conformidad con el Código Fiscal de la Federación, se autorice el pago a plazos, se aplicará la tasa de recargos que a continuación se establece, sobre los saldos y durante el periodo de que se trate:\n1.\tDe los pagos a plazos en parcialidades de hasta 12 meses, la tasa de recargos será del 1.42 por ciento mensual.\n2.\tDe los pagos a plazos en parcialidades de más de 12 meses y hasta de 24 meses, la tasa de recargos será de 1.63 por ciento mensual.\n3.\tDe los pagos a plazos en parcialidades superiores a 24 meses, así como tratándose de pagos a plazo diferido, la tasa de recargos será de 1.97 por ciento mensual.";
    assert.deepEqual(leerTasasDeRecargos(texto), { prorroga: 1.38, parcialidades: { hasta_12_meses: 1.42, de_12_a_24_meses: 1.63, mas_de_24_meses_o_diferido: 1.97 } });
  });
});

describe("la fuente completa: lectura, relleno hacia atrás, rutas y recargos", () => {
  let mundo;
  afterEach(() => mundo?.desmontar());
  const filasDe = async (sql) => (await mundo.env.DB_PLATAFORMA.prepare(sql).all()).results;
  /** El SIDOF de mentira: indicadores por día (DD-MM-AAAA); `pedidos` guarda cada día pedido. */
  function sidof(m) {
    const s = { dias: new Map(), pedidos: [], falla: false };
    m.externo(INDICADORES_BASE, async (url) => {
      const dia = url.slice(INDICADORES_BASE.length); s.pedidos.push(dia);
      if (s.falla) return new Response("error", { status: 500 });
      return Response.json(respuesta(s.dias.get(dia) ?? []));
    });
    return s;
  }

  test("está en el catálogo: escalón 2, por calendario diario, cada 15 minutos y con su toma", async () => {
    mundo = await montar("2026-12-15T15:00:00.000Z");
    const f = FUENTES.find((x) => x.ficha.dato === "dof-indicadores");
    assert.equal(f, DOF_INDICADORES);
    assert.deepEqual([f.ficha.escalon, f.ficha.fuente_tipo, f.ficha.reloj_fuente_ms, f.ficha.cadencia_ms, f.ficha.ruta_toma, cabeEnElCupo(f.ficha)], [2, "calendario", 86_400_000, 900_000, "/api/v1/indicadores", true]);
  });

  /** La consulta de dof.gob.mx de mentira: por indicador, filas [DD-MM-AAAA, valor]; `pedidas` guarda cada consulta. */
  function historia(m) {
    const h = { filas: new Map(), pedidas: [], falla: false };
    m.externo("https://dof.gob.mx/indicadores_detalle.php", async (url) => {
      const u = new URL(url), cod = Number(u.searchParams.get("cod_tipo_indicador")), anio = u.searchParams.get("dfecha").slice(6);
      h.pedidas.push(`${cod} ${anio} ${u.searchParams.get("dfecha")}-${u.searchParams.get("hfecha")}`);
      if (h.falla) return new Response("error", { status: 503 });
      const filas = (h.filas.get(cod) ?? []).filter(([f]) => f.endsWith(anio));
      return new Response(`<table><tr class="txt_blanco"><td>Fecha</td><td>Valor</td></tr>${filas.map(([f, v]) => `<tr class="Celda 1">\n<td height="17" class="txt">${f}</td>\n<td width="52%" class="txt">${v}</td></tr>`).join("")}</table>`, { headers: { "content-type": "text/html; charset=ISO-8859-1" } });
    });
    return h;
  }

  test("la lectura guarda los de hoy; la historia sale año por año de dof.gob.mx hasta 2003; las rutas dan el de hoy, el de una fecha y la serie", async () => {
    mundo = await montar("2026-12-15T15:00:00.000Z"); const s = sidof(mundo), h = historia(mundo);
    s.dias.set("15-12-2026", DIA_15);
    const [r] = await mundo.correr(1, [DOF_INDICADORES]);
    assert.deepEqual([r.refrescos, r.observaciones], [1, 6]);
    assert.equal((await filasDe("SELECT COUNT(*) AS n FROM dof_indicadores"))[0].n, 6);
    // La historia: cuatro consultas por turno, el año en curso primero (hasta hoy), un indicador tras otro.
    h.filas.set(158, [["12-12-2026", "19.900100"], ["15-12-2026", "19.873500"], ["02-01-2003", "10.439300"], ["03-01-2003", "10.362600"]]);
    h.filas.set(159, [["12-12-2026", "8.981870"], ["13-12-2026", "8.982400"], ["02-01-2003", "3.226689"]]);
    assert.equal(await rellenarIndicadores(mundo.env, new Date(mundo.ahora()), { fetchImpl: mundo.interno }), "dolar 2026: 2 valores, 1 nuevos; udis 2026: 2 valores, 2 nuevos; tiie-28 2026: 0 valores, 0 nuevos; tiie-91 2026: 0 valores, 0 nuevos");
    assert.deepEqual(h.pedidas.slice(0, 2), ["158 2026 01/01/2026-15/12/2026", "159 2026 01/01/2026-15/12/2026"]);
    // El valor que ya estaba, de la lectura del día, se queda como lo dio el SIDOF.
    assert.equal((await filasDe("SELECT valor_texto FROM dof_indicadores WHERE tipo = 158 AND fecha = '2026-12-15'"))[0].valor_texto, "19.8735");
    // El de una fecha: el domingo 13 no hay dólar; vale el último publicado antes, el del 12.
    const d = await mundo.api("/api/v1/indicadores/dolar/2026-12-13");
    assert.deepEqual([d.fecha, d.exacto, d.valor, d.valor_texto], ["2026-12-12", false, 19.9001, "19.900100"]);
    assert.match(d.url_dof, /cod_tipo_indicador=158&dfecha=12%2F12%2F2026/);
    const hoy = await mundo.api("/api/v1/indicadores");
    assert.deepEqual(hoy.indicadores.map((x) => [x.clave, x.fecha, x.valor_texto]).slice(0, 3), [["dolar", "2026-12-15", "19.8735"], ["udis", "2026-12-15", "8.983470"], ["tiie-28", "2026-12-15", "6.5147%"]]);
    const serie = await mundo.api("/api/v1/indicadores/udis?desde=2026-12-01");
    assert.deepEqual(serie.valores.map((v) => [v.fecha, v.valor]), [["2026-12-12", 8.98187], ["2026-12-13", 8.9824], ["2026-12-15", 8.98347]]);
    assert.equal((await mundo.interno("https://api.prueba/api/v1/indicadores/bitcoin")).status, 404);
    // Todo lo demás, hasta 2003; luego, nada.
    assert.match(await rellenarIndicadores(mundo.env, new Date(mundo.ahora()), { fetchImpl: mundo.interno, porTurno: 1000 }), /dolar 2003: 2 valores, 2 nuevos; udis 2003: 1 valores, 1 nuevos;/);
    assert.equal(await rellenarIndicadores(mundo.env, new Date(mundo.ahora()), { fetchImpl: mundo.interno }), "nada");
    const cob = await mundo.api("/api/v1/indicadores/cobertura");
    assert.deepEqual([cob.desde, cob.historia, cob.indicadores.find((x) => x.clave === "dolar").primero], ["2003-01-02", { leidos: 25 * 24, total: 25 * 24 }, "2003-01-02"]);
  });

  test("si el SIDOF falla, la lectura falla; si dof.gob.mx falla, la historia se detiene sin dar el año por leído", async () => {
    mundo = await montar("2026-12-15T15:00:00.000Z"); const s = sidof(mundo), h = historia(mundo);
    s.falla = true;
    const [r] = await mundo.correr(1, [DOF_INDICADORES]);
    assert.equal(r.refrescos, 0);
    h.falla = true;
    assert.equal(await rellenarIndicadores(mundo.env, new Date(mundo.ahora()), { fetchImpl: mundo.interno }), "dolar 2026: se detuvo: dof.gob.mx respondió 503");
    assert.equal((await filasDe("SELECT COUNT(*) AS n FROM dof_indicadores_historia"))[0].n, 0);
  });

  test("la tasa de recargos del año, de la Ley de Ingresos en la biblioteca, y la de mora según el CFF", async () => {
    mundo = await montar("2026-12-15T15:00:00.000Z");
    const db = mundo.env.DB_PLATAFORMA, T = "2026-12-15T15:00:00Z";
    await db.batch([
      db.prepare("INSERT INTO leyes (clave, nombre, archivo, vista_en, cambiada_en) VALUES ('lif_2026', 'LEY de Ingresos de la Federación para el Ejercicio Fiscal de 2026', 'LIF_2026.pdf', ?, ?), ('cff', 'CÓDIGO Fiscal de la Federación', 'CFF.pdf', ?, ?)").bind(T, T, T, T),
      db.prepare("INSERT INTO leyes_articulos (clave, articulo, orden, numero, etiqueta, texto, doc_sha) VALUES ('lif_2026', '11', 11, '11', 'Artículo 11', ?, 'x'), ('cff', '21', 21, '21', 'Artículo 21', ?, 'x')").bind(
        "En los casos de prórroga para el pago de créditos fiscales se causarán recargos:\nI.\tAl 1.38 por ciento mensual sobre los saldos insolutos, y\nII.\tCuando de conformidad con el Código Fiscal de la Federación, se autorice el pago a plazos:\n1.\tDe los pagos a plazos en parcialidades de hasta 12 meses, la tasa de recargos será del 1.42 por ciento mensual.\n2.\tDe los pagos a plazos en parcialidades de más de 12 meses y hasta de 24 meses, la tasa de recargos será de 1.63 por ciento mensual.\n3.\tDe los pagos a plazos en parcialidades superiores a 24 meses, así como tratándose de pagos a plazo diferido, la tasa de recargos será de 1.97 por ciento mensual.",
        "Cuando no se cubran las contribuciones en la fecha o dentro del plazo fijado, deberán pagarse recargos.\nLa tasa de recargos para cada uno de los meses de mora será la que resulte de incrementar en 50% a la que mediante Ley fije anualmente el Congreso de la Unión."),
    ]);
    const r = await mundo.api("/api/v1/indicadores/recargos?anio=2026");
    assert.deepEqual([r.ley.articulo, r.tasas_mensuales], ["Artículo 11", { prorroga: 1.38, parcialidades: { hasta_12_meses: 1.42, de_12_a_24_meses: 1.63, mas_de_24_meses_o_diferido: 1.97 }, mora: 2.07 }]);
    assert.match(r.mora_fundamento.texto, /incrementar en 50%/);
    assert.equal(r.mora_fundamento.url, "https://api.prueba/api/v1/leyes/cff/articulos/21");
    assert.equal((await mundo.interno("https://api.prueba/api/v1/indicadores/recargos?anio=2031")).status, 404);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
// El INPC, la UMA y los salarios mínimos, del texto de las notas del DOF. Las frases son las de notas reales: el INPC de
// diciembre de 2004 (Banco de México, DOF 10-01-2005), el de diciembre de 2017 (INEGI, DOF 10-01-2018) y el de noviembre de
// 2026 (DOF 10-12-2026); la UMA de 2018 y de 2026; y los salarios mínimos de 2026 (DOF 09-12-2025).
import { NOTA_BASE, NOTAS_CON_VALORES, leerInpc, leerNotasDeValores, leerSalariosMinimos, leerUma, textoDeNota } from "../src/indicadores/notas.ts";

const INPC_2005 = ["En cumplimiento a lo dispuesto por el Artículo 20 del Código Fiscal de la Federación y conforme a lo señalado en los artículos 8o. y 10o. de su Reglamento Interior, el Banco de México da a conocer que, con base en la segunda quincena de junio de 2002 = 100, el Indice Nacional de Precios al Consumidor de diciembre de 2004 es de 112.550 puntos. Dicho número representa un incremento de 0.21 por ciento respecto al índice correspondiente al mes de noviembre de 2004, que fue de 112.318 puntos.", "Por otra parte, y de acuerdo con la publicación de este Banco de México en el Diario Oficial de la Federación el 28 de julio de 1989, el Indice Nacional de Precios al Consumidor con base en la segunda quincena de junio de 2002 = 100, correspondiente a la segunda quincena de diciembre de 2004, es de 112.470 puntos. Este número representa una variación de -0.14 por ciento respecto del Indice quincenal de la primera quincena de diciembre de 2004, que fue de 112.631 puntos."];
const INPC_2018 = ["Con base en la segunda quincena de diciembre de 2010=100 el Índice Nacional de Precios al Consumidor del mes de diciembre de 2017 es 130.813 puntos. Esta cifra representa una variación de 0.59 por ciento respecto del índice correspondiente al mes de noviembre de 2017, que fue de 130.044.", "Por otra parte el Instituto Nacional de Estadística y Geografía da a conocer que el Índice Nacional de Precios al Consumidor con base en la segunda quincena de diciembre de 2010 = 100, correspondiente a la segunda quincena de diciembre de 2017, es de 130.993 puntos."];
const HTML_INPC_2026 = `<style>.Texto {font-size:9.0pt;}</style><p class="Titulo_1">&Iacute;NDICE nacional de precios al consumidor.</p><p class="Texto">Con base en la segunda quincena de julio de 2018=100 el &Iacute;ndice Nacional de Precios al Consumidor del mes de noviembre de 2026 es 148.176 . Esta cifra representa una variaci&oacute;n de 0.78 por ciento respecto del &iacute;ndice correspondiente al mes de octubre de 2026 , que fue de 147.026 .</p><p class="Texto">Por otra parte, el Instituto Nacional de Estad&iacute;stica y Geograf&iacute;a da a conocer que el &Iacute;ndice Nacional de Precios al Consumidor quincenal con base en la segunda quincena de julio de 2018 = 100, correspondiente a la segunda quincena de noviembre de 2026 , es de 148.242. Este n&uacute;mero representa una variaci&oacute;n de 0.09 por ciento.</p>`;
const UMA_2018 = "Con base en lo anterior, el Instituto Nacional de Estadística y Geografía da a conocer que el valor diario de la Unidad de Medida y Actualización es de $80.60 pesos mexicanos, el mensual es de $2,450.24 pesos mexicanos y el valor anual $29,402.88 pesos mexicanos, los cuales estarán vigentes a partir del 1o. de febrero de 2018.";
const UMA_2026 = "Con base en lo anterior, el Instituto Nacional de Estadística y Geografía da a conocer que el valor diario de la Unidad de Medida y Actualización es de $117.31 pesos mexicanos, el mensual es de $3,566.22 pesos mexicanos y el valor anual $42,794.64 pesos mexicanos, los cuales estarán vigentes a partir del 1º de febrero de 2026.";
const TITULO_SM_2026 = "Resolución del H. Consejo de Representantes de la Comisión Nacional de los Salarios Mínimos que fija los salarios mínimos generales y profesionales que habrán de regir a partir del 1 de enero de 2026.";
const SM_2026 = [
  "CONSIDERANDO", "Que el salario mínimo general vigente en 2025 en la Zona del Salario Mínimo General (ZSMG) es de 278.80 pesos diarios.",
  "SE RESUELVE",
  "TERCERO.- Los salarios mínimos generales que tendrán vigencia a partir del 1º de enero de 2026, reflejan un incremento de la siguiente manera:",
  "· En 13.0% en la Zona del Salario Mínimo General (ZSMG), con lo que será de 315.04 pesos por jornada diaria de trabajo; que se compone de 17.01 pesos de MIR más un aumento por fijación de 6.5%.",
  "· En 5.0% en la Zona Libre de la Frontera Norte (ZLFN), con lo que será de 440.87 pesos por jornada diaria de trabajo. En este caso no se aplica el MIR.",
  "CUARTO.- Para expresar los salarios mínimos en términos mensuales, los montos serán los que resulten de multiplicar el salario mínimo diario por 365 días entre 12 meses; lo que equivale a 9,582.47 pesos mensuales para la ZSMG y 13,409.80 pesos mensuales para la ZLFN a partir del 1º de enero de 2026.",
  "SEXTO.- Los salarios mínimos profesionales que tendrán vigencia a partir del 1º de enero de 2026 serán los que están vigentes en 2025 más el incremento total definido para cada área geográfica.",
];

describe("los valores que el DOF publica en el texto de sus notas", () => {
  test("el INPC del mes y de la quincena, con su base, en la forma del Banco de México y en la del INEGI", () => {
    assert.deepEqual(leerInpc(INPC_2005).map((v) => [v.serie, v.periodo, v.valor, v.base]), [["inpc", "2004-12", 112.55, "segunda quincena de junio de 2002=100"], ["inpc-quincenal", "2004-12-Q2", 112.47, "segunda quincena de junio de 2002=100"]]);
    assert.deepEqual(leerInpc(INPC_2018).map((v) => [v.serie, v.periodo, v.valor_texto]), [["inpc", "2017-12", "130.813"], ["inpc-quincenal", "2017-12-Q2", "130.993"]]);
    const p = textoDeNota(HTML_INPC_2026);
    assert.equal(p[0], "ÍNDICE nacional de precios al consumidor.");
    assert.deepEqual(leerInpc(p).map((v) => [v.serie, v.periodo, v.valor, v.base]), [["inpc", "2026-11", 148.176, "segunda quincena de julio de 2018=100"], ["inpc-quincenal", "2026-11-Q2", 148.242, "segunda quincena de julio de 2018=100"]]);
    assert.match(leerInpc(p)[0].fragmento, /^Con base en la segunda quincena de julio de 2018=100 el Índice Nacional/);
  });
  test("la UMA: diario, mensual, anual y desde cuándo rige", () => {
    assert.deepEqual(leerUma([UMA_2018]).map((v) => [v.serie, v.periodo, v.valor, v.vigente_desde]), [["uma-diario", "2018", 80.6, "2018-02-01"], ["uma-mensual", "2018", 2450.24, "2018-02-01"], ["uma-anual", "2018", 29402.88, "2018-02-01"]]);
    assert.deepEqual(leerUma(["Otra cosa", UMA_2026]).map((v) => v.valor), [117.31, 3566.22, 42794.64]);
    assert.deepEqual(leerUma(["El valor de la UMA se publica cada año."]), []);
  });
  test("los salarios mínimos: solo de los resolutivos, una vez por zona, sin los profesionales ni los mensuales", () => {
    assert.deepEqual(leerSalariosMinimos(SM_2026, TITULO_SM_2026).map((v) => [v.serie, v.periodo, v.valor]), [["salario-minimo-general", "2026-01-01", 315.04], ["salario-minimo-zlfn", "2026-01-01", 440.87]]);
    assert.deepEqual(leerSalariosMinimos(SM_2026, "Resolución sin fecha de vigencia"), []);
  });
});

describe("las notas del DOF, leídas cada minuto: guardado, turno, rutas y factor de actualización", () => {
  let mundo;
  afterEach(() => mundo?.desmontar());
  const T = "2026-12-15T15:00:00Z";
  async function notas(db, lista) {
    await db.batch(lista.map(([codigo, fecha, organo, titulo, plano]) => db.prepare("INSERT INTO dof_notas (codigo, fecha, edicion, seccion, poder, organo, titulo, titulo_plano, visto_en) VALUES (?, ?, 'MAT', 'UNICA', 'ORGANISMOS AUTONOMOS', ?, ?, ?, ?)").bind(codigo, fecha, organo, titulo, plano, T)));
  }
  const nota = (titulo, html) => Response.json({ messageCode: 200, response: "OK", Nota: { titulo, fecha: "x", cadenaContenido: html } });
  const p = (t) => `<p>${t}</p>`;

  test("lee las notas pendientes de la más reciente a la más antigua, guarda cada valor con su frase y no las vuelve a leer", async () => {
    mundo = await montar("2026-12-15T15:00:00.000Z");
    const db = mundo.env.DB_PLATAFORMA;
    await notas(db, [
      [5807262, "2026-12-10", "INSTITUTO NACIONAL DE ESTADISTICA Y GEOGRAFIA", "Índice nacional de precios al consumidor.", "indice nacional de precios al consumidor"],
      [5803879, "2026-11-17", "INSTITUTO NACIONAL DE ESTADISTICA Y GEOGRAFIA", "Encadenamiento de productos del índice nacional de precios al consumidor.", "encadenamiento de productos del indice nacional de precios al consumidor"],
      [5778072, "2026-01-09", "INSTITUTO NACIONAL DE ESTADISTICA Y GEOGRAFIA", "Unidad de medida y actualización.", "unidad de medida y actualizacion"],
      [5775534, "2025-12-09", "COMISION NACIONAL DE LOS SALARIOS MINIMOS", TITULO_SM_2026, "resolucion del h consejo de representantes de la comision nacional de los salarios minimos que fija los salarios minimos generales y profesionales que habran de regir a partir del 1 de enero de 2026"],
      [5510379, "2018-01-10", "INSTITUTO NACIONAL DE ESTADISTICA Y GEOGRAFIA", "Índice nacional de precios al consumidor.", "indice nacional de precios al consumidor"],
      [1, "2026-12-10", "SECRETARIA DE HACIENDA Y CREDITO PUBLICO", "Tipo de cambio para solventar obligaciones.", "tipo de cambio para solventar obligaciones"],
      [5804516, "2016-11-20", "INSTITUTO NACIONAL DE ESTADISTICA Y GEOGRAFIA", "Índice nacional de precios al consumidor.", "indice nacional de precios al consumidor"],
    ]);
    // La consulta encuentra las notas por su índice parcial, sin recorrer el índice del DOF.
    const plan = (await db.prepare(`EXPLAIN QUERY PLAN SELECT codigo FROM dof_notas WHERE ${NOTAS_CON_VALORES} ORDER BY fecha DESC`).all()).results.map((r) => r.detail).join(" | ");
    assert.match(plan, /dof_notas_con_valores/);
    const pedidas = [];
    mundo.externo(NOTA_BASE, async (url) => {
      const c = Number(url.slice(NOTA_BASE.length)); pedidas.push(c);
      if (c === 5807262) return nota("Índice nacional de precios al consumidor.", HTML_INPC_2026);
      if (c === 5778072) return nota("Unidad de medida y actualización.", p(UMA_2026));
      if (c === 5775534) return nota(TITULO_SM_2026, SM_2026.map(p).join(""));
      if (c === 5510379) return new Response("error", { status: 500 });
      if (c === 5804516) return Response.json({ messageCode: 200, response: "OK", Nota: { codNota: 5804516, titulo: "Índice nacional de precios al consumidor.", tamanioContenido: 9, existeImagen: "S" } });
      return new Response("no", { status: 404 });
    });
    const r1 = await leerNotasDeValores(mundo.env, new Date(T), { fetchImpl: mundo.interno });
    assert.deepEqual(pedidas, [5807262, 5778072, 5775534]);
    assert.match(r1, /5807262 \(inpc, 2026-12-10\): inpc 2026-11 148\.176, inpc-quincenal 2026-11-Q2 148\.242/);
    assert.match(r1, /5775534 \(salario-minimo, 2025-12-09\): salario-minimo-general 2026-01-01 315\.04, salario-minimo-zlfn 2026-01-01 440\.87/);
    // El segundo turno sigue con la que falta; la que falla queda para más tarde.
    const r2 = await leerNotasDeValores(mundo.env, new Date(T), { fetchImpl: mundo.interno });
    assert.match(r2, /^5510379 \(inpc\): SIDOF respondió 500 al pedir la nota 5510379; 5804516 \(inpc, 2016-11-20\): sin valores reconocidos$/);
    assert.equal(await leerNotasDeValores(mundo.env, new Date(T), { fetchImpl: mundo.interno }), "nada");
    assert.deepEqual(pedidas, [5807262, 5778072, 5775534, 5510379, 5804516]);
    // Un turno a la vez.
    await db.prepare("UPDATE indicadores_turno SET hasta = '2026-12-15T15:04:00Z'").run();
    assert.equal(await leerNotasDeValores(mundo.env, new Date(T), { fetchImpl: mundo.interno }), "ocupado");
    await db.prepare("UPDATE indicadores_turno SET hasta = NULL").run();

    // Las rutas.
    const inpc = await mundo.api("/api/v1/indicadores/inpc?quincenal=1");
    assert.deepEqual(inpc.valores.map((v) => [v.serie, v.periodo, v.valor_texto]), [["inpc", "2026-11", "148.176"], ["inpc-quincenal", "2026-11-Q2", "148.242"]]);
    assert.equal(inpc.valores[0].nota.url_oficial, "https://dof.gob.mx/nota_detalle.php?codigo=5807262&fecha=10/12/2026");
    assert.deepEqual((await mundo.api("/api/v1/indicadores/uma")).valores.map((v) => [v.serie, v.valor]), [["uma-diario", 117.31], ["uma-mensual", 3566.22], ["uma-anual", 42794.64]]);
    assert.deepEqual((await mundo.api("/api/v1/indicadores/salario-minimo")).valores.map((v) => [v.serie, v.vigente_desde, v.valor]), [["salario-minimo-general", "2026-01-01", 315.04], ["salario-minimo-zlfn", "2026-01-01", 440.87]]);
    const hoy = await mundo.api("/api/v1/indicadores");
    assert.deepEqual(hoy.de_sus_notas.map((v) => [v.serie, v.valor]), [["inpc", 148.176], ["inpc-quincenal", 148.242], ["uma-diario", 117.31], ["uma-mensual", 3566.22], ["uma-anual", 42794.64], ["salario-minimo-general", 315.04], ["salario-minimo-zlfn", 440.87]]);
    const cob = await mundo.api("/api/v1/indicadores/cobertura");
    assert.deepEqual(cob.notas.find((n) => n.clase === "inpc"), { clase: "inpc", leidas: 2, con_valores: 1, sin_valores: 1, con_error: 1 });
  });

  test("el factor de actualización del CFF: INPC del mes anterior a cada extremo, el último publicado si falta, nunca menor que 1, al diezmilésimo, y no entre bases distintas", async () => {
    mundo = await montar("2026-12-15T15:00:00.000Z");
    const db = mundo.env.DB_PLATAFORMA;
    const v = (serie, periodo, valor, base, nota, fecha) => db.prepare("INSERT INTO dof_valores (serie, periodo, valor, valor_texto, base, nota, fecha_dof, fragmento, visto_en) VALUES (?, ?, ?, ?, ?, ?, ?, 'frase', ?)").bind(serie, periodo, valor, String(valor), base, nota, fecha, T);
    const B18 = "segunda quincena de julio de 2018=100", B10 = "segunda quincena de diciembre de 2010=100";
    await db.batch([v("inpc", "2025-12", 140.405, B18, 10, "2026-01-09"), v("inpc", "2026-10", 147.026, B18, 11, "2026-11-10"), v("inpc", "2026-11", 148.176, B18, 12, "2026-12-10"), v("inpc", "2017-12", 130.813, B10, 13, "2018-01-10")]);
    await db.prepare("INSERT INTO leyes_articulos (clave, articulo, orden, numero, etiqueta, texto, doc_sha) VALUES ('cff', '17-A', 17, '17-A', 'Artículo 17-A', ?, 'x')").bind("El monto de las contribuciones … Dicho factor se obtendrá dividiendo el Indice Nacional de Precios al Consumidor del mes anterior al más reciente del periodo entre el citado índice correspondiente al mes anterior al más antiguo de dicho periodo.\nOtro párrafo.\nCuando el resultado de la operación a que se refiere el primer párrafo de este artículo sea menor a 1, el factor de actualización … será 1.\nCuando de conformidad con las disposiciones fiscales se deban realizar operaciones aritméticas, con el fin de determinar factores o proporciones, las mismas deberán calcularse hasta el diezmilésimo.").run();
    // De enero de 2026 a diciembre de 2026: INPC de noviembre entre INPC de diciembre de 2025.
    const a = await mundo.api("/api/v1/indicadores/actualizacion?desde=2026-01&hasta=2026-12");
    assert.deepEqual([a.numerador.periodo, a.denominador.periodo, a.factor, a.se_uso_el_ultimo_publicado], ["2026-11", "2025-12", 1.0553, false]);
    assert.ok(Math.abs(a.cociente - 148.176 / 140.405) < 1e-12);
    assert.equal(a.fundamento.length, 3);
    // Hasta enero de 2027: el INPC de diciembre de 2026 aún no se publica; se usa el último, el de noviembre.
    const b = await mundo.api("/api/v1/indicadores/actualizacion?desde=2026-01&hasta=2027-01");
    assert.deepEqual([b.numerador.periodo, b.se_uso_el_ultimo_publicado, b.factor], ["2026-11", true, 1.0553]);
    // Mismo mes: el factor es 1.
    assert.equal((await mundo.api("/api/v1/indicadores/actualizacion?desde=2026-11&hasta=2026-11")).factor, 1);
    assert.equal((await mundo.interno("https://api.prueba/api/v1/indicadores/actualizacion?desde=2018-01&hasta=2026-12")).status, 422);
    assert.equal((await mundo.interno("https://api.prueba/api/v1/indicadores/actualizacion?desde=2026-12&hasta=2026-01")).status, 422);
    assert.equal((await mundo.interno("https://api.prueba/api/v1/indicadores/actualizacion?desde=2020-01&hasta=2026-12")).status, 404);
  });
});

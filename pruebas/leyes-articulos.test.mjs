// Pruebas de las leyes artículo por artículo: el lector de .doc (src/leyes/word.ts) y la división en artículos
// (src/leyes/articulos.ts). Con un .doc de mentira hecho aquí (pruebas/word.mjs) y con uno real: la Ley Federal del Mar tal
// como la publica la Cámara de Diputados (pruebas/datos/ley-federal-del-mar.doc, texto oficial: LFDA art. 14, fr. VIII).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { wordDeMentira } from "./word.mjs";
import { FIN_DE_CELDA, limpiar, textoDeWord } from "../src/leyes/word.ts";
import { claveDeArticulo, dividirEnArticulos, leerNota } from "../src/leyes/articulos.ts";
import { consultaFts } from "../src/leyes/endpoints.ts";
import { ultimaReformaDelEncabezado } from "../src/leyes/textos.ts";

describe("el texto de un .doc", () => {
  test("las dos clases de pieza (8 y 16 bits), con acentos y comillas tipográficas; el documento incrustado no se confunde con el texto", () => {
    const t = textoDeWord(wordDeMentira(["LEY FEDERAL DEL TRABAJO", "Artículo 1o.- La presente Ley rige las relaciones de trabajo “comprendidas” en el artículo 123.", "Artículo 2o.- Las normas del trabajo tienden a conseguir el equilibrio — y la justicia social, señaló."]));
    assert.equal(t, "LEY FEDERAL DEL TRABAJO\nArtículo 1o.- La presente Ley rige las relaciones de trabajo “comprendidas” en el artículo 123.\nArtículo 2o.- Las normas del trabajo tienden a conseguir el equilibrio — y la justicia social, señaló.\n");
  });
  test("de cada campo queda su resultado, no su código; un símbolo queda como su carácter; cada celda en su renglón", () => {
    assert.equal(limpiar("Ver \x13 HYPERLINK \"http://x\" \x14la nota\x15 del DOF\r"), "Ver la nota del DOF\n");
    assert.equal(limpiar("hidro-7\x13 símbolo 97 \\f \"Symbol\" \\s 12\x15-(1-hidroxi)\r"), "hidro-7α-(1-hidroxi)\n");
    assert.equal(limpiar("Clase\x07Cuota\x07\x07I\x0715%\x07\r").replaceAll(FIN_DE_CELDA, "|"), "Clase|\nCuota|\n|\nI|\n15%|\n\n");
  });
  test("lo que no es un .doc no se adivina", () => {
    assert.throws(() => textoDeWord(new TextEncoder().encode("%PDF-1.4" + "x".repeat(600))), /no es un documento de Word 97-2003/);
  });
  test("la Ley Federal del Mar, tal como la publica la Cámara: 65 artículos, del 1 al 65, en sus títulos", () => {
    const t = dividirEnArticulos(textoDeWord(new Uint8Array(readFileSync(new URL("./datos/ley-federal-del-mar.doc", import.meta.url)))));
    assert.deepEqual([t.articulos.length, t.articulos[0].clave, t.articulos[0].etiqueta, t.articulos.at(-1).clave], [65, "1", "Artículo 1o.", "65"]);
    assert.deepEqual(t.articulos.map((a) => Number(a.clave)), Array.from({ length: 65 }, (_, i) => i + 1));
    assert.match(t.articulos[0].texto, /^La presente Ley es reglamentaria de los párrafos Cuarto, Quinto, Sexto y Octavo del Artículo 27/);
    assert.match(t.articulos[0].ubicacion.join(" | "), /^TITULO PRIMERO/);
    assert.match(t.encabezado, /LEY FEDERAL DEL MAR/);
    assert.ok(t.transitorios.length >= 1);
  });
});

describe("la ley, artículo por artículo", () => {
  const TEXTO = [
    "LEY FEDERAL DEL TRABAJO", "TEXTO VIGENTE", "Última reforma publicada DOF 15-12-2026",
    "TITULO PRIMERO", "Principios Generales",
    "Artículo 1o.- La presente Ley es de observancia general.",
    "Artículo 3o. Bis.- Para efectos de esta Ley se entiende por:", "a) Hostigamiento;", "Inciso reformado DOF 15-12-2026",
    "Artículo adicionado DOF 30-11-2012. Reformado DOF 01-05-2019, 15-12-2026",
    "TITULO SEGUNDO", "Relaciones Individuales de Trabajo", "CAPITULO I", "Disposiciones generales",
    "Artículo 2o.-A.- El impuesto se calculará aplicando la tasa del 0%.",
    "Artículo 268 Bis-1.- Queda prohibido realizar tatuajes a menores.",
    "Artículo 353-N.- No es violatorio del principio de igualdad.", "Artículo 353-Ñ.- Los sindicatos de las universidades.",
    "Artículo 1777.- La partición constará en escritura pública.",
    "Nota: El Artículo 14 Transitorio de la Ley del Notariado, publicada en el DOF 23-02-1946, estableció lo siguiente:",
    "Artículo 54.- Las enajenaciones de bienes inmuebles deberán constar en escritura.",
    "Artículo 1778.- Los gastos de la partición se rebajarán del fondo común.",
    "TRANSITORIOS",
    "Artículo 1º.- Esta Ley entrará en vigor el día 1o. de mayo de 1970.",
    "ARTÍCULOS TRANSITORIOS DE DECRETOS DE REFORMA",
    "DECRETO por el que se reforma el artículo 132 de la Ley Federal del Trabajo.",
    "Publicado en el Diario Oficial de la Federación el 15 de diciembre de 2026",
    "Único.- El presente Decreto entrará en vigor al día siguiente.",
  ].join("\n");
  const t = dividirEnArticulos(TEXTO);

  test("el encabezado, cada artículo con su clave, su número tal como se escribe y dónde está", () => {
    assert.match(t.encabezado, /Última reforma publicada DOF 15-12-2026/);
    assert.equal(ultimaReformaDelEncabezado(t.encabezado), "2026-12-15");
    assert.deepEqual(t.articulos.map((a) => [a.clave, a.etiqueta]), [["1", "Artículo 1o."], ["3-bis", "Artículo 3o. Bis"], ["2-a", "Artículo 2o.-A"], ["268-bis-1", "Artículo 268 Bis-1"], ["353-n", "Artículo 353-N"], ["353-ñ", "Artículo 353-Ñ"], ["1777", "Artículo 1777"], ["1778", "Artículo 1778"]]);
    assert.deepEqual(t.articulos[0].ubicacion, ["TITULO PRIMERO Principios Generales"]);
    assert.deepEqual(t.articulos[2].ubicacion, ["TITULO SEGUNDO Relaciones Individuales de Trabajo", "CAPITULO I Disposiciones generales"]);
  });
  test("las notas de la Cámara van aparte del texto, leídas: qué se reformó y cuándo", () => {
    const a = t.articulos[1];
    assert.equal(a.texto, "Para efectos de esta Ley se entiende por:\na) Hostigamiento;");
    assert.deepEqual(a.notas, ["Inciso reformado DOF 15-12-2026", "Artículo adicionado DOF 30-11-2012. Reformado DOF 01-05-2019, 15-12-2026"]);
    assert.deepEqual(a.eventos, [
      { que: "inciso", accion: "reformado", fecha: "2026-12-15" },
      { que: "articulo", accion: "adicionado", fecha: "2012-11-30" }, { que: "articulo", accion: "reformado", fecha: "2019-05-01" }, { que: "articulo", accion: "reformado", fecha: "2026-12-15" },
    ]);
  });
  test("un artículo de otra ley que la Cámara cita en una nota no es un artículo de esta ley", () => {
    const a = t.articulos.find((x) => x.clave === "1777");
    assert.equal(a.texto, "La partición constará en escritura pública.");
    assert.equal(a.notas.length, 2);
    assert.match(a.notas[1], /^Artículo 54\.- Las enajenaciones/);
  });
  test("los transitorios: los de la publicación original y los de cada decreto de reforma, con su fecha", () => {
    assert.deepEqual(t.transitorios.map((b) => [b.tipo, b.titulo, b.fecha]), [["transitorios", "TRANSITORIOS", null], ["transitorios_de_reforma", "DECRETO por el que se reforma el artículo 132 de la Ley Federal del Trabajo.", "2026-12-15"]]);
    assert.match(t.transitorios[0].texto, /entrará en vigor el día 1o\. de mayo de 1970/);
  });
  test("números con guion y número, «bis» en minúsculas; una celda de tabla que cita un artículo no es un artículo", () => {
    const t = dividirEnArticulos(["Artículo 1o. En el ejercicio fiscal de 2027 la Federación percibirá:", "Concepto" + FIN_DE_CELDA, "Artículo 2o.-A." + FIN_DE_CELDA, "Artículo 2o., fracción I, inciso D).", "Artículo 2o. Se autoriza al Ejecutivo Federal a contratar créditos.", "Artículo 19-1.- (Se deroga).", "Artículo 50 bis.- Para realizar auditorías."].join("\n"));
    assert.deepEqual(t.articulos.map((a) => [a.clave, a.etiqueta]), [["1", "Artículo 1o."], ["2", "Artículo 2o."], ["19-1", "Artículo 19-1"], ["50-bis", "Artículo 50 bis"]]);
    assert.match(t.articulos[0].texto, /Concepto\nArtículo 2o\.-A\.\nArtículo 2o\., fracción I, inciso D\)\./);
  });
  test("los capítulos que aparecen dentro de un artículo (la Tarifa de la LIGIE) son parte de su texto; los de antes del siguiente artículo, no", () => {
    const t = dividirEnArticulos(["Artículo 1o.- La Tarifa del impuesto general de importación y de exportación:", "Sección I", "ANIMALES VIVOS Y PRODUCTOS DEL REINO ANIMAL", "Capítulo 01", "Animales vivos", "0101.21.01 Reproductores de raza pura. Cabeza. Ex.", "Artículo 2o.- Las Reglas Generales para la aplicación de la Tarifa.", "CAPÍTULO II", "De las cuotas", "Artículo 3o.- Las cuotas se expresan en porcentaje."].join("\n"));
    assert.equal(t.articulos[0].texto, "La Tarifa del impuesto general de importación y de exportación:\nSección I\nANIMALES VIVOS Y PRODUCTOS DEL REINO ANIMAL\nCapítulo 01\nAnimales vivos\n0101.21.01 Reproductores de raza pura. Cabeza. Ex.");
    assert.equal(t.articulos[1].texto, "Las Reglas Generales para la aplicación de la Tarifa.");
    assert.deepEqual(t.articulos[2].ubicacion.at(-1), "CAPÍTULO II De las cuotas");
  });
  test("una ley que numera sus artículos con palabras", () => {
    const t = dividirEnArticulos(["LEY QUE ESTABLECE IMPUESTOS", "ARTICULOS PRIMERO A OCTAVO.- ..........", "ARTICULO NOVENO.- Se establece un impuesto sobre servicios.", "ARTICULO DECIMO.- ..........", "TRANSITORIOS", "ARTICULO PRIMERO.- Esta Ley entrará en vigor el 1o. de enero de 1969."].join("\n"));
    assert.deepEqual(t.articulos.map((a) => [a.clave, a.etiqueta]), [["primero-a-octavo", "Artículo PRIMERO A OCTAVO"], ["noveno", "Artículo NOVENO"], ["decimo", "Artículo DECIMO"]]);
    assert.equal(t.transitorios[0].texto, "ARTICULO PRIMERO.- Esta Ley entrará en vigor el 1o. de enero de 1969.");
  });
  test("claves, notas y búsquedas", () => {
    assert.deepEqual(["1o.", "3o. Bis", "2o.-A", "15 Bis 1", "353-Ñ", "123", "1,000"].map(claveDeArticulo), ["1", "3-bis", "2-a", "15-bis-1", "353-ñ", "123", "1000"]);
    assert.deepEqual(dividirEnArticulos("Artículo 1o.- Uno.\nArtículo 999.- Antes.\nArtículo 1,000.- Mil, con coma de miles.\nArtículo 1,001.- Después.").articulos.map((a) => a.clave), ["1", "999", "1000", "1001"]);
    assert.deepEqual(leerNota("Reforma DOF 31-12-1974: Suprimió de este Título los entonces Capítulos I y II"), [{ que: "reforma", accion: "nota", fecha: "1974-12-31" }]);
    assert.deepEqual(leerNota("Fracción derogada DOF 09-04-2012 y 01-05-2019"), [{ que: "fraccion", accion: "derogado", fecha: "2012-04-09" }, { que: "fraccion", accion: "derogado", fecha: "2019-05-01" }]);
    assert.equal(consultaFts("Jornada  MÁXIMA"), "\"jornada\" \"maxima\"");
    assert.equal(consultaFts("\"jornada de trabajo\" OR NEAR(x)"), "\"jornada de trabajo\" \"or\" \"near x\"", "los operadores de FTS5 se buscan como palabras");
    assert.equal(consultaFts("¿?"), null);
  });
});

describe("un renglón que no debe trabar al divisor", () => {
  test("«Artículo 39.BIS» pegado a un encabezado en mayúsculas espaciadas se resuelve al instante", () => {
    const t0 = performance.now();
    dividirEnArticulos(["LEY", "Artículo 1.- Uno.", "Artículo 39.BIS I N S T I T U T O D E I N V E S T I G A C I O N E S L E G I S L A T I V A S D E L A C I U D A D", "Artículo 40.- Dos."].join("\n"));
    assert.ok(performance.now() - t0 < 1000);
  });
});

describe("los formatos de las leyes estatales", () => {
  const numeros = (t) => dividirEnArticulos(t.join("\n")).articulos.map((a) => a.numero);
  test("Puebla: «Artículo 1» solo en su renglón y el texto en el siguiente", () => {
    const l = dividirEnArticulos(["CÓDIGO CIVIL", "Artículo 1", "Este Código regirá en el territorio del Estado.", "Artículo 2", "Las disposiciones de este Código son supletorias."].join("\n"));
    assert.deepEqual(l.articulos.map((a) => [a.numero, a.texto]), [["1", "Este Código regirá en el territorio del Estado."], ["2", "Las disposiciones de este Código son supletorias."]]);
  });
  test("Chiapas: «ART. 12.-» y un artículo pegado a la nota de reforma anterior", () => {
    assert.deepEqual(numeros(["CODIGO CIVIL", "ART. 1o.- UNO.", "ART. 2o.- DOS.", "(F. DE E., P.O. 20 DE ABRIL DE 1938) ART. 3.- TRES.", "ART. 4 BIS.- CUATRO BIS."]), ["1o.", "2o.", "3", "4 BIS"]);
  });
  test("Chihuahua: «ARTICULO 1 al 72. Derogados.» abre la ley", () => {
    assert.deepEqual(numeros(["CÓDIGO ADMINISTRATIVO", "ARTICULO 1 al 72. Derogados.", "ARTICULO 73.  Trabajador al servicio del Estado es toda persona…", "ARTICULO 74. La relación jurídica…", "ARTICULO 1091 AL 1118. Derogados.", "ARTICULO 1119. Texto."]), ["1 al 72", "73", "74", "1091 AL 1118", "1119"]);
  });
  test("Guerrero: el decreto de la última reforma va antes y cita artículos sueltos; la ley empieza en su serie 1, 2, 3…", () => {
    const decreto = ["DECRETO NÚMERO 215 POR EL QUE SE REFORMAN LOS ARTÍCULOS 1, 29 Y 86", "ARTICULO 1.- (se reforma) Texto nuevo del uno.", "ARTICULO 29.- (se reforma) Texto nuevo.", "ARTICULO 86.- (se reforma) Texto nuevo."];
    const codigo = Array.from({ length: 12 }, (_, i) => `ARTICULO ${i + 1}.- Texto del artículo ${i + 1}.`);
    const l = dividirEnArticulos([...decreto, "CÓDIGO DE PROCEDIMIENTOS", ...codigo].join("\n"));
    assert.deepEqual(l.articulos.map((a) => a.numero), codigo.map((_, i) => String(i + 1)));
    assert.match(l.encabezado, /DECRETO NÚMERO 215[\s\S]*ARTICULO 86/);
    // Una ley normal con un hueco corto (el 2o. pegado al 1o. en el PDF) no salta a sus transitorios.
    assert.deepEqual(numeros(["LEY", "ART. 1o.- UNO.", "ART. 3o.- TRES.", "ART. 4o.- CUATRO.", "ARTICULOS TRANSITORIOS", "ART. 1.- ENTRA EN VIGOR.", "ART. 2.- SE ABROGA."]), ["1o.", "3o.", "4o."]);
  });
});

describe("más formatos de las leyes estatales", () => {
  const numeros = (t) => dividirEnArticulos(t.join("\n")).articulos.map((a) => a.numero);
  test("Morelos: el asterisco de los artículos reformados («ARTICULO *1.-»)", () => {
    assert.deepEqual(numeros(["CONSTITUCIÓN", "ARTICULO *1.- El Estado de Morelos es libre.", "Artículo *1 Bis.- De los derechos humanos.", "ARTÍCULO *2.- El derecho a la información."]), ["1", "1 Bis", "2"]);
  });
  test("Sinaloa: «Art. 1º El Estado…» sin punto ni guion; una cita en minúscula no abre artículo", () => {
    assert.deepEqual(numeros(["CONSTITUCIÓN", "Art. 1º El Estado de Sinaloa es parte de la Federación.", "Art. 2º En lo que atañe a su régimen interior.", "Art. 3º de esta Constitución, citado.", "Art. 4º Bis El derecho a la salud."]), ["1º", "2º", "4º Bis"]);
  });
  test("Michoacán: el artículo pegado a su nota de reforma («(REFORMADO, P.O. …) ARTICULO 3o. Son…»)", () => {
    assert.deepEqual(numeros(["CÓDIGO FISCAL", "ARTICULO 1o. Este código rige.", "ARTICULO 2o. Son autoridades.", "(REFORMADO, P.O. 30 DE DICIEMBRE DE 2014) ARTICULO 3o. Son contribuciones las cantidades."]), ["1o.", "2o.", "3o."]);
  });
  test("Puebla: una nota al pie pegada al número («Artículo 3532» es el 35 con su nota 32)", () => {
    assert.deepEqual(numeros(["CÓDIGO PENAL", ...Array.from({ length: 34 }, (_, i) => [`Artículo ${i + 1}`, `Texto ${i + 1}.`]).flat(), "Artículo 3532", "Si el reincidente…", "Artículo 36", "Texto."]).slice(-3), ["34", "35", "36"]);
  });
  test("Baja California Sur: «1o.- El Estado…» sin la palabra «Artículo», aunque sus decretos sí la usen", () => {
    const cuerpo = Array.from({ length: 12 }, (_, i) => `${i + 1}o.- Texto del artículo ${i + 1}.`);
    const l = dividirEnArticulos(["CONSTITUCIÓN POLÍTICA", "T I T U L O   P R I M E R O", ...cuerpo, "22 Bis.- No entra: va después del 12.", "TRANSITORIOS", "ARTICULO 1o.- Este Decreto entrará en vigor.", "ARTICULO 2o.- Se derogan las disposiciones."].join("\n"));
    assert.deepEqual(l.articulos.map((a) => a.numero).slice(0, 3), ["1o.", "2o.", "3o."]);
    assert.equal(l.articulos.length, 13);
    assert.equal(l.articulos[0].etiqueta, "Artículo 1o.");
  });
});

describe("el artículo pegado a un encabezado corto en los PDF estatales", () => {
  const numeros = (t) => dividirEnArticulos(t.join("\n")).articulos.map((a) => a.numero);
  test("«Objeto de la Ley Artículo 1.», «REFORMADA P.O. 7648 SPTO. I 23-DICIEMBRE-2015 Artículo 1.» y «Capítulo I … Artículo 1.»", () => {
    assert.deepEqual(numeros(["LEY", "Objeto de la Ley Artículo 1. La presente Ley garantiza el derecho.", "Artículo 2. Segundo."]), ["1", "2"]);
    assert.deepEqual(numeros(["CÓDIGO PENAL", "REFORMADA P.O. 7648 SPTO. I 23-DICIEMBRE-2015 Artículo 1. Este Código se aplicará.", "ADICIONADA P.O. 7313 SPTO. H 06-OCTUBRE-2012 Artículo 1 bis. Serán principios.", "Artículo 2. Otro."]), ["1", "1 bis", "2"]);
    assert.deepEqual(numeros(["CÓDIGO", "Capítulo I Principios del Procedimiento Artículo 1. Principios generales Las disposiciones.", "Artículo 2. Principio de juicio previo."]), ["1", "2"]);
  });
  test("una cita no se separa: tras «conforme al», tras una oración cerrada o sin punto después del número", () => {
    const l = dividirEnArticulos(["LEY", "Artículo 1. Uno.", "Artículo 2. Se aplica conforme al Artículo 1. Lo anterior vale.", "Artículo 3. Lo dice el Artículo 1 de esta Ley."].join("\n"));
    assert.deepEqual(l.articulos.map((a) => a.numero), ["1", "2", "3"]);
    assert.equal(l.articulos[1].texto, "Se aplica conforme al Artículo 1. Lo anterior vale.");
  });
  test("Oaxaca: «Artículo l°.-» (una ele por el uno)", () => {
    assert.deepEqual(numeros(["CÓDIGO", "Artículo l°.- El ejercicio de las acciones civiles requiere:", "Artículo 2°.- La acción procede."]), ["1°", "2°"]);
  });
});

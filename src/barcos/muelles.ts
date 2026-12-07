// Dónde está cada muelle del puerto de Veracruz, con el nombre que le da el sistema del puerto (MEDI-PORT).
//
// Cada muelle es una cara de atraque: dos puntos (longitud, latitud) y el rumbo, en grados, hacia donde queda el agua. Un
// barco atracado se dibuja a lo largo de esa cara, del lado del agua. Los diques secos no tienen rumbo: el barco va dentro.
//
// De dónde sale. El puerto no publica las coordenadas de sus muelles. Se identificaron comparando la costa de OpenStreetMap,
// medida lado por lado, con la tabla oficial de la ASIPONA Veracruz («Mapa de instalaciones»,
// https://www.puertodeveracruz.com.mx/infraestructura/mapa-de-instalaciones/, leída el 7 de diciembre de 2026):
//   - Muelle 4: 315 m por la banda norte y 380 m por la sur, con 102 m de ancho (oficial: 315.15, 381.30 y 100.30).
//   - Muelle de Contenedores: 508 m (oficial: 507.42). En el sistema es el «9 NORTE», «9 CENTRO» y «9 SUR».
//   - Muelle 8: 197 × 20 m (oficial: 202.20 × 20), con sus caras «8 OESTE» y «8 ESTE».
//   - Muelle 1: 218 × 26 m (220 × 23.5). Muelle 2: 203 × 72 m (200 × 66.7). Muelle 6: 259 a 291 × 40 m (260 × 40).
// En la bahía vieja, de sur a norte: muelles 1, 2, 4, 5, 6 y 7; al norte, el de cementos y el 8; al oriente, el 9; el astillero
// con sus diques y muelles de alistamiento; y el muelle de PEMEX junto a la escollera. Las letras son la cara: N, S, E, O; en
// el 4, «P» es la mitad de la punta y «R» la de la raíz.
//
// En la bahía nueva los muelles 10 a 17 van de norte a sur sobre un muelle recto de 2.2 km. El orden sale del plano oficial
// (fluidos, carga general, contenedores, patios, granel agrícola, granel mineral) y de quién opera cada uno en el histórico
// del puerto; el punto exacto donde empieza y termina cada uno es una estimación.
//
// PENDIENTE: confirmarlo con un plano oficial que traiga los números de muelle. Hasta entonces la API lo dice en cada
// respuesta (`ubicacion`): «por medidas oficiales» en la bahía vieja, «estimada» en la nueva y en el astillero.

export type Muelle = { cara: [[number, number], [number, number]]; agua: number | null; bahia: "sur" | "norte" };

export const MUELLES: Record<string, Muelle> = {
  "1 N": { cara: [[-96.13447, 19.20379], [-96.13622, 19.20275]], agua: 328, bahia: "sur" },
  "1 S": { cara: [[-96.13609, 19.20255], [-96.13434, 19.20359]], agua: 148, bahia: "sur" },
  "10 BAHIA NORTE": { cara: [[-96.17138, 19.246], [-96.17101, 19.2441]], agua: 79, bahia: "norte" },
  "11 BAHIA NORTE": { cara: [[-96.17093, 19.2437], [-96.17044, 19.2412]], agua: 79, bahia: "norte" },
  "12 BAHIA NORTE": { cara: [[-96.17044, 19.2412], [-96.16993, 19.2386]], agua: 79, bahia: "norte" },
  "13 BAHIA NORTE": { cara: [[-96.16989, 19.2384], [-96.16928, 19.2353]], agua: 79, bahia: "norte" },
  "14 BAHIA NORTE": { cara: [[-96.16928, 19.2353], [-96.16867, 19.2322]], agua: 79, bahia: "norte" },
  "15 BAHIA NORTE": { cara: [[-96.16863, 19.232], [-96.1682, 19.2298]], agua: 79, bahia: "norte" },
  "16 BAHIA NORTE": { cara: [[-96.16816, 19.2296], [-96.1676, 19.2267]], agua: 79, bahia: "norte" },
  "17 BAHIA NORTE": { cara: [[-96.16756, 19.2265], [-96.16715, 19.2244]], agua: 79, bahia: "norte" },
  "2 ESTE": { cara: [[-96.13573, 19.20541], [-96.13536, 19.20486]], agua: 58, bahia: "sur" },
  "2 N": { cara: [[-96.13573, 19.20541], [-96.13736, 19.20443]], agua: 328, bahia: "sur" },
  "2 NR": { cara: [[-96.13654, 19.20492], [-96.13736, 19.20443]], agua: 328, bahia: "sur" },
  "2 S": { cara: [[-96.13701, 19.20391], [-96.13536, 19.20486]], agua: 148, bahia: "sur" },
  "4 E": { cara: [[-96.13553, 19.20815], [-96.13502, 19.20736]], agua: 58, bahia: "sur" },
  "4 N": { cara: [[-96.13553, 19.20815], [-96.13806, 19.20663]], agua: 328, bahia: "sur" },
  "4 NP": { cara: [[-96.13553, 19.20815], [-96.1368, 19.20739]], agua: 328, bahia: "sur" },
  "4 NR": { cara: [[-96.1368, 19.20739], [-96.13806, 19.20663]], agua: 328, bahia: "sur" },
  "4 SP": { cara: [[-96.13655, 19.20645], [-96.13502, 19.20736]], agua: 148, bahia: "sur" },
  "4 SR": { cara: [[-96.13808, 19.20553], [-96.13655, 19.20645]], agua: 148, bahia: "sur" },
  "5 N": { cara: [[-96.13676, 19.20902], [-96.13883, 19.2078]], agua: 328, bahia: "sur" },
  "5 S": { cara: [[-96.13871, 19.20761], [-96.13664, 19.20884]], agua: 148, bahia: "sur" },
  "6 N": { cara: [[-96.13759, 19.21032], [-96.13993, 19.20893]], agua: 328, bahia: "sur" },
  "6 S": { cara: [[-96.13947, 19.20876], [-96.13738, 19.21001]], agua: 148, bahia: "sur" },
  "7 E": { cara: [[-96.13837, 19.21122], [-96.13972, 19.21327]], agua: 58, bahia: "sur" },
  "7 S": { cara: [[-96.14058, 19.20991], [-96.13837, 19.21122]], agua: 148, bahia: "sur" },
  "8 ESTE": { cara: [[-96.13628, 19.21218], [-96.13659, 19.21394]], agua: 81, bahia: "sur" },
  "8 OESTE": { cara: [[-96.13679, 19.21391], [-96.13647, 19.21215]], agua: 260, bahia: "sur" },
  "9 CENTRO": { cara: [[-96.13465, 19.21264], [-96.13388, 19.21126]], agua: 242, bahia: "sur" },
  "9 NORTE": { cara: [[-96.13539, 19.21398], [-96.13462, 19.2126]], agua: 242, bahia: "sur" },
  "9 SUR": { cara: [[-96.1339, 19.2113], [-96.13314, 19.20992]], agua: 242, bahia: "sur" },
  "ALIST. OTE CENTRO": { cara: [[-96.12535, 19.20613], [-96.12527, 19.20682]], agua: 96, bahia: "sur" },
  "ALIST. OTE NORTE": { cara: [[-96.12527, 19.2068], [-96.1252, 19.20749]], agua: 96, bahia: "sur" },
  "ALIST. OTE SUR": { cara: [[-96.12542, 19.20546], [-96.12535, 19.20615]], agua: 96, bahia: "sur" },
  "ALIST. PTE CENTRO": { cara: [[-96.12698, 19.20686], [-96.12705, 19.20613]], agua: 275, bahia: "sur" },
  "ALIST. PTE NORTE": { cara: [[-96.12691, 19.20756], [-96.12698, 19.20684]], agua: 275, bahia: "sur" },
  "ALIST. PTE SUR": { cara: [[-96.12705, 19.20615], [-96.12712, 19.20543]], agua: 275, bahia: "sur" },
  "CEM": { cara: [[-96.13914, 19.21353], [-96.13679, 19.21391]], agua: 171, bahia: "sur" },
  "DIQUE N5 SUR": { cara: [[-96.12544, 19.20866], [-96.12537, 19.20753]], agua: null, bahia: "sur" },
  "DIQUE N? 2 NORTE": { cara: [[-96.12757, 19.20903], [-96.12769, 19.20838]], agua: null, bahia: "sur" },
  "DIQUE N?2 SUR": { cara: [[-96.12769, 19.20838], [-96.12781, 19.20774]], agua: null, bahia: "sur" },
  "DIQUE N?5 NORTE": { cara: [[-96.12552, 19.20978], [-96.12544, 19.20866]], agua: null, bahia: "sur" },
  "PEMEX OTE": { cara: [[-96.12357, 19.20627], [-96.12396, 19.20825]], agua: 79, bahia: "sur" },
  "PEMEX PTE": { cara: [[-96.12409, 19.20823], [-96.1237, 19.20625]], agua: 259, bahia: "sur" },
  "REP. NAV. OTE NORTE": { cara: [[-96.1248, 19.208], [-96.12425, 19.20792]], agua: 186, bahia: "sur" },
  "REP. NAV. PTE CENTRO": { cara: [[-96.12949, 19.2078], [-96.12878, 19.20774]], agua: 186, bahia: "sur" },
  "REP. NAV. PTE NORTE": { cara: [[-96.13017, 19.20787], [-96.12947, 19.2078]], agua: 186, bahia: "sur" },
  "REP. NAV. PTE SUR": { cara: [[-96.1288, 19.20774], [-96.1281, 19.20767]], agua: 186, bahia: "sur" },
  "REP. NAV. PTE. NORTE": { cara: [[-96.13017, 19.20787], [-96.12947, 19.2078]], agua: 186, bahia: "sur" },
  "TNG MARGINAL CENTRO": { cara: [[-96.12665, 19.20767], [-96.12548, 19.20752]], agua: 186, bahia: "sur" },
  "TURISTICO": { cara: [[-96.1309, 19.20078], [-96.1317, 19.20199]], agua: 58, bahia: "sur" },
};

/** Muelles cuya cara coincide con una medida oficial; los demás son estimados. */
const MEDIDOS = /^(1|2|4|5|6|7|8|9) |^(CEM|PEMEX)/;
export const ubicacionDe = (muelle: string): "por medidas oficiales" | "estimada" | null => (muelle in MUELLES ? (MEDIDOS.test(muelle) ? "por medidas oficiales" : "estimada") : null);

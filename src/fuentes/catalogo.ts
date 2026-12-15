// El catálogo de las fuentes en vivo que usan el molde. Una fuente entra aquí con su ficha y su lector, y con eso queda en
// el disparador de cada minuto, en /api/v1/fuentes y en la comprobación del pulso DPM.
import type { Fuente } from "./molde";
import { AERONAVES } from "../aeronaves/fuente";
import { FOCOS } from "../focos/fuente";
import { ECOBICI } from "../ecobici/fuente";
import { AERONAVES_DIA } from "../aeronaves/dia";
import { BARCOS_VERACRUZ } from "../barcos/fuente";
import { BARCOS_RADAR } from "../barcos/radar";
import { ASISTENTES } from "../uso/asistentes";
import { VUELOS_AICM } from "../vuelos/fuente";
import { DOF_DIARIO } from "../dof/fuente";
import { LEYES_FEDERALES } from "../leyes/fuente";
import { DOF_INDICADORES } from "../indicadores/dof";

export const FUENTES: Fuente[] = [AERONAVES, FOCOS, ECOBICI, AERONAVES_DIA, BARCOS_VERACRUZ, BARCOS_RADAR, ASISTENTES, VUELOS_AICM, DOF_DIARIO, LEYES_FEDERALES, DOF_INDICADORES];

export const fuentePorDato = (dato: string): Fuente | undefined => FUENTES.find((f) => f.ficha.dato === dato);

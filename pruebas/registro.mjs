// node --import ./pruebas/registro.mjs --test pruebas/
import { register } from "node:module";
register("./resuelve.mjs", import.meta.url);

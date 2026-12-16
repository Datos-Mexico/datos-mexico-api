// Pruebas de los avisos de reforma por correo (src/avisos/correo.ts): alta con aviso de privacidad, doble confirmación,
// el correo de cada aviso con su baja de un clic, y lo que no debe pasar (sin consentimiento, correo o ley no válidos,
// avisos anteriores a la confirmación, correos después de la baja). El envío es de mentira: nada sale a la red.
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { montar } from "./pulso.mjs";
import { correoDeAviso, correoDeConfirmacion, enviarAvisosPorCorreo, esCorreo } from "../src/avisos/correo.ts";

const API = "https://api.prueba";
const post = (mundo, ruta, cuerpo, origen = "https://datosmexico.org") => mundo.interno(`${API}${ruta}`, { method: "POST", headers: { "content-type": "application/json", origin: origen }, body: JSON.stringify(cuerpo) });

describe("los correos de los avisos de reforma", () => {
  test("qué correos se aceptan", () => {
    for (const c of ["ana@ejemplo.mx", "a.b+leyes@sub.dominio.org"]) assert.ok(esCorreo(c), c);
    for (const c of ["ana", "ana@", "@ejemplo.mx", "ana@ejemplo", "ana @ejemplo.mx", "<ana@ejemplo.mx>"]) assert.ok(!esCorreo(c), c);
  });
  test("el de confirmación y el del aviso dicen lo necesario, con su liga de baja y el aviso de privacidad", () => {
    const c = correoDeConfirmacion("Ley Federal del Trabajo", "a".repeat(48));
    assert.equal(c.asunto, "Confirma tus avisos de reforma: Ley Federal del Trabajo");
    assert.match(c.texto, /reforma a la Ley Federal del Trabajo\./);
    assert.match(c.texto, /https:\/\/datosmexico\.org\/avisos\/correo#confirmar=a{48}/);
    assert.match(c.html, /privacidad#avisos/);
    const a = correoDeAviso([{ nota: 5800001, clave: "lft", nombre: "Ley Federal del Trabajo", tipo: "reforma", fecha: "2026-12-16", titulo: "DECRETO por el que se reforman diversas disposiciones de la Ley Federal del Trabajo.", visto_en: "2026-12-16T12:00:00Z" }], "lft", "Ley Federal del Trabajo", "b".repeat(48));
    assert.equal(a.asunto, "Reforma: Ley Federal del Trabajo · DOF 16 de diciembre de 2026");
    assert.match(a.texto, /nota_detalle\.php\?codigo=5800001&fecha=16\/12\/2026/);
    assert.match(a.texto, /datosmexico\.org\/leyes\?ley=lft/);
    assert.match(a.texto, /Darte de baja: https:\/\/datosmexico\.org\/avisos\/correo#baja=b{48}/);
  });
});

describe("los avisos por correo en el observatorio", () => {
  let mundo;
  afterEach(() => mundo?.desmontar());
  test("alta, confirmación, aviso de lo nuevo (no de lo anterior), baja de un clic y nada después", async () => {
    mundo = await montar("2026-12-16T12:00:00.000Z");
    const db = mundo.env.DB_PLATAFORMA, enviados = [];
    mundo.env.CORREO = { send: async (m) => { enviados.push(m); return { messageId: "x" }; } };
    await db.prepare("INSERT INTO leyes (clave, nombre, archivo, vista_en, cambiada_en) VALUES ('lft', 'Ley Federal del Trabajo', 'LFT.pdf', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z')").run();
    const aviso = (nota, visto, clave = "lft", nombre = "Ley Federal del Trabajo") => db.prepare("INSERT INTO leyes_avisos (nota, clave, nombre, tipo, fecha, titulo, visto_en) VALUES (?, ?, ?, 'reforma', ?, ?, ?)").bind(nota, clave, nombre, visto.slice(0, 10), `DECRETO ${nota} por el que se reforma la ${nombre}.`, visto).run();
    await aviso(1, "2026-12-10T12:00:00Z");

    // Sin aceptar el aviso de privacidad, con un correo o una ley que no sirven: no.
    assert.equal((await post(mundo, "/api/v1/avisos/correo", { correo: "ana@ejemplo.mx", ley: "lft" })).status, 422);
    assert.equal((await post(mundo, "/api/v1/avisos/correo", { correo: "ana", ley: "lft", acepto: true })).status, 422);
    assert.equal((await post(mundo, "/api/v1/avisos/correo", { correo: "ana@ejemplo.mx", ley: "no_existe", acepto: true })).status, 422);
    assert.equal(enviados.length, 0);

    // El alta: el sitio puede llamar (CORS), llega el correo de confirmación y nada más.
    const r = await post(mundo, "/api/v1/avisos/correo", { correo: " Ana@Ejemplo.MX ", ley: "lft", acepto: true });
    assert.equal(r.status, 200);
    assert.ok(r.headers.get("access-control-allow-origin"));
    const pre = await mundo.interno(`${API}/api/v1/avisos/correo`, { method: "OPTIONS", headers: { origin: "https://datosmexico.org", "access-control-request-method": "POST", "access-control-request-headers": "content-type" } });
    assert.match(pre.headers.get("access-control-allow-methods") ?? "", /POST/);
    assert.equal(enviados.length, 1);
    assert.deepEqual([enviados[0].to, enviados[0].from.email, enviados[0].subject], ["ana@ejemplo.mx", "avisos@datosmexico.org", "Confirma tus avisos de reforma: Ley Federal del Trabajo"]);
    const fila = await mundo.env.DB_CORREOS.prepare("SELECT estado, consentimiento_en, token_confirmar FROM avisos_suscripciones").first();
    assert.equal(fila.estado, "pendiente");
    assert.ok(fila.consentimiento_en, "queda cuándo aceptó el aviso de privacidad");
    const tConfirmar = /#confirmar=([0-9a-f]{48})/.exec(enviados[0].text)[1];
    assert.notEqual(fila.token_confirmar, tConfirmar, "en la base solo va la huella del token");

    // Pendiente: un aviso nuevo no se manda.
    await aviso(2, "2026-12-11T12:00:00Z");
    assert.equal(await enviarAvisosPorCorreo(mundo.env, new Date(mundo.ahora())), "nada");

    // Confirmar: la liga sirve una vez; desde ahora se avisa lo nuevo (no los avisos 1 y 2).
    const c1 = await (await post(mundo, "/api/v1/avisos/correo/confirmar", { token: tConfirmar })).json();
    assert.deepEqual([c1.ok, c1.ley, c1.nombre], [true, "lft", "Ley Federal del Trabajo"]);
    assert.equal((await (await post(mundo, "/api/v1/avisos/correo/confirmar", { token: tConfirmar })).json()).ok, false);
    assert.equal(await enviarAvisosPorCorreo(mundo.env, new Date(mundo.ahora())), "nada");
    // Pedirlo otra vez ya confirmado: la misma respuesta, sin otro correo.
    assert.equal((await post(mundo, "/api/v1/avisos/correo", { correo: "ana@ejemplo.mx", ley: "lft", acepto: true })).status, 200);
    assert.equal(enviados.length, 1);

    // Llegan dos reformas de la LFT y una de otra ley: un solo correo con las dos.
    await aviso(3, "2026-12-16T12:00:01Z");
    await aviso(4, "2026-12-16T12:00:02Z");
    await aviso(5, "2026-12-16T12:00:03Z", "cff", "Código Fiscal de la Federación");
    assert.match(await enviarAvisosPorCorreo(mundo.env, new Date(mundo.ahora())), /: 2 avisos$/);
    assert.equal(enviados.length, 2);
    const m = enviados[1];
    assert.equal(m.subject, "2 avisos de reforma · DOF 16 de diciembre de 2026");
    assert.match(m.text, /DECRETO 3 por el que se reforma/);
    assert.doesNotMatch(m.text, /DECRETO 5/);
    assert.match(m.headers["List-Unsubscribe"], /^<https:\/\/api\.datosmexico\.org\/api\/v1\/avisos\/correo\/baja\?t=[0-9a-f]{48}>$/);
    assert.equal(m.headers["List-Unsubscribe-Post"], "List-Unsubscribe=One-Click");
    assert.equal(await enviarAvisosPorCorreo(mundo.env, new Date(mundo.ahora())), "nada", "no se repite");

    // La baja de un clic (como la hace el programa de correo) y nada después.
    const tBaja = /baja\?t=([0-9a-f]{48})/.exec(m.headers["List-Unsubscribe"])[1];
    const b = await mundo.interno(`${API}/api/v1/avisos/correo/baja?t=${tBaja}`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "List-Unsubscribe=One-Click" });
    assert.equal((await b.json()).ok, true);
    await aviso(6, "2026-12-16T12:00:04Z");
    assert.equal(await enviarAvisosPorCorreo(mundo.env, new Date(mundo.ahora())), "nada");
    assert.equal((await mundo.env.DB_CORREOS.prepare("SELECT estado FROM avisos_suscripciones").first()).estado, "baja");
  });

  test("a lo más tres correos de confirmación al día para el mismo correo y ley", async () => {
    mundo = await montar("2026-12-16T12:00:00.000Z");
    const enviados = [];
    mundo.env.CORREO = { send: async (m) => { enviados.push(m); } };
    await mundo.env.DB_PLATAFORMA.prepare("INSERT INTO leyes (clave, nombre, archivo, vista_en, cambiada_en) VALUES ('lft', 'Ley Federal del Trabajo', 'LFT.pdf', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z')").run();
    for (let k = 0; k < 5; k++) assert.equal((await post(mundo, "/api/v1/avisos/correo", { correo: "ana@ejemplo.mx", ley: "lft", acepto: true })).status, 200);
    assert.equal(enviados.length, 3);
  });
});

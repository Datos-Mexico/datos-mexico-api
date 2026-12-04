# Fuentes en vivo: el molde

Una fuente en vivo es un dato que el observatorio va a buscar a quien lo produce, guarda en custodia y reporta al pulso
del [Protocolo DPM](https://github.com/Datos-Mexico/datos-mexico-dpm) como cualquier otro sistema: con llave y por HTTP.
El molde (`src/fuentes/molde.ts`) reúne lo que toda fuente necesita, para que una fuente nueva aporte solo lo suyo.

Clima y sismos son anteriores al molde y no lo usan. Siguen como están.

## La jerarquía de fuentes

Siempre se busca la mejor fuente alcanzable, y se dice en cuál escalón cae.

| Escalón | Qué es |
|---|---|
| 1 | Primera mano: el observatorio lo mide o lo deriva por su cuenta. |
| 2 | Publicación oficial: lo publica la autoridad que lo produce. |
| 3 | Tercero: lo publica alguien distinto de quien lo produce. |

Cada ficha lleva su escalón y el motivo: por qué ese y por qué no uno más alto. Se publica en `/api/v1/fuentes`.

## Qué pone una fuente y qué pone el molde

Una fuente pone dos cosas:

- **La ficha.** Quién produce el dato, el escalón, las condiciones de uso con su dirección, el crédito que hay que dar,
  los tres relojes (`PROTOCOLO.md` §3) y el cupo diario que la fuente concede.
- **El lector.** Una función que va por el dato, guarda lo que no tenía y dice cuántos elementos traía la respuesta y
  cuántos eran nuevos. Si no lo consigue, lanza.

El molde pone lo demás:

| Pieza | Qué hace |
|---|---|
| Cadencia | Refresca en los múltiplos de la cadencia contados desde la época Unix. Con 20 s son tres refrescos por minuto, dentro del mismo disparo; con 90 s, dos de cada tres minutos. |
| Registro | Una fila por intento en `fuentes_lecturas`, haya salido bien o mal. |
| Reporte | El resumen por minuto que pide el pulso (`PROTOCOLO.md` §4). Si el pulso no conoce el dato, lo declara y reintenta. Una vez por hora lo redeclara con su última verificación. |
| Cara pública | `/api/v1/fuentes/{dato}/comprobacion`: lo que el pulso consulta cada diez minutos para cotejar lo reportado. |
| Catálogo | `/api/v1/fuentes`: todas las fuentes con su escalón, sus condiciones y sus relojes. |

## Las reglas que el molde hace cumplir

1. **Solo se reporta lo que ocurrió.** Un intento fallido queda en el registro y no cuenta como refresco, ni en el
   reporte ni en la cara pública.
2. **Un refresco pertenece al minuto en que terminó.** Una lectura que no termina dentro de su minuto no se reporta.
3. **La cadencia cabe en el cupo de la fuente.** Las pruebas lo exigen a toda ficha del catálogo.
4. **Una fuente caída no detiene a las demás.** El ciclo de cada fuente corre aparte y nunca lanza.
5. **La clase no la dice la fuente.** La fija el pulso, por reloj. Una fuente que refresca una vez por minuto no sostiene
   DPM: basta que una lectura tarde medio segundo más que la anterior para que el peor intervalo pase de 60 segundos
   (hay una prueba que lo muestra). Para aspirar a DPM hacen falta al menos dos refrescos por minuto.

## Cómo se suma una fuente

1. Averiguar el escalón más alto alcanzable y leer las condiciones de uso en la página de quien produce el dato.
2. Medir la fuente antes de declarar nada: cada cuánto publica y con qué retraso llega.
3. Escribir `src/<fuente>/fuente.ts` (ficha y lector), su `schema.sql` y sus rutas.
4. Agregarla a `src/fuentes/catalogo.ts`. Con eso entra al disparador de cada minuto, al catálogo y a la comprobación.
5. Escribir sus pruebas en `pruebas/`, con la fuente de mentira y el pulso de verdad.

## Las pruebas

```
npm test
```

Corren con Node 24 o posterior, sin dependencias nuevas, y no salen a la red. `pruebas/pulso.mjs` carga el Worker completo
con bases SQLite en memoria que llevan el esquema del repositorio, y el reloj es el de la prueba. Las fuentes reportan al
pulso de producción, no a una imitación: una hora del protocolo pasa en milisegundos sin acortar ningún plazo de la regla.

`pruebas/en-vivo-aeronaves.mjs` hace una lectura de verdad de adsb.lol (un pedido). No forma parte de `npm test`.

## La primera fuente: aeronaves

`src/aeronaves/`. Aeronaves en vuelo a 250 millas náuticas (unos 463 km) del Zócalo de la Ciudad de México, de
[adsb.lol](https://www.adsb.lol/), una red de receptores ADS-B de voluntarios.

| | |
|---|---|
| Escalón | 3. No se encontró una publicación oficial mexicana de estas posiciones en tiempo real: en datos.gob.mx y en los sitios de SENEAM y AFAC lo que hay es estadística mensual (consultados el 3 y 4 de diciembre de 2026). El escalón 1 pide una antena del observatorio, que todavía no existe. |
| Condiciones | ODbL 1.0: obliga a dar crédito y a compartir bajo la misma licencia lo que se derive de la base. Lo que la API sirve de esta fuente va con ese crédito. |
| Reloj de la fuente | 1 segundo. La fuente arma la respuesta al momento; medido el 4 de diciembre de 2026 (UTC), seis lecturas: llegó con 328 a 688 ms de antigüedad. |
| Reloj del refresco | 90 segundos: 960 pedidos al día, dentro de los 1,000 de la llave gratuita. Con esa cadencia el dato queda fuera de clase. |
| Lo que no es | No es el tráfico completo: solo aparece lo que algún receptor de la red alcanzó a oír. Cada posición trae su propio instante y puede tener hasta 60 segundos. |
| Lo que no se guarda | La matrícula, y las aeronaves que la fuente marca como militares o con petición de privacidad (PIA, LADD). Se cuentan y se dice cuántas fueron. La dirección ICAO se guarda para seguir a la misma aeronave entre lecturas y no se publica. |
| Custodia | Las posiciones, 48 horas. El resumen de cada lectura (cuántas aeronaves había), siempre. |

Sin la llave (`ADSB_LOL_LLAVE`) la fuente no se consulta: sin llave adsb.lol cuenta los pedidos por dirección IP, y las de
salida de Cloudflare son compartidas.

## Para ponerla en producción

Nada de esto se ha hecho. Cada paso pide autorización.

1. Aplicar `src/fuentes/schema.sql` y `src/aeronaves/schema.sql` a la base `datosmexico-api-plataforma`.
2. Pedir la llave gratuita en <https://www.adsb.lol/mmb> y guardarla con `wrangler secret put ADSB_LOL_LLAVE`.
3. Desplegar.

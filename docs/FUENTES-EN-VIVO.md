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
| Cadencia | Refresca en los múltiplos de la cadencia contados desde la época Unix. Con 20 s son tres refrescos por minuto, dentro del mismo disparo; con 90 s, dos de cada tres minutos; con 5 min, uno cada cinco minutos. Cuando la cadencia cabe un número entero de veces en el minuto, esas lecturas se reparten desde que llega el disparador (`instantesDelCiclo`): el de producción llega unos 16 segundos tarde, y con los múltiplos fijos una fuente de 20 s leía en los segundos 16, 20 y 40. Repartidas quedan en 16, 35 y 54, y la última empieza siempre al menos seis segundos antes del fin del minuto. |
| Plazo | Una lectura que tarda más de 10 segundos se da por fallida. La fuente que tarda más de eso por sí sola (un reporte grande, un servidor lento) pide su plazo en la ficha (`plazo_ms`); el molde lo respeta sin dejar que la lectura salga de su minuto. |
| Registro | Una fila por intento en `fuentes_lecturas`, haya salido bien o mal. |
| Reporte | El resumen por minuto que pide el pulso (`PROTOCOLO.md` §4). Si el pulso no conoce el dato, lo declara y reintenta. Una vez por hora lo redeclara con su última verificación. En una fuente por evento, el resumen lleva cuántos eventos llegaron y la peor latencia entre el evento y su llegada. |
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
6. Hacer una lectura de verdad dentro de workerd (`wrangler dev --local --test-scheduled`, con sus tablas en la base local)
   antes de darla por probada: dos errores de las primeras fuentes solo se vieron ahí o ya en producción.

## Las pruebas

```
npm test
```

Corren con Node 24 o posterior, sin dependencias nuevas, y no salen a la red. `pruebas/pulso.mjs` carga el Worker completo
con bases SQLite en memoria que llevan el esquema del repositorio, y el reloj es el de la prueba. Las fuentes reportan al
pulso de producción, no a una imitación: una hora del protocolo pasa en milisegundos sin acortar ningún plazo de la regla.

`pruebas/en-vivo-aeronaves.mjs` hace una lectura de verdad de adsb.lol (un pedido); `pruebas/en-vivo-focos.mjs`, una de
NASA FIRMS (los tres archivos, unos 300 KB); `pruebas/en-vivo-ecobici.mjs`, tres de ECOBICI separadas 20 segundos; y
`pruebas/en-vivo-barcos.mjs`, una del puerto de Veracruz (sus tres reportes, 2.7 MB); y `pruebas/en-vivo-vuelos.mjs`, una del
tablero del AICM (sus páginas de salidas y llegadas; con `--dos`, otra a los cinco minutos). No forman parte de `npm test`. El día de aeronaves se procesa de verdad con `scripts/aeronaves_dia.mjs AAAA-MM-DD` (baja unos
3 GB) y `pruebas/r2.mjs` es el almacén de archivos de mentira que usan sus pruebas.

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

## La segunda fuente: focos de calor

`src/focos/`. Las anomalías térmicas que detectan sobre México los instrumentos VIIRS (en los satélites NOAA-20 y NOAA-21)
y MODIS (en Aqua), de [NASA FIRMS](https://firms.modaps.eosdis.nasa.gov/active_fire/). Es la primera fuente por evento del
molde y no pide llave.

| | |
|---|---|
| Escalón | 2. La NASA procesa las observaciones de los instrumentos y publica las detecciones: es quien produce el dato. El escalón 1 sería recibir la señal de los satélites con una antena del observatorio, que todavía no existe. La CONABIO tiene un sistema de alerta de incendios; se evaluó el 6 de diciembre de 2026 y ese día no servía como fuente (ver abajo). |
| Condiciones | La NASA promueve el intercambio pleno y abierto de sus datos y pide citarlos como «NASA FIRMS». Se entregan «tal cual»: quien los usa asume la responsabilidad (FAQ de FIRMS y aviso de LANCE, leídos el 6 de diciembre de 2026). |
| Qué es un foco | Un píxel en el que el satélite midió una temperatura anómala al pasar: un incendio, una quema agrícola, un quemador industrial o un volcán. No todo foco es un incendio. La posición es el centro del píxel (375 m en VIIRS, 1 km en MODIS), no el lugar exacto del fuego. |
| Reloj de la fuente | Por evento. La fuente declara que los satélites pasan en general dos veces al día, que las detecciones quedan disponibles a más tardar 3 horas después del paso «en la medida de lo posible» y que estos archivos se actualizan cada 60 minutos. Se declaran 4 horas. El observatorio mide la latencia de cada foco que ve llegar (paso del satélite → lectura en que apareció) y la reporta; si la realidad supera lo declarado, el pulso lo corrige al alza. |
| Reloj del refresco | 5 minutos. Se pregunta por la versión de los tres archivos (cabeceras) y solo se baja el que cambió: el servidor no atiende pedidos condicionales. Preguntar es un refresco (`PROTOCOLO.md` §2). |
| Clase | Fuera de clase, por su fuente (`PROTOCOLO.md` §4, cota de la fuente). Ninguna cadencia de refresco vuelve por minuto un dato que nace dos veces al día. |
| Territorio | Cada foco se asigna a su entidad y a su municipio con los contornos del Marco Geoestadístico 2025 del INEGI, simplificados a 100 m (`scripts/focos_territorio.py`). El municipio se busca solo entre los de su entidad. A más de 200 m de todo borde, entidad y municipio son los mismos que con los contornos íntegros: las pruebas lo comprueban con 7,000 puntos de control. Lo asignado por cercanía a un borde va marcado. Los contornos municipales (1.3 MB) viajan en el Worker, un archivo por entidad, y se cargan solo cuando cae un foco en ella. |
| Lo que no se guarda | Los focos fuera de las 32 entidades: otros países y el mar. Se cuentan. Eso deja fuera los quemadores de las plataformas marinas. |
| Lo que no se lee | El archivo de Suomi NPP: está vacío desde el 12 de noviembre de 2026 y la página de descargas ya no lo lista. Tampoco los datos en tiempo real (RT y URT): no vienen en estos archivos, FIRMS los da por servicios que piden llave y dice que el URT cubre gran parte de Estados Unidos y Canadá. Falta medir si alcanzan a México. |
| Custodia | Los focos no se borran: son la serie del observatorio. |

Se evaluó y se descartó EONET, el catálogo de eventos naturales de la NASA: el 6 de diciembre de 2026 su consulta para la
caja de México devolvió 474 eventos abiertos, 471 de ellos incendios (459 de IRWIN, el sistema de Estados Unidos) y 3
volcanes; el más reciente tenía cuatro días.

### La CONABIO, evaluada el 6 de diciembre de 2026

El Sistema de Alerta Temprana de Incendios Forestales de la CONABIO (<https://incendios.conabio.gob.mx/>) sería una fuente
oficial y mexicana del mismo fenómeno. Lo que dice su propia página y lo que se midió:

- **Qué publica.** Puntos de calor de AVHRR, MODIS y VIIRS que recibe con su propio sistema de recepción de imágenes, y
  puntos de calor de GOES-ABI de la última hora, estos del Laboratorio de Observación de la Tierra del Instituto de
  Geografía de la UNAM. Cada punto va con municipio, tipo de vegetación, área natural protegida y pendiente.
- **Condiciones.** Creative Commons Reconocimiento – No comercial 2.5, con una forma de citar para cada producto.
- **Cómo se obtiene.** La consulta por fechas pasa por un captcha. Hay además un archivo público con las últimas 24 horas
  (`http://terra2.conabio.gob.mx/prueba_dom1/conabio_puntos_calor.zip`, solo por http), que se regenera cada hora.
- **Lo medido.** A las 20:28 UTC ese archivo tenía la fecha de las 20:02 y **cero puntos** en sus 24 horas; FIRMS tenía 910
  sobre las 32 entidades. Es una sola medición: no dice por qué estaba vacío ni si es lo habitual.

Con eso, ese día no era alcanzable como fuente. Queda por volver a medir, y por decidir si el observatorio sirve datos con
licencia no comercial. Lo que sí deja es el modelo: municipio, vegetación y área natural protegida son los cruces que
vuelven útil un foco.

## La tercera fuente: ECOBICI

`src/ecobici/`. Cuántas bicicletas y cuántos anclajes libres hay en cada cicloestación de ECOBICI, el sistema de bicicletas
públicas de la Ciudad de México, de la [fuente en tiempo real](https://ecobici.cdmx.gob.mx/datos-abiertos/) que el propio
sistema publica con el estándar GBFS. Es la primera fuente del molde que entra en clase.

| | |
|---|---|
| Escalón | 2. Lo publica el propio sistema, que es quien cuenta sus bicicletas. El archivo sale de los servidores de su operador (`gbfs.mex.lyftbikes.com`; el archivo declara «BKT» como operador). El escalón 1 sería contar las bicicletas de cada estación por cuenta propia. |
| Condiciones | La página de datos abiertos de ECOBICI ofrece la fuente sin declarar una licencia: el campo `license_url` del archivo viene vacío y los términos del sitio tratan del servicio de renta, no de la reutilización de los datos (leídos el 7 de diciembre de 2026, UTC). Se usa con crédito a la fuente, y la ficha lo dice así. |
| Qué es el dato | Por cada estación: bicicletas disponibles, bicicletas ancladas que la fuente no ofrece (`no_disponibles`), anclajes libres y anclajes fuera de servicio, y si la estación renta y recibe. Son los números que reporta la fuente, no un conteo propio. |
| Cuando el sistema cierra | Las cicloestaciones prestan bicicletas de 05:00 a 00:30 ([horario oficial](https://ecobici.cdmx.gob.mx/horario-y-ubicaciones/)). Al cerrar, la fuente marca casi todas las estaciones sin renta, pone en cero las bicicletas disponibles y pasa todas las ancladas a no disponibles; siguen recibiendo devoluciones. La primera noche en producción cerró a las 00:30:15 y abrió a las 05:00:15: de 6,271 bicicletas disponibles pasó a 112, y de madrugada marcaba 10 disponibles y 7,510 no disponibles. Por eso ese número no son «bicicletas descompuestas», y por eso cada respuesta trae `servicio.abierto`: abierto si renta al menos la mitad de las estaciones. Lo decide lo que reporta la fuente, no el reloj. El observatorio sigue leyendo toda la noche: la clase es del reloj del refresco, no del servicio de bicicletas. |
| Reloj de la fuente | La fuente lo publica: cada respuesta dice cuándo se actualizó (`last_updated`) y cada cuánto vuelve a publicarse (`ttl`, 10 segundos). Medido el 7 de diciembre de 2026 (UTC), siete lecturas: se republicó cada 11 segundos, con un hueco de 22. Se declaran 30 segundos. Y se hace cumplir: una respuesta cuya actualización tiene más de 60 segundos no cuenta como refresco. |
| Reloj del refresco | 20 segundos: tres lecturas por minuto, sin cupo declarado por la fuente. El molde las reparte desde que llega el disparador: con el de producción quedan a 19, 19 y 22 segundos. Si una de las tres falla, entre refrescos quedan a lo más 41 segundos y el dato sigue dentro del minuto. |
| Clase | DPM, mientras la fuente y la lectura cumplan. La decide el pulso con su reloj (`PROTOCOLO.md` §4): un minuto entero sin leer saca al dato de la clase, y las pruebas lo comprueban. |
| Lo que se guarda | Solo lo que cambia. El estado vigente de cada estación (una fila por estación), una fila por cada cambio de estado con el instante en que el observatorio lo vio y el último reporte de la estación según la fuente, y el resumen de cada lectura con los totales del sistema. |
| Alcaldía | Cada estación se asigna a su alcaldía con los contornos del Marco Geoestadístico 2025 del INEGI, los mismos de los focos de calor (`src/focos/territorio.ts`). El 7 de diciembre de 2026 las 677 estaciones cayeron en seis alcaldías, ninguna por cercanía a un borde. |
| Lo que no es | No es un conteo de viajes ni de usuarios. Una bicicleta «disponible» puede no estar en condiciones de uso aunque la fuente no la marque. La fuente no da historia: la serie existe desde que el observatorio la guarda. |
| Guardas | Una respuesta con menos de la mitad de las estaciones conocidas es una falla de la fuente, no la baja de las demás. Una estación que deja de venir queda anotada como ausente y conserva sus últimos números. La ficha de las estaciones (nombre, posición, capacidad) se lee una vez al día y cuando aparece una estación nueva; si esa lectura falla, no tumba la del estado. |
| Custodia | Nada se borra. Medido en tres lecturas reales: de 9 a 15 estaciones cambian cada 20 segundos un domingo a las 22:27. Falta medir cuánto crece la tabla de cambios en un día completo antes de decidir si hace falta un resumen por hora. |

## La cuarta fuente: aeronaves, día por día

`src/aeronaves/dia.ts` y `scripts/aeronaves_dia.mjs`. El cielo de cada día sobre México, a partir del
[archivo diario](https://www.adsb.lol/docs/open-data/historical/) de adsb.lol: todo lo que su red de receptores oyó en el
mundo, publicado sin llave un día después. Es la primera fuente del molde cuyo dato no cabe en un Worker.

| | |
|---|---|
| Escalón | 3. Una red de receptores de voluntarios, no quien produce el dato. La señal la emite cada aeronave: la NOM-91/2-SCT3-2022 (DOF, 1 de marzo de 2024) obliga a llevar ADS-B OUT en el espacio aéreo controlado de la FIR México y la FIR Mazatlán Oceánica. La oye quien tenga un receptor cerca, y el observatorio todavía no tiene uno. |
| Condiciones | ODbL 1.0: crédito y compartir igual. |
| Cómo llega | El archivo de un día pesa unos 3 GB (una traza por aeronave, 56,928 el 5 de diciembre de 2026). Lo procesa `scripts/aeronaves_dia.mjs` cada madrugada en las máquinas de GitHub (`.github/workflows/aeronaves-dia.yml`, sin llaves ni secretos propios) y deja tres archivos en el «release» del mes de este repositorio. La fuente pregunta cada 10 minutos por el día de ayer y, cuando aparece, lo guarda: la imagen y el instante en el almacén de archivos, el resumen en la base. |
| Qué es el dato | Por día: aeronaves distintas sobre las 32 entidades, cuántas había a la vez en cada uno de los 1,440 minutos, aeronaves y minutos por entidad, y las entidades donde no se oyó ninguna. Una imagen con los recorridos de todo el día (cada línea suma luz; el color va de dorado, a menos de 10,000 pies, a azul, a 30,000 o más). Y las aeronaves del minuto con más tráfico, con su rumbo y su estela. |
| Reloj de la fuente | Por evento: el evento es «se publicó un día». El día cierra a las 24:00 UTC; adsb.lol lo publica hacia las 03:30 (el del 5 de diciembre salió a las 03:26), el guion corre a las 04:40 y la fuente pregunta cada 10 minutos. Se declaran 8 horas; se mide desde el fin del día hasta la lectura en que entró. |
| Clase | Fuera de clase, por su fuente: es un dato diario. |
| Qué no sale | Matrículas ni direcciones ICAO. El indicativo de llamada solo si es de aerolínea (tres letras y número): el 5 de diciembre de 2026, 236 de las 1,404 aeronaves sobre México usaban su matrícula como indicativo. Las que la fuente marca como militares o con petición de privacidad (PIA, LADD) no entran en nada, ni en las cuentas ni en el dibujo; ese día fueron 771 en la caja que se procesa. |
| Qué se cuenta y qué se dibuja | Se cuenta lo que pasó sobre las 32 entidades, con los contornos del Marco Geoestadístico 2025 del INEGI. Se dibuja eso y el mar que rodea al país; al norte el dibujo se corta en una frontera aproximada, que solo decide qué se pinta. |
| Lo que no es | No es el tráfico completo: donde no hay receptores no hay aeronaves. El 5 de diciembre no se oyó ninguna sobre Sinaloa y casi ninguna sobre Michoacán, Colima, Baja California Sur, Yucatán, Guerrero, Campeche y Chiapas. El día es el día UTC: de las 18:00 del día anterior a las 18:00, hora del centro. |
| Lo que todavía no trae | Llegadas y salidas por aeropuerto. Se midieron con una regla propia (398 llegadas y 360 salidas en el AICM ese día; el AIFA y Toluca no se oyen cerca de la pista), pero faltan las coordenadas y elevaciones oficiales de los aeropuertos y la comparación con las cifras de la AFAC. |
| Custodia | Los días no se borran. Cada día son unos 0.9 MB de imagen, 50 KB de instante y 10 KB de resumen. |

Por qué el archivo y no solo la lectura en vivo: con el día del 5 de diciembre se simuló qué vería una lectura cada tantos
segundos. En el AICM, una lectura cada 20 segundos detecta el 97% de las llegadas y salidas que se ven con el detalle
completo; cada 90 segundos (lo que permite la llave gratuita), el 68%.

## La quinta fuente: barcos en el puerto de Veracruz

`src/barcos/`. Qué buques están atracados en el puerto de Veracruz, en qué muelle, y las horas de cada escala: llegada,
espera fondeado, atraque, salida. Es la primera fuente del molde que se lee de una página y no de un archivo de datos, y la
primera cuyo retraso no declara nadie: lo mide el observatorio.

| | |
|---|---|
| Escalón | 2. Lo publica la administración del puerto (ASIPONA Veracruz), que programa cada atraque y registra cada movimiento. El escalón 1 sería ver los barcos: recibir su señal de radio desde la costa, o contarlos en las imágenes de radar de un satélite (Sentinel-1 pasa sobre Veracruz cada 3 días y sus imágenes se leen sin cuenta: pendiente). |
| Por qué no posiciones | No hay posiciones en vivo, gratis y sin llave, para México (revisado el 7 de diciembre de 2026): aisstream.io ya no entrega llaves; lo demás cobra o pide una antena propia en la costa. Y de los puertos grandes, solo Veracruz publica su sistema en tablas: Manzanillo tiene el sitio congelado desde 2021; Altamira, Progreso y Lázaro Cárdenas publican PDF; Ensenada no actualiza desde 2025. |
| Condiciones | Ni el sitio de la ASIPONA ni sus reportes declaran condiciones de reutilización; `robots.txt` no existe. Es información pública de una entidad paraestatal federal. Se usa con crédito a la fuente. |
| Cómo llega | Tres reportes del sistema MEDI-PORT, sin llave: **buques atracados** (25 KB; se genera en cada consulta y trae su hora), **histórico** (2.4 MB: cada escala de doce meses con sus horas al minuto) y **programados** (300 KB: los que vienen, con sus medidas). La lista se lee cada 5 minutos. El histórico, en la primera lectura de cada hora y en cuanto la lista cambia; los programados, una vez por hora. Unas 290 lecturas de 25 KB y 40 de 2.7 MB al día. |
| Plazo | El puerto tarda unos 8 segundos en entregar el histórico: la ficha pide un plazo de 40 segundos (`plazo_ms`), que el molde respeta sin dejar que la lectura salga de su minuto. |
| Qué es el dato | La lista de atracados tal como viene; cada escala con sus horas; cada movimiento (llegada, inicio y fin de fondeo, atraque, desatraque, cruce de la escollera) con la hora en que el observatorio lo vio; los programados; y las medidas de cada buque. |
| Reloj de la fuente | Por evento, **sin latencia declarada**: el puerto no dice en cuánto tiempo captura cada movimiento. El observatorio mide, para cada movimiento que ve aparecer, la diferencia entre su hora y la lectura, y la reporta al pulso. Es una cota por arriba: incluye hasta 5 minutos de espera si el movimiento cambia la lista, y hasta una hora si no. |
| Clase | Fuera de clase: sin latencia declarada no hay clase. No es un dato por minuto y no se presume. |
| Lo que se sabe de la lista | No siempre va al día. El 7 de diciembre de 2026 el TORRENS salió de la lista a las 18:30 UTC; el histórico dice que había desatracado el 4 de diciembre a las 16:07 UTC. Por eso `/ahora` da, para cada buque de la lista, la salida que el histórico ya le anota (`salida_registrada`), y no lo cuenta como atracado. |
| Las horas | El puerto publica en hora del centro (UTC−6 todo el año desde octubre de 2022; comprobado contra la hora del reporte). Todo se guarda en UTC. |
| Los muelles | El puerto no publica sus coordenadas. `src/barcos/muelles.ts` da la cara de atraque de 51 muelles. En la bahía vieja se identificaron comparando la costa de OpenStreetMap con el largo y el ancho oficiales de cada muelle (el Muelle 4 mide 315 y 380 m por banda; la tabla oficial dice 315.15 y 381.30). En la bahía nueva y en el astillero son estimados. **Falta confirmarlo con un plano oficial que traiga los números de muelle**; cada respuesta dice cuál es cuál. |
| La carga | El puerto la describe con sus palabras y a veces la deja vacía. `categoria` la agrupa en siete: es una clasificación del observatorio, por la descripción y, si falta, por quién opera y en qué muelle. |
| Probarla en local | El workerd local no puede conectarse al servidor del puerto: este solo acepta TLS 1.2 con cifrados antiguos, y corta la conexión («Network connection lost»). Desde la red de Cloudflare sí conecta (probado con una sonda en vista previa). Para correr la lectura completa en local se le da una copia de las páginas: `wrangler dev --local --test-scheduled --var BARCOS_URL:http://127.0.0.1:PUERTO/`, con un servidor que mantenga la conexión abierta. |
| Reintento | Un corte pasajero con el servidor del puerto se reintenta una vez en la misma lectura: cuando la red de Cloudflare responde con un código del 520 al 527 (no logró hablar con el servidor) o el pedido se cae sin respuesta. Cualquier otro error no se reintenta. El detalle de la lectura dice cuándo hizo falta. |
| Custodia | Nada se borra salvo los programados, que se reemplazan en cada lectura. La primera lectura guarda unas 2,100 escalas y 8,700 movimientos, todos como iniciales: de lo que ya estaba no se sabe cuánto tardó en aparecer. |

Lo que ya dice el histórico (leído el 7 de diciembre de 2026): 2,109 escalas en doce meses; una mediana de 6 atraques por
día; 22% de las escalas esperó fondeada antes de atracar, con una mediana de 43 horas y una de cada diez por encima de 153;
la estancia mediana en muelle fue de 37 horas.

## La sexta fuente: barcos en el mar, vistos por radar

`src/barcos/radar.ts`, `scripts/barcos_radar.mjs` y `.github/workflows/barcos-radar.yml`. El puerto dice qué buques tiene
atracados, pero no dónde están los que esperan mar adentro. El radar del satélite Sentinel-1 (Copernicus) sí los ve: un barco
devuelve mucha más señal que el mar que lo rodea, de día o de noche y con nubes. Es la primera fuente de escalón 1: la medición
es del satélite; decidir qué es un barco es trabajo del observatorio.

| | |
|---|---|
| De dónde sale | Las imágenes de radar de Sentinel-1 (producto GRD, banda VH), que sirve sin llave el Planetary Computer de Microsoft con un permiso de lectura anónimo. El satélite pasa sobre Veracruz cada tres días, alternando dos órbitas (12:17 y 00:31 UTC); cada órbita repite cada seis días. |
| Quién la procesa | Una imagen completa pesa 415 MB y no cabe en un Worker. La procesa el guion en una máquina Mac de GitHub, cada seis horas (en las Linux el servicio de imágenes no entrega el permiso de lectura): si hay una pasada nueva, deja su resumen y su imagen en el «release» de su mes (`barcos-radar-AAAA-MM`) y actualiza el índice (`barcos-radar/indice.json`). No lee la imagen entera: usa el tamaño de 80 m por pixel (5.6 MB) de las tres últimas pasadas de la misma órbita, y de la más reciente solo los mosaicos completos donde hay barcos (unos 12 MB). No instala nada: trae su propio lector de GeoTIFF en la nube. |
| Qué es un barco | 1) El mar: lo oscuro unido al mar abierto, apartado 1.3 km de la costa. 2) Un punto más de seis desviaciones por encima del mar que lo rodea (ventana de 3.3 km) y al menos cuatro veces más brillante: lo que sobresale menos suele ser un arrecife donde rompe la ola. 3) Que no esté a menos de 250 m en las tres pasadas: un barco se mueve; un islote o una plataforma, no. |
| Qué mide de cada barco | Dónde está, a cuántos km de la boca del puerto y cuánto mide. El largo sale de cómo se reparte el brillo a lo largo del barco en la imagen de 10 m, descontando los 20 m que el radar no separa. Es una estimación: puede fallar por decenas de metros y todavía no hay con qué compararla. |
| Qué no dice | Qué barco es ni qué lleva. Un barco de menos de unos 50 m puede no verse. Puede haber ecos falsos. No se publica hacia dónde apunta cada barco: la orientación de la mancha coincide con la dirección de vuelo del satélite y no se puede separar del efecto del propio radar. |
| La fuente en la API | Consulta el índice cada 30 minutos y recoge la pasada más antigua que le falte entre las ocho más recientes, una por lectura. Antes de guardarla comprueba que el resumen es el de esa pasada, que sus barcos caen en el mar de Veracruz y que la imagen es la que el resumen describe (bytes y huella). Fuente por evento; no declara latencia (el dato queda fuera de clase) y mide la de cada pasada. |
| Rutas | `/api/v1/barcos/veracruz/radar` (las pasadas), `/radar/:pasada` (o `ultima`: los barcos, los puntos fijos descartados, las pasadas comparadas y la huella) y `/radar/:pasada/imagen` (WebP en proyección de Mercator; la dirección lleva la huella de la imagen). |
| Custodia | Una fila por pasada en `barcos_radar_pasadas` (con el resumen tal como lo dejó el guion) y la imagen en el almacén, en `barcos/radar/<pasada>/radar.webp`. |
| Crédito | «Contiene datos modificados de Copernicus Sentinel (año)», como pide el aviso legal de los datos Sentinel. |
| Probarla | `pruebas/barcos-radar.test.mjs`: un mar de mentira con barcos, un islote, un arrecife, una laguna y una esquina sin dato, guardado como un GeoTIFF en mosaicos igual a los reales; la pasada que la fuente recoge la produce el mismo guion. De verdad: `node scripts/barcos_radar.mjs --salida /tmp/radar` (un minuto; hace falta `cwebp` o `ffmpeg` para la imagen). Si la red no tiene IPv4, el almacén de imágenes no resuelve: `ALMACEN_IP` acepta su dirección. |

Con la misma rama entraron dos cosas de la quinta fuente que el sitio necesita: `/api/v1/barcos/veracruz/programados` (los
buques que el puerto espera en las próximas horas, en el orden en que llegan) y, en `/ahora`, el origen y las toneladas que
baja y sube cada atracado (del histórico).

## La séptima fuente: quién usa el observatorio

`src/uso/`. No va a buscar nada afuera: cuenta en la puerta del propio observatorio. Son dos cuentas distintas, que nunca
se suman, y ninguna identifica a nadie. (Hay una tercera, que tampoco se suma y no es una fuente del pulso: las llamadas al
conector para asistentes, en `/api/v1/uso/conector`. Está en [`CONECTOR.md`](CONECTOR.md).)

**Lecturas de asistentes** (`asistentes-lecturas`). Cuando alguien le pregunta algo a ChatGPT, a Claude o a Perplexity, el
asistente puede venir a leer una página o una ruta del observatorio para contestar. Esa visita la originó una persona: cada
operador lo documenta y le pone nombre propio a ese agente (`ChatGPT-User`, `Claude-User`, `Perplexity-User`).

| | |
|---|---|
| Qué cuenta | Cada lectura de un asistente que obtuvo respuesta (200). La unidad es la lectura: no es un número de personas ni de preguntas, porque una pregunta puede traer varias lecturas y el observatorio no ve a quien pregunta. |
| Quién dice que es un asistente | No la visita, que podría mentir: Cloudflare, que verifica de dónde viene cada robot y a los de este tipo los marca «AI Assistant» (`request.cf.verifiedBotCategory`). El campo llega también en el plan gratuito: comprobado en producción el 8 de diciembre de 2026 (06:16 UTC, una visita de `ChatGPT-User` marcada «AI Assistant»). |
| Qué no cuenta | Los robots que leen para entrenar modelos («AI Crawler»), los que arman índices de búsqueda («AI Search», «Search Engine Crawler»), y cualquier visita que diga ser un asistente sin que Cloudflare lo verifique. |
| Qué guarda | De cada lectura: cuándo ocurrió, en qué sitio, qué asistente fue y qué ruta leyó, sin la consulta (que puede traer texto de quien pregunta). Ni dirección ni navegador. |
| Escalón | 1: el observatorio cuenta en su propia puerta. Lo que no es de primera mano es la verificación, y se dice de quién es. |
| Relojes | Fuente por evento: el evento es la lectura, que se anota una sola vez, cuando ocurre. La cuenta se pone al día dos veces por minuto: es el latido con que el observatorio le demuestra al pulso que el número está al día, y es lo mínimo que sostiene «por minuto» (con uno solo, un disparador que llegue un segundo tarde ya deja más de 60 segundos entre dos latidos). Cada latido es una sola sentencia que, cuando no hay lecturas nuevas, no toca ninguna fila. La latencia es lo que una lectura espera a entrar en la cuenta (declarada, 45 segundos). |
| Dónde entra | En la API, `contarUso` (`src/uso/medio.ts`) anota después de responder, con la respuesta ya entregada. En el sitio, su propio Worker anota en la misma tabla. |
| Rutas | `/api/v1/uso/asistentes` (cuántas, por asistente, por sitio y las rutas más leídas) y `/api/v1/uso/asistentes/serie` (hora por hora). Solo publican lo que la cuenta ya incluyó: lo mismo que se reportó al pulso. |

**Personas** (las «personas atendidas» del protocolo, §7). Desde el protocolo 0.12.0: personas distintas que, en un día, abrieron una página del observatorio o recibieron un dato en vivo, por consulta (ECOBICI) o por entrega (el clima, el tablero de vuelos, las aeronaves). Hasta la 0.11.0 solo se contaba a quien recibió un dato en clase; lo que sigue describe esa regla en lo que toca a los días anteriores.

| | |
|---|---|
| A quién cuenta | A quien recibió un dato que puede estar en clase, desde una página del observatorio abierta en un navegador, y que no es un robot verificado. ECOBICI cuenta con una respuesta correcta (200). Una entrega en vivo (`/api/v1/clima/en-vivo`, `/api/v1/vuelos/en-vivo`, `/api/v1/aeronaves/en-vivo`) cuenta al aceptar la conexión (101): en ese momento la página recibe lo último que hay. La lista es `DATOS_CONTADOS` (`src/uso/personas.ts`). |
| Cómo sabe que son distintas | De cada pedido guarda solo una huella que sirve ese día: SHA-256 de la dirección y el navegador con una sal al azar de 32 bytes. La dirección y el navegador no se guardan nunca. En el navegador no se guarda nada. |
| Qué pasa al cerrar el día | Se cuentan las huellas, y las huellas y la sal se borran. Queda el número, y cuántas personas hubo con cada combinación de datos recibidos (`uso_dias.combinaciones`: conteos, no huellas). Con la sal borrada, una huella no se puede rehacer; la del día siguiente es otra, así que nadie se puede seguir de un día a otro. |
| Qué reporta | Al pulso (`POST /dpm/v1/usuarios`), con el método escrito, a quienes recibieron algún dato que tuvo clase ese día, y por cuáles datos: la clase de cada dato se le pregunta al propio pulso (`/dpm/v1/datos/datos-mexico/<dato>/historial`) seis minutos después de terminar el día, cuando ya quedó escrita. Si ningún dato recibido tuvo clase, reporta a todos los que recibieron algo y el pulso, con su regla, no los suma. Si el pulso no da un historial, no reporta a ciegas: reintenta. El día en que se enciende queda a medias y no se reporta. Si el pulso no acepta, el número se guarda y se reintenta hasta siete días. Se revisa una vez por hora, con una sola consulta que casi siempre dice que no hay nada que hacer. |
| Qué deja fuera | A quien consulta la API con un programa propio. Una persona con dos navegadores, o que cambia de red, cuenta dos veces; dos personas con la misma red y el mismo navegador pueden contar una. Es un conteo corto, no largo. |
| Ruta | `/api/v1/uso/personas`: el método y los días contados, cada uno con su total (`personas`), lo que se le dijo al pulso (`reportadas`) y por cuáles datos. La cifra pública la enuncia el pulso, en `/dpm/v1/estado`. |

Probarla: `pruebas/uso.test.mjs`, contra el Worker completo y el pulso de producción en memoria.

## La octava fuente: vuelos en el aeropuerto de la Ciudad de México

`src/vuelos/`. Lo que dice el tablero público de salidas y llegadas del Aeropuerto Internacional de la Ciudad de México
(AICM): cada vuelo con su aerolínea, su hora programada, su destino u origen, su terminal, su sala y su estatus. El tablero
no dice a qué hora cambió cada cosa. Lo que el observatorio agrega es ese reloj: en qué lectura vio cada cambio.

| | |
|---|---|
| Escalón | 2. Lo publica el aeropuerto, que asigna la sala y la terminal y opera el tablero. El escalón 1 sería ver cada despegue y cada aterrizaje por cuenta propia. |
| Condiciones | El sitio del AICM no publica condiciones ni una licencia para reutilizar el tablero, ni tiene página de términos de uso; su `robots.txt` solo excluye `/wp-admin/` (leídos el 8 de diciembre de 2026). Es información que una entidad paraestatal federal publica sin restricción de acceso. Se usa con crédito a la fuente. **Decisión del CEO (8 de diciembre de 2026): se publica, y la ficha no reproduce el aviso de derechos del pie del sitio.** |
| Cómo llega | Una página del sitio (`/pasajeros/vuelos`), sin llave: una tabla de 20 vuelos por página, 85 KB cada una. Muestra una ventana alrededor de la hora, de unos 75 minutos atrás a unos 60 adelante. Las salidas y las llegadas se piden aparte. |
| Lo que le cuesta a la fuente | Cada página le toma a su servidor unos 6 segundos (siete páginas medidas el 8 de diciembre de 2026, una por una: de 5.5 a 6.7 s; pedidas de dos en dos, de 5.3 a 8.3 s). Una lectura de la mañana son de cinco a siete páginas: entre 1,700 y 2,000 páginas al día, y de cada 5 minutos, unos 45 segundos de trabajo de su servidor. Se piden de dos en dos, nunca más, y el observatorio se presenta con su nombre (`user-agent`). Leer cada 10 minutos costaría la mitad y dejaría cada cambio acotado en 10 minutos en vez de 5. **Decisión del CEO (8 de diciembre de 2026): cada 5 minutos.** Con `busca=` en la dirección el sitio redirige y cuesta un pedido más: se usa la dirección que el propio sitio escribe en sus enlaces. |
| Por qué de dos en dos | Una tras otra, seis páginas son 36 segundos y no caben en el minuto del ciclo, que arranca unos 16 segundos tarde. De dos en dos, cuatro lecturas de verdad tardaron de 21 a 30 segundos (de cinco a siete páginas). La ficha pide un plazo de 45 segundos (`plazo_ms`). Con siete páginas la lectura termina hacia el segundo 45 del minuto: si el tablero pasara de ocho o nueve páginas, dejaría de caber y el registro lo diría. |
| Una lectura es el tablero completo | Si una página falla, la lectura falla entera, no se guarda nada y se vuelve a intentar a los 5 minutos. Una página sin tabla (el sitio en mantenimiento), el sentido equivocado, una columna que falta, más de 8 páginas por sentido o un sentido vacío cuando había vuelos todavía por delante son fallas, y el registro dice cuál. |
| Qué es el dato | Cada vuelo que el tablero ha mostrado (una fila por hora programada, sentido y número de vuelo), cada cambio de estatus, sala, terminal o ciudad con la lectura en que se vio y la lectura anterior, y el resumen de cada lectura. Solo se escribe lo que cambió. |
| Lo que el tablero no dice | La hora real: trae la programada, y un vuelo demorado conserva su hora de origen. Tampoco cuándo cambió cada cosa. Una lectura tarda unos 20 segundos y no se sabe en qué momento de ella se leyó cada página: un cambio visto en una lectura ocurrió entre que empezó la anterior y que terminó esa, y los dos instantes quedan escritos. «CERRADO» en una salida es el cierre del vuelo en el tablero, no el despegue. |
| Cuándo sale un vuelo del tablero | Cuando falta en dos lecturas seguidas, con la hora de la primera. Mientras se leen las páginas el tablero se mueve, y un vuelo puede pasar de una página a otra sin ser visto: faltar una vez no es salir. |
| Reloj de la fuente | Por evento, **sin latencia declarada**: el aeropuerto no dice en cuánto tiempo actualiza el tablero, y el tablero no da con qué medirlo. |
| Clase | Fuera de clase. No es un dato por minuto y no se presume. |
| Las horas | El tablero las da en hora del centro (UTC−6) y sin día. A cada una se le pone el día que la deja más cerca de la lectura. Todo se guarda en UTC. Un vuelo que siguiera en el tablero más de 12 horas después de su hora quedaría en el día equivocado: no se ha visto. |
| La aerolínea | El tablero no escribe su nombre: pone su logotipo. Se guarda el código de tres letras con que el sitio nombra el archivo del logotipo («AMX», «VOI»). |
| Rutas | `/api/v1/vuelos/aicm` (el tablero de la última lectura, con filtros), `/api/v1/vuelos/aicm/vuelo/{vuelo}` (cada aparición de un vuelo y sus cambios) y `/api/v1/vuelos/aicm/dia` (un día: vuelos, demorados, y cuántos minutos después de su hora se vio cerrar cada salida y aterrizar cada llegada). Las cifras del día no cuentan lo que se vio después de un hueco de lecturas. No es la estadística oficial de puntualidad. |

Lo que se midió antes de escribirla (8 de diciembre de 2026). En 40 minutos, con la primera página leída cada 2 minutos y sin
una falla: una salida pasó de «A TIEMPO» a «CERRADO» con una mediana de 7 minutos después de su hora programada (de 8 antes
a 17 después); una llegada pasó a «ATERRIZO» con una mediana de 5 después; 20 de 70 salidas cambiaron de sala. En ocho
lecturas completas, de las 6:14 a las 9:30 de la mañana: entre 62 y 72 salidas en cuatro páginas y entre 22 y 40 llegadas
en dos; cuatro estatus («A TIEMPO», «CERRADO», «ATERRIZO», «DEMORADO»); 14 aerolíneas; ningún vuelo repetido.

Lecturas de verdad con la fuente ya escrita (8 de diciembre de 2026, de las 9:48 a las 10:00 de la mañana): dos con
`pruebas/en-vivo-vuelos.mjs` y tres dentro de workerd (`wrangler dev --local --test-scheduled`, con el disparador 16 segundos
tarde, como en producción). Las cinco, correctas: de 97 a 105 vuelos en cinco a siete páginas, en 21 a 30 segundos, con dos
pedidos abiertos como mucho. Entre dos lecturas seguidas se vieron seis vuelos que entraron, un cierre y un aterrizaje.

**Lo que falta saber.** La tarde y la noche, que pueden traer más páginas. La madrugada: a la 1:10 el sitio decía estar en
mantenimiento. El cruce de la medianoche. Qué otros estatus usa el tablero (cancelado, desviado). Y si el servidor del
aeropuerto responde igual a la red de Cloudflare, y cuántas lecturas fallan en un día.

Probarla: `pruebas/vuelos.test.mjs`, con un aeropuerto de mentira y dos recortes del tablero real.

### Los tableros de los demás aeropuertos, evaluados el 8 de diciembre de 2026

El CEO preguntó si el tablero nacional podía armarse leyendo, como se hace con el AICM, el tablero público de cada aeropuerto
de México, sin llaves. Se leyeron las reglas de cada sitio (`robots.txt` y términos) antes de pedir datos, con el nombre del
observatorio a la vista, y se hicieron una o dos lecturas donde las reglas no lo impedían. Resultado: **no**. Los tres grupos
privados, que suman 34 aeropuertos y casi todo el tráfico fuera de la capital, prohíben republicar sin autorización escrita.

| Operador | Aeropuertos | Tablero | Reglas (citas textuales, leídas ese día) | Veredicto |
|---|---|---|---|---|
| GAP | Guadalajara, Tijuana, Puerto Vallarta, Los Cabos, Bajío, Hermosillo, Mexicali, Morelia, La Paz, Aguascalientes, Los Mochis, Manzanillo | `aeropuertosgap.com.mx/?option=com_infovuelo` (formulario) | Términos, sección 5: «queda estrictamente prohibido: Utilizar robot, spider, extracción de datos, deep link, recopilación de datos automatizados similares o cualquier herramienta de extracción, programa, algoritmo o metodología para acceder, adquirir, copiar o monitorear el Sitio, la información contenida en el mismo y/o el servicio». | **No.** No se leyó el tablero. |
| ASUR | Cancún, Cozumel, Mérida, Oaxaca, Veracruz, Villahermosa, Huatulco, Tapachula, Minatitlán | `asur.com.mx/api/flights` (JSON, sin llave; sin `robots.txt`) | Términos: «El Usuario sólo podrá transmitir, imprimir y/o copiar cualquier información […] exclusivamente para su uso personal, no comercial» y «La reimpresión, republicación, distribución […] le está expresamente prohibido al Usuario, a menos que AEROPUERTOS DEL SURESTE le haya otorgado su autorización previamente y por escrito». | **No sin permiso escrito.** Trae vuelo, aerolínea, ciudad, hora programada y esperada, terminal y estatus; sin sala. |
| OMA | Monterrey, Acapulco, Mazatlán, Zihuatanejo, Chihuahua, Ciudad Juárez, Culiacán, Durango, Reynosa, San Luis Potosí, Tampico, Torreón, Zacatecas | `aeropuerto<ciudad>.oma.aero/…/salidas-y-llegadas.html` y un JSON sin llave; `robots.txt` no excluye nada | Términos (10 de agosto de 2023), cláusula 2: «la reproducción, modificación, distribución, transmisión, republicación, exhibición o ejecución de lo contenido en el Portal, sin la debida autorización por escrita de OMA, se encuentran estrictamente prohibidas». Cláusula 15: propuestas de colaboración, a `comunicacion@oma.aero`. | **No sin permiso escrito.** Trae vuelo, aerolínea, ciudad, hora, terminal y estatus; sin sala. Las salidas de Monterrey salieron desfasadas unas 6 horas. |
| AIFA | Santa Lucía | `aifa.aero/vuelos/arrivals` | Términos (1 de enero de 2025): prohíben «Extraer datos o contenido del Sitio Web con fines comerciales sin autorización expresa» y piden «no reproducir, distribuir, modificar o crear obras derivadas sin autorización expresa». `robots.txt` permite todo. | **No hoy.** La tabla sale vacía: la dirección de la que toma sus datos (`aifa.fids.info`) ya no existe. |
| AMAIT | Toluca | `aeropuertodetoluca.com.mx/wp-json/tlc-airlabs/v1/schedules` | Sin términos; `robots.txt` no excluye la ruta. | Se puede leer, pero el dato parece venir de un proveedor comercial (el módulo se llama `tlc-airlabs`), no del sistema del aeropuerto: sería escalón 3 con condiciones de un tercero que no se han leído. |
| AIQ | Querétaro | `aiq.com.mx/load_api_itinerarios.php` | Sin `robots.txt` ni términos. | Se puede leer. Unos 20 vuelos al día: vuelo, ciudad, una hora, estatus y sala. |
| Grupo Mundo Maya | Tulum, Puebla, Campeche, Chetumal, Palenque y otros | Solo Tulum tiene tablero (`aitulum.com/api/v1/flights/flight-info`) | `robots.txt` permite todo, con `Crawl-delay: 1`. | Tulum estaba congelado en el 4 y 5 de diciembre. Los demás no publican tablero. |
| Marina, ASA y estatales | Ciudad del Carmen, Loreto, Tepic, Tuxtla y otros | No se les encontró tablero | — | Sin dato. |

**Decisión del CEO (8 de diciembre de 2026, por la noche): se leen y se publican.** Es información que cada aeropuerto ofrece
al público en su sitio, sin restricción de acceso; el observatorio la publica con crédito a cada fuente, como parte de su
iniciativa de datos abiertos. Lo que no cambia: las lecturas van con el nombre del observatorio, espaciadas y solo mientras
alguien mira, y no se evade ningún bloqueo. El resultado es «La décima fuente», más abajo.

Lo que quedaba para un tablero nacional sin esa decisión: pedir autorización por escrito a ASUR, GAP y OMA (y al AIFA).
Y aun con todos los tableros, un tablero dice cuándo sale y cuándo llega un vuelo, no dónde va: la posición de un avión en un
mapa tendría que calcularse, y decirse que es un cálculo.

La posición real de cada aeronave, sin llave, tampoco se puede pedir desde el navegador de quien visita la página: la API de
adsb.lol no manda cabeceras que lo permitan (`Access-Control-Allow-Origin`), comprobado ese mismo día.

## La novena fuente: aeronaves en vivo, entregadas a quien las mira

`src/aeronaves/envivo.ts`, `vista.ts`, `pulso.ts` y `vivo-endpoints.ts`. Las aeronaves a 250 millas náuticas (unos 463 km)
del Zócalo de la Ciudad de México, con su aerolínea, su modelo y su ruta habitual, entregadas cada 20 segundos a las páginas
que las están mirando. Es la primera fuente que **no lee por reloj sino por demanda**: sin nadie mirando no se pide nada.

Por qué existe. El CEO pidió (8 de diciembre de 2026) que los vuelos fueran «verdaderamente» de clase, sin gastar. El tablero
del aeropuerto (`vuelos-aicm`) no puede serlo: no dice cuándo cambió cada cosa y cada página le cuesta 6 segundos a su
servidor. Lo que sí tiene reloj propio es la señal de cada aeronave. La misma red de la primera fuente la entrega con medio
segundo de antigüedad, pero su llave gratuita concede 1,000 pedidos al día: leyendo todo el día, uno cada 90 segundos, fuera
de clase. Los mismos 1,000 pedidos, gastados solo mientras alguien mira, son cinco horas y media de pantalla al día con una
lectura cada 20 segundos.

| | |
|---|---|
| Escalón | 3, como la primera fuente: una red de receptores de voluntarios. El escalón 1 pide una antena del observatorio. |
| Condiciones | adsb.lol: ODbL 1.0 (crédito y compartir igual). Su API «is available to everyone»; sin llave, 500 pedidos al día por dirección; con llave gratuita por formulario, 1,000; aportando un receptor, 7,200 (leído el 8 de diciembre de 2026 en <https://www.adsb.lol/docs/open-data/api>). |
| Otras redes, y por qué no | adsb.fi: sus condiciones la limitan a «personal, non-commercial use». OpenSky: su sitio responde 403 a un programa. airplanes.live: su guía está tras un reto contra robots. Ninguna se leyó más allá de eso (8 de diciembre de 2026). |
| Aerolínea, modelo y ruta | No vienen de la aeronave: salen de `vradarserver/standing-data` (CC0 1.0), que `scripts/tablas_aereas.mjs` reduce a `src/aeronaves/tablas.ts`: 5,905 aerolíneas, 2,699 tipos, 303 aeropuertos y las 9,798 rutas que tocan un aeropuerto de México (503 KB; 151 KB comprimido). No se le pregunta nada a nadie mientras la aeronave vuela. Es escalón 3: la ruta la captura un voluntario y puede estar vieja; la API la llama «ruta habitual». Medido el 8 de diciembre de 2026 a las 16:55: de 166 aeronaves con indicativo de aerolínea en la caja de México, 144 tenían ruta (86 %); de 73 de aerolíneas mexicanas, 71. |
| Cuándo se lee | Cuando una página del observatorio dice que alguien la mira (`{t:"veo", visible:true}`): de inmediato, y luego cada 20 segundos. Una página deja de contar si se oculta, o si pasa 75 segundos sin decir que sigue ahí (lo dice cada 30); la página del sitio deja de decirlo tras diez minutos sin que nadie la toque. Sin páginas que cuenten, la alarma no lee ni se vuelve a poner. |
| Cómo llega a la persona | Por WebSocket (`/api/v1/aeronaves/en-vivo`, solo desde las páginas del observatorio), desde un objeto durable que hiberna entre lecturas. Una sola lectura sirve a todas las páginas. |
| Qué es el evento | La posición que transmite cada aeronave, con su propio instante. Cuenta como viva si tenía a lo más 15 segundos cuando la fuente la entregó; las más viejas se mandan marcadas y no cuentan. |
| Reloj de la fuente | Por evento. Se declaran 23 segundos: los 15 de una posición viva más los 8 del plazo de una lectura. Cada minuto se reporta la edad de la posición viva más vieja al terminar de leerla. |
| Cómo se mide la entrega | Con el reloj del servidor y con la regla estricta: la latencia de una entrega no es cuánto tardó en llegar, sino **qué tan vieja llegó a ser la posición más vieja que esa persona tuvo en pantalla** antes de que la lectura nueva la sustituyera (en la primera entrega, la de esa misma lectura). Con lecturas cada 20 segundos ronda los 30 (a lo más, 36); si una lectura falla, hasta 56; si fallan dos, pasa del minuto y el dato sale de clase esa hora. |
| Clase | La fija el pulso (`PROTOCOLO.md` §6, vía de entrega). En las pruebas, con el pulso de producción en memoria: DPM tras una hora con alguien mirando, y fuera de clase, solo, cuando fallan dos lecturas seguidas. DPS no se alcanza con una lectura cada 20 segundos, y no se presume. |
| Qué no sale | La matrícula, nunca. La dirección ICAO tampoco: cada aeronave lleva una huella que solo sirve ese día (SHA-256 con una sal al azar que cambia a diario). Las que la fuente marca como militares o con petición de privacidad no entran. El indicativo solo va si es de un operador (tres letras y número): una aeronave particular suele transmitir su matrícula como indicativo. |
| Qué no se guarda | Las posiciones. Queda la última lectura (para no abrir con el mapa vacío), la estela de diez minutos de cada aeronave, el resumen de cada lectura y el registro de entregas por minuto (35 días). El historial de cada día lo trae `aeronaves-dia`. |
| Cuando se acaba el cupo | La fuente responde 429, o dice que quedan cero: se guarda hasta cuándo, las páginas lo dicen tal cual y no se vuelve a pedir hasta esa hora. |
| Rutas | `/api/v1/aeronaves/entrega` (última lectura, páginas mirando, cupo y latencias), `/api/v1/aeronaves/entrega/minutos` (el registro, minuto por minuto) y `/api/v1/aeronaves/comprobacion/entrega` (la del pulso). Ninguna hace que se lea la fuente: un programa que las consulte no gasta el cupo de las personas. |
| `aeronaves-centro` | La lectura de cada 90 segundos queda apagada: el cupo de la llave no alcanza para las dos. Se puede volver a ella con `AERONAVES_CADA_90S=1`. |

Lo que se midió con la fuente ya escrita (8 de diciembre de 2026, de las 17:10 a las 17:27, en `wrangler dev` y con el nivel
sin llave de adsb.lol): 17 lecturas, ninguna fallida; de 35 a 42 aeronaves por lectura, casi todas con aerolínea y ruta;
cada lectura, unos 19 KB; la primera llegó 1.2 segundos después de que la página dijo que miraba. Latencias medidas con la
regla estricta, 16 entregas: mediana 30.4 s, máxima 35.4 s.

**Lo que falta.** La llave (`wrangler secret put ADSB_LOL_LLAVE`, por formulario en <https://www.adsb.lol/mmb>). Ver cuánto
dura el cupo con visitas de verdad. El resto del país: cubrirlo pide unos siete círculos, siete pedidos por lectura; con este
cupo no alcanza. Un límite para quien deje una página abierta todo el día desde un programa. Y decir cuándo despega y
aterriza cada aeronave, y cuánto tarda el tablero del aeropuerto en decirlo.

Probarla: `pruebas/aeronaves-vivo.test.mjs`, con adsb.lol de mentira, el objeto durable sobre el SQLite de Node y el pulso de
producción en memoria.

## La décima fuente: el tablero nacional de vuelos

`src/vuelos/nacional.ts`, `envivo.ts`, `pulso.ts`, `nacional-endpoints.ts` y `nacional.sql`. El tablero público de salidas y llegadas de 35 aeropuertos
de México, junto: el del AICM (que el observatorio ya custodia), los 9 de ASUR, los 13 de OMA y los 12 de GAP. De cada vuelo que
según esos tableros va en el aire: su aerolínea, de dónde salió, a dónde va, y lo que dice de él su aeropuerto de salida y el
de llegada.

| | |
|---|---|
| Escalón | 2. Lo publica cada aeropuerto, que es quien asigna sala y terminal y da por salido o llegado a cada vuelo. |
| Condiciones | Los términos de ASUR, GAP y OMA piden autorización escrita para republicar; los de GAP prohíben además leer el sitio con programas (citas arriba). Se publica por decisión del CEO del 8 de diciembre de 2026, con crédito a cada aeropuerto. |
| Cómo llega | ASUR: `asur.com.mx/api/flights`, datos, hasta 200 vuelos por pedido. OMA: `aeropuertomonterrey.oma.aero/Code/snippets/rest/Destinos`, datos, un pedido por aeropuerto y sentido. GAP: su buscador de vuelos, una página con tabla de 20 vuelos; se leen hasta 6 por sentido. Sin llave ninguno. |
| Cuándo se lee | Solo cuando alguien mira. La página se conecta por WebSocket (`/api/v1/vuelos/en-vivo`) y dice que alguien la ve; entonces un objeto durable lee cada 30 segundos los aeropuertos a los que les toca: los de ASUR con un vuelo por salir o por llegar a menos de 25 minutos, cada 30 segundos; los de OMA en ese caso, cada minuto; los demás de ambos, cada 3; los de GAP, cada 10. A lo más 40 pedidos por vez y nunca dos juntos al mismo sitio. El tope se reparte por lo que costó leer cada aeropuerto la última vez (lo dice su `detalle`), y si uno cuesta más de lo esperado, los que ya no caben esperan a la lectura siguiente. En la primera publicación se repartía por lo más que cada uno podía costar, y después de un rato sin nadie mirando GAP tardó ocho minutos en quedar leído; con el reparto nuevo, los 34 quedan al día en tres lecturas: en producción, 63 segundos desde que llega la primera persona (medido el 9 de diciembre de 2026 a las 03:16 UTC). Sin nadie mirando no se le pide nada a ningún aeropuerto, y consultar `/api/v1/vuelos/mexico` tampoco hace que se lean. |
| Lo que cuesta | Medido el 8 de diciembre de 2026 a las 18:10: ASUR, 9 aeropuertos en 22 pedidos y 2 segundos; OMA, 13 en 26 pedidos y 10 segundos; GAP, 12 en 36 pedidos y unos 40 segundos. En total, 775 vuelos en los tableros. |
| Reconocer ciudades y aerolíneas | Cada tablero las escribe a su modo («Ciudad de Mexico AICM», «MÉXICO AICM», «CDMX»; «Viva», «AEROENLACES NACIONALES», «VB»). Se reconocen con una lista corta de los nombres que más usan y, lo demás, con la tabla abierta de aeropuertos y aerolíneas (`standing-data`, CC0). Un nombre que comparten varios lugares («San Jose», «Victoria») no se adivina: ese vuelo se cuenta y no se dibuja. |
| Las horas | Cada tablero escribe en la hora de su aeropuerto, sin decir cuál es: Cancún va una hora adelante del centro; Tijuana, dos atrás. Todo se guarda en UTC. OMA da la hora sin día: se le pone el que la deja más cerca. |
| El tramo | La salida de un vuelo en un aeropuerto se empareja con su llegada en el otro por aerolínea y número. Manda la salida: si su aeropuerto dijo cuándo despegó, esa hora (en el AICM, 9 minutos después de «cerrado»); si no, la programada más 12 minutos. Aterriza cuando lo pide la distancia: 20 minutos de subir, bajar y acomodarse, y el resto a 800 km/h. La hora de llegada del destino solo se usa si es una hora corregida que cuadra con eso, o si no hay tablero de salida; y a una hora programada de llegada se le quita lo que se midió que va adelantada (25 minutos en el AICM, 14 en GAP, 12 en OMA, 7 en ASUR). |
| Cuánto se equivoca la posición | Medido el 8 de diciembre de 2026 contra la posición que transmitían unos 45 de esos vuelos cada vez (adsb.lol, sin llave, una lectura por medición). Primera cuenta: 140 km de mediana, y el dibujo iba 5 minutos atrasado. Con las horas ajustadas: 116 km, sin atraso. Con el camino y la velocidad de cada ruta: **entre 70 y 90 km de mediana según la hora** (p75, de 123 a 138), y **de 46 a 58 km** cuando el aeropuerto de salida dijo que despegó. El desvío lateral bajó de 46 a 22 km. Lo que queda es de tiempo: los vuelos que solo trae un tablero, con su hora programada. En esta máquina faltaba además la historia del AICM, que en producción sí está. |
| El camino de cada ruta | El vuelo no se dibuja por la línea recta sino por donde suelen ir los de su ruta. Se aprende de vuelos de verdad: `scripts/rutas_reales.mjs` lee el archivo diario de adsb.lol (el mismo de `aeronaves-dia`, ODbL 1.0), reconoce en cada vuelo de aerolínea de qué aeropuerto salió y a cuál llegó (si no se oyó un extremo, sale de la ruta habitual de su indicativo) y anota, en 24 tramos del camino, cuántos kilómetros se apartó de la línea recta; además, su velocidad de crucero y, si se le oyó de pista a pista, cuánto duró. De varios días sale la mediana de cada ruta (`src/vuelos/caminos.ts`; un tramo cuenta con dos vuelos o más, y los tramos sin receptores se unen con lo que se sabe a cada lado). Con el 6 y el 7 de diciembre de 2026: 6,326 vuelos, 851 rutas con camino, 813 con velocidad y 75 con duración medida. Ejemplos: de la Ciudad de México a Cancún los vuelos van hasta 80 km al sur de la línea recta; a Tijuana se va a 765 km/h y se vuelve a 934. No guarda matrículas, direcciones ni indicativos: solo medianas por ruta. |
| Los avisos | Cuando entre dos lecturas de un aeropuerto un vuelo pasa a despegado o a aterrizado, es un aviso, y se empuja a las páginas que miran con las dos lecturas entre las que ocurrió. Un vuelo que aparece ya despegado no es un aviso: nadie lo vio cambiar. |
| Lo que no se inventa | Un vuelo que su aeropuerto no ha dado por salido sigue en tierra (ASUR y el AICM avisan cuando sale; en OMA y GAP, que no siempre lo hacen, se da por salido a los 25 minutos de su hora). Un demorado sin hora nueva no se dibuja. Uno que su destino da por llegado deja el mapa. |
| La posición | **Es una estimación.** El vuelo se dibuja sobre el camino más corto entre sus dos aeropuertos, a paso parejo entre las dos horas. La API da las dos horas y lo que dijo cada tablero; el punto lo calcula quien dibuja. Cada respuesta lo dice (`aviso`). |
| Lo que entra al Protocolo DPM | `vuelos-asur-entrega`: los despegues y aterrizajes que anuncian los nueve aeropuertos de ASUR, entregados a quien mira (vía de entrega, fuente por evento). Solo esos: ASUR le pone hora a cada despegue y a cada aterrizaje, y con esa hora se puede medir de extremo a extremo; OMA, GAP y el AICM cambian el estatus sin decir cuándo. La latencia va de la hora del tablero (o del momento en que se vio el cambio, si el tablero se adelantó) a la confirmación del navegador. La posición estimada **no** entra: no es un dato medido. |
| Clase | La fija el pulso. Lo medido el 8 de diciembre de 2026, leyendo Cancún y Mérida cada 30 segundos durante 45 minutos: los dos despegues se vieron antes de la hora que el tablero les puso; de cinco aterrizajes, dos se vieron dentro del minuto y tres entre 2 y 9 minutos después de la hora que el propio tablero les puso (112, 262 y 534 segundos). Con la regla estricta, una hora con un aviso tardío queda fuera de clase: lo esperable es DPM en las horas en que el tablero avisa a tiempo y fuera de clase en las demás. No se presume. En las pruebas, con el pulso de producción en memoria: DPM con un tablero que avisa a tiempo, y fuera de clase, solo, con uno que avisa dos minutos tarde. |
| Lo que no trae | Los aeropuertos sin tablero público (el del AIFA está vacío; Tulum, congelado; Puebla y los de la Marina no publican). Los vuelos de carga y privados, y los que solo cruzan el país. Historia: de los 34 aeropuertos nuevos solo se guarda lo último que se leyó. |
| Rutas | `/api/v1/vuelos/mexico` (los vuelos en el aire; `tableros` dice de cuándo es lo de cada aeropuerto y `totales`, cuántos van en el aire, por salir, demorados sin hora y sin ubicar), `/api/v1/vuelos/entrega` (avisos de la última hora, páginas mirando y latencias), `/api/v1/vuelos/entrega/minutos` (el registro, minuto por minuto) y `/api/v1/vuelos/comprobacion/entrega` (la del pulso). |

Lo que se vio en la primera lectura completa (8 de diciembre de 2026, 18:15, en `wrangler dev`): 35 aeropuertos leídos de 35;
874 vuelos en los tableros; 203 en el aire según sus horas, 29 de ellos con los dos tableros; 44 por salir; 2 demorados sin
hora; 11 sin ubicar. El tablero de salidas de OMA sale vacío de las 18:00 a la medianoche (su sitio compara contra la hora
UTC): a esas horas sus vuelos solo se ven por el aeropuerto al que llegan.

Los aeropuertos sin tablero se ven desde el otro extremo: un vuelo entre Santa Lucía, Puebla, Toluca, Querétaro o Tuxtla y un
aeropuerto que sí se lee aparece en el tablero de ese aeropuerto. A las 18:25 de ese día iban así en el aire 4 de Santa Lucía,
3 de Querétaro, 2 de Puebla, 2 de Toluca y 1 de Tuxtla.

**Lo que falta.** Ver un día entero, y más avisos: la medición de la clase son ocho. Más días en el camino de cada ruta: la
corrida de cada madrugada ya deja el archivo del día (`AAAA-MM-DD.rutas.json`, en el «release» del mes), pero juntarlos y
regenerar `src/vuelos/caminos.ts` todavía se hace a mano (`scripts/rutas_reales.mjs modulo …`). Medir cada noche cuánto se
equivocó la estimación del día, y cuánto tarda el tablero del AICM en decir que un vuelo aterrizó (su historia sí se guarda).
Guardar historia de los tableros nuevos. Y los vuelos entre dos aeropuertos sin tablero.

Probarla: `pruebas/vuelos-nacional.test.mjs`, con recortes de lecturas de verdad de los tres grupos (`pruebas/datos/vuelos-mx/`), y
`pruebas/vuelos-vivo.test.mjs`, con un país de mentira, el objeto durable sobre el SQLite de Node y el pulso de producción en memoria.

## La undécima fuente: el Diario Oficial de la Federación

`src/dof/`. Primera fuente de la biblioteca de documentos oficiales del observatorio: el Diario Oficial de la Federación,
tal como lo publica la Secretaría de Gobernación. Guarda dos cosas, las dos del propio DOF: el índice de cada día y el
ejemplar completo de cada edición, con su firma electrónica.

| | |
|---|---|
| Escalón | 2. El DOF es la publicación oficial misma: el órgano del Gobierno federal que publica leyes, decretos, reglamentos y acuerdos. No hay escalón más alto para un texto oficial: el observatorio no lo produce ni lo puede derivar. |
| Condiciones | Textos oficiales. La Ley Federal del Derecho de Autor (art. 14, fr. VIII; texto vigente de la Cámara de Diputados, última reforma DOF 14-05-2026) deja fuera de la protección del derecho de autor los textos legislativos, reglamentarios, administrativos y judiciales, y pide que quien los publique se apegue al texto oficial. Por eso el ejemplar se guarda sin tocar un byte. El `robots.txt` del DOF pide a los robots no recorrer las páginas de cada nota (`nota_detalle.php`): no se leen, solo se enlazan. El índice del día y el ejemplar completo no están cerrados, y el `robots.txt` del SIDOF solo cierra notas sueltas (leídos el 14 de diciembre de 2026). |
| El índice | Sale del servicio SIDOF de la Secretaría de Gobernación (`sidof.segob.gob.mx/dof/sidof/notas/DD-MM-AAAA`), que lo entrega en JSON: cada nota de la edición matutina, vespertina y extraordinaria con su código del DOF, su título, el poder y la dependencia que la publica, su sección y la página del ejemplar donde empieza. Trae además una entrada sin título antes de las notas de cada dependencia: es su encabezado y no se guarda. El 14 de diciembre de 2026 el índice traía 73 entradas: 16 encabezados, 26 avisos judiciales y generales y 31 publicaciones. Los avisos se guardan y se marcan aparte. |
| El ejemplar | El PDF que el DOF publica por edición (`abrirPDF.php?archivo=DDMMAAAA-MAT.pdf`; `VES` para la vespertina). El matutino del 14 de diciembre de 2026 pesa 6.1 MB y tiene 156 páginas; el vespertino del 11, 2.7 MB y 36. Se guarda en R2 (`dof/ejemplares/AAAA/MM/`) con su huella SHA-256. La extraordinaria se busca con `EXT`; ese nombre no se ha visto todavía en una edición real: si el DOF no entrega un PDF, las notas se guardan igual y el ejemplar se reintenta en la siguiente lectura. |
| La firma | Cada ejemplar trae la firma electrónica del DOF (PKCS#7 desprendida, RSA con SHA-1, lugar «DGADOF/SEGOB», motivo «Edición con carácter oficial»). De ella se leen el instante, el lugar y el motivo, y se verifica con la llave pública del certificado que trae: si cambia un solo byte de lo firmado, no se verifica. Comprobado con los dos ejemplares reales de arriba, igual que `pdfsig` de Poppler. No se valida la cadena del certificado hasta su autoridad: eso lo hace cualquier lector de PDF. El nombre y los datos personales del certificado no se guardan. |
| Reloj de la fuente | Por evento: el evento es la firma del ejemplar. El DOF no declara a qué hora publica; el matutino del 14 de diciembre de 2026 se firmó a las 00:02:28 de la Ciudad de México y el vespertino del 11 a las 17:48:17. Se declaran 15 minutos entre la firma y la entrega mientras no haya medición; con eventos en la ventana, el pulso usa lo medido. |
| Reloj del refresco | 5 minutos: 288 pedidos al día al SIDOF, de unos 30 KB. Durante la primera hora del día se lee también el día anterior, para no perder una edición publicada cerca de la medianoche. La lectura no baja ejemplares: los anota en `dof_pendientes` y los baja el custodio. |
| El custodio | `src/dof/custodio.ts`, cada minuto y fuera de la lectura: el DOF entrega a unos 0.5 MB/s (6.1 MB en 11 s desde la red de Cloudflare) y un ejemplar de 30 MB no cabe en el minuto de una lectura. Pide primero la dirección exacta del ejemplar a `nota_to_pdf.php` (la página del botón «Ver ejemplar completo en PDF»): el DOF mueve los ejemplares viejos a otra carpeta (`repo=repositorio/`; el del 2 de enero de 2025 ya estaba ahí y el del 15 de diciembre de 2025 todavía no). Baja por partes (`src/dof/pdf.ts`): cada parte va a R2 mientras se calculan la huella, las páginas y la comprobación de la firma, así que ningún ejemplar se tiene entero en memoria; el más grande visto, el matutino del 28 de diciembre de 2016, pesa 86.7 MB. Si falla, reintenta con pausa; tras ocho intentos, el ejemplar queda en `dof_faltantes`. La lectura siguiente reporta como evento cada ejemplar que entró desde la anterior. |
| El relleno | `src/dof/relleno.ts`: lo publicado antes de que el observatorio empezara a leer, día por día y del más reciente al más antiguo, con las mismas piezas. Un turno por minuto: recorre hasta diez días y baja a lo más uno con ejemplares, así que los días sin publicación pasan sin costo. Si el índice no llega, el día no se salta: espera (5, 10, 20, 40 y 60 minutos). Un ejemplar que falla en tres turnos queda en `dof_faltantes` y se sigue. Lo rellenado no se reporta al pulso (es historia, no refresco) y no lleva latencia. Se controla con la fila de `dof_relleno`; `/api/v1/dof/cobertura` dice cómo va. |
| La latencia | Se mide entre la firma y la custodia, y solo si el observatorio estaba mirando: con una lectura correcta en los diez minutos anteriores. La primera vez, o tras una caída, el ejemplar entra sin latencia. |
| Clase | Fuera de clase: con una lectura cada 5 minutos, un ejemplar puede tardar hasta 5 minutos en entrar. |
| Custodia | Nada se borra: notas y ejemplares son la biblioteca del observatorio. Costo: unas cien notas al día en D1 y de 3 a 20 MB de PDF al día en R2. |

Rutas: `/api/v1/dof/hoy` (la toma), `/api/v1/dof/dia/{fecha}`, `/api/v1/dof/ejemplar/{fecha}/{edicion}` (el PDF tal cual, con
su huella en la cabecera `x-sha256`), `/api/v1/dof/notas` (búsqueda en títulos, dependencias y fechas, sin cuenta; desde el 15 de diciembre de 2026, sin
distinguir acentos ni mayúsculas y palabra por palabra, con el título guardado también en plano: `src/lib/plano.ts`),
`/api/v1/dof/serie` y `/api/v1/dof/cobertura` (desde y hasta qué día, cuánto pesa lo guardado, el relleno y lo que falta).

Lectura por partes dentro de workerd, el 15 de diciembre de 2026 (mismo arnés aislado): el matutino del 28 de diciembre de
2016 (86.7 MB, bajado de `repositorio/`) quedó guardado con la huella que se calculó al bajarlo y su firma verificada; un
turno del relleno recorrió el 13 y el 12 sin publicación y bajó el 11 completo (matutina y vespertina, 7.8 MB, dos firmas
verificadas) en 11 s, y el custodio bajó la vespertina del 10 (5.3 MB) en 7 s.

Lectura de verdad dentro de workerd, el 15 de diciembre de 2026 a las 02:44 UTC (arnés aislado con solo esta fuente, D1 y R2
locales, sin reportar al pulso): 57 notas del 14 de diciembre y el ejemplar matutino en 3.7 s; la copia guardada tiene la misma
huella SHA-256 que el PDF bajado directo del DOF (`3d0a9db0…a3db478`) y su firma se verifica; una segunda lectura no bajó nada
(0.4 s). Esa lectura encontró dos cosas que las pruebas no veían: los encabezados sin título del índice y que workerd avisa
cuando una cabecera lleva acentos.

## La duodécima fuente: las leyes federales

`src/leyes/`. Segunda fuente de la biblioteca de documentos oficiales: las leyes federales vigentes, tal como las compila la
Cámara de Diputados en Leyes Federales de México (`diputados.gob.mx/LeyesBiblio`). Guarda tres cosas, las tres de la Cámara:
la lista de leyes, el texto vigente de cada una y su historia.

| | |
|---|---|
| Escalón | 2, con la advertencia de la propia Cámara: su compilación «es sólo de carácter informativo», y el órgano de publicación con carácter oficial es el Diario Oficial de la Federación (pie de cada página de reformas, leído el 15 de diciembre de 2026). La Cámara es una de las dos cámaras que expiden las leyes y nadie más publica el texto vigente compilado. Por eso cada entrada de la historia se liga al DOF que el observatorio guarda con su firma. |
| Condiciones | Textos oficiales: Ley Federal del Derecho de Autor, art. 14, fr. VIII, como en el DOF. El sitio de la Cámara no publica condiciones de uso y no tiene `robots.txt` (404 el 15 de diciembre de 2026). |
| La lista | `LeyesBiblio/index.htm` (ISO-8859-1, 639 KB): 321 leyes el 15 de diciembre de 2026, cada una con su número, su nombre, la fecha de su publicación original en el DOF, la de su última reforma, lo que la Cámara anota junto al nombre («Antes "Ley Minera"», «Declaratoria de Invalidez…», «Abrogado en un plazo…», «Nueva reforma») y el PDF de su texto vigente. La llave de cada ley es el nombre de su página de reformas (`lft`, `cpeum`, `lif_2027`): el número cambia cuando entra o sale una ley. La fecha de publicación es la primera fuera de los paréntesis; «Sin reforma» o «Notificación… Sentencia SCJN» no son fechas y se guardan como texto. |
| El texto vigente | El PDF de la Cámara (`LeyesBiblio/pdf/LFT.pdf`), sin cambios, con su huella SHA-256, en R2 (`leyes/diputados/pdf/<clave>/<instante>-<archivo>`, con el instante en que el servidor de la Cámara dice que cambió el archivo). Los 321 pesan 270 MB; el más grande, la LIGIE, 19 MB. Cada texto nuevo se guarda sin borrar el anterior: desde el primer día el observatorio arma la historia de los textos de cada ley. Si la Cámara vuelve a subir el mismo archivo, no suma versión. |
| La historia | La página de reformas de cada ley (`LeyesBiblio/ref/<clave>.htm`; la Constitución en dos: `cpeum.htm` y `cpeum_crono.htm`, con los PDF en `dof/`). Cada entrada con su número, su tipo (original, reforma, fe de erratas, aclaración, cantidades, tarifa, acuerdo, aviso, sentencia, declaratoria, lista, abrogación), su título, la fecha del DOF y sus documentos, cada uno con su clase (publicación, fe de erratas, aclaración, notificación, engrose, voto, anexo) y si es una imagen escaneada. Leídas las 324 páginas el 15 de diciembre de 2026: 3,738 entradas y 4,782 documentos, todas con fecha, ningún enlace propio sin leer, y la última reforma de cada ley de la lista está en su historia. Cada documento se guarda tal cual (`leyes/diputados/ref/<ruta>`); los originales de algunas leyes viejas son un ZIP de imágenes (el CFF de 1981, 14.4 MB). Lo que deja de aparecer en una página no se borra. |
| El DOF de cada entrada | Por su fecha, la ficha de cada ley liga cada entrada al índice oficial del DOF de ese día y, si el observatorio tiene ese día, a la nota del DOF con el mismo título (igual sin acentos ni signos, o igual en el 95 % del más corto; si no, ninguna) y al ejemplar firmado en la página donde empieza. Lo que tenga el relleno del DOF (de 2026 hacia 2003) va quedando ligado solo. |
| Reloj de la fuente | Por evento: el evento es la publicación de un texto nuevo por la Cámara, el instante que su servidor da como `Last-Modified` del PDF. Se declaran 15 minutos entre ese instante y la custodia mientras no haya medición. Lo que tarda la Cámara entre el DOF y su texto (días, a veces) no es del observatorio y se puede ver en cada texto: `ultima_reforma` contra `modificado_en`. |
| Reloj del refresco | 5 minutos, solo si cambió: la lista se pide con el ETag de la vez anterior y la Cámara responde 304 sin cuerpo cuando es la misma. En cada lectura, además, se pregunta (HEAD) por dos textos y dos páginas de reformas, los que llevan más tiempo sin revisar: una vuelta a las 321 leyes cada unas 13 horas encuentra lo que la Cámara cambie sin tocar su lista. Nada se baja en la lectura: se anota en `leyes_pendientes`. |
| El custodio | `src/leyes/custodio.ts`, cada minuto, a lo más cuatro cosas por turno y ninguna nueva pasados 40 segundos: primero textos, luego páginas de reformas, luego documentos. La primera carga (321 textos, 324 páginas, unos 4,800 documentos) toma un día o dos. Baja por partes, como el DOF. Si algo falla reintenta con pausa (2, 4, 8… hasta 60 minutos); tras seis intentos queda en `leyes_faltantes`, y vuelve a intentarse si la lista anuncia un texto nuevo de esa ley. |
| La latencia | Entre el `Last-Modified` del texto nuevo y la custodia, solo si el observatorio estaba mirando (una lectura correcta en los diez minutos anteriores). La primera carga entra sin latencia. La lectura siguiente reporta como evento cada texto con latencia. |
| Clase | Fuera de clase: un texto nuevo puede tardar hasta 5 minutos en verse. |
| Custodia | Nada se borra. D1: unas 9,000 filas la primera vez y pocas después. R2: 270 MB de textos y unos GB de documentos (las imágenes escaneadas pesan hasta 15 MB). |

**Artículo por artículo** (`src/leyes/word.ts`, `src/leyes/articulos.ts`, `src/leyes/textos.ts`). Junto al PDF, la Cámara
publica cada ley en Word 97-2003 (`LeyesBiblio/doc/<archivo>.doc`, el mismo nombre que el PDF en las 321). De ese .doc se
lee el texto principal sin pasar por el PDF: un .doc es un archivo compuesto ([MS-CFB]) con su flujo WordDocument, cuya FIB
dice cuántos caracteres tiene el texto y dónde está la tabla de piezas ([MS-DOC]); el texto sale en párrafos, sin encabezados
ni pies de página, sin el código de los campos (queda su resultado; un campo SYMBOL queda como su carácter: α, •) y con cada
celda de tabla en su renglón, marcada. Dos trampas vistas en los archivos reales: traen documentos incrustados con flujos del
mismo nombre (solo valen los que cuelgan de la raíz) y Node no decodifica Windows-1252 como el estándar (las comillas
tipográficas se perdían): la tabla va escrita a mano. Luego se divide: el encabezado; cada artículo del cuerpo con su número
como lo escribe la ley («Artículo 3o. Bis», «2o.-A», «19-1», «353-Ñ», «50 bis»; las leyes viejas que numeran con palabras,
«ARTICULO NOVENO», también), una clave (`3-bis`) y dónde está (libro, título, capítulo, sección); y los transitorios, los de la
publicación original y los de cada decreto de reforma con su fecha. Las notas de la Cámara debajo de cada artículo («Párrafo
reformado DOF 15-01-2026», «Artículo adicionado DOF 04-01-1980. Reformado DOF 09-04-2012, 01-05-2019») van aparte del texto y
se leen: con ellas se sabe, desde el primer día, qué artículos tocó cada reforma. Un artículo que va hacia atrás (el 54 después
del 1777) es una cita de otra ley dentro de una nota, y una celda de tabla que dice «Artículo 2o.-A.» no empieza un artículo.

Comprobado con los .doc de las 321 leyes, bajados uno por segundo el 15 de diciembre de 2026: ninguna falla de lectura,
ninguna ley sin artículos, ningún número repetido; 42,935 artículos (37.2 millones de caracteres) y 49,553 notas de reforma
leídas; un solo hueco en la numeración, que es de la ley (la LFDA no trae artículo 135); unos 5 ms por ley. La Ordenanza
General de la Armada escribe «Artículo 1,000.-», con coma de miles. El texto coincide con el que saca `textutil` de macOS salvo en los códigos de campo y en cómo parte las tablas. El
encabezado de cada .doc dice su última reforma y, debajo, lo que llegó después sin ser reforma («Fe de erratas DOF …»,
«Cantidades actualizadas por Acuerdo DOF …», «Declaratoria… por Sentencia de la SCJN»): la fecha más reciente coincide con
la última reforma de la lista en todas las leyes que la traen, salvo la Ley Federal de Cinematografía, abrogada el 22 de
mayo de 2026, cuyo .doc no se actualizó.

Lo guarda el custodio como un pendiente más (`articulos`): el .doc tal cual en R2 (`leyes/diputados/doc/<clave>/…`), el texto
dividido completo en JSON (`leyes/diputados/articulos/<clave>/<huella>.json`) y, en D1, los artículos del texto vigente
(`leyes_articulos`, reemplazados en una sola transacción cuando llega un texto nuevo) con su buscador FTS5 sin acentos
(`leyes_articulos_fts`). Un artículo de más de 800 mil caracteres (la Tarifa de la LIGIE, 1.6 millones) va cortado en la tabla y completo en el JSON y en el buscador, en trozos. Los títulos y capítulos que aparecen dentro de un artículo (la Tarifa tiene los suyos) quedan en su texto. Cada lectura anota,
de veinte en veinte, las leyes cuyo texto más reciente todavía no está dividido.

**Los reglamentos** (desde el 15 de diciembre de 2026). La Cámara publica aparte los reglamentos de las leyes federales
(`LeyesBiblio/regla.htm`, 151 ese día): una fila por reglamento con su texto vigente en `regley/` (PDF y Word) y su historia en
la misma celda del nombre (original, reformas, cantidades, fe de erratas, cada una con su archivo; si el nombre del archivo
no dice qué es, lo dice la etiqueta en cursivas de antes). No tienen página de reformas: la historia se guarda al leer la
lista. Entran a las mismas tablas con `tipo = 'reglamento'` y su clave es el nombre de su PDF (`reg_ladua`); la lista de
leyes ya no da por retirado lo que no es ley. Se leen en la misma lectura, solo si cambió (`leyes_otras_listas`), y una
falla de esa lista no tumba la de leyes. Su texto, sus artículos y sus documentos los baja el mismo custodio. Cada reglamento
se liga a la ley de nombre más largo contenido en el suyo, y su historia, que no trae títulos, al DOF por la nota de ese día
que lo nombra. Lectura real en workerd (15-dic-2026): 151 reglamentos, 292 documentos de su historia; el de la Ley Aduanera,
281 artículos; «comprobante fiscal digital» encuentra el artículo 37 del Reglamento del CFF y el 29 del CFF.

Rutas: `/api/v1/leyes` (la toma: la lista, con búsqueda sin acentos), `/api/v1/leyes/{clave}` (la ficha: textos, historia y su
DOF), `/api/v1/leyes/{clave}/texto` (el PDF tal cual, `?version=` para uno anterior, huella en `x-sha256`),
`/api/v1/leyes/{clave}/documentos/{archivo}`, `/api/v1/leyes/reformas` (lo más reciente de todas las leyes, filtrable por
fecha y tipo), `/api/v1/leyes/cobertura`, `/api/v1/leyes/{clave}/articulos`, `/api/v1/leyes/{clave}/articulos/{articulo}` (su
texto y cada reforma que lo tocó, con su entrada de la historia y su DOF) y `/api/v1/leyes/buscar` (todas las palabras, sin
acentos; una frase entre comillas, junta).

Lectura de verdad dentro de workerd, el 15 de diciembre de 2026 (arnés aislado con solo esta fuente, D1 y R2 locales, sin
reportar al pulso): la lista completa en 2.4 s (321 leyes, todas nuevas). Cuatro turnos del custodio: los textos de la LIGIE
(19.2 MB, 894 páginas), la LFT (4.2 MB, 457) y la Constitución (3.1 MB, 416); las historias de la LIGIE (22 entradas), la LFT
(55), la Constitución (287), el CFPC (16) y el CFF (94); y ocho documentos, entre ellos la imagen de la publicación original
de la LFT (14.9 MB, 101 páginas), la de la Constitución de 1917 (5.3 MB) y el ZIP del CFF de 1981 (14.4 MB). Turnos de 9 a
31 s. La copia de la LFT tiene la misma huella SHA-256 que el PDF bajado directo de la Cámara (`12f09393…a9acbf7`).

## La decimotercera fuente: los indicadores que publica el Diario Oficial

`dof-indicadores` (src/indicadores/). Lo que se necesita para un cálculo legal o fiscal, tal como lo publica el DOF, que es
la publicación con la que vale. Escalón 2: el observatorio no produce estos valores, los guarda y los muestra con su origen.

**Los indicadores del día.** El tipo de cambio para solventar obligaciones en dólares (el «FIX»), la UDI, la TIIE a 28, 91 y
182 días, la TIIE de fondeo, el CPP, el CCP y los demás que lista `dof.gob.mx/indicadores.php` (25 en total). La lectura
pide cada 15 minutos `sidof.segob.gob.mx/dof/sidof/indicadores/DD-MM-AAAA` (el mismo servicio del índice del DOF, en JSON,
unos 500 bytes). La historia sale de la consulta de cada indicador en `dof.gob.mx/indicadores_detalle.php`: un año completo
por consulta, cuatro consultas por minuto, del año en curso hacia atrás hasta 2003 (unas 600 en total, unas dos horas y
media). El robots.txt de dof.gob.mx no cierra esa página. El valor se guarda como lo escribe la fuente («6.5147%» en el
SIDOF, «10.439300» en la consulta histórica) y, aparte, el número.

**Los que vienen en el texto de una nota.** El INPC de cada mes y de cada quincena (INEGI; Banco de México hasta junio de
2011), la UMA de cada año (INEGI) y los salarios mínimos generales de cada zona (CONASAMI). Las notas ya están en el índice
del DOF (`dof_notas`); un índice parcial (`dof_notas_con_valores`) las encuentra sin recorrerlo. Su texto lo da el SIDOF en
`/dof/sidof/notas/nota/<código>`; el robots.txt de sidof.segob.gob.mx solo cierra `/CopiasCert`. Las páginas de las notas en
dof.gob.mx (`nota_detalle.php`) siguen sin leerse: su robots.txt lo pide. De cada nota se guarda la frase que dice el valor,
tal cual: «Con base en la segunda quincena de julio de 2018=100 el Índice Nacional de Precios al Consumidor del mes de
noviembre de 2026 es 148.176». Si una nota no trae el valor en una forma que se reconozca, queda con cero valores y se ve en
`/api/v1/indicadores/cobertura`; no se adivina. Tres notas por minuto y un solo turno a la vez: la resolución de los salarios
mínimos de 2026 pesa 1.6 MB y el SIDOF la entregó en casi dos minutos.

Formas que se leen, comprobadas con notas reales: INPC del Banco de México (DOF 10-01-2005, base segunda quincena de junio de
2002) y del INEGI (10-01-2018, base diciembre de 2010; 10-12-2026, base julio de 2018); UMA de 2018 y 2026; salarios mínimos
de 2026 (ZSMG 315.04, ZLFN 440.87, de los resolutivos, sin los profesionales). Las resoluciones de salarios mínimos de antes de
2019 (áreas A, B y C) se revisarán cuando el relleno del DOF llegue a ellas.

**Los cálculos.**
- `/api/v1/indicadores/actualizacion?desde=AAAA-MM&hasta=AAAA-MM`: el factor de actualización del artículo 17-A del CFF. INPC
  del mes anterior al más reciente entre el del mes anterior al más antiguo; el último publicado si aún no sale el que toca;
  nunca menor que 1; al diezmilésimo (se corta en el cuarto decimal y se da también el cociente completo). Si los dos INPC
  están publicados en bases distintas, no se calcula. Trae los párrafos del 17-A, de la biblioteca.
- `/api/v1/indicadores/recargos?anio=AAAA`: las tasas mensuales de recargos que fija la Ley de Ingresos de la Federación del
  año (prórroga y parcialidades), leídas del texto de su artículo, y la de mora según el artículo 21 del CFF (50 % más).

Rutas: `/api/v1/indicadores` (lo de hoy, y lo vigente de las notas), `/api/v1/indicadores/<clave>` (serie diaria),
`/api/v1/indicadores/<clave>/<AAAA-MM-DD>` (el que valía ese día), `/inpc`, `/uma`, `/salario-minimo`, `/cobertura`.

## Los avisos de reforma

`src/avisos/`. Cada nota del DOF que reforma, adiciona, deroga, modifica, expide o abroga una ley o un reglamento federal de
la biblioteca, o una fe de erratas, aclaración, sentencia o declaratoria que lo nombra, queda como aviso el mismo día en que el
DOF la publica. No espera a la Cámara: su compilación se actualiza días después.

**Cómo.** Cada minuto se revisan las notas de `dof_notas` que llegaron desde la última vez (cursor `visto_en, codigo`, hasta
5,000 por turno; así entran también las que baja el relleno hacia 2003). Un decreto cuenta solo si lo primero que hace es
cambiar algo («se reforman…», «se expide…», «se declaran reformadas…»): «se aprueba el informe…» o «se otorgan estímulos…»
citan una ley sin cambiarla. El título, sin acentos ni mayúsculas, se compara con el nombre de cada ley y reglamento vigente,
palabra completa; si un nombre está dentro de otro que también aparece, cuenta el más largo («Reglamento de la Ley Aduanera»,
no «Ley Aduanera»); dos entradas con el mismo nombre (un reglamento de 1972 y el que lo sustituyó) → la que no lleva año. Una
ley, un código o un reglamento de ley que se expide y la biblioteca aún no tiene queda como aviso «expide» con su nombre.

Probado con los 2,043 decretos, fes de erratas, aclaraciones, sentencias y declaratorias del índice guardado (2023–2026): 353
avisos. Los decretos que cambian algo y no dan aviso son de otros decretos, reglamentos interiores y reglamentos que la Cámara no
compila.

**Rutas.** `/api/v1/avisos` (JSON; `ley=lft,cff`, `tipo`, `desde`, `limite`) y `/api/v1/avisos.xml` (canal Atom para cualquier
lector de RSS). Y `/api/v1/dof/notas.xml`: cualquier búsqueda del DOF como canal Atom (`?q=norma oficial mexicana`).

## Comparar versiones, artículo por artículo

`src/leyes/schema_versiones.sql`, `src/leyes/versiones.ts`, `src/lib/diff.ts`. Cuando la Cámara publica un .doc nuevo de una
ley y se divide otra vez (`reemplazarArticulos`), antes de borrar los artículos que había se comparan con los nuevos: cada uno
que cambió (sin contar espacios), que es nuevo o que ya no está queda en `leyes_articulos_versiones` con su texto de antes y de
después (hasta 400 mil caracteres cada uno), y el paso en `leyes_cambios` con la última reforma de cada versión. Todo en la
misma transacción que el reemplazo.

La comparación es por párrafos (los iguales se reconocen enteros) y, dentro de cada párrafo cambiado, por palabras
(subsecuencia común más larga; si es demasiado grande, el párrafo va como reemplazo completo).

Desde el 15 de diciembre de 2026, que es cuando el observatorio guardó la primera versión de cada ley: no hay versiones
anteriores a esa fecha. Al publicar, ninguna ley había cambiado todavía.

Rutas: `/api/v1/leyes/cambios` (las más recientes de todas), `/api/v1/leyes/{clave}/cambios` y
`/api/v1/leyes/{clave}/articulos/{articulo}/versiones` (antes, después y lo que cambió). La ficha de un artículo trae
`versiones`.

## La Resolución Miscelánea Fiscal

`src/rmf/`. Cada publicación del DOF de la Miscelánea (la resolución de cada año, sus resoluciones de modificaciones, sus
anexos y aclaraciones), guardada tal cual, y su texto regla por regla.

**De dónde.** Las publicaciones salen del índice del DOF que ya guarda el observatorio (`dof_notas`; índice parcial
`dof_notas_rmf`), y llegan hacia atrás conforme el relleno del DOF baja a 2003. De cada una se pide su nota al SIDOF: la
resolución de cada año y casi todos los anexos traen un PDF aparte en dof.gob.mx (`/AAAA/SHCP/…pdf`; robots.txt no lo cierra),
que se guarda en R2 sin cambios, con su SHA-256, y se sirve en `/api/v1/rmf/archivos/{nota}/{n}`; las modificaciones traen su
texto en la nota. Si no trae ni uno ni otro, queda el ejemplar firmado del DOF.

**El texto.** Los PDF se leen con pdf.js (`unpdf` 2.2.3, versión fija): de cada trozo de texto su posición; los renglones a la
distancia de su letra (11 puntos con letra de 9) son un párrafo y un espacio mayor abre otro; entre páginas, el párrafo sigue
si no cerró en punto o en su fundamento, salvo que sea el título de la regla que empieza abajo. La Miscelánea para 2026 (666
páginas) sale en un segundo: 1,206 reglas, 1,205 con su título y todas con su ubicación (título, capítulo, sección).

**Las modificaciones.** Del resolutivo PRIMERO, qué reglas se reforman, se adicionan (con rangos: «11.4.1. a 11.4.10.») y se
derogan; y el texto que publica de cada una, tal cual, con sus «…» donde no cambia. Probado con la Primera y la Cuarta de 2026
y la Sexta de 2025: cada regla listada trae su texto y no sobra ninguno. El observatorio no arma un texto compilado: cada regla
muestra el texto de la resolución y debajo cada modificación como la publicó el DOF. Una regla adicionada con texto completo
entra a la lista del año.

**Los criterios del SAT** (`src/rmf/criterios.ts`, `src/rmf/schema_criterios.sql`). El Anexo 7 (criterios normativos,
«1/CFF/N») y el Anexo 3 (criterios no vinculativos sobre prácticas fiscales indebidas, «1/CFF/PI»; derogados «/NV») se leen
del texto que el custodio ya guardó de cada publicación. En enero sale la compilación completa (contenido y cuerpo: el cuerpo
empieza en el segundo «A. Vigentes»; los derogados, en «B. Derogados»); después, cada «Modificación al Anexo 7» publica solo los
criterios que adiciona, cambia o deroga, con «…» en lo demás. Cada año se arma con sus publicaciones en orden y se vuelve a armar
si cambian. Un número derogado se vuelve a usar («7/CFF/N» vigente y otro derogado): la llave es clave y estado. El PDF a veces
pega un criterio al origen del anterior («IV/95 Boletín de Normatividad 1 22/IVA/N …»): va aparte, salvo que lo cite el texto
(«el criterio normativo 7/CFF/N …»). 2026, contra el contenido de cada anexo: Anexo 7, 151 vigentes y 23 derogados (174 de 174);
Anexo 3, 74 y 7 (81 de 81); con las modificaciones de octubre y noviembre, 60/ISR/N y 29/CFF/N adicionados y 59/ISR/IVA/N
modificado. Rutas: `/api/v1/rmf/{anio}/criterios` (filtros `anexo`, `ley`, `estado`, `q`) y `/api/v1/rmf/{anio}/criterios/{clave}`
(«1-cff-n»; `estado=derogado` para el derogado).

Rutas: `/api/v1/rmf`, `/api/v1/rmf/{anio}`, `/api/v1/rmf/{anio}/reglas`, `/api/v1/rmf/{anio}/reglas/{regla}`,
`/api/v1/rmf/buscar` y `/api/v1/rmf/archivos/{nota}/{n}`. El custodio lee una publicación por minuto, de la más reciente a la
más antigua.

## Las sentencias de la Suprema Corte publicadas en el DOF

`src/sentencias/`. La Corte manda publicar en el DOF sus sentencias de acciones de inconstitucionalidad, controversias
constitucionales y declaratorias generales de inconstitucionalidad (669 en el índice guardado al 15-dic-2026, desde agosto de
2022, y más conforme el relleno del DOF baja a 2003). Cada minuto, hasta tres: el texto de su nota (SIDOF) se guarda en R2 en
párrafos; del título salen la instancia (Pleno, Salas), el tipo de asunto y el expediente (668 de 669); del encabezado,
promovente, demandados y ponente; del final, los puntos resolutivos (los ordinales antes del «Notifíquese» que precede a «Así
lo resolvió…»; así no se toman los de los votos particulares) y la votación, tal cual. Se marcan las que declaran la invalidez de
una norma y se ligan las leyes y reglamentos federales que nombran sus resolutivos (palabra completa; no cuenta la «Ley de
Vivienda del Estado de…» como la federal). Buscador en el texto completo.

**Lo que no.** El Semanario Judicial de la Federación (tesis y jurisprudencia: sjf2.scjn.gob.mx) y el buscador jurídico de la
Corte están detrás de un sistema contra robots (Incapsula): no se leen. El Tribunal Federal de Justicia Administrativa no publica
sus jurisprudencias en el DOF.

Rutas: `/api/v1/sentencias` (`q`, `tipo`, `ley`, `invalida`, `desde`, `hasta`), `/api/v1/sentencias/{nota}` y
`/api/v1/sentencias/{nota}/texto`.

## Las tesis del Tribunal Federal de Justicia Administrativa

`src/tfja/`. De la Revista mensual del TFJA (tfja.gob.mx, páginas de la IX y la VIII época; robots.txt no las cierra), solo
las tesis: jurisprudencias («JURISPRUDENCIA NÚM. IX-J-2aS-84», con su materia después de la clave), precedentes de la Sala
Superior («IX-P-SS-486») y criterios aislados de las salas regionales y especializadas («IX-CASR-11ME-3», «VIII-CASE-3CE-44»),
con su materia y su sala antes de la clave. De cada una: órgano, materia, rubro (lo que va antes del primer «.-»), texto y datos
(la aprobación, el juicio, la votación y sus precedentes, tal cual). Una clave sola también aparece en las listas de
precedentes: solo es tesis si la sigue un rubro en mayúsculas. Se quitan las cabezas y pies de página («Revista Núm. 46,
Noviembre 2025 33», «32Tribunal Federal…», «PLENO Precedente»), se unen los párrafos que la página partió y los guiones de fin
de renglón; se deja de leer en los acuerdos, las tesis del Poder Judicial Federal o los índices. Cada número se coteja con su
propio índice (Sexta Parte): noviembre de 2025, 27 de 27; marzo de 2022, 73 de 73; diciembre de 2018, 50 de 50.

**Lo que no se hace.** La Revista lleva el aviso «Se prohíbe la reproducción parcial o total»: las tesis son texto judicial
(LFDA art. 14, fr. VIII) y se publican; la Revista y su PDF, no (de cada número solo su huella SHA-256 y la liga oficial).
Decisión de David, 16 de diciembre de 2026.

Rutas: `/api/v1/tfja`, `/api/v1/tfja/tesis` (filtros `tipo`, `epoca`, `organo`, `materia`, `q`), `/api/v1/tfja/tesis/{clave}`
y `/api/v1/tfja/revistas`.

## Las leyes de los estados

`src/estatales/`, `src/leyes/docx.ts`. De cada congreso estatal, su lista de leyes vigentes, el archivo de cada ley tal como lo
publica (Word o PDF, guardado en R2 con su SHA-256) y su texto artículo por artículo, con el mismo divisor de las leyes federales
(`src/leyes/articulos.ts`). Cada minuto: la lista de un estado si tiene más de 6 horas, y hasta 16 leyes pendientes de estados distintos, cuatro a la vez, sin
empezar una nueva pasados 45 segundos (nuevas o con
otra fecha de reforma o con otro archivo). El tipo de archivo se reconoce por sus primeros bytes (Word 97, .docx o PDF), no por
su extensión. Lector de .docx propio: ZIP a mano y `DecompressionStream("deflate-raw")`; del XML, párrafos, tablas con su marca,
sin el código de los campos ni el texto borrado.

**Nuevo León** (H. Congreso; robots.txt «Allow: /»): leyes, códigos y reglamentos, 180 entre ellos la Constitución. Probado con
la Constitución (215 artículos), la Ley de Educación (215) y el Código Civil (3,087). Las notas de reforma de Nuevo León
(«REFORMADO, P.O. …») quedan en el texto, como las publica el Congreso.

**Ciudad de México** (Congreso de la Ciudad, «Marco Legal de la CDMX»; su robots.txt lleva a un dominio con certificado
inválido y no se puede leer, así que no cierra nada): 178 leyes y códigos, solo en PDF, cada una con la fecha de su última
reforma en la Gaceta Oficial. La Consejería Jurídica guarda sus leyes en `/images/`, que su robots.txt cierra: no se usa. La
Constitución de la Ciudad no está en esa lista. Los PDF del Congreso repiten en cada página el nombre de la ley y del Instituto
de Investigaciones Legislativas: el lector de PDF quita lo que se repite arriba o abajo en la mitad de las páginas o más (sin
punto final y sin ser un artículo) y los números de página. Ley de Cultura Cívica: 138 artículos, sin encabezados.

**Jalisco** (Biblioteca Virtual del H. Congreso; sin robots.txt): su «Listado Completo» en una página ISO-8859-1 (se lee como
Windows-1252), por secciones: Constitución, 10 códigos, 179 leyes, 133 leyes de ingresos municipales y 123 reglamentos (446),
cada uno con Word, PDF y fecha de última modificación (dd/mm/aaaa). La Constitución: 125 artículos. Las claves de nombres de
más de 90 letras llevan una huella del nombre completo (las leyes de ingresos de un municipio solo difieren en el año).

**Otros 26 estados con un lector común** (`src/estatales/tablas.ts`, `src/estatales/congresos.ts`): la mayoría de los congresos
publica sus leyes en una tabla (una fila por ley con sus archivos y fechas) o en bloques (un título y debajo sus archivos). El
lector toma de cada fila o bloque el nombre, el primer Word y el primer PDF (nunca el historial de reformas; también ligas en
`javascript:PDF('…')`, `goToUrl('…')` o dentro del visor de Office) y la fecha más reciente (la última reforma va después de la
publicación; formas `aaaa-mm-dd`, `dd/mm/aaaa`, `04/Septiembre/2018`, `6 de marzo de 2026`, `12 Oct 2026`). Donde la fecha
de la lista es solo la de publicación no se toma (Baja California Sur, Chihuahua, Guerrero, Nayarit, Querétaro, Zacatecas).
Revisados el 16 de diciembre de 2026, con su robots.txt:

| Estado | Fuente oficial | Leyes en la lista | Archivo |
|---|---|---|---|
| Aguascalientes | H. Congreso, «Leyes» | 179 | Word y PDF |
| Baja California | H. Congreso: «Leyes vigentes» y, con el selector de la misma página (que la vuelve a mandar con su estado), la Constitución y los códigos | 171 | Word y PDF |
| Baja California Sur | H. Congreso, «Leyes» (la tabla viene dos veces) | 167 | Word |
| Campeche | Legislación del H. Congreso (`legislacion.`; el sitio principal cierra todo a los robots y no se usa) | 179 | PDF |
| Chiapas | H. Congreso, «Legislación vigente» | 147 | PDF |
| Chihuahua | H. Congreso, Biblioteca: Constitución, 8 códigos y 178 leyes en 36 páginas | 187 | Word y PDF |
| Durango | H. Congreso, «Legislación estatal» | 154 | Word y PDF |
| Guanajuato | H. Congreso: Constitución (la fila más reciente de su historial de reformas), leyes y códigos. Su robots.txt cierra `/uploads` de su propio servidor; los archivos que su lista liga están en otro servidor (`congreso-gto.s3.amazonaws.com`) sin robots.txt: se leen | 116 | Word y PDF |
| Guerrero | H. Congreso: leyes orgánicas, ordinarias y códigos | 157 | PDF |
| Hidalgo | H. Congreso, acervo de leyes | 156 | Word y PDF |
| Estado de México | Legistel, el portal de legislación del Gobierno del Estado: Constitución, leyes y códigos (no responde desde la red del Mac del observatorio; se espera que sí desde Cloudflare) | 256 | Word y PDF |
| Michoacán | H. Congreso, «Leyes» (3 páginas) | 157 | PDF |
| Morelos | Marco Jurídico de la Consejería Jurídica del Gobierno del Estado (el sitio del Congreso no liga sus leyes); su lista pagina en desorden y muestra 136 de sus 142 leyes | 147 | Word y PDF |
| Nayarit | H. Congreso, «Legislación estatal» (sin las abrogadas; nombres al derecho: «Archivos… (Ley de)» → «Ley de Archivos…») | 162 | Word y PDF |
| Oaxaca | H. Congreso, «Legislación estatal» | 223 | PDF |
| Puebla | Orden Jurídico Poblano (Gobierno del Estado); el sitio del Congreso cierra el paso a los robots | 157 | PDF |
| Querétaro | Legislatura: Constitución, leyes y códigos | 118 | PDF |
| Quintana Roo | H. Congreso, su lista en CSV (solo las vigentes) | 283 | PDF |
| Sinaloa | Gaceta Parlamentaria del H. Congreso: su servicio de leyes (POST `/api/obtenerLeyes`, el mismo que usa su página); archivos en el puerto 3001 | 173 | Word y PDF |
| Sonora | H. Congreso, el servicio público de su página (JSON; robots.txt «Disallow:» vacío) | 264 | Word y PDF |
| Tabasco | H. Congreso, «Leyes» | 194 | PDF |
| Tamaulipas | H. Congreso: Constitución, leyes, códigos y reglamentos (nombres al derecho: «…, Ley para la» → «Ley para la …») | 298 | Word |
| Tlaxcala | H. Congreso, «Legislación» | 202 | Word y PDF |
| Veracruz | H. Congreso: Constitución, leyes y códigos | 237 | PDF |
| Yucatán | H. Congreso: Constitución, códigos y leyes (solo las vigentes) | 383 | Word y PDF |
| Zacatecas | H. Congreso: Constitución, códigos y leyes (ISO-8859-1) | 153 | Word y PDF |

Cuidados del lector: si una página de la lista falla, falla toda la lectura (una lista a medias haría parecer retiradas las leyes
que faltan); si una lista llega con más de la cuarta parte de las leyes guardadas de menos, no se retira ninguna y queda el error a
la vista; una ley que la lista trae dos veces se queda con su reforma más reciente; cada 30 días se vuelve a bajar cada ley (si el
archivo es el mismo solo se anota), para ver una reforma aunque el congreso cambie el archivo sin cambiar su liga ni su fecha; y
las leyes pendientes se leen por turnos entre estados, la más reciente de cada uno primero.

**Lo que falta (3).** San Luis Potosí: su sitio pone una protección contra robots (no se rodea). Colima: su página de leyes no
trae la lista. Coahuila: su lista se arma con formularios en una aplicación Java (solo da 5 de 480 sin ellos) y su servidor
rechaza (403) esa paginación fuera del navegador: no se rodea. El Orden Jurídico Nacional (Secretaría de Gobernación) tiene
las leyes de todos los estados, pero sus reformas más recientes son de 2024: no se usa como fuente de leyes vigentes.

Rutas: `/api/v1/estados`, `/api/v1/estados/{estado}`, `/api/v1/estados/{estado}/leyes/{clave}`, `…/archivo`,
`…/articulos/{articulo}` y `/api/v1/estados/buscar`.

## Producción

Desplegado el 6 de diciembre de 2026 con autorización del CEO: las tablas de `src/fuentes/schema.sql`,
`src/aeronaves/schema.sql` y `src/focos/schema.sql` en la base `datosmexico-api-plataforma`, y el Worker desde `main`.

- **Focos de calor** lee desde ese día: no pide llave.
- **El municipio de cada foco** está en producción desde las 21:46 UTC de ese mismo día: se aplicó
  `src/focos/migracion-municipios.sql` a la base y después se desplegó el Worker que lo escribe. Los focos ya guardados
  recibieron su municipio solos, en dos lecturas.
- **La copia de Cloudflare.** Los archivos de la fuente terminan en `.csv`, y la red de Cloudflare guarda copia de esa
  extensión hasta dos horas cuando el servidor no dice otra cosa. El primer día el Worker recibió así una versión vieja de un
  archivo quince minutos después de haber leído la nueva. Desde entonces pide siempre a la fuente (`cache: "no-store"`) y no
  retrocede a una versión con fecha anterior a la que ya tiene. Vale para toda fuente cuyo archivo tenga una extensión de
  las que Cloudflare guarda por omisión.
- **ECOBICI** lee desde el 7 de diciembre de 2026 a las 04:41 UTC, sin llave, y está en clase DPM desde las 05:42 UTC de ese
  día. El disparador de cada minuto llega a Cloudflare unos 16 segundos tarde. Desde las 16:36 UTC de ese día las lecturas
  se reparten desde que llega: caen en los segundos 16, 35 y 54, con 19 a 22 segundos entre una y otra (antes caían en 16,
  20 y 40, con un peor intervalo de unos 37 segundos), y la API dice cuándo el sistema está cerrado. Falta ver el cierre
  de las 00:30 con este código.
- **Barcos en el puerto de Veracruz** lee desde el 7 de diciembre de 2026 a las 22:50 UTC, sin llave. La primera lectura
  guardó 22 buques, 2,095 escalas y 8,694 movimientos en 8 segundos, y el Worker se conecta sin problema al servidor del
  puerto desde la red de Cloudflare. En los primeros 25 minutos una lectura de cinco falló con un 525 (el saludo cifrado con
  el servidor del puerto no se completó); de ahí el reintento. Falta medir, con días de lecturas, cuánto tarda el puerto en
  capturar cada movimiento.
- **Aeronaves, día por día** está en producción desde el 7 de diciembre de 2026. La receta de GitHub publicó a mano los días
  5 y 6 de diciembre (2 minutos cada corrida) y la fuente recogió el del 6 a las 05:30 UTC, 5.5 horas después de cerrar el
  día. La primera corrida programada es la del 8 de diciembre a las 04:40 UTC.
- **Aeronaves** sigue apagada, y con ella la novena fuente: no hay llave de adsb.lol y, por decisión del CEO (8 de diciembre
  de 2026), no se pide. Sin ella la fuente no se consulta. `aeronaves-entrega` quedó declarado en el pulso; su declaración dice «apagado».
- **El tablero nacional de vuelos** (la décima fuente) está en producción desde el 9 de diciembre de 2026 a las 01:56 UTC,
  sin llaves. Lee solo mientras alguien mira. En su primera vez, ASUR y OMA quedaron leídos en un minuto y GAP en ocho; en
  once minutos, 25 lecturas y 499 pedidos sin una falla. `vuelos-asur-entrega` quedó declarado en el pulso con su primer
  reporte y esa hora salió fuera de clase: el tablero de Veracruz dio por despegado un vuelo 13 minutos después de la hora
  que él mismo le puso. Desde las 02:23 UTC de ese día el tope de pedidos se reparte por lo que cuesta de verdad cada aeropuerto, y el primer llenado completo toma cerca de un minuto.

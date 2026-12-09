# El conector para asistentes

`https://api.datosmexico.org/mcp`

El observatorio nació para responder preguntas de la gente con datos públicos. Cada vez más, la gente se las hace a un
asistente de inteligencia artificial. El conector es la puerta por la que un asistente le pregunta al observatorio mientras
contesta: no adivina ni recuerda, viene y lee.

Habla **Model Context Protocol (MCP)**, el protocolo abierto con que los asistentes consultan fuentes externas. Es de solo
lectura, no pide llave y no guarda nada de quien pregunta. El código está en [`src/mcp/`](../src/mcp).

## Cómo se conecta

En el asistente, se agrega un servidor MCP remoto (algunos lo llaman «conector personalizado») con esta dirección:

```
https://api.datosmexico.org/mcp
```

Sin autenticación. Transporte: HTTP con respuesta JSON («Streamable HTTP»).

## Las cuatro herramientas

| Herramienta | Qué hace | De dónde sale |
|---|---|---|
| `buscar_datos` | Dice qué rutas de la API responden a una pregunta, con sus parámetros. Sin pregunta, da la lista de temas. | El documento que la propia API publica (`/openapi.json`). Una ruta nueva aparece aquí al desplegarse: no hay una segunda lista que mantener. |
| `consultar` | Lee una ruta de la API y devuelve lo que la ruta dice, con la dirección exacta para citarla. | Cualquier ruta de lectura bajo `/api/v1/` o `/dpm/v1/`, salvo las cerradas (abajo). |
| `lugares_cerca` | Establecimientos de un tipo (hospitales del sector público, farmacias, escuelas, museos…) alrededor de un punto, del más cercano al más lejano, con su dirección y su distancia. | El directorio del INEGI (DENUE), con su edición. |
| `bicicletas_cerca` | Las cicloestaciones de ECOBICI más cercanas a un punto, con las bicicletas y los anclajes libres que tienen ahora, y de hace cuántos segundos es el dato. | La lectura de ECOBICI que el observatorio toma cada 20 segundos. |

Ninguna inventa ni calcula un dato: cada una lee una ruta que ya existe y devuelve lo que la ruta dice, con su fuente y su
fecha. Lo que agregan es elegir, acotar y ordenar, para que la respuesta le quepa a un asistente.

**Una respuesta larga se acota y se dice.** Lo que pasa de 20 mil caracteres pierde el final de sus listas, y la respuesta
dice de cuál lista, cuántos elementos tenía y cuántos se incluyeron. Nunca se cambia un valor: o se entrega o se dice que
quedó fuera.

**Un argumento que no sirve se le dice a quien llama**, con todas sus letras, para que corrija: una latitud fuera de México,
una ruta que no existe, un tipo de establecimiento que el clasificador no tiene.

## Lo que el conector no ofrece, y por qué

- **Rutas con nombres de personas.** El padrón de servidores públicos de la Ciudad de México es información pública y sigue
  en la API, pero por el conector solo se consultan sus agregados (estadísticas, sectores, puestos). La búsqueda de una
  persona por su nombre no se ofrece por aquí: `/api/v1/personas`, `/api/v1/nombramientos`, la lista y la ficha de
  `/api/v1/servidores` y la exportación. *Decisión prudente tomada al construirlo; abrirlas es decisión del CEO.*
- **Rutas de operación** (`/api/v1/admin`, `/dpm/v1/admin`, `/api/v1/auth`) y la tabla de práctica de un curso (`/api/v1/demo`).
- **Escribir.** No hay ninguna herramienta que cambie nada.

## `lugares_cerca`: cómo busca

La ruta de la API que busca alrededor de un punto (`/api/v1/denue/unidades/cerca`) solo usa un índice cuando recibe un código
de actividad exacto, de seis dígitos. Con un código más corto, con solo un nombre o sin filtro, recorre los 6.1 millones de
establecimientos del directorio (comprobado contra la base el 8 de diciembre de 2026 con `EXPLAIN QUERY PLAN`).

Por eso la herramienta **siempre busca por códigos exactos**. Quien llama los da en `actividades`, o da palabras en `tipo`
(«hospitales del sector público») y la herramienta las resuelve contra el clasificador del propio directorio: las
actividades cuyo nombre tiene todas esas palabras. Si no coincide ninguna, o coinciden más de seis, lo dice y da las opciones.

Con el código exacto, la base usa un índice por código y posición (`idx_ue_act_pos`, en
[`src/denue/indices.sql`](../src/denue/indices.sql)): lee solo los establecimientos de esa actividad que caen en la franja de
latitud del cuadro. Se creó el 8 de diciembre de 2026, al ver lo que tardaba sin él. La ruta pública, medida contra
producción ese día:

| Búsqueda | Antes del índice | Con el índice |
|---|---|---|
| Hospitales generales del sector público (2,775 en el país), a 2 km | 0.3 s | 0.14 s |
| Farmacias sin minisúper (67,919), a 5 km | 3.5 s | 0.19 s |
| Tiendas de abarrotes (682,918, la actividad más abundante), a 500 m | 18 s | 0.27 s |

Sobre el orden: la ruta toma como mucho 20 mil establecimientos del cuadro alrededor del punto antes de ordenarlos. Si de lo
pedido no hay más de 20 mil en todo el país, ese tope no se puede alcanzar y se busca de una vez en todo el radio. Si hay
más, se busca primero a 2 kilómetros como mucho, y el radio solo crece si ahí no hubo suficientes. De la actividad más
abundante del país hay 4,754 establecimientos a 5 kilómetros del Zócalo: lejos del tope.

**Lo que sigue lento, y no es del conector.** La ruta pública de cercanía, cuando se le pide sin código exacto (un código
corto, solo un nombre o nada), todavía recorre todo el directorio. Pero casi nadie la pide así: en siete días, 11 de las
consultas más pesadas, menos del 1 % de las filas leídas. Lo que carga la base del directorio es otra ruta, la del listado
(`/api/v1/denue/unidades`): buscar por nombre (`q`) y por código corto (`codigo_act` de menos de seis dígitos) recorre los
6.1 millones de filas, dos veces por pedido (la cuenta y la página). Medido el 8 de diciembre de 2026 con
`wrangler d1 insights`: en siete días, el 54 % de las filas leídas fue de códigos cortos y el 34 % de nombres; en las últimas
24 horas, el 88 % fue de nombres. Varias seguidas dejan la base sin responder unos segundos («D1 DB is overloaded»). Un índice
por posición no arregla eso y no se creó.

El directorio dice dónde está cada establecimiento. No dice si está abierto ahora ni si atiende urgencias, y la herramienta
lo repite en cada respuesta.

## Qué se cuenta y qué no se guarda

Cada llamada a una herramienta se anota una vez, cuando ocurre: **cuándo fue, qué herramienta, cómo se llama a sí mismo el
programa que llamó y si la herramienta entregó datos**. Se publica en
[`/api/v1/uso/conector`](https://api.datosmexico.org/api/v1/uso/conector).

- **Los argumentos no se guardan nunca.** Pueden traer la ubicación de una persona («cerca de mí»). Se usan para responder
  y se olvidan: no se escriben en ninguna tabla ni en la bitácora del servidor.
- **La unidad es la llamada.** No es un número de personas ni de preguntas: una pregunta puede traer varias llamadas.
- **Nadie verifica quién llama.** El conector es público y cualquier programa puede usarlo; el nombre del cliente es lo que
  el programa dice de sí. Por eso esta cuenta no se suma con las lecturas de asistentes (`/api/v1/uso/asistentes`), que son
  visitas que Cloudflare verifica.
- **Las comprobaciones del propio observatorio no se cuentan**: las que se presentan como `datos-mexico-verificacion`.

## Cupos

Por dirección de internet y por minuto: 600 mensajes al conector; 120 llamadas a `buscar_datos` y a `consultar`, 60 a
`bicicletas_cerca`, 30 a `lugares_cerca`. La ruta que elige quien llama con `consultar` gasta además el cupo de esa ruta para
su dirección, igual que si la pidiera directo. Lo que una herramienta lee por su cuenta ya se cobró en su propio cupo y no
gasta el de ninguna ruta. Sin cupo, la herramienta lo dice y pide esperar unos segundos.

## El protocolo

Sigue la revisión vigente de la especificación, **2026-07-28**, leída de
[modelcontextprotocol.io](https://modelcontextprotocol.io/specification/2026-07-28) y de su esquema oficial el 8 de
diciembre de 2026.

- **Sin estado.** Cada pedido trae su versión del protocolo y las capacidades de quien pide en `_meta`, y se valida solo. No
  hay sesiones ni flujos abiertos: un mensaje por pedido, una respuesta JSON por mensaje.
- `server/discover`, `tools/list` y `tools/call`. La lista de herramientas va siempre en el mismo orden y se puede guardar
  una hora.
- **Las cabeceras repiten el cuerpo** (`MCP-Protocol-Version`, `Mcp-Method`, `Mcp-Name`) y se comprueba que digan lo mismo.
- **Los errores, con el código que manda la especificación**: versión que no se habla, 400 y `-32022` con las que sí; cabecera
  que falta o difiere, 400 y `-32020`; campo obligatorio que falta, 400 y `-32602`; método que no existe, 404 y `-32601`.
- **Clientes de revisiones anteriores** (2025-11-25, 2025-06-18, 2025-03-26), que abren con `initialize`: se atienden en la
  misma dirección. Tampoco a ellos se les guarda sesión; el identificador que reciben en el saludo solo lleva el nombre con
  que se presentaron, para la cuenta.
- GET y DELETE: 405. Un origen de navegador que no es una dirección: 403.

Cómo se comprobó:

1. **Contra el esquema oficial.** Lo que el conector devuelve se revisó con el compilador de TypeScript contra las
   interfaces de `schema.ts` de las cuatro revisiones (`DiscoverResult`, `ListToolsResult`, `CallToolResult`,
   `InitializeResult`, `JSONRPCErrorResponse`). Así apareció que el `id` de un pedido no puede ser `null`.
2. **Con el cliente oficial.** El SDK de TypeScript de MCP (1.24.3) se conectó al conector corriendo en el motor de
   Cloudflare en local: saludo, lista, llamadas, `ping` y cierre, sin errores. Ese SDK habla hasta 2025-11-25; de la
   revisión vigente no había cliente oficial a la mano y se probó con pedidos escritos a mano según la especificación.
3. **Con los datos reales.** Las herramientas se corrieron contra la API de producción, solo leyendo.
4. `pruebas/conector.test.mjs`: 45 pruebas contra el Worker completo en memoria.

## Probarlo a mano

```sh
curl -s https://api.datosmexico.org/mcp \
  -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' \
  -H 'mcp-protocol-version: 2026-07-28' -H 'mcp-method: tools/call' -H 'mcp-name: lugares_cerca' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{
        "name":"lugares_cerca",
        "arguments":{"latitud":19.4326,"longitud":-99.1332,"tipo":"hospitales del sector público","limite":3},
        "_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28",
                 "io.modelcontextprotocol/clientCapabilities":{},
                 "io.modelcontextprotocol/clientInfo":{"name":"datos-mexico-verificacion","version":"1"}}}}'
```

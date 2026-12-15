-- Quién usa el observatorio, versión 2: las personas que reciben un dato en vivo también se cuentan.
--
-- Hasta aquí solo se contaba a quien recibía ECOBICI. Ahora también a quien se conecta a una entrega en vivo (el clima, el
-- tablero de vuelos, las aeronaves). Para decirle al pulso a quién contar (el protocolo cuenta a quien recibió «al menos un
-- dato en clase»), de cada huella se anota qué datos recibió, y del día cerrado queda cuántas personas hubo con cada
-- combinación de datos. De nadie se guarda nada nuevo: la huella sigue siendo la misma y se borra igual al cerrar el día.
--
-- Base: datosmexico-api-plataforma. Se aplica una sola vez, después de `schema.sql`, y antes de publicar el código que la usa:
-- el código anterior sigue funcionando con estas columnas (lo que anota queda marcado como ECOBICI, que es lo que contaba).

-- Qué datos recibió la huella: suma de marcas, una por dato, en el orden de `DATOS_CONTADOS` (src/uso/personas.ts).
-- 1 = ecobici-estaciones, 2 = clima-entrega, 4 = vuelos-asur-entrega, 8 = aeronaves-entrega.
ALTER TABLE uso_personas ADD COLUMN datos INTEGER NOT NULL DEFAULT 1;

-- Del día cerrado: cuántas personas hubo con cada combinación de datos ({"1": 12, "3": 2, "2": 5}: 12 solo ECOBICI, 2 ECOBICI y
-- clima, 5 solo clima). Son conteos, no huellas.
ALTER TABLE uso_dias ADD COLUMN combinaciones TEXT;
-- Lo que se le dijo al pulso: cuántas personas y por cuáles datos (lista JSON). `personas` sigue siendo el total del día.
ALTER TABLE uso_dias ADD COLUMN reportadas INTEGER;
ALTER TABLE uso_dias ADD COLUMN datos TEXT;

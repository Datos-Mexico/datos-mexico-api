-- Avisos de reforma por correo (src/avisos/correo.ts). Base APARTE de la plataforma: D1 datosmexico-newsletter (la del boletín),
-- porque guarda datos personales (el correo). Aviso de privacidad: https://datosmexico.org/privacidad#avisos

-- Cada suscripción: un correo y una ley (o '*', todas). Los tokens se guardan como su SHA-256.
CREATE TABLE IF NOT EXISTS avisos_suscripciones (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  correo TEXT NOT NULL,                          -- en minúsculas
  ley TEXT NOT NULL,                             -- la clave de la ley (leyes.clave en la plataforma) o '*'
  estado TEXT NOT NULL CHECK (estado IN ('pendiente', 'confirmado', 'baja')),
  token_confirmar TEXT,                          -- huella del token de la liga de confirmación (se borra al usarse)
  token_baja TEXT NOT NULL,                      -- huella del token de la última liga de baja enviada
  consentimiento_en TEXT NOT NULL,               -- cuándo aceptó el aviso de privacidad (la casilla del formulario)
  creada_en TEXT NOT NULL,
  confirmada_en TEXT,
  baja_en TEXT,
  ultimo_envio_confirmacion TEXT,
  envios_confirmacion INTEGER NOT NULL DEFAULT 0, -- en el día del último envío (a lo más 3 al día)
  avisado_hasta TEXT,                            -- el último aviso revisado: «visto_en|nota»
  UNIQUE (correo, ley)
);
CREATE INDEX IF NOT EXISTS avisos_suscripciones_estado ON avisos_suscripciones (estado, avisado_hasta);
CREATE INDEX IF NOT EXISTS avisos_suscripciones_confirmar ON avisos_suscripciones (token_confirmar);
CREATE INDEX IF NOT EXISTS avisos_suscripciones_baja ON avisos_suscripciones (token_baja);

-- Cada correo de aviso enviado: a qué suscripción, qué notas y cómo salió.
CREATE TABLE IF NOT EXISTS avisos_envios (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  suscripcion INTEGER NOT NULL,
  avisos TEXT NOT NULL,                          -- los códigos de las notas del DOF, separados por coma
  enviado_en TEXT NOT NULL,
  resultado TEXT NOT NULL
);

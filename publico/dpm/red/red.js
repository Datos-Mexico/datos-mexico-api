'use strict';
/*
 * La red de un sistema (boceto). Una sola página para cualquier sistema adherido al Protocolo DPM: se le dice cuál con
 * `?sistema=<id>` y dibuja, tejido como neuronas, cómo nacen sus datos y cómo llegan al pulso.
 *
 *  - Todo sale del pulso (api.datosmexico.org/dpm/v1): la ficha del sistema y de cada dato (fuente, vía, relojes, clase),
 *    la serie (lo que el pulso contó minuto a minuto) y, de cada dato, su toma pública si la declaró.
 *  - Cada dato es una neurona. Sus dendritas llevan un punto por cada registro que su toma publica ahora; si no tiene
 *    toma (o trae muy pocos registros), un punto por cada observación que el pulso le contó en la última hora.
 *  - En su axón van los tres relojes del protocolo: el de la fuente, la peor espera de la última hora y la comprobación
 *    de su cara pública. El anillo del cuerpo es su clase.
 *  - Cada luz es una observación que el pulso recibió de ese dato en el último minuto que terminó de contar (se ve con
 *    dos o tres minutos de retraso). Sale de un punto, cruza los relojes, pasa por el sistema y llega al pulso.
 *    Nada se mueve a un ritmo que no se haya medido.
 *  - A la derecha del pulso, tenues, los demás sistemas del protocolo; tocar uno abre su red.
 * Solo lee mientras la pestaña está a la vista: el pulso una vez por minuto, las tomas al abrir y cada diez minutos.
 */
(() => {
  const PULSO = 'https://api.datosmexico.org/dpm/v1';
  const TINTA = { 'datos-mexico': '#1aa454', 'bpm-stream': '#cb271e', networkalert: '#6a55e0', indepar: '#b0703f', reparacdmx: '#1677d2', 'flujo-actuarial': '#c0267a' };
  const NEGRO = '#0A0A0A', VERDE = '#0a5c30', TAU = Math.PI * 2;
  const MONO = '"JetBrains Mono", ui-monospace, monospace', SANS = 'Inter, system-ui, sans-serif';
  const CLASE = { DPMS: 'por milisegundo', DPS: 'por segundo', DPM: 'por minuto', 'fuera-de-clase': 'sin sigla', 'sin-ventana': 'sin datos en la última hora' };
  // Protocolo 0.12.0: un dato más lento que un minuto no es una falla; se dice con su cadencia, y si está al día con su fuente.
  // Solo se nombra aparte lo que sí le falta: el reloj de su fuente, su comprobación, o que la comprobación no coincida.
  const LE_FALTA = { 'sin-cota': 'falta el reloj de su fuente', 'sin-comprobacion': 'falta su comprobación', comprobacion: 'su comprobación no coincide' };
  const claseDe = (d) => d.clase !== 'fuera-de-clase' ? (CLASE[d.clase] ?? d.clase ?? '') : LE_FALTA[d.motivo] ?? (d.cadencia ? d.cadencia.texto + (d.al_dia ? ' · al día' : '') : CLASE[d.clase]);
  const TOPE_DE_PUNTOS = 3000, TOPE_DE_LUCES = 520, VIAJE = 3400;

  // ——— lo que una toma publica ahora: el arreglo de registros más largo que traiga
  const ROTULOS = ['nombre', 'titulo', 'name', 'title', 'estacion', 'lugar', 'aerolinea', 'buque', 'plataforma', 'afore', 'aparato', 'set', 'clave', 'id'];
  const VALORES = ['magnitud', 'bicis', 'bicis_disponibles', 'valor', 'total', 'pulsos', 'temperatura', 'personas', 'frp', 'eslora', 'lecturas', 'recursos_administrados_mdp', 'precio', 'n'];
  function registrosDe(json) {
    let mejor = [];
    const ver = (o, n) => {
      if (Array.isArray(o)) { if (o.length > mejor.length && o.every((x) => x && typeof x === 'object' && !Array.isArray(x))) mejor = o; if (n < 3) o.slice(0, 30).forEach((x) => ver(x, n + 1)); }
      else if (o && typeof o === 'object' && n < 3) Object.values(o).forEach((v) => ver(v, n + 1));
    };
    ver(json, 0);
    return mejor.map((r) => {
      const esFecha = (x) => typeof x === 'string' && /^\d{4}-\d{2}(-\d{2})?/.test(x);
      const kr = ROTULOS.find((k) => typeof r[k] === 'string' && r[k]) ?? Object.keys(r).find((k) => typeof r[k] === 'string' && r[k].length > 1 && r[k].length < 60 && !esFecha(r[k])) ?? Object.keys(r).find((k) => esFecha(r[k]));
      const kf = Object.keys(r).find((k) => k !== kr && esFecha(r[k])); // un registro con fecha la lleva en su nombre: «banamex · 1997-12»
      const kv = VALORES.find((k) => Number.isFinite(r[k])) ?? Object.keys(r).find((k) => Number.isFinite(r[k]) && r[k] > 0 && !/lat|lon|lng|id|_ms|año|anio/i.test(k));
      // Lo que el registro dice de sí mismo, tal como se publica: sus campos sencillos (texto corto o número), hasta doce.
      const campos = Object.entries(r).filter(([k, v]) => k !== 'id' && ((typeof v === 'string' && v !== '' && v.length <= 80) || Number.isFinite(v))).slice(0, 12);
      const marca = kr !== 'marca' && typeof r.marca === 'string' && r.marca ? ` ${r.marca}` : ''; // «lavadora Samsung»
      return { nombre: kr ? `${String(r[kr])}${marca}${kf ? ` · ${String(r[kf]).slice(0, 7)}` : ''}` : '', valor: kv ? Number(r[kv]) : 1, que: kv ?? '', campos };
    });
  }

  // Una toma puede ser JSON o una tabla en CSV (un conjunto de datos publicado como archivo): se lee como texto y se entiende después.
  const pedirTexto = async (url, ms = 12000) => { const corta = new AbortController(), t = setTimeout(() => corta.abort(), ms); try { const r = await fetch(url, { cache: 'no-store', signal: corta.signal }); return r.ok ? await r.text() : null; } catch { return null; } finally { clearTimeout(t); } };
  const celdas = (linea) => { const c = []; let v = '', dentro = false; for (let i = 0; i < linea.length; i++) { const k = linea[i]; if (dentro) { if (k === '"') { if (linea[i + 1] === '"') { v += '"'; i++; } else dentro = false; } else v += k; } else if (k === '"') dentro = true; else if (k === ',') { c.push(v); v = ''; } else v += k; } c.push(v); return c; };
  function deCsv(texto) {
    const lineas = texto.split(/\r?\n/).filter((l) => l.trim() !== '');
    if (lineas.length < 2 || !lineas[0].includes(',')) return null;
    const cab = celdas(lineas[0]).map((c) => c.trim());
    return lineas.slice(1).map((l) => { const v = celdas(l), o = {}; cab.forEach((c, i) => { const x = (v[i] ?? '').trim(); o[c] = x !== '' && /^-?\d+(\.\d+)?$/.test(x) ? Number(x) : x; }); return o; });
  }
  const deToma = (texto) => { if (!texto) return []; const t = texto.trimStart(); if (t[0] === '{' || t[0] === '[') { try { return registrosDe(JSON.parse(t)); } catch { return []; } } const filas = deCsv(texto); return filas ? registrosDe(filas) : []; };
  // ——— lo que el sistema enseña en vivo: una cifra de su toma pública, aquí mismo, y el enlace para verla completa.
  // Cada sistema dice cómo se lee su toma (`lee`) y cómo se enseña en un instante (`pinta`). Entre una lectura y otra
  // solo avanza lo que la misma toma permite calcular: un saldo con su ritmo por segundo, la posición de un set con su
  // reloj común, la edad de una lectura. Sin página (en las pruebas) estas cuentas se entregan tal cual.
  const enMiles = (n) => Math.round(n).toLocaleString('es-MX');
  const pesos = (n, d) => '$' + n.toLocaleString('es-MX', { minimumFractionDigits: d, maximumFractionDigits: d });
  const hace = (ms) => { const seg = Math.max(0, Math.round(ms / 1000)); return seg < 90 ? `hace ${seg} s` : `hace ${Math.round(seg / 60)} min`; };
  const dosCifras = (n) => String(n).padStart(2, '0');
  const dinero = (decimales, de) => ({
    lee: (j) => { const v = de(j); return Number.isFinite(v.valor) && Number.isFinite(v.porSegundo) && v.instante ? { ...v, ms: Date.parse(v.instante) } : null; },
    pinta: (v, ahora) => {
      const [ent, dec] = (v.valor + v.porSegundo * (ahora - v.ms) / 1000).toLocaleString('es-MX', { minimumFractionDigits: decimales, maximumFractionDigits: decimales }).split('.');
      return { cifra: `$${ent}`, resto: `.${dec}`, nota: `crece ${pesos(v.porSegundo, decimales)} cada segundo` };
    },
  });
  const EN_VIVO = {
    indepar: { toma: 'https://retiro-en-vivo.indeparmx.org/v1/toma/retiro-en-vivo', pagina: 'https://indeparmx.org/retiro-en-vivo', rotulo: 'En vivo · saldo de la cuenta individual de un trabajador tipo', ir: 'Ver el retiro en vivo',
      ...dinero(4, (j) => ({ valor: j.saldo, porSegundo: j.por_segundo?.total, instante: j.instante })) },
    'flujo-actuarial': { toma: 'https://flujo.valuacionactuarial.mx/v1/toma/pasivo-en-vivo', pagina: 'https://flujo.valuacionactuarial.mx/', rotulo: 'En vivo · pasivo laboral de una plantilla anónima', ir: 'Ver el flujo actuarial',
      ...dinero(2, (j) => ({ valor: j.pasivo?.obd, porSegundo: j.pasivo?.por_segundo, instante: j.s })) },
    // El set se repite sin parar con un reloj común: su posición es (ahora − inicio) módulo su duración, con la hora
    // del receptor (por eso se guarda el desfase entre su hora y la de quien mira).
    'bpm-stream': { toma: 'https://latidos.bpm-stream.com/v1/toma/emision', pagina: 'https://bpm-stream.com', rotulo: 'En vivo · lo que suena ahora', ir: 'Abrir BPM Stream',
      lee: (j, leido) => { const c = j.canales?.[0]; return c && Number.isFinite(c.inicio_ms) && c.duracion_ms > 0 && Number.isFinite(j.ahora_ms) ? { titulo: c.titulo, frase: c.frase, inicio: c.inicio_ms, largo: c.duracion_ms, desfase: j.ahora_ms - leido } : null; },
      pinta: (v, ahora) => {
        const seg = Math.floor(((((ahora + v.desfase - v.inicio) % v.largo) + v.largo) % v.largo) / 1000);
        return { cifra: `${Math.floor(seg / 3600)}:${dosCifras(Math.floor(seg / 60) % 60)}`, resto: `:${dosCifras(seg % 60)}`, nota: [v.titulo, v.frase].filter(Boolean).join(' · ') };
      } },
    'datos-mexico': { toma: 'https://api.datosmexico.org/api/v1/ecobici/ahora', pagina: 'https://datosmexico.org/ecobici', rotulo: 'En vivo · bicicletas de ECOBICI disponibles ahora', ir: 'Ver ECOBICI en vivo',
      lee: (j) => (Number.isFinite(j.totales?.bicis) ? { bicis: j.totales.bicis, estaciones: j.totales.en_servicio, abierto: j.servicio?.abierto !== false, ms: Date.parse(j.lectura?.actualizado_en) } : null),
      pinta: (v, ahora) => ({ cifra: enMiles(v.bicis), nota: (v.abierto && Number.isFinite(v.estaciones) ? `en ${enMiles(v.estaciones)} cicloestaciones` : 'cicloestaciones cerradas a esta hora') + (Number.isFinite(v.ms) ? ` · leído ${hace(ahora - v.ms)}` : '') }) },
    networkalert: { toma: 'https://networkalert.dev/api/v1/platforms', pagina: 'https://networkalert.dev', rotulo: 'En vivo · plataformas de internet que vigila', ir: 'Abrir Network Alert',
      lee: (j) => (Array.isArray(j.platforms) && j.platforms.length ? { total: j.platforms.length, bien: j.platforms.filter((x) => x.indicator === 'none').length, ms: Date.parse(j.generated_at) } : null),
      pinta: (v, ahora) => ({ cifra: String(v.bien), resto: ` de ${v.total}`, nota: 'operan con normalidad' + (Number.isFinite(v.ms) ? ` · revisado ${hace(ahora - v.ms)}` : '') }) },
  };

  // Sin página (en las pruebas) solo se entregan estas cuentas: cómo se entiende lo que publica una toma.
  if (typeof document === 'undefined') { globalThis.redDeUnSistema = { deCsv, registrosDe, deToma, EN_VIVO }; return; }

  const q = new URLSearchParams(location.search), enRuta = location.pathname.match(/\/dpm\/red\/([a-z0-9-]+)\/?$/)?.[1] ?? null;
  const id = q.get('sistema') || enRuta || 'bpm-stream', tinta = TINTA[id] || '#0f766e';
  const enlaceA = (s) => (enRuta ? `/dpm/red/${encodeURIComponent(s)}` : `?sistema=${encodeURIComponent(s)}`);
  const MODELO = 'https://dpm-en-vivo.davidfernando.workers.dev/', LAMINA = { 'bpm-stream': 2, 'datos-mexico': 3, networkalert: 4, indepar: 5, reparacdmx: 6, 'flujo-actuarial': 7 };
  // La lámina publicada en el propio sitio del sistema, cuando la tiene: manda sobre la vista previa.
  const PROPIA = { 'flujo-actuarial': 'https://flujo.valuacionactuarial.mx/' };
  // Ida y vuelta: arriba, un clic a la lámina de este sistema en las vistas en vivo; la lámina trae de regreso aquí.
  { const ir = document.getElementById('ir-lamina'); if (ir && LAMINA[id]) { ir.href = `${MODELO}?lamina=${LAMINA[id]}`; ir.hidden = false; } }
  // La ficha del sistema en el repositorio del protocolo: lo que declaró al adherirse.
  const FICHAS = 'https://github.com/Datos-Mexico/datos-mexico-dpm/blob/main/fichas/', CON_FICHA = new Set(['bpm-stream', 'datos-mexico', 'flujo-actuarial', 'indepar', 'networkalert', 'reparacdmx']);
  const lienzo = document.getElementById('lienzo'), c = lienzo.getContext('2d'), panel = lienzo.parentElement, ficha = document.getElementById('ficha');
  let W = 0, H = 0, dpr = 1, sistema = null, datos = [], otros = [], minuto = null, luces = [], destellos = [], pasos = [], raton = { x: 0.5, y: 0.5, dentro: false }, sobre = null, leidoEn = 0, tomasEn = 0, llegaron = 0, Z = 1, OX = 0, OY = 0;

  // ——— utilerías
  const azar = (semilla) => { let h = 1779033703 ^ semilla.length; for (let i = 0; i < semilla.length; i++) { h = Math.imul(h ^ semilla.charCodeAt(i), 3432918353); h = (h << 13) | (h >>> 19); } let a = h >>> 0; return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
  const alfa = (hex, a) => { const n = parseInt(hex.slice(1), 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`; };
  const miles = (n) => Math.round(n).toLocaleString('es-MX');
  const dura = (ms) => { if (ms == null) return 'sin medir'; if (ms < 1000) return `${Math.round(ms)} ms`; const s = ms / 1000; if (s < 90) return `${s < 10 ? s.toFixed(1) : Math.round(s)} s`; const m = s / 60; if (m < 90) return `${Math.round(m)} min`; const h = m / 60; if (h < 36) return `${h < 10 ? h.toFixed(1) : Math.round(h)} h`; return `${Math.round(h / 24)} días`; };
  const hora = (iso) => new Date(iso).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit', hour12: false });
  const cuando = (iso) => { const t = new Date(iso); return t.toDateString() === new Date().toDateString() ? `las ${hora(iso)}` : `el ${t.toLocaleDateString('es-MX', { day: 'numeric', month: 'short' }).replace('.', '')}`; };
  // La clase de un dato que se entrega a personas se sostiene, cuando nadie lo recibe, con su última hora con entregas (protocolo 0.6.0);
  // la de uno que se consulta a demanda, con su última hora con consultas (0.12.0).
  const enClaseDe = (d) => d.clase === 'DPS' || d.clase === 'DPM' || d.clase === 'DPMS', sostenida = (d) => enClaseDe(d) && d.ventana && d.ventana.vigente === false;
  const limpio = (s) => String(s ?? '').replace(/[&<>"]/g, (x) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[x]));
  const pedir = async (url, ms = 9000) => { const corta = new AbortController(), t = setTimeout(() => corta.abort(), ms); try { const r = await fetch(url, { cache: 'no-store', signal: corta.signal }); return r.ok ? await r.json() : null; } catch { return null; } finally { clearTimeout(t); } };

  // ——— lectura
  async function leerPulso() {
    const [f, serie, estado] = await Promise.all([pedir(`${PULSO}/sistemas/${encodeURIComponent(id)}`), pedir(`${PULSO}/serie`), pedir(`${PULSO}/estado`)]);
    if (!f || !Array.isArray(f.datos)) { if (!sistema) document.getElementById('aviso').textContent = 'El pulso no contestó, o no conoce ese sistema.'; return; }
    leidoEn = Date.now();
    const previos = new Map(datos.map((d) => [d.dato, d]));
    sistema = f;
    // El último minuto que el pulso terminó de contar para este sistema.
    const mios = (serie?.minutos?.resumenes ?? []).filter((r) => r.sistema === id), tope = Date.now() - 100_000;
    const minutos = [...new Set(mios.map((r) => r.minuto))].filter((m) => Date.parse(m) + 60_000 <= tope).sort();
    minuto = minutos.at(-1) ?? null;
    const delMinuto = new Map(mios.filter((r) => r.minuto === minuto).map((r) => [r.dato, r]));
    datos = f.datos.map((d) => {
      const antes = previos.get(d.dato), r = delMinuto.get(d.dato);
      // Sus minutos completos con algo contado, del más reciente al más viejo: cada uno será una rama de su árbol.
      const susMinutos = mios.filter((x) => x.dato === d.dato && minutos.includes(x.minuto) && (x.datos ?? 0) > 0).sort((a, b) => (a.minuto < b.minuto ? 1 : -1)).map((x) => ({ minuto: x.minuto, datos: x.datos }));
      return { ...d, registros: antes?.registros ?? [], enElMinuto: r?.datos ?? 0, primero: r?.primero ?? null, ultimo: r?.ultimo ?? null, enLaHora: d.ritmo?.datos ?? 0, minutos: susMinutos };
    });
    otros = (estado?.sistemas ?? []).filter((s) => s.sistema !== id).map((s) => ({ ...s, enElMinuto: (serie?.minutos?.resumenes ?? []).filter((r) => r.sistema === s.sistema && r.minuto === minuto).reduce((a, r) => a + (r.datos ?? 0), 0) }));
    llegaron = datos.reduce((a, d) => a + d.enElMinuto, 0);
    if (Date.now() - tomasEn > 600_000) { tomasEn = Date.now(); void leerTomas(); }
    if (datos.length > 6) panel.style.height = `${Math.min(1180, 150 + datos.length * 74)}px`;
    pintarHoja(); tejer(); programarLuces(); pintarHoja();
  }
  async function leerTomas() {
    await Promise.all(datos.filter((d) => /^https:/.test(d.toma?.url ?? '')).map(async (d) => { const reg = deToma(await pedirTexto(d.toma.url)); if (reg.length) d.registros = reg; }));
    tejer(); programarLuces(); pintarHoja();
  }

  // ——— el tejido: dónde va cada neurona, sus dendritas y sus puntos
  let P = [0, 0], S = [0, 0];
  const quebrada = (a, b, r, tramos, temblor) => { const pts = [a], dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1, nx = -dy / L, ny = dx / L; for (let i = 1; i < tramos; i++) { const t = i / tramos, k = (r() - 0.5) * 2 * temblor * Math.sin(Math.PI * t); pts.push([a[0] + dx * t + nx * k, a[1] + dy * t + ny * k]); } pts.push(b); return pts; };
  const largoDe = (pts) => { const acum = [0]; for (let i = 1; i < pts.length; i++) acum.push(acum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])); return acum; };
  const enCamino = (pts, acum, d) => { let i = 1; while (i < acum.length - 1 && acum[i] < d) i++; const t = (d - acum[i - 1]) / ((acum[i] - acum[i - 1]) || 1); return [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t]; };

  function tejer() {
    if (!sistema || !W) return;
    const n = datos.length, ancho = W, alto = H, chico = W < 760;
    P = [ancho * (chico ? 0.84 : 0.845), alto * 0.5]; S = [ancho * (chico ? 0.645 : 0.665), alto * 0.5];
    const arriba = alto * 0.13, abajo = alto * 0.9, banda = Math.min(alto * 0.3, (abajo - arriba) / Math.max(1, n));
    datos.forEach((d, i) => {
      const r = azar(`${id}/${d.dato}`), t = n === 1 ? 0.5 : i / (n - 1), y = n === 1 ? alto * 0.5 : arriba + banda / 2 + (abajo - arriba - banda) * t;
      const cuerpo = [ancho * (chico ? 0.5 : 0.47) - ancho * 0.045 * Math.abs(2 * t - 1) + (r() - 0.5) * 8, y];
      const raiz = [cuerpo[0] - ancho * (chico ? 0.1 : 0.1), y + (r() - 0.5) * banda * 0.08], punta = [ancho * 0.03 + r() * ancho * 0.02, y + (r() - 0.5) * banda * 0.22];
      // Qué puntos lleva. Con toma: los registros que publica ahora. Sin toma (o con muy pocos registros): las
      // observaciones que el pulso le contó, una rama por minuto de los últimos que trae la serie; y si en esos minutos
      // no hubo ninguna, las de su última hora, sin poder decir de qué minuto es cada una.
      const conToma = d.registros.length >= 12, grupos = conToma ? [] : d.minutos, porMinuto = grupos.length > 0;
      const total = conToma ? d.registros.length : porMinuto ? grupos.reduce((a, g) => a + g.datos, 0) : d.enLaHora, porPunto = Math.max(1, Math.ceil(total / TOPE_DE_PUNTOS));
      const cupos = porMinuto ? grupos.map((g) => Math.ceil(g.datos / porPunto)) : null, cuantos = cupos ? cupos.reduce((a, c) => a + c, 0) : Math.ceil(total / porPunto);
      const tronco = quebrada(raiz, punta, r, 11, banda * 0.07), acum = largoDe(tronco), L = acum.at(-1);
      // El árbol: del tronco salen ramas en abanico, arriba y abajo; de cada rama, ramitas. Los puntos van en las ramas
      // y ramitas, parejos y a los dos lados, con el tallo más largo entre más vale el registro.
      const masLleno = cupos ? Math.max(...cupos) : 0;
      const K1 = porMinuto ? grupos.length : cuantos === 0 ? (chico ? 3 : 5) : Math.max(4, Math.min(chico ? 7 : 13, Math.round(Math.sqrt(cuantos) / 2.3)));
      const K2 = cuantos === 0 ? 0 : porMinuto ? Math.max(0, Math.min(5, Math.round(masLleno / 34) - 1)) : Math.max(1, Math.min(5, Math.round(cuantos / (K1 * 46))));
      const ramitas = [], alcance = banda * 0.47;
      for (let k = 0; k < K1; k++) {
        // Por minuto las ramas van parejas (la más cercana al cuerpo es el minuto más reciente); si no, con algo de azar.
        const s1 = L * (0.06 + 0.9 * (k + 0.5 + (porMinuto ? 0 : (r() - 0.5) * 0.5)) / K1), base = enCamino(tronco, acum, s1), lado = k % 2 ? 1 : -1;
        const ang = (0.62 + r() * 0.62) * lado, l1 = Math.min(alcance * (0.62 + r() * 0.38) / Math.max(0.55, Math.abs(Math.sin(ang))), alcance * 1.5);
        const fin1 = [Math.max(16, base[0] - Math.cos(ang) * l1), Math.max(y - alcance, Math.min(y + alcance, base[1] + Math.sin(ang) * l1))];
        const haciaRaiz1 = tronco.filter((_, i) => acum[i] <= s1).reverse();
        const primaria = { pts: quebrada(base, fin1, r, 5, alcance * 0.07), haciaRaiz: haciaRaiz1, desde: 0.3, grupo: k, primaria: true };
        ramitas.push(primaria);
        const a1 = largoDe(primaria.pts), L1 = a1.at(-1);
        for (let j = 0; j < K2; j++) {
          const u = L1 * (0.3 + 0.62 * (j + 0.5) / K2), b2 = enCamino(primaria.pts, a1, u), giro = ang + (j % 2 ? 1 : -1) * (0.55 + r() * 0.5), l2 = L1 * (0.34 + r() * 0.3);
          const fin2 = [Math.max(14, b2[0] - Math.cos(giro) * l2), Math.max(y - alcance * 1.04, Math.min(y + alcance * 1.04, b2[1] + Math.sin(giro) * l2))];
          ramitas.push({ pts: quebrada(b2, fin2, r, 3, l2 * 0.08), haciaRaiz: [...primaria.pts.filter((_, i) => a1[i] <= u).reverse(), ...haciaRaiz1], desde: 0.08, grupo: k });
        }
      }
      const util = ramitas.map((rm) => { const a = largoDe(rm.pts); return { a, largo: a.at(-1) * (1 - rm.desde) }; });
      const maximo = conToma ? Math.max(1e-9, ...d.registros.map((x) => Math.abs(x.valor))) : 1, puntos = [];
      // A cada rama le tocan puntos según su largo; dentro de ella, parejos y alternando de lado. Por minuto, cada rama
      // (con sus ramitas) lleva solo los puntos de su minuto.
      const repartir = (cuales, cuantosVan, primero) => {
        const largoTotal = cuales.reduce((x, q) => x + util[q].largo, 0) || 1; let j = 0;
        cuales.forEach((q, n) => {
          const rm = ramitas[q], cupo = n === cuales.length - 1 ? cuantosVan - j : Math.round((cuantosVan * util[q].largo) / largoTotal), a = util[q].a, Lr = a.at(-1);
          for (let m = 0; m < cupo && j < cuantosVan; m++, j++) {
            const sr = Lr * (rm.desde + (1 - rm.desde) * (m + 0.5) / cupo), pos = enCamino(rm.pts, a, sr), ant = enCamino(rm.pts, a, Math.max(0, sr - 2));
            const reg = conToma ? d.registros[(primero + j) * porPunto] : null, peso = reg ? Math.sqrt(Math.abs(reg.valor) / maximo) : 0.4 + 0.25 * r();
            const dx = pos[0] - ant[0], dy = pos[1] - ant[1], l = Math.hypot(dx, dy) || 1, fuera = (m % 2 ? 1 : -1) * (3 + peso * 8);
            puntos.push({ x: Math.max(5, pos[0] + (-dy / l) * fuera), y: pos[1] + (dx / l) * fuera, bx: pos[0], by: pos[1], rama: q, sr, peso, reg, grupo: porMinuto ? rm.grupo : null });
          }
        });
      };
      if (porMinuto) grupos.forEach((g, k) => repartir(ramitas.map((rm, q) => (rm.grupo === k ? q : -1)).filter((q) => q >= 0), cupos[k], 0));
      else repartir(ramitas.map((_, q) => q), cuantos, 0);
      // Dónde va el rótulo de cada minuto: en la punta de su rama.
      const rotulos = porMinuto ? grupos.map((g, k) => { const rm = ramitas.find((x) => x.primaria && x.grupo === k); return { minuto: g.minuto, datos: g.datos, xy: rm.pts.at(-1), abajo: rm.pts.at(-1)[1] > y }; }) : [];
      // El axón, del árbol al cuerpo, con sus tres relojes; y del cuerpo al sistema.
      const axon = quebrada(raiz, cuerpo, r, 5, banda * 0.05), alSistema = quebrada(cuerpo, S, r, 7, Math.min(18, banda * 0.12));
      const ac = largoDe(axon), nodos = [0.2, 0.5, 0.8].map((f) => enCamino(axon, ac, ac.at(-1) * f));
      Object.assign(d, { cuerpo, raiz, tronco, acum, ramitas, puntos, axon, alSistema, nodos, alcance, y0: y, porPunto, conToma, porMinuto, rotulos, total, z: (i % 2 ? 1 : -1) * (0.35 + 0.65 * r()), banda });
    });
    const alPulso = quebrada(S, P, azar(`${id}/pulso`), 6, 10);
    tejer.alPulso = alPulso;
    otros.forEach((o, i) => { const a = -0.9 + (1.8 * (i + 0.5)) / otros.length, R = Math.min(W * 0.085, H * 0.3); o.xy = [P[0] + Math.cos(a) * R * 0.9, P[1] + Math.sin(a) * R * 1.55]; o.hilo = quebrada(o.xy, P, azar(`o/${o.sistema}`), 4, 6); });
  }

  // ——— las luces: una por cada observación del último minuto contado
  function programarLuces() {
    luces = [];
    if (!minuto) return;
    const m0 = Date.parse(minuto);
    for (const d of datos) {
      if (!d.enElMinuto || !d.tronco) continue;
      const porLuz = Math.max(1, Math.ceil(d.enElMinuto / TOPE_DE_LUCES)), n = Math.ceil(d.enElMinuto / porLuz), r = azar(`${d.dato}/${minuto}`);
      const a = d.primero ? Math.max(0, Date.parse(d.primero) - m0) : 0, z = d.ultimo ? Math.min(60_000, Date.parse(d.ultimo) - m0) : 60_000;
      d.porLuz = porLuz;
      // De dónde sale cada luz: de un punto de su propio minuto, si el árbol va por minutos; si no, de cualquiera de sus observaciones.
      const g = d.porMinuto ? d.rotulos.findIndex((x) => x.minuto === minuto) : -1, delMinuto = g >= 0 ? d.puntos.filter((x) => x.grupo === g) : [];
      const suyos = d.conToma ? [] : delMinuto.length ? delMinuto : d.puntos;
      for (let j = 0; j < n; j++) {
        const p = suyos.length ? suyos[Math.floor(r() * suyos.length)] : null, rama = p ? d.ramitas[p.rama] : null;
        // El camino entero: punto → ramita → tronco → axón → cuerpo → sistema → pulso.
        const camino = [];
        if (p && rama) { camino.push([p.x, p.y], [p.bx, p.by]); const ar = largoDe(rama.pts); for (let k = rama.pts.length - 1; k >= 0; k--) if (ar[k] <= p.sr) camino.push(rama.pts[k]); camino.push(...rama.haciaRaiz); }
        else camino.push(d.tronco.at(-1), ...[...d.tronco].reverse().slice(1));
        const hastaCuerpo = camino.length + d.axon.length - 1;
        camino.push(...d.axon.slice(1), ...d.alSistema.slice(1), ...tejer.alPulso.slice(1));
        luces.push({ d, sale: a + ((z - a) * (j + 0.5)) / n, camino, acum: largoDe(camino), hastaCuerpo, llego: false });
      }
    }
  }

  // ——— dibujo
  // Acercarse: las posiciones crecen con Z; puntos y líneas, con su raíz; las letras casi no. Así los puntos se separan
  // en vez de solo engordar, y al acercarse aparece el detalle de cada uno.
  const corrido = (d, u = 1) => { const mx = (raton.dentro ? raton.x - 0.5 : 0), my = (raton.dentro ? raton.y - 0.5 : 0); return [(-mx * 26 * d.z) * u / Z, (-my * 14 * d.z) * u / Z]; };
  const trazo = (pts, dx = 0, dy = 0) => { c.beginPath(); c.moveTo(pts[0][0] + dx, pts[0][1] + dy); for (let i = 1; i < pts.length; i++) c.lineTo(pts[i][0] + dx, pts[i][1] + dy); c.stroke(); };

  function cuadro() {
    requestAnimationFrame(cuadro);
    if (document.visibilityState !== 'visible' || !sistema || !W) return;
    c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, W, H);
    c.setTransform(dpr * Z, 0, 0, dpr * Z, dpr * OX, dpr * OY);
    const k = Math.sqrt(Z), e = Math.pow(Z, -0.85);
    const lw = (w) => { c.lineWidth = w / k; }, arco = (x, y, r) => c.arc(x, y, r / k, 0, TAU), raya = (a) => c.setLineDash(a.map((v) => v / k));
    const letra = (peso, px, familia) => { c.font = `${peso} ${px * e}px ${familia}`; };
    const vista = { x0: -OX / Z, y0: -OY / Z, x1: (W - OX) / Z, y1: (H - OY) / Z };
    const ahora = Date.now(), fase = ahora % 60_000, chico = W < 760, cerca = Z >= 1.6, muyCerca = Z >= 2.4;
    for (const d of datos) d.destello = 0;
    for (const l of luces) { if (!l.d.conToma) continue; const t = (fase - l.sale + 60_000) % 60_000; if (t < 900) l.d.destello = Math.max(l.d.destello, 1 - t / 900); }
    // los demás sistemas, tenues
    for (const o of otros) {
      if (!o.xy) continue;
      const col = TINTA[o.sistema] || '#78716c';
      c.strokeStyle = alfa(col, 0.22); lw(1); raya([2, 4]); trazo(o.hilo); c.setLineDash([]);
      c.fillStyle = alfa(col, 0.5); c.beginPath(); arco(o.xy[0], o.xy[1], 4.2); c.fill();
      letra(500, chico ? 9.5 : 10.5, MONO); c.fillStyle = alfa(NEGRO, 0.46); c.textAlign = 'left'; c.textBaseline = 'middle'; c.fillText(o.nombre.toUpperCase(), o.xy[0] + 9 * e, o.xy[1]);
      if (minuto && !chico) { c.fillStyle = alfa(NEGRO, 0.34); c.fillText(`${miles(o.enElMinuto)} EN EL MINUTO`, o.xy[0] + 9 * e, o.xy[1] + 13 * e); }
    }
    // del sistema al pulso
    c.strokeStyle = alfa(tinta, 0.5); lw(2.6); trazo(tejer.alPulso);
    const cajas = []; // rótulos ya puestos (en pixeles de pantalla), para no encimarlos
    for (const d of datos) {
      if (!d.tronco) continue;
      const [dx, dy] = corrido(d), vivo = sobre === d, apagado = d.clase === 'sin-ventana' || (!d.total && !d.enElMinuto);
      const a = sobre && !vivo ? 0.28 : 1;
      // del cuerpo al sistema (el corrimiento se desvanece al llegar)
      c.strokeStyle = alfa(tinta, 0.34 * a); lw(1.5); c.beginPath();
      d.alSistema.forEach((p, i) => { const u = 1 - i / (d.alSistema.length - 1); i ? c.lineTo(p[0] + dx * u, p[1] + dy * u) : c.moveTo(p[0] + dx, p[1] + dy); }); c.stroke();
      // tronco, ramitas y axón
      if (apagado) raya([3, 5]);
      c.strokeStyle = alfa(tinta, (apagado ? 0.3 : 0.62) * a); lw(1.5); trazo(d.tronco, dx, dy); lw(1.7); trazo(d.axon, dx, dy);
      c.strokeStyle = alfa(tinta, (apagado ? 0.22 : 0.5) * a); for (const rm of d.ramitas) { lw(rm.desde > 0.2 ? 1.05 : 0.75); trazo(rm.pts, dx, dy); }
      c.setLineDash([]);
      // los puntos: un registro (o un grupo de observaciones) cada uno
      c.strokeStyle = alfa(tinta, 0.26 * a); lw(0.55); c.beginPath();
      for (const p of d.puntos) { c.moveTo(p.bx + dx, p.by + dy); c.lineTo(p.x + dx, p.y + dy); } c.stroke();
      c.fillStyle = alfa(tinta, (0.7 + 0.3 * (d.destello || 0)) * a); c.beginPath();
      for (const p of d.puntos) { const rr = (0.85 + p.peso * 1.25 + 0.9 * (d.destello || 0)) / k; c.moveTo(p.x + dx + rr, p.y + dy); c.arc(p.x + dx, p.y + dy, rr, 0, TAU); } c.fill();
      // de cerca, el detalle de cada punto: el registro que es y lo que vale
      if (muyCerca && d.conToma && cajas.length < 320) {
        letra(500, 9.5, SANS); c.textAlign = 'left'; c.textBaseline = 'middle'; c.fillStyle = alfa(NEGRO, 0.8 * a);
        const alto = 12.5 * Z * e;
        for (const p of d.puntos) {
          const x = p.x + dx, y = p.y + dy;
          if (!p.reg?.nombre || x < vista.x0 || x > vista.x1 || y < vista.y0 || y > vista.y1) continue;
          const nombre = p.reg.nombre.length > 26 ? `${p.reg.nombre.slice(0, 25)}…` : p.reg.nombre, dice = p.reg.que ? `${nombre} · ${miles(p.reg.valor)}` : nombre;
          const px = (x + 5 * e) * Z + OX, py = y * Z + OY - alto / 2, ancho = c.measureText(dice).width * Z + 6;
          if (cajas.some((b) => px < b[0] + b[2] && px + ancho > b[0] && py < b[1] + alto && py + alto > b[1])) continue;
          cajas.push([px, py, ancho]); if (cajas.length > 320) break;
          c.fillText(dice, x + 5 * e, y);
        }
      }
      if (cerca && d.puntos.length && !chico) { letra(500, 9.5, MONO); c.fillStyle = alfa(NEGRO, 0.55 * a); c.textAlign = 'left'; c.textBaseline = 'alphabetic'; const t = d.tronco.at(-1); c.fillText((d.conToma ? `CADA PUNTO: ${d.porPunto === 1 ? 'UN REGISTRO' : `${d.porPunto} REGISTROS`} DE SU TOMA` : `CADA PUNTO: ${d.porPunto === 1 ? 'UNA OBSERVACIÓN' : `${d.porPunto} OBSERVACIONES`}${d.porMinuto ? ' · UNA RAMA POR MINUTO' : ' DE SU ÚLTIMA HORA'}`), Math.max(vista.x0 + 8 * e, t[0] + dx), t[1] + dy - d.alcance - 6 * e); }
      if (cerca && d.porMinuto) { // de cerca, cada rama dice de qué minuto es y cuántas observaciones le contó el pulso
        letra(500, 9, MONO); c.fillStyle = alfa(NEGRO, 0.62 * a); c.textAlign = 'center';
        for (const g of d.rotulos) { c.textBaseline = g.abajo ? 'top' : 'bottom'; c.fillText(`${hora(g.minuto)} · ${miles(g.datos)}`, g.xy[0] + dx, g.xy[1] + dy + (g.abajo ? 7 : -7) * e); }
      }
      if (d.banda >= 96 && !chico && !vivo && !cerca) { letra(500, 9.5, MONO); c.fillStyle = alfa(NEGRO, 0.5 * a); c.textAlign = 'center'; c.textBaseline = 'alphabetic'; c.fillText(`${String(d.fuente_tipo ?? '—')} · ${String(d.via ?? '—')}`.toUpperCase(), d.nodos[1][0] + dx, d.nodos[1][1] + dy - 12 * e); }
      // los tres relojes en el axón
      const dicen = ['fuente', 'peor espera', 'cara pública'], txt = d.relojes_txt ?? ['', '', ''];
      d.nodos.forEach((p, n) => {
        const bien = n === 2 ? d.comprobacion?.ultima?.resultado === 'coincide' : txt[n] !== 'sin medir';
        c.fillStyle = '#fff'; c.strokeStyle = alfa(tinta, (bien ? 0.95 : 0.4) * a); lw(1.3); c.beginPath(); arco(p[0] + dx, p[1] + dy, 3.6); c.fill(); c.stroke();
        if (bien) { c.fillStyle = alfa(tinta, 0.95 * a); c.beginPath(); arco(p[0] + dx, p[1] + dy, 1.5); c.fill(); }
        if ((vivo || cerca) && !chico) { letra(500, 9.5, MONO); c.fillStyle = alfa(NEGRO, 0.72 * a); c.textAlign = 'center'; c.textBaseline = 'bottom'; c.fillText(`${dicen[n]} · ${txt[n]}`.toUpperCase(), p[0] + dx, p[1] + dy - (n === 1 ? 24 : 9) * e); }
      });
      // el cuerpo, con el anillo de su clase
      const R = chico ? 7 : 9, [x, y] = [d.cuerpo[0] + dx, d.cuerpo[1] + dy], enClase = enClaseDe(d), sost = sostenida(d);
      c.fillStyle = '#fff'; c.beginPath(); arco(x, y, R + 4.5); c.fill();
      c.strokeStyle = alfa(tinta, (enClase ? 0.95 : 0.35) * a); lw(enClase ? 2.2 : 1.2); if (!enClase) raya([2.5, 3]); else if (sost) raya([9, 4.5]); c.beginPath(); arco(x, y, R + 4.5); c.stroke(); c.setLineDash([]);
      if (d.clase === 'DPS' || d.clase === 'DPMS') { lw(1); if (sost) raya([9, 4.5]); c.beginPath(); arco(x, y, R + 8); c.stroke(); c.setLineDash([]); }
      c.fillStyle = alfa(tinta, (apagado ? 0.35 : 0.95) * a); c.beginPath(); arco(x, y, R); c.fill();
      // su nombre y su clase
      c.textAlign = 'left'; c.textBaseline = 'alphabetic';
      const apretado = d.banda < 96, nombre = d.dato.toUpperCase(), clase = `${claseDe(d)}${sost ? ` · sostenida desde ${cuando(d.ventana.hasta)}` : ''}`.toUpperCase(), r = R / k;
      letra(600, chico ? 10 : 11.5, MONO); c.fillStyle = alfa(NEGRO, 0.9 * a); c.fillText(nombre, apretado ? x + r + 12 * e : x - r, apretado ? y - 2 * e : y - r - 13 * e);
      letra(500, chico ? 9 : 10, MONO); c.fillStyle = alfa(enClase ? tinta : NEGRO, (enClase ? 1 : 0.5) * a); c.fillText(clase, apretado ? x + r + 12 * e : x - r, apretado ? y + 11 * e : y + r + 22 * e);
    }
    // el sistema y el pulso
    const brilloS = pasos.reduce((a, t) => a + Math.max(0, 1 - (ahora - t) / 500), 0); pasos = pasos.filter((t) => ahora - t < 500);
    c.fillStyle = '#fff'; c.beginPath(); arco(S[0], S[1], 25); c.fill();
    c.fillStyle = alfa(tinta, 0.12); c.beginPath(); arco(S[0], S[1], 25 + Math.min(7, brilloS * 2)); c.fill();
    c.fillStyle = tinta; c.beginPath(); arco(S[0], S[1], 15); c.fill();
    letra(600, chico ? 11 : 13, SANS); c.fillStyle = NEGRO; c.textAlign = 'center'; c.textBaseline = 'alphabetic'; c.fillText(sistema.nombre, S[0], S[1] - 25 / k - 11 * e);
    letra(500, chico ? 9 : 10, MONO); c.fillStyle = alfa(NEGRO, 0.55); c.fillText(`ADHESIÓN ${String(sistema.estado).toUpperCase()}`, S[0], S[1] + 25 / k + 21 * e);
    const brillo = destellos.reduce((a, t) => a + Math.max(0, 1 - (ahora - t) / 700), 0);
    destellos = destellos.filter((t) => ahora - t < 700);
    c.fillStyle = alfa(VERDE, 0.1 + Math.min(0.22, brillo * 0.05)); c.beginPath(); arco(P[0], P[1], 34 + Math.min(14, brillo * 2.2)); c.fill();
    c.fillStyle = VERDE; c.beginPath(); arco(P[0], P[1], 19); c.fill();
    c.fillStyle = '#fff'; letra(600, chico ? 9 : 10, MONO); c.textBaseline = 'middle'; c.fillText('PULSO', P[0], P[1]);
    c.textBaseline = 'alphabetic'; c.fillStyle = alfa(NEGRO, 0.55); letra(500, chico ? 9 : 10, MONO); c.fillText('PROTOCOLO DPM', P[0], P[1] - 34 / k - 12 * e);
    // las luces
    for (const l of luces) {
      const t = (fase - l.sale + 60_000) % 60_000;
      if (t > VIAJE) { l.llego = false; l.paso = false; continue; }
      const u = t / VIAJE, suave = u * u * (3 - 2 * u), L = l.acum.at(-1), desv = corrido(l.d);
      const i = l.hastaCuerpo, hastaCuerpo = l.acum[Math.min(i, l.acum.length - 1)] / L, hastaSistema = l.acum[Math.min(i + l.d.alSistema.length - 1, l.acum.length - 1)] / L;
      const lugar = (s) => { const p = enCamino(l.camino, l.acum, L * s), q = s <= hastaCuerpo ? 1 : s >= hastaSistema ? 0 : 1 - (s - hastaCuerpo) / (hastaSistema - hastaCuerpo); return [p[0] + desv[0] * q, p[1] + desv[1] * q]; };
      const a = lugar(suave), b = lugar(Math.max(0, suave - 0.035 / k));
      c.strokeStyle = alfa(tinta, 0.55); lw(2); c.lineCap = 'round'; c.beginPath(); c.moveTo(b[0], b[1]); c.lineTo(a[0], a[1]); c.stroke();
      c.fillStyle = tinta; c.beginPath(); arco(a[0], a[1], 2.6); c.fill();
      if (u > 0.97 && !l.llego) { l.llego = true; destellos.push(ahora); }
      if (!l.paso && hastaSistema <= suave) { l.paso = true; pasos.push(ahora); }
    }
  }

  // ——— los dibujos de la leyenda, los mismos en la hoja y en las fichas
  const DIBUJO = {"firme": "<svg class=\"g\" viewBox=\"0 0 22 12\" aria-hidden=\"true\"><circle cx=\"11\" cy=\"6\" r=\"4.2\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.6\"/></svg>", "doble": "<svg class=\"g\" viewBox=\"0 0 22 12\" aria-hidden=\"true\"><circle cx=\"11\" cy=\"6\" r=\"5\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.2\"/><circle cx=\"11\" cy=\"6\" r=\"2.6\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.2\"/></svg>", "fuera": "<svg class=\"g\" viewBox=\"0 0 22 12\" aria-hidden=\"true\"><circle cx=\"11\" cy=\"6\" r=\"4.2\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.6\" stroke-dasharray=\"1.2 2.4\" stroke-linecap=\"round\"/></svg>", "partido": "<svg class=\"g\" viewBox=\"0 0 22 12\" aria-hidden=\"true\"><circle cx=\"11\" cy=\"6\" r=\"4.2\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.6\" stroke-dasharray=\"5 3.8\"/></svg>"};

  // ——— la tarjeta en vivo: lee la toma una vez por minuto y se vuelve a pintar cuatro veces por segundo.
  let vivo = null, vivoArmado = false;
  function enVivo() {
    const cfg = EN_VIVO[id], caja = document.getElementById('envivo');
    if (!cfg || !caja || vivoArmado) return;
    vivoArmado = true;
    caja.href = cfg.pagina;
    document.getElementById('ev-rotulo').textContent = cfg.rotulo;
    document.getElementById('ev-ir').textContent = `${cfg.ir} →`;
    const cifra = document.getElementById('ev-cifra'), nota = document.getElementById('ev-nota');
    const leer = async () => {
      try {
        const v = cfg.lee(await (await fetch(cfg.toma, { cache: 'no-store' })).json(), Date.now());
        if (v) { vivo = v; caja.hidden = false; }
      } catch { /* sin toma, la tarjeta no se enseña */ }
    };
    const pintar = () => {
      if (!vivo) return;
      const p = cfg.pinta(vivo, Date.now());
      // Como texto, nunca como HTML: el título de un set llega de fuera.
      cifra.textContent = p.cifra;
      if (p.resto) { const u = document.createElement('u'); u.textContent = p.resto; cifra.appendChild(u); }
      nota.textContent = p.nota;
    };
    leer().then(pintar);
    setInterval(leer, 60_000);
    setInterval(pintar, 250);
  }

  // ——— la hoja alrededor del lienzo
  function pintarHoja() {
    if (!sistema) return;
    for (const d of datos) d.relojes_txt = [dura(d.relojes?.fuente_ms ?? null), dura(d.relojes?.refresco_peor_intervalo_ms ?? null), d.comprobacion?.ultima?.resultado ?? 'sin comprobar'];
    document.documentElement.style.setProperty('--tinta', tinta);
    document.title = `${sistema.nombre} · su red en el Protocolo DPM`;
    document.getElementById('aviso').textContent = '';
    document.getElementById('titulo').textContent = `${sistema.nombre}, dato por dato, hasta el pulso`;
    document.getElementById('estado').textContent = `adhesión ${sistema.estado}`;
    const puntos = datos.reduce((a, d) => a + (d.puntos?.length ?? 0), 0);
    document.getElementById('cifra').textContent = minuto ? miles(llegaron) : '—';
    document.getElementById('cifra-que').textContent = minuto ? `${llegaron === 1 ? 'dato llegó' : 'datos llegaron'} al pulso en el minuto de las ${hora(minuto)}` : 'el pulso todavía no cuenta un minuto de este sistema';
    document.getElementById('leyenda-puntos').textContent = `${miles(puntos)} puntos: sus registros, o sus minutos`;
    // Cada dato, una ficha: su nombre, su clase con el mismo anillo del dibujo, sus tres relojes y lo que el pulso le contó.
    document.getElementById('datos').innerHTML = datos.map((d) => {
      const enClase = ['DPM', 'DPS', 'DPMS'].includes(d.clase), anillo = sostenida(d) ? DIBUJO.partido : d.clase === 'DPS' || d.clase === 'DPMS' ? DIBUJO.doble : enClase ? DIBUJO.firme : DIBUJO.fuera;
      return `<article class="dato"><header><b>${limpio(d.nombre)}</b><span class="clase${enClase ? '' : ' no'}">${anillo}${limpio(claseDe(d))}${sostenida(d) ? ` <small>· desde ${cuando(d.ventana.hasta)}</small>` : ''}</span></header>`
        + `<dl><div><dt>Fuente</dt><dd>${d.relojes_txt[0]}</dd></div><div><dt>Peor espera</dt><dd>${d.relojes_txt[1]}</dd></div><div><dt>Comprobación</dt><dd>${limpio(d.relojes_txt[2])}</dd></div><div><dt>Última hora</dt><dd>${d.enLaHora ? miles(d.enLaHora) : '—'}</dd></div></dl>`
        + `<footer><code>${limpio(d.dato)}</code><span>fuente por ${limpio(d.fuente_tipo ?? '—')} · por ${limpio(d.via ?? '—')}</span>${d.toma?.url ? `<a href="${limpio(d.toma.url)}" target="_blank" rel="noopener">ver el dato ↗</a>` : ''}</footer></article>`;
    }).join('');
    document.getElementById('rutas').innerHTML = [[`${PULSO}/sistemas/${id}`, 'Este sistema en el pulso'], [`${PULSO}/serie`, 'Sus últimos minutos'], [`${PULSO}/tomas`, 'Las tomas de todos los datos']].map(([u, t]) => `<a href="${u}" target="_blank" rel="noopener">${t} ↗</a>`).join('');
    enVivo();
    document.getElementById('otros').innerHTML = otros.map((o) => `<a href="${enlaceA(o.sistema)}" style="--c:${TINTA[o.sistema] || '#78716c'}"><i></i>${limpio(o.nombre)}</a>`).join('');
    const sitio = /^https:\/\//.test(sistema.url ?? '') ? sistema.url : null;
    document.getElementById('camino').innerHTML = [
      sitio ? [sitio, `El sitio de ${limpio(sistema.nombre)}`, 'donde viven estos datos'] : null,
      PROPIA[id] ? [PROPIA[id], 'Qué dicen sus datos', 'su lámina, en su sitio'] : LAMINA[id] ? [`${MODELO}?lamina=${LAMINA[id]}`, 'Qué dicen sus datos', 'su lámina, en la vista previa del proyecto'] : null,
      [MODELO, 'Todos los sistemas juntos', 'el modelo completo, en la vista previa'],
      CON_FICHA.has(id) ? [`${FICHAS}${id}.md`, 'Su ficha', 'lo que declaró al adherirse'] : null,
      ['https://datosmexico.org/dpm', 'El protocolo', 'qué mide, sus clases y cómo adherirse'],
    ].filter(Boolean).map(([u, t, d]) => `<a href="${limpio(u)}"><b>${t}</b><span>${d}</span></a>`).join('');
  }

  // ——— tocar, acercar y moverse
  const acotar = () => { Z = Math.max(1, Math.min(28, Z)); OX = Math.min(0, Math.max(W - W * Z, OX)); OY = Math.min(0, Math.max(H - H * Z, OY)); lienzo.style.touchAction = Z > 1.02 ? 'none' : 'pan-y'; panel.classList.toggle('cerca', Z > 1.02); };
  const acercar = (f, x = W / 2, y = H / 2) => { const z0 = Z; Z = Math.max(1, Math.min(28, Z * f)); OX = x - (x - OX) * (Z / z0); OY = y - (y - OY) * (Z / z0); acotar(); };
  const todo = () => { Z = 1; OX = 0; OY = 0; acotar(); };
  function buscar(x, y) { // x, y: en la pantalla
    let mejor = null, dm = 34;
    for (const d of datos) { if (!d.cuerpo) continue; const [dx, dy] = corrido(d), dist = Math.hypot((d.cuerpo[0] + dx) * Z + OX - x, (d.cuerpo[1] + dy) * Z + OY - y); if (dist < dm) { dm = dist; mejor = { d }; } }
    if (mejor) return mejor;
    dm = 9;
    for (const d of datos) { if (!d.puntos) continue; const [dx, dy] = corrido(d); for (const p of d.puntos) { const dist = Math.hypot((p.x + dx) * Z + OX - x, (p.y + dy) * Z + OY - y); if (dist < dm) { dm = dist; mejor = { d, p }; } } }
    return mejor;
  }
  const otroEn = (x, y) => otros.find((o) => o.xy && Math.hypot(o.xy[0] * Z + OX - x, o.xy[1] * Z + OY - y) < 22);
  const dedos = new Map(); let arrastre = null, movido = 0, pellizco = null;
  function alMover(e) {
    const r = lienzo.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    if (dedos.has(e.pointerId)) dedos.set(e.pointerId, [x, y]);
    if (dedos.size === 2) { // pellizco: acerca o aleja alrededor del punto medio
      const [a, b] = [...dedos.values()], dist = Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
      if (pellizco) { acercar(dist / pellizco.dist, mx, my); OX += mx - pellizco.mx; OY += my - pellizco.my; acotar(); }
      pellizco = { dist, mx, my }; movido = 99; ficha.hidden = true; return;
    }
    if (arrastre && Z > 1.02) { OX = arrastre.ox + (x - arrastre.x); OY = arrastre.oy + (y - arrastre.y); movido = Math.max(movido, Math.hypot(x - arrastre.x, y - arrastre.y)); acotar(); if (movido > 4) { ficha.hidden = true; return; } }
    raton = { x: x / r.width, y: y / r.height, dentro: true };
    const h = buscar(x, y); sobre = h?.d ?? null;
    lienzo.style.cursor = otroEn(x, y) || h?.d?.toma?.url ? 'pointer' : '';
    if (!h) { ficha.hidden = true; return; }
    const d = h.d;
    ficha.innerHTML = h.p
      ? `<small>${limpio(d.dato)}</small><b>${h.p.reg ? limpio(h.p.reg.nombre || 'un registro') : `${miles(d.porPunto)} ${d.porPunto === 1 ? 'observación' : 'observaciones'}`}</b><p>${h.p.reg ? (h.p.reg.campos?.length ? 'registro que su toma publica ahora' : h.p.reg.que ? `${limpio(h.p.reg.que)}: ${miles(h.p.reg.valor)}` : 'registro que la toma publica ahora') : h.p.grupo !== null && d.rotulos[h.p.grupo] ? `del minuto de las ${hora(d.rotulos[h.p.grupo].minuto)}: el pulso le contó ${miles(d.rotulos[h.p.grupo].datos)} en ese minuto` : 'de las que el pulso le contó en la última hora'}</p>${h.p.reg?.campos?.length ? `<dl>${h.p.reg.campos.map(([k, v]) => `<dt>${limpio(k.replace(/_/g, ' '))}</dt><dd>${typeof v === 'number' ? (Number.isInteger(v) ? miles(v) : v.toLocaleString('es-MX', { maximumFractionDigits: 2 })) : limpio(v)}</dd>`).join('')}</dl>` : ''}`
      : `<small>${limpio(claseDe(d))}</small><b>${limpio(d.nombre)}</b><p>${limpio(d.fuente)}</p><dl><dt>Reloj de la fuente</dt><dd>${d.relojes_txt[0]}</dd><dt>Peor espera en la hora medida</dt><dd>${d.relojes_txt[1]}</dd><dt>Su cara pública</dt><dd>${limpio(d.relojes_txt[2])}</dd><dt>Hora medida</dt><dd>${sostenida(d) ? `hasta ${cuando(d.ventana.hasta)}; después nadie lo recibió` : d.ventana ? 'la última' : 'ninguna'}</dd><dt>En la última hora</dt><dd>${d.enLaHora ? `${miles(d.enLaHora)} datos` : 'sin datos'}</dd><dt>Sus puntos</dt><dd>${!d.puntos?.length ? 'ninguno' : d.conToma ? (d.porPunto === 1 ? 'un registro de su toma' : `${d.porPunto} registros de su toma`) : d.porMinuto ? `${d.porPunto === 1 ? 'una observación' : `${d.porPunto} observaciones`}, por minuto` : (d.porPunto === 1 ? 'una observación de la hora' : `${d.porPunto} observaciones de la hora`)}</dd><dt>En el último minuto contado</dt><dd>${miles(d.enElMinuto)}${d.porLuz > 1 ? ` (una luz por cada ${d.porLuz})` : ''}</dd></dl>`;
    ficha.hidden = false;
    const fw = ficha.offsetWidth, fh = ficha.offsetHeight;
    ficha.style.left = `${Math.max(10, Math.min(r.width - fw - 10, x + 18))}px`; ficha.style.top = `${Math.max(10, Math.min(r.height - fh - 10, y + 18))}px`;
  }
  lienzo.addEventListener('pointerdown', (e) => { const r = lienzo.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top; dedos.set(e.pointerId, [x, y]); movido = 0; pellizco = null; arrastre = { x, y, ox: OX, oy: OY }; if (Z > 1.02) lienzo.setPointerCapture?.(e.pointerId); });
  const soltar = (e) => { dedos.delete(e.pointerId); pellizco = null; arrastre = null; };
  lienzo.addEventListener('pointerup', soltar); lienzo.addEventListener('pointercancel', soltar);
  lienzo.addEventListener('pointermove', alMover);
  lienzo.addEventListener('pointerleave', () => { raton.dentro = false; sobre = null; ficha.hidden = true; });
  // Pellizco del panel táctil (llega como rueda con ctrl) o ctrl/⌘ + rueda: acerca. La rueda sola sigue moviendo la página.
  lienzo.addEventListener('wheel', (e) => { if (!e.ctrlKey && !e.metaKey) return; e.preventDefault(); const r = lienzo.getBoundingClientRect(); acercar(Math.exp(-e.deltaY * 0.012), e.clientX - r.left, e.clientY - r.top); }, { passive: false });
  lienzo.addEventListener('dblclick', (e) => { const r = lienzo.getBoundingClientRect(); acercar(e.shiftKey ? 1 / 1.9 : 1.9, e.clientX - r.left, e.clientY - r.top); });
  lienzo.addEventListener('click', (e) => {
    if (movido > 4) return; // fue un arrastre, no un toque
    const r = lienzo.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, otro = otroEn(x, y);
    if (otro) { location.href = enlaceA(otro.sistema); return; }
    const h = buscar(x, y); if (h?.d?.toma?.url && !h.p) window.open(h.d.toma.url, '_blank', 'noopener');
  });
  document.getElementById('mas')?.addEventListener('click', () => acercar(1.6));
  document.getElementById('menos')?.addEventListener('click', () => acercar(1 / 1.6));
  document.getElementById('todo')?.addEventListener('click', todo);

  // ——— tamaño y arranque
  function medir() { const r = panel.getBoundingClientRect(); W = r.width; H = r.height; dpr = Math.min(8, window.devicePixelRatio || 1, Math.sqrt(40e6 / Math.max(1, W * H))); lienzo.width = Math.round(W * dpr); lienzo.height = Math.round(H * dpr); tejer(); programarLuces(); acotar(); }
  new ResizeObserver(medir).observe(panel);
  medir();
  void leerPulso();
  setInterval(() => { if (document.visibilityState === 'visible' && Date.now() - leidoEn > 58_000) void leerPulso(); }, 5_000);
  requestAnimationFrame(cuadro);
})();

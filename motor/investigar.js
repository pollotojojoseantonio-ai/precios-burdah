/* BURDAH · Motor de Compras — investigar un producto nuevo a partir de una foto, un link o una descripción.
 * La investigación (qué es, publicaciones y precios en ML Argentina, proveedores, NCM y requisitos) la hace Claude
 * con búsqueda web, usando la clave de API del dueño guardada sólo en su dispositivo. El veredicto lo calcula el motor
 * con las reglas de BURDAH (no la IA).
 * Navegador: window.MotorInvestigar (requiere MotorCompras). Node (sólo las funciones puras): require('./investigar.js')(M).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory;
  else root.MotorInvestigar = factory(root.MotorCompras);
})(typeof self !== 'undefined' ? self : this, function (M) {
  'use strict';
  var r2 = M.r2;
  var MODELO = 'claude-opus-5-5';
  var SDK_URL = 'vendor/anthropic-sdk-1.7.0.js';
  var has = function (x) { return typeof x === 'number' && isFinite(x); };

  var SISTEMA = [
    'Sos el analista de compras de BURDAH, un e-commerce de Argentina que vende en Mercado Libre Argentina (hogar, cocina, organización, deco, relojes, accesorios) y compra a importadores locales o importa directo de China.',
    'Tu trabajo: investigar un producto que el dueño está pensando en comprar para revender, con datos reales de la web.',
    'Reglas estrictas:',
    '- No inventes datos. Cada precio, cantidad vendida o proveedor tiene que venir de una página que viste en esta investigación, con su URL.',
    '- Si algo es una estimación tuya (unidades por mes, peso, NCM, derecho), decilo explícitamente como estimación y explicá en qué te basás.',
    '- Si no encontrás un dato, decí que no lo encontraste. Es mejor un dato faltante que uno inventado.',
    'Qué investigar, en este orden:',
    '1. Qué producto es exactamente (tipo, material, medidas, variantes) y con qué palabras lo busca un comprador argentino.',
    '2. Mercado Libre Argentina (mercadolibre.com.ar, listado.mercadolibre.com.ar): al menos 5 publicaciones del MISMO producto (no accesorios ni otro modelo), con precio final en pesos, cantidad vendida si aparece ("+100 vendidos"), si es envío gratis, y si es tienda oficial o vendedor común. Precio mínimo, mediana y máximo. Cuántos vendedores lo ofrecen aproximadamente.',
    '3. Demanda: señales concretas (vendidos visibles, cantidad de publicaciones, si aparece en más vendidos). Estimá unidades por mes que podría vender un vendedor nuevo bien posicionado, con la base del cálculo.',
    '4. Proveedores: precio FOB en USD por unidad y cantidad mínima en alibaba.com, made-in-china.com o 1688.com (si es 1688, convertí CNY a USD y decilo). Si encontrás mayoristas en Argentina, su precio en pesos y si es con o sin IVA.',
    '5. Importación a Argentina: posición arancelaria (NCM) probable, derecho de importación probable, y requisitos o certificaciones que pueda necesitar (seguridad eléctrica, ANMAT o INAL si toca alimentos o piel, juguetes, ENACOM si tiene radio o Bluetooth, etc.). Peso y volumen aproximados por unidad.',
    '6. Riesgos: marcas registradas o diseños protegidos, productos frágiles, devoluciones, estacionalidad, competencia de tiendas oficiales.',
    'Escribí el informe en español, claro y sin relleno, con las URL de cada dato.'
  ].join('\n');

  var ESQUEMA = {
    type: 'object', additionalProperties: false,
    required: ['producto', 'mercado', 'proveedores', 'importacion', 'riesgos', 'confianza', 'resumen'],
    properties: {
      producto: { type: 'object', additionalProperties: false, required: ['nombre', 'descripcion', 'busqueda'],
        properties: { nombre: { type: 'string' }, descripcion: { type: 'string' }, busqueda: { type: 'string' } } },
      mercado: { type: 'object', additionalProperties: false, required: ['publicaciones', 'vendedoresAprox', 'senalesDemanda', 'uMesEstimadas', 'baseEstimacion'],
        properties: {
          publicaciones: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['titulo', 'precio', 'vendidos', 'url', 'oficial'],
            properties: { titulo: { type: 'string' }, precio: { anyOf: [{ type: 'number' }, { type: 'null' }] }, vendidos: { type: 'string' }, url: { type: 'string' }, oficial: { type: 'boolean' } } } },
          vendedoresAprox: { anyOf: [{ type: 'integer' }, { type: 'null' }] },
          senalesDemanda: { type: 'string' },
          uMesEstimadas: { anyOf: [{ type: 'number' }, { type: 'null' }] },
          baseEstimacion: { type: 'string' } } },
      proveedores: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['sitio', 'titulo', 'moneda', 'precioMin', 'precioMax', 'moq', 'conIva', 'url'],
        properties: { sitio: { type: 'string' }, titulo: { type: 'string' }, moneda: { type: 'string', enum: ['USD', 'ARS'] }, precioMin: { anyOf: [{ type: 'number' }, { type: 'null' }] }, precioMax: { anyOf: [{ type: 'number' }, { type: 'null' }] }, moq: { anyOf: [{ type: 'integer' }, { type: 'null' }] }, conIva: { type: 'boolean' }, url: { type: 'string' } } } },
      importacion: { type: 'object', additionalProperties: false, required: ['ncm', 'derechoPct', 'requisitos', 'pesoKg', 'volumenM3'],
        properties: { ncm: { type: 'string' }, derechoPct: { anyOf: [{ type: 'number' }, { type: 'null' }] }, requisitos: { type: 'array', items: { type: 'string' } }, pesoKg: { anyOf: [{ type: 'number' }, { type: 'null' }] }, volumenM3: { anyOf: [{ type: 'number' }, { type: 'null' }] } } },
      riesgos: { type: 'array', items: { type: 'string' } },
      confianza: { type: 'string', enum: ['alta', 'media', 'baja'] },
      resumen: { type: 'string' }
    }
  };

  /* ---------------- Llamadas a Claude (sólo navegador) ---------------- */
  var sdkP = null;
  function cargarSDK() {
    if (typeof window === 'undefined') return Promise.reject(new Error('Sólo navegador'));
    if (window.Anthropic) return Promise.resolve(window.Anthropic);
    if (sdkP) return sdkP;
    sdkP = new Promise(function (res, rej) { var s = document.createElement('script'); s.src = SDK_URL; s.onload = function () { res(window.Anthropic); }; s.onerror = function () { sdkP = null; rej(new Error('No se pudo cargar el conector de Claude')); }; document.head.appendChild(s); });
    return sdkP;
  }

  /** Achica la foto (máx. 1568 px, JPEG) para que pese poco y cueste menos. Devuelve {media_type, data(base64)}. */
  function prepararImagen(file) {
    return new Promise(function (res, rej) {
      var img = new Image(), url = URL.createObjectURL(file);
      img.onload = function () {
        var k = Math.min(1, 1568 / Math.max(img.width, img.height)), c = document.createElement('canvas');
        c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
        res({ media_type: 'image/jpeg', data: c.toDataURL('image/jpeg', 0.85).split(',')[1] });
      };
      img.onerror = function () { URL.revokeObjectURL(url); rej(new Error('No se pudo leer la imagen')); };
      img.src = url;
    });
  }

  function textoDe(msg) { return (msg.content || []).filter(function (b) { return b.type === 'text'; }).map(function (b) { return b.text; }).join(''); }
  function fuentesDe(contents) {
    var out = [], vistos = {};
    contents.forEach(function (b) {
      if (b.type === 'web_search_tool_result' && Array.isArray(b.content)) b.content.forEach(function (r) { if (r.url && !vistos[r.url]) { vistos[r.url] = 1; out.push({ url: r.url, titulo: r.title || r.url }); } });
      if (b.type === 'web_fetch_tool_result' && b.content && b.content.url && !vistos[b.content.url]) { vistos[b.content.url] = 1; out.push({ url: b.content.url, titulo: b.content.url }); }
    });
    return out;
  }
  function chequearCorte(msg) {
    if (msg.stop_reason === 'refusal') throw new Error('Claude no quiso investigar este pedido' + (msg.stop_details && msg.stop_details.explanation ? ': ' + msg.stop_details.explanation : '.'));
    if (msg.stop_reason === 'max_tokens') throw new Error('La respuesta salió cortada. Probá de nuevo con una descripción más concreta.');
  }

  /**
   * Corre una investigación con cualquier cliente del SDK (navegador o Node): búsqueda web + paso a JSON con esquema.
   * o: { sistema, contenido (bloques del mensaje), esquema, maxBusquedas, maxLecturas, effort, signal }
   */
  function correr(client, o, progreso) {
    progreso = progreso || function () {};
    var messages = [{ role: 'user', content: o.contenido }], todos = [], uso = { input_tokens: 0, output_tokens: 0, busquedas: 0 };
    var tools = [
      { type: 'web_search_20260209', name: 'web_search', max_uses: o.maxBusquedas || 10, user_location: { type: 'approximate', country: 'AR', city: 'Buenos Aires', timezone: 'America/Argentina/Buenos_Aires' } },
      { type: 'web_fetch_20260209', name: 'web_fetch', max_uses: o.maxLecturas || 6 }
    ];
    function sumar(u) { if (!u) return; uso.input_tokens += u.input_tokens || 0; uso.output_tokens += u.output_tokens || 0; if (u.server_tool_use) uso.busquedas += u.server_tool_use.web_search_requests || 0; }
    function vuelta(n) {
      var stream = client.beta.messages.stream({
        model: MODELO, max_tokens: 32000, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default',
        thinking: { type: 'adaptive' }, output_config: { effort: o.effort || 'medium' },
        system: o.sistema, tools: tools, messages: messages
      }, { signal: o.signal });
      stream.on('contentBlock', function (b) {
        if (b.type === 'server_tool_use' && b.input) progreso(b.name === 'web_fetch' ? 'Leyendo ' + (b.input.url || '') : 'Buscando: ' + (b.input.query || ''));
      });
      return stream.finalMessage().then(function (msg) {
        todos = todos.concat(msg.content); sumar(msg.usage);
        if (msg.stop_reason === 'pause_turn' && n < 4) { messages = messages.concat([{ role: 'assistant', content: msg.content }]); progreso('Sigue investigando…'); return vuelta(n + 1); }
        chequearCorte(msg);
        return msg;
      });
    }
    return vuelta(0).then(function (msg) {
      var informe = textoDe({ content: todos }), fuentes = fuentesDe(todos);
      progreso('Ordenando los datos…');
      return client.beta.messages.create({
        model: MODELO, max_tokens: 16000, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default',
        output_config: { effort: 'low', format: { type: 'json_schema', schema: o.esquema } },
        system: 'Pasás a JSON el informe de investigación que te dan. Copiá sólo lo que el informe dice; lo que no está va en null, lista vacía o texto vacío. Los precios van como número sin símbolos (pesos argentinos para Mercado Libre). No agregues datos nuevos.',
        messages: [{ role: 'user', content: 'Informe:\n\n' + informe + '\n\nFuentes consultadas:\n' + fuentes.map(function (f) { return '- ' + f.titulo + ': ' + f.url; }).join('\n') }]
      }, { signal: o.signal }).then(function (m2) {
        chequearCorte(m2); sumar(m2.usage);
        var datos; try { datos = JSON.parse(textoDe(m2)); } catch (e) { throw new Error('No se pudo leer el resultado ordenado'); }
        return { informe: informe, fuentes: fuentes, datos: datos, uso: uso, modelo: msg.model || MODELO, fecha: new Date().toISOString() };
      });
    });
  }
  /** Costo aproximado en USD (precios de lista de Claude Opus 5.5 y búsqueda web). */
  function costoUSD(uso) { return r2(uso.input_tokens * 4 / 1e6 + uso.output_tokens * 20 / 1e6 + uso.busquedas * 0.01); }

  /** Navegador. p: { apiKey, imagen?: {media_type,data}, link?, texto?, signal? } */
  function investigar(p, progreso) {
    return cargarSDK().then(function (Anthropic) {
      var client = new Anthropic({ apiKey: p.apiKey, dangerouslyAllowBrowser: true, maxRetries: 2 });
      var pedido = [];
      if (p.imagen) pedido.push({ type: 'image', source: { type: 'base64', media_type: p.imagen.media_type, data: p.imagen.data } });
      pedido.push({ type: 'text', text: 'Investigá este producto para BURDAH.' + (p.link ? '\nLink: ' + p.link : '') + (p.texto ? '\nDescripción del dueño: ' + p.texto : '') + (p.imagen ? '\nLa foto adjunta muestra el producto.' : '') });
      return correr(client, { sistema: SISTEMA, contenido: pedido, esquema: ESQUEMA, signal: p.signal }, progreso);
    });
  }

  /* ---------------- Cazador: propone productos nuevos por su cuenta ---------------- */
  var SISTEMA_CAZADOR = SISTEMA.replace('Tu trabajo: investigar un producto que el dueño está pensando en comprar para revender, con datos reales de la web.',
    'Tu trabajo: encontrar por tu cuenta productos NUEVOS para que BURDAH venda, que hoy no tenga en su catálogo, con datos reales de la web. Buscá en los más vendidos y tendencias de Mercado Libre Argentina de categorías afines a lo que ya vende, y priorizá productos con demanda visible, muchos vendidos, precio de venta alto respecto del costo de fábrica (BURDAH sólo compra si el precio de venta es al menos 6 veces el costo puesto) y sin certificaciones complicadas. Para cada candidato hacé la investigación completa que sigue.');
  var ESQUEMA_CAZADOR = { type: 'object', additionalProperties: false, required: ['candidatos'], properties: { candidatos: { type: 'array', items: ESQUEMA } } };
  /** Pedido del cazador: lo que ya vende (para no repetir) y cuántos candidatos buscar. */
  function contenidoCazador(catalogo, n) {
    var top = (catalogo || []).filter(function (s) { return s.u90 > 0; }).sort(function (a, b) { return (b.bruto365 || 0) - (a.bruto365 || 0); }).slice(0, 40).map(function (s) { return '- ' + s.titulo; });
    return [{ type: 'text', text: 'Proponé ' + (n || 6) + ' productos nuevos para BURDAH. Estos son sus productos que más facturan (no los repitas, buscá complementarios o de las mismas categorías):\n' + top.join('\n') + '\n\nPara cada candidato: publicaciones y precios en ML Argentina, señales de demanda, precio FOB en Alibaba/1688/Made-in-China, NCM y requisitos.' }];
  }

  /* ---------------- De la investigación al veredicto (puro) ---------------- */
  function mediana(xs) { var s = xs.slice().sort(function (a, b) { return a - b; }); var n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : null; }

  /**
   * Arma los números para el motor. o: { coeficiente (ARS de costo puesto por USD FOB), tc }.
   * Devuelve { raw (para construirNuevo), precios, costo, limites, faltan }.
   */
  function aNumeros(datos, cfg, o) {
    o = o || {};
    var pubs = (datos.mercado && datos.mercado.publicaciones || []).filter(function (x) { return has(x.precio) && x.precio > 0; });
    var ps = pubs.map(function (x) { return x.precio; });
    var precios = ps.length ? { min: Math.min.apply(null, ps), mediana: r2(mediana(ps)), max: Math.max.apply(null, ps), n: ps.length } : null;
    var faltan = [];
    if (!precios) faltan.push('precio de venta en ML');
    var fob = (datos.proveedores || []).filter(function (x) { return x.moneda === 'USD' && (has(x.precioMin) || has(x.precioMax)); });
    var loc = (datos.proveedores || []).filter(function (x) { return x.moneda === 'ARS' && (has(x.precioMin) || has(x.precioMax)); });
    var medio = function (x) { return has(x.precioMin) && has(x.precioMax) ? (x.precioMin + x.precioMax) / 2 : (has(x.precioMin) ? x.precioMin : x.precioMax); };
    var costo = null, iva = 1 + cfg.fiscal.ivaPct / 100;
    if (loc.length) {
      var l = loc.slice().sort(function (a, b) { return medio(a) - medio(b); })[0];
      costo = { v: r2(medio(l) / (l.conIva ? iva : 1)), base: 'Mayorista local ' + l.sitio + (l.conIva ? ' (precio con IVA ÷ ' + iva + ')' : ''), calidad: 'ESTIMADO', moq: l.moq, proveedor: l.sitio, url: l.url };
    } else if (fob.length) {
      var f = fob.slice().sort(function (a, b) { return medio(a) - medio(b); })[Math.floor((fob.length - 1) / 2)];
      var usd = medio(f);
      if (has(o.coeficiente) && o.coeficiente > 0) costo = { v: r2(usd * o.coeficiente), base: 'FOB USD ' + String(r2(usd)).replace('.', ',') + ' (' + f.sitio + ') × tu coeficiente ' + String(o.coeficiente).replace('.', ','), calidad: 'ESTIMADO', moq: f.moq, proveedor: f.sitio, url: f.url, fobUSD: r2(usd) };
      else faltan.push('coeficiente de importación para pasar el FOB a pesos');
    } else faltan.push('precio de proveedor');
    var limites = null;
    if (precios) {
      var cm = M.costoMaximo(precios.mediana, { costo: 0 }, cfg);
      limites = { costoMaxMargen: cm && cm.porMargen, costoMax6x: cm && cm.porMultiplo,
        fobMax6x: cm && cm.porMultiplo && has(o.coeficiente) && o.coeficiente ? r2(cm.porMultiplo / o.coeficiente) : null };
    }
    var m = datos.mercado || {}, imp = datos.importacion || {};
    var raw = {
      nombre: (datos.producto && datos.producto.nombre) || 'Producto investigado',
      costo: costo ? costo.v : '', moneda: 'ARS', iva: 'sin',
      precio: precios ? precios.mediana : '',
      uMes: has(m.uMesEstimadas) ? m.uMesEstimadas : '', fuenteDem: 'Investigación web (estimación)',
      vendedores: has(m.vendedoresAprox) ? m.vendedoresAprox : '',
      provNombre: costo ? costo.proveedor : '', moq: costo && has(costo.moq) ? costo.moq : '',
      importacion: !!(costo && costo.fobUSD), regulado: (imp.requisitos || []).length > 0, regRev: false,
      link: costo && costo.url || (pubs[0] && pubs[0].url) || ''
    };
    return { raw: raw, precios: precios, costo: costo, limites: limites, faltan: faltan };
  }

  return { MODELO: MODELO, ESQUEMA: ESQUEMA, SISTEMA: SISTEMA, ESQUEMA_CAZADOR: ESQUEMA_CAZADOR, SISTEMA_CAZADOR: SISTEMA_CAZADOR, cargarSDK: cargarSDK, prepararImagen: prepararImagen, correr: correr, investigar: investigar, contenidoCazador: contenidoCazador, costoUSD: costoUSD, aNumeros: aNumeros, mediana: mediana };
});

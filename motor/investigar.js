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

  /* ---------------- Gemini de Google (clave gratis de AI Studio) ---------------- */
  // Nivel gratuito: pocos pedidos por día en Flash (~20) y más en Flash-Lite (~500). Cada investigación usa 3 pedidos:
  // 1) identificar (foto/link), 2) leer Mercado Libre y proveedores (url_context; búsqueda de Google si la cuenta la tiene),
  // 3) pasar a JSON con Flash-Lite. Nunca se envían costos ni datos de ventas de BURDAH.
  var GEM = 'https://generativelanguage.googleapis.com/v1beta/';
  var PREF_FLASH = ['gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash', 'gemini-3-flash-preview', 'gemini-2.5-flash'];
  var PREF_LITE = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-2.5-flash-lite'];

  function errGem(status, j) {
    var m = j && j.error && j.error.message || ('HTTP ' + status), e = new Error(m); e.status = status; e.codigo = j && j.error && j.error.status;
    if (/API key not valid|API_KEY_INVALID/i.test(m)) e.message = 'La clave de Gemini no es válida.';
    else if (status === 429 || e.codigo === 'RESOURCE_EXHAUSTED') e.message = 'Se terminó el cupo gratis de Gemini por hoy (o por minuto). Se renueva a la medianoche de California (5 de la mañana en Argentina). Mientras tanto podés usar el cálculo a mano.';
    return e;
  }
  function gemFetch(key, path, body, signal) {
    return fetch(GEM + path, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', 'x-goog-api-key': key }, body: body ? JSON.stringify(body) : undefined, signal: signal })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok) throw errGem(r.status, j); return j; }); });
  }
  /** Elige los modelos gratis disponibles para la clave (el más nuevo Flash y Flash-Lite). */
  function modelosGemini(key, signal) {
    return gemFetch(key, 'models?pageSize=200', null, signal).then(function (j) {
      var ids = (j.models || []).filter(function (m) { return (m.supportedGenerationMethods || []).indexOf('generateContent') >= 0; }).map(function (m) { return m.name.replace(/^models\//, ''); });
      function elegir(pref, re) {
        for (var i = 0; i < pref.length; i++) if (ids.indexOf(pref[i]) >= 0) return pref[i];
        var c = ids.filter(function (x) { return re.test(x); }).sort().reverse(); return c[0] || null;
      }
      var flash = elegir(PREF_FLASH, /^gemini-[\d.]+-flash$/), lite = elegir(PREF_LITE, /^gemini-[\d.]+-flash-lite$/);
      if (!flash && !lite) throw new Error('Tu clave de Gemini no tiene modelos Flash disponibles.');
      return { flash: flash || lite, lite: lite || flash };
    });
  }
  function textoGem(j) {
    var c = j.candidates && j.candidates[0];
    if (!c) throw new Error(j.promptFeedback && j.promptFeedback.blockReason ? 'Gemini rechazó el pedido (' + j.promptFeedback.blockReason + ').' : 'Gemini no devolvió respuesta.');
    if (c.finishReason === 'SAFETY' || c.finishReason === 'PROHIBITED_CONTENT') throw new Error('Gemini rechazó el pedido por sus filtros.');
    return ((c.content && c.content.parts) || []).map(function (p) { return p.text || ''; }).join('');
  }
  function fuentesGem(j) {
    var c = j.candidates && j.candidates[0] || {}, out = [], vistos = {};
    ((c.groundingMetadata && c.groundingMetadata.groundingChunks) || []).forEach(function (g) { if (g.web && g.web.uri && !vistos[g.web.uri]) { vistos[g.web.uri] = 1; out.push({ url: g.web.uri, titulo: g.web.title || g.web.uri }); } });
    var um = c.urlContextMetadata || c.url_context_metadata;
    ((um && (um.urlMetadata || um.url_metadata)) || []).forEach(function (u) { var url = u.retrievedUrl || u.retrieved_url; var ok = /SUCCESS/.test(u.urlRetrievalStatus || u.url_retrieval_status || ''); if (url && !vistos[url]) { vistos[url] = 1; out.push({ url: url, titulo: url + (ok ? '' : ' (no se pudo leer)'), leido: ok }); } });
    return out;
  }
  function usoGem(uso, j) { var u = j.usageMetadata || {}; uso.input_tokens += u.promptTokenCount || 0; uso.output_tokens += (u.candidatesTokenCount || 0) + (u.thoughtsTokenCount || 0); uso.pedidos = (uso.pedidos || 0) + 1; }
  /** Pedido con herramientas; si la cuenta no tiene búsqueda de Google gratis, reintenta sólo con lectura de links. */
  function gemConHerramientas(key, modelo, cuerpo, buscar, signal) {
    var tools = [{ url_context: {} }]; if (buscar) tools.push({ google_search: {} });
    return gemFetch(key, 'models/' + modelo + ':generateContent', Object.assign({}, cuerpo, { tools: tools }), signal).catch(function (e) {
      if (buscar && e.status === 400 && !/clave/.test(e.message)) return gemFetch(key, 'models/' + modelo + ':generateContent', Object.assign({}, cuerpo, { tools: [{ url_context: {} }] }), signal).then(function (j) { j._sinBusqueda = true; return j; });
      throw e;
    });
  }
  /** Convierte el esquema JSON estricto al formato de Gemini (OpenAPI: tipos en mayúscula y nullable). */
  function esquemaGemini(s) {
    if (s.anyOf) { var no = s.anyOf.filter(function (x) { return x.type !== 'null'; })[0]; var r = esquemaGemini(no); r.nullable = true; return r; }
    var o = { type: String(s.type).toUpperCase() };
    if (s.enum) o.enum = s.enum;
    if (s.type === 'object') { o.properties = {}; Object.keys(s.properties).forEach(function (k) { o.properties[k] = esquemaGemini(s.properties[k]); }); o.required = s.required; o.propertyOrdering = Object.keys(s.properties); }
    if (s.type === 'array') o.items = esquemaGemini(s.items);
    return o;
  }
  /** Completa lo que falte para que la app nunca se rompa con una respuesta incompleta. */
  function normalizar(d) {
    d = d || {}; var p = d.producto || {}, m = d.mercado || {}, im = d.importacion || {};
    var num = function (x) { return has(x) ? x : null; };
    return {
      producto: { nombre: p.nombre || 'Producto investigado', descripcion: p.descripcion || '', busqueda: p.busqueda || '' },
      mercado: { publicaciones: (m.publicaciones || []).map(function (x) { return { titulo: x.titulo || '', precio: num(x.precio), vendidos: x.vendidos || '', url: x.url || '', oficial: !!x.oficial }; }),
        vendedoresAprox: num(m.vendedoresAprox), senalesDemanda: m.senalesDemanda || '', uMesEstimadas: num(m.uMesEstimadas), baseEstimacion: m.baseEstimacion || '' },
      proveedores: (d.proveedores || []).map(function (x) { return { sitio: x.sitio || '', titulo: x.titulo || '', moneda: x.moneda === 'ARS' ? 'ARS' : 'USD', precioMin: num(x.precioMin), precioMax: num(x.precioMax), moq: num(x.moq), conIva: !!x.conIva, url: x.url || '' }; }),
      importacion: { ncm: im.ncm || '', derechoPct: num(im.derechoPct), requisitos: im.requisitos || [], pesoKg: num(im.pesoKg), volumenM3: num(im.volumenM3) },
      riesgos: d.riesgos || [], confianza: ['alta', 'media', 'baja'].indexOf(d.confianza) >= 0 ? d.confianza : 'baja', resumen: d.resumen || ''
    };
  }
  function urlML(q) { return 'https://listado.mercadolibre.com.ar/' + String(q || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''); }
  function urlAlibaba(q) { return 'https://www.alibaba.com/trade/search?SearchText=' + encodeURIComponent(q || ''); }
  var REGLAS_GEM = 'Reglas: no inventes datos. Precios y vendidos sólo si los leíste en una página, con su URL. Lo que sea estimación tuya decilo como estimación. Si no pudiste leer una página, decilo.';

  /** Navegador o Node. p: { apiKey, imagen?, link?, texto?, signal?, buscar? (default true) } */
  function investigarGemini(p, progreso) {
    progreso = progreso || function () {};
    var key = p.apiKey, uso = { input_tokens: 0, output_tokens: 0, busquedas: 0, pedidos: 0 }, fuentes = [], notas = [], mods, busqueda = '';
    progreso('Eligiendo el modelo gratis de tu cuenta');
    return modelosGemini(key, p.signal).then(function (m) {
      mods = m; progreso('Identificando el producto (' + m.flash + ')');
      var partes = [];
      if (p.imagen) partes.push({ inline_data: { mime_type: p.imagen.media_type, data: p.imagen.data } });
      partes.push({ text: 'Identificá este producto para un revendedor de Argentina.' + (p.link ? '\nLink: ' + p.link + ' (leelo)' : '') + (p.texto ? '\nDescripción: ' + p.texto : '') +
        '\nDecí: qué es exactamente (tipo, material, medidas, variantes), con qué palabras lo busca un comprador argentino en Mercado Libre, qué posición arancelaria NCM probable tiene y su derecho de importación aproximado en Argentina, qué requisitos o certificaciones podría necesitar para importarlo, peso y volumen aproximados, y un rango de precio FOB en USD que suele tener en fábricas chinas (aclarando que es una estimación). Si el link es de un proveedor, copiá su precio y cantidad mínima. ' + REGLAS_GEM +
        '\nTerminá con una línea exacta: BUSQUEDA: <palabras para buscar en Mercado Libre>' });
      return gemConHerramientas(key, m.flash, { contents: [{ role: 'user', parts: partes }] }, p.buscar !== false, p.signal);
    }).then(function (j1) {
      usoGem(uso, j1); fuentes = fuentes.concat(fuentesGem(j1)); if (j1._sinBusqueda) notas.push('Tu cuenta gratis no tiene búsqueda de Google: se leyeron páginas directas.');
      var t1 = textoGem(j1), mm = t1.match(/BUSQUEDA:\s*(.+)/i); busqueda = (mm ? mm[1] : (p.texto || '')).replace(/[*_`]/g, '').trim();
      var urls = [urlML(busqueda), urlAlibaba(busqueda)];
      progreso('Leyendo Mercado Libre: ' + busqueda);
      return gemConHerramientas(key, mods.flash, { contents: [{ role: 'user', parts: [{ text: 'Producto: ' + busqueda + '\nLo que ya sabemos:\n' + t1.slice(0, 6000) +
        '\n\nLeé estas páginas y extraé datos reales:\n1) Mercado Libre Argentina: ' + urls[0] + ' → publicaciones del MISMO producto (no accesorios): título, precio final en pesos, vendidos si aparece, si es tienda oficial, URL. Cuántas publicaciones/vendedores hay.\n2) Alibaba: ' + urls[1] + ' → precios FOB en USD y cantidad mínima de los primeros proveedores, con URL.\n' + REGLAS_GEM }] }] }, p.buscar !== false, p.signal)
        .then(function (j2) { return { t1: t1, j2: j2, urls: urls }; });
    }).then(function (r) {
      usoGem(uso, r.j2); fuentes = fuentes.concat(fuentesGem(r.j2));
      var informe = r.t1 + '\n\n---\n\n' + textoGem(r.j2);
      var leidas = fuentes.filter(function (f) { return f.leido; }).map(function (f) { return f.url; });
      if (leidas.indexOf(r.urls[0]) < 0) notas.push('No se pudo leer la búsqueda de Mercado Libre: los precios de ML pueden faltar; cargalos a mano.');
      progreso('Ordenando los datos (' + mods.lite + ')');
      return gemFetch(key, 'models/' + mods.lite + ':generateContent', {
        systemInstruction: { parts: [{ text: 'Pasás a JSON el informe que te dan. Copiá sólo lo que el informe dice; lo que no está va en null, lista vacía o texto vacío. Precios como número sin símbolos (pesos argentinos para Mercado Libre). Las publicaciones de ML sólo si el informe da su precio leído de una página. confianza: "baja" si no hay precios leídos de ML.' }] },
        contents: [{ role: 'user', parts: [{ text: 'Informe:\n\n' + informe + '\n\nFuentes:\n' + fuentes.map(function (f) { return '- ' + f.url; }).join('\n') }] }],
        generationConfig: { responseMimeType: 'application/json', responseSchema: esquemaGemini(ESQUEMA) }
      }, p.signal).then(function (j3) {
        usoGem(uso, j3);
        var datos; try { datos = normalizar(JSON.parse(textoGem(j3))); } catch (e) { throw new Error('No se pudo leer el resultado ordenado'); }
        if (!datos.producto.busqueda) datos.producto.busqueda = busqueda;
        return { informe: informe, fuentes: fuentes, datos: datos, uso: uso, modelo: mods.flash + ' + ' + mods.lite + ' (Gemini, gratis)', proveedorIA: 'gemini', notas: notas, fecha: new Date().toISOString() };
      });
    });
  }

  /** Cazador con Gemini: lee los más vendidos de ML de tus categorías y propone productos que no tenés. */
  var MAS_VENDIDOS = ['https://www.mercadolibre.com.ar/mas-vendidos/MLA1574', 'https://www.mercadolibre.com.ar/mas-vendidos/MLA3937', 'https://www.mercadolibre.com.ar/mas-vendidos'];
  function cazarGemini(key, catalogo, n, progreso, signal) {
    progreso = progreso || function () {};
    var uso = { input_tokens: 0, output_tokens: 0, busquedas: 0, pedidos: 0 }, mods, fuentes = [];
    var top = (catalogo || []).filter(function (s) { return s.u90 > 0; }).sort(function (a, b) { return (b.bruto365 || 0) - (a.bruto365 || 0); }).slice(0, 40).map(function (s) { return '- ' + s.titulo; });
    return modelosGemini(key, signal).then(function (m) {
      mods = m; progreso('Leyendo más vendidos de ML con ' + m.flash);
      return gemConHerramientas(key, m.flash, { contents: [{ role: 'user', parts: [{ text: 'Sos analista de compras de BURDAH (vende en Mercado Libre Argentina: hogar, cocina, organización, deco, relojes, accesorios; importa de China). Leé estas páginas de más vendidos de Mercado Libre Argentina:\n' + MAS_VENDIDOS.join('\n') +
        '\nElegí ' + (n || 6) + ' productos que BURDAH NO vende (sus productos que más facturan están abajo), que se puedan importar de China sin certificaciones complicadas y que tengan precio de venta alto comparado con lo que cuestan en fábrica (BURDAH sólo compra si el precio de venta es al menos 6 veces el costo puesto). Para cada uno: nombre, precio en ML y URL leídos de la página, posición en el ranking, rango FOB en USD estimado de fábricas chinas (aclarar que es estimación), NCM y requisitos probables.\n' + REGLAS_GEM + '\n\nProductos de BURDAH:\n' + top.join('\n') }] }] }, true, signal);
    }).then(function (j1) {
      usoGem(uso, j1); fuentes = fuentesGem(j1); var informe = textoGem(j1);
      progreso('Ordenando los datos (' + mods.lite + ')');
      return gemFetch(key, 'models/' + mods.lite + ':generateContent', {
        systemInstruction: { parts: [{ text: 'Pasás a JSON el informe que te dan, un objeto por producto candidato. Copiá sólo lo que el informe dice; lo que no está va en null, lista vacía o texto vacío. Precios como número sin símbolos. Un FOB estimado va en proveedores con sitio "estimación de fábrica china" y url vacía. confianza "baja" si el precio de ML no fue leído de una página.' }] },
        contents: [{ role: 'user', parts: [{ text: informe }] }],
        generationConfig: { responseMimeType: 'application/json', responseSchema: esquemaGemini(ESQUEMA_CAZADOR) }
      }, signal).then(function (j2) {
        usoGem(uso, j2);
        var d; try { d = JSON.parse(textoGem(j2)); } catch (e) { throw new Error('No se pudo leer el resultado ordenado'); }
        return { informe: informe, fuentes: fuentes, datos: { candidatos: (d.candidatos || []).map(normalizar) }, uso: uso, modelo: mods.flash + ' + ' + mods.lite + ' (Gemini, gratis)', fecha: new Date().toISOString() };
      });
    });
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

  return { MODELO: MODELO, ESQUEMA: ESQUEMA, SISTEMA: SISTEMA, ESQUEMA_CAZADOR: ESQUEMA_CAZADOR, SISTEMA_CAZADOR: SISTEMA_CAZADOR, cargarSDK: cargarSDK, prepararImagen: prepararImagen, correr: correr, investigar: investigar, investigarGemini: investigarGemini, cazarGemini: cazarGemini, modelosGemini: modelosGemini, esquemaGemini: esquemaGemini, normalizar: normalizar, urlML: urlML, contenidoCazador: contenidoCazador, costoUSD: costoUSD, aNumeros: aNumeros, mediana: mediana };
});

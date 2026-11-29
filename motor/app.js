/* BURDAH · Motor de Compras — aplicación (navegador). Usa window.MotorCompras (engine.js). */
(function () {
  'use strict';
  var M = window.MotorCompras, AN = window.MotorAnalisis, CN = window.MotorCanales, CQ = window.MotorCotizaciones, PC = window.MotorPlanCaja, IV = window.MotorInvestigar;
  var KEY_API = 'burdah-motor-anthropic';
  var fm = M.fmtM, fp = M.fmtPct, fn = M.fmtN, r2 = M.r2;
  var $ = function (s, el) { return (el || document).querySelector(s); };
  var $$ = function (s, el) { return Array.prototype.slice.call((el || document).querySelectorAll(s)); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var KEY_CLAVE = 'burdah-motor-clave', KEY_TEMA = 'burdah-motor-tema';
  var ls = { get: function (k) { try { return localStorage.getItem(k); } catch (e) { return null; } }, set: function (k, v) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) {} } };

  /* ---------------- Base local (IndexedDB) ---------------- */
  var DB = (function () {
    var dbp = null, mem = {};
    function open() {
      if (dbp) return dbp;
      dbp = new Promise(function (res) {
        try {
          var rq = indexedDB.open('burdah-motor', 1);
          rq.onupgradeneeded = function () { rq.result.createObjectStore('kv'); };
          rq.onsuccess = function () { res(rq.result); }; rq.onerror = function () { res(null); };
        } catch (e) { res(null); }
      });
      return dbp;
    }
    return {
      get: function (k, def) { return open().then(function (db) { if (!db) return mem[k] !== undefined ? mem[k] : def; return new Promise(function (res) { var t = db.transaction('kv').objectStore('kv').get(k); t.onsuccess = function () { res(t.result === undefined ? def : t.result); }; t.onerror = function () { res(def); }; }); }); },
      set: function (k, v) { mem[k] = v; return open().then(function (db) { if (!db) return; return new Promise(function (res) { var tx = db.transaction('kv', 'readwrite'); tx.objectStore('kv').put(v, k); tx.oncomplete = res; tx.onerror = res; }); }); }
    };
  })();

  /* ---------------- Cifrado (WebCrypto) ---------------- */
  var b64 = function (s) { var b = atob(s), u = new Uint8Array(b.length); for (var i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; };
  var toB64 = function (u) { var s = ''; for (var i = 0; i < u.length; i += 32768) s += String.fromCharCode.apply(null, u.subarray(i, i + 32768)); return btoa(s); };
  function derivar(clave, salt, iter) {
    return crypto.subtle.importKey('raw', new TextEncoder().encode(clave), 'PBKDF2', false, ['deriveKey']).then(function (k) {
      return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: salt, iterations: iter, hash: 'SHA-256' }, k, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    });
  }
  function gunzip(buf) { return new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer(); }
  function gzip(buf) { return new Response(new Blob([buf]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer(); }
  function descifrar(o, clave) {
    return derivar(clave, b64(o.salt), o.iter).then(function (key) { return crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64(o.iv) }, key, b64(o.data)); })
      .then(function (plain) { return o.gzip ? gunzip(plain) : plain; }).then(function (buf) { return JSON.parse(new TextDecoder().decode(buf)); });
  }
  function cifrar(obj, clave) {
    var salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12)), iter = 600000;
    return gzip(new TextEncoder().encode(JSON.stringify(obj))).then(function (z) {
      return derivar(clave, salt, iter).then(function (key) { return crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv }, key, z); });
    }).then(function (ct) { return JSON.stringify({ v: 1, kdf: 'PBKDF2-SHA256', iter: iter, gzip: true, salt: toB64(salt), iv: toB64(iv), data: toB64(new Uint8Array(ct)) }); });
  }

  /* ---------------- Estado ---------------- */
  var S = { P: null, demo: false, clave: null, cfg: M.configBase(), L: null, evals: [], byId: {}, res: null, nuevos: [], tab: 'inicio', filtro: {} };
  var LOCAL0 = { config: {}, oportunidades: [], proveedores: [], stock: {}, decisiones: [], monitoreo: [], feedback: {}, descartadas: {}, auditoria: [], cotizaciones: [] };

  function cargarLocal() {
    return DB.get(S.demo ? 'local-demo' : 'local', null).then(function (L) {
      S.L = Object.assign({}, JSON.parse(JSON.stringify(LOCAL0)), L || {});
      S.cfg = M.mergeConfig(M.configBase(), S.L.config || {});
    });
  }
  function guardarLocal() { return DB.set(S.demo ? 'local-demo' : 'local', S.L); }
  function auditar(accion, detalle) { S.L.auditoria.unshift({ t: new Date().toISOString(), accion: accion, detalle: detalle }); S.L.auditoria = S.L.auditoria.slice(0, 500); guardarLocal(); }
  function toast(t) { var d = document.createElement('div'); d.className = 'toast'; d.textContent = t; document.body.appendChild(d); setTimeout(function () { d.remove(); }, 2600); }

  /* ---------------- Apertura ---------------- */
  function abrir(clave) {
    $('#lockMsg').hidden = true; $('#abrir').disabled = true; $('#abrir').textContent = 'Abriendo…';
    return fetch('data/motor.enc?t=' + Date.now(), { cache: 'no-store' }).then(function (r) { if (!r.ok) throw new Error('No se encontró el paquete de datos'); return r.json(); })
      .then(function (o) { return descifrar(o, clave); })
      .then(function (P) {
        S.P = P; S.clave = clave; S.demo = false;
        if ($('#recordar').checked) ls.set(KEY_CLAVE, clave);
        return iniciar();
      }).catch(function (e) {
        $('#lockMsg').hidden = false; $('#lockMsg').textContent = /decrypt|operation/i.test(String(e && (e.name + e.message))) || e.name === 'OperationError' ? 'Clave incorrecta.' : 'Error: ' + (e.message || e);
        ls.set(KEY_CLAVE, null);
      }).then(function () { $('#abrir').disabled = false; $('#abrir').textContent = 'Abrir'; });
  }
  function abrirDemo() { S.P = window.MotorDemo ? window.MotorDemo() : demoPaquete(); S.demo = true; iniciar(); }

  function iniciar() {
    return cargarLocal().then(function () {
      $('#lock').hidden = true; $('#app').hidden = false;
      $('#hdrSub').textContent = S.demo ? 'DEMO · datos ficticios' : 'Datos al ' + (S.P.meta.hasta || '') + ' · corrida ' + (S.P.generadoAR || '');
      recalcular(); pintarTabs(); ir(location.hash.replace('#', '') || 'inicio');
    });
  }

  function recalcular() {
    var t0 = performance.now();
    var extras = {};
    Object.keys(S.L.stock || {}).forEach(function (k) { extras[k] = Object.assign({}, extras[k], { stock: S.L.stock[k].stock, enTransito: S.L.stock[k].enTransito }); });
    S.res = M.analizarCatalogo(S.P.catalogo, S.cfg, extras);
    S.evals = S.res.evals; S.byId = {};
    S.evals.forEach(function (e, i) { e._s = S.P.catalogo[i]; S.byId[e.id] = e; });
    S.nuevos = (S.L.oportunidades || []).map(function (o) { var e = M.evaluar(o, S.cfg); e._o = o; S.byId[e.id] = e; return e; });
    S.porSku = {}; S.evals.forEach(function (e) { S.porSku[e.sku] = e; });
    var hoy = new Date(), prox = (hoy.getMonth() + 1) % 12;
    S.temporada = [AN.estacionalidad(S.P.catalogo, S.P.meta.meses || [], prox, S.cfg, S.porSku), AN.estacionalidad(S.P.catalogo, S.P.meta.meses || [], (prox + 1) % 12, S.cfg, S.porSku)];
    S.temporada[0].items.slice(0, 20).forEach(function (x) {
      S.res.alertas.push({ id: 'temporada:' + x.sku + ':' + S.temporada[0].mes, nivel: x.gananciaTemporada > 300000 ? 'URGENTE' : 'IMPORTANTE', titulo: 'Se viene temporada (' + S.temporada[0].mes + ')', sku: x.sku, nombre: x.nombre,
        detalle: 'El ' + S.temporada[0].mes + ' pasado vendiste ' + fn(x.ventasMesAnterior) + ' u (' + fn(x.indice) + '× tu promedio). Hoy vendés ' + fn(x.uMesActual) + ' u/mes.', accion: 'Tener stock para ~' + x.uMesObjetivo + ' u ese mes (capital ' + fm(x.capital) + ' con IVA).', impacto: x.gananciaTemporada });
    });
    var ordA = { 'CRÍTICO': 0, 'URGENTE': 1, 'IMPORTANTE': 2, 'INFORMATIVO': 3 };
    S.res.alertas.sort(function (a, b) { return ordA[a.nivel] - ordA[b.nivel] || b.impacto - a.impacto; });
    S.ms = Math.round(performance.now() - t0);
  }

  /* ---------------- Navegación ---------------- */
  var TABS = [['inicio', 'Inicio'], ['oportunidades', 'Oportunidades'], ['catalogo', 'Productos'], ['compras', 'Compras'], ['proveedores', 'Proveedores'], ['inventario', 'Inventario'], ['alertas', 'Alertas'], ['analisis', 'Análisis'], ['canales', 'Canales'], ['agentes', 'Agentes'], ['informe', 'Informe'], ['config', 'Configuración']];
  function alertasVisibles() { return S.res.alertas.filter(function (a) { return !S.L.descartadas[a.id]; }); }
  function pintarTabs() {
    var na = alertasVisibles().filter(function (a) { return a.nivel === 'CRÍTICO' || a.nivel === 'URGENTE'; }).length;
    $('#tabs').innerHTML = TABS.map(function (t) { return '<button data-t="' + t[0] + '" aria-current="' + (S.tab === t[0]) + '">' + t[1] + (t[0] === 'alertas' && na ? '<span class="badge">' + na + '</span>' : '') + '</button>'; }).join('');
  }
  function ir(t) {
    if (!VISTAS[t]) t = 'inicio';
    S.tab = t; if (location.hash !== '#' + t) history.replaceState(null, '', '#' + t);
    pintarTabs(); $('#main').innerHTML = VISTAS[t](); window.scrollTo(0, 0);
    if (AFTER[t]) AFTER[t]();
  }

  /* ---------------- Componentes ---------------- */
  function chipDec(d) { return '<span class="chip d-' + d.replace(/[ /]+/g, '-') + '">' + esc(d) + '</span>'; }
  function scBox(s) { var c = s >= 90 ? 's90' : s >= 80 ? 's80' : s >= 70 ? 's70' : s >= 60 ? 's60' : 's0'; return '<div class="score ' + c + '">' + s + '</div>'; }
  function kpi(l, v, s) { return '<div class="card kpi"><div class="l">' + l + '</div><div class="v">' + v + '</div>' + (s ? '<div class="s">' + s + '</div>' : '') + '</div>'; }
  function itemEval(e, extra) {
    var u = e.unitario;
    return '<div class="it" data-open="' + esc(e.id) + '">' + scBox(e.score) + '<div style="min-width:0;flex:1"><div class="t">' + esc(e.nombre) + '</div>' +
      '<div class="m">' + (e.sku ? esc(e.sku) + ' · ' : '') + (u ? 'margen ' + fp(u.margenNetoPct) + ' · ' : '') + (e.uMes != null ? fn(e.uMes) + ' u/mes · ' : '') + (e.gananciaMes != null ? fm(e.gananciaMes) + '/mes' : '') + '</div>' +
      '<div class="row" style="margin-top:4px;gap:6px">' + chipDec(e.decision) + '<span class="chip">Riesgo ' + e.nivelRiesgo + '</span><span class="chip">Confianza ' + e.confianzaTxt + '</span>' + (extra || '') + '</div></div></div>';
  }
  function spark(vals, w, h) {
    w = w || 220; h = h || 46; var mx = Math.max.apply(null, vals.concat([1])), bw = w / vals.length;
    return '<svg viewBox="0 0 ' + w + ' ' + (h + 12) + '" width="100%" style="max-width:' + w + 'px" role="img" aria-label="Ventas por mes">' + vals.map(function (v, i) {
      var bh = Math.max(1, v / mx * h); return '<rect x="' + (i * bw + 1) + '" y="' + (h - bh) + '" width="' + (bw - 2) + '" height="' + bh + '" rx="2" fill="var(--acc)" opacity="' + (i === vals.length - 1 ? 1 : .55) + '"><title>' + v + ' u</title></rect>';
    }).join('') + '</svg>';
  }
  function curvaCaja(fl) {
    if (!fl || !fl.semanas.length) return '';
    var pts = fl.semanas, w = 520, h = 140, mn = Math.min.apply(null, pts.map(function (p) { return p.caja; }).concat([0])), mx = Math.max.apply(null, pts.map(function (p) { return p.caja; }).concat([0]));
    var dx = w / Math.max(1, pts[pts.length - 1].dia), sy = function (v) { return 8 + (mx - v) / ((mx - mn) || 1) * (h - 16); };
    var d = pts.map(function (p, i) { return (i ? 'L' : 'M') + (p.dia * dx).toFixed(1) + ' ' + sy(p.caja).toFixed(1); }).join(' ');
    var pb = fl.diasRecupero != null ? '<line x1="' + fl.diasRecupero * dx + '" x2="' + fl.diasRecupero * dx + '" y1="0" y2="' + h + '" stroke="var(--ok)" stroke-dasharray="3 3"/><text x="' + (fl.diasRecupero * dx + 4) + '" y="12">recupero día ' + fl.diasRecupero + '</text>' : '';
    return '<svg viewBox="0 0 ' + w + ' ' + (h + 14) + '" width="100%" role="img" aria-label="Caja acumulada del lote"><line x1="0" x2="' + w + '" y1="' + sy(0) + '" y2="' + sy(0) + '" stroke="var(--line)"/>' + pb +
      '<path d="' + d + '" fill="none" stroke="var(--acc)" stroke-width="2"/><text x="0" y="' + (h + 12) + '">día 0</text><text x="' + (w - 60) + '" y="' + (h + 12) + '">día ' + pts[pts.length - 1].dia + '</text>' +
      '<text x="4" y="' + (sy(mn) - 4) + '">' + fm(mn) + '</text></svg>';
  }

  /* ---------------- Vistas ---------------- */
  var VISTAS = {}, AFTER = {};

  VISTAS.inicio = function () {
    var ev = S.evals, cfg = S.cfg, P = S.P;
    var top = ev.concat(S.nuevos).filter(function (e) { return (e.decision === 'COMPRAR' || e.decision === 'COMPRAR PARA TESTEAR') && e.unitario && e.uMes; })
      .sort(function (a, b) { return b.score - a.score || (b.gananciaMes || 0) - (a.gananciaMes || 0); });
    var best = top[0];
    var perd = ev.filter(function (e) { return e.unitario && e.unitario.bolsillo < 0 && e.uMes >= 2; });
    var perdMes = perd.reduce(function (s, e) { return s - e.unitario.bolsillo * e.uMes; }, 0);
    var ganMes = ev.reduce(function (s, e) { return s + (e.unitario && e.uMes ? e.unitario.bolsillo * e.uMes : 0); }, 0);
    var brutoMes = ev.reduce(function (s, e) { return s + (e.unitario && e.uMes ? e.unitario.bruto * e.uMes : 0); }, 0);
    var al = alertasVisibles(), crit = al.filter(function (a) { return a.nivel === 'CRÍTICO' || a.nivel === 'URGENTE'; });
    var k = M.cartera(ev.concat(S.nuevos), cfg);
    var h = '';
    if (S.demo) h += '<div class="card demo" style="margin-top:14px"><b>DEMO:</b> todos los productos y números de esta vista son ficticios, sólo para mostrar cómo funciona.</div>';
    if (cfg.autonomia.detenido) h += '<div class="card" style="margin-top:14px;background:var(--badb)"><b class="bad">Agentes detenidos.</b> No se generan recomendaciones de compra. <button class="btn sm" data-act="reanudar">Reanudar</button></div>';
    h += '<h1>¿Qué conviene comprar hoy?</h1><p class="sub">Calculado en este dispositivo sobre ' + fn(ev.length) + ' productos con ventas reales y tu configuración (' + (S.ms / 1000).toFixed(1).replace('.', ',') + ' s).</p>';
    if (best) {
      var c = best.cantidades, inv = best.unitario.mercaderia / best.unitario.q * best.loteBase;
      h += '<div class="card hero" data-open="' + esc(best.id) + '" style="cursor:pointer"><div class="row" style="align-items:flex-start">' + scBox(best.score) + '<div style="flex:1;min-width:0"><div class="l small">MEJOR OPORTUNIDAD DEL DÍA</div><div style="font-size:18px;font-weight:700">' + esc(best.nombre) + '</div><div class="m small">' + esc(best.sku || '') + ' · ' + esc(best.nivel) + '</div></div></div>' +
        '<div class="grid g4" style="margin-top:12px">' +
        heroK('Decisión', best.decision) + heroK('Por qué', best.motivo) + heroK('Invertir', fm(best.capital) + ' <span class="small">(' + best.loteBase + ' u, mercadería ' + fm(inv) + ' + IVA)</span>') +
        heroK('Ganancia', fm(best.gananciaLote) + ' el lote · ' + fm(best.gananciaMes) + '/mes') + heroK('Riesgo', best.nivelRiesgo + ' · confianza ' + best.confianzaTxt) +
        heroK('Dónde', esc((best._o && best._o.proveedor && best._o.proveedor.nombre) || (best._s && best._s.hoja) || 'Sin proveedor cargado')) + heroK('Cuánto', 'Inicial ' + c.inicial + ' · ideal ' + c.ideal + ' · máx. ' + c.maxima + ' u') +
        heroK('Ahora', best.decision === 'COMPRAR' ? 'Pedir cotización y confirmar stock' : 'Comprar lote de prueba y medir 30 días') + '</div></div>';
    } else h += '<div class="card">Todavía no hay oportunidades con datos suficientes.</div>';
    h += '<h3>Panel financiero</h3><div class="grid g4">' +
      kpi('Capital disponible', cfg.capital.disponible ? fm(cfg.capital.disponible) : '<span class="warn">Sin cargar</span>', '<a href="#config">Cargarlo en Configuración</a>') +
      kpi('Cartera recomendada', k.error ? '—' : fm(k.asignado), k.error ? 'Necesita capital disponible' : k.items.length + ' compras · libre ' + fm(k.libre)) +
      kpi('Ganancia esperada de la cartera', k.error ? '—' : fm(k.gananciaEsperada), k.error ? '' : 'ROI ' + fp(k.roiCartera) + ' sobre lo invertido') +
      kpi('Bolsillo mensual estimado', fm(ganMes), 'Antes de Ganancias · sobre bruto ' + fm(brutoMes) + ' (' + fp(brutoMes ? ganMes / brutoMes * 100 : 0) + ')') +
      kpi('Pérdida por SKUs en rojo', '<span class="bad">' + fm(perdMes) + '</span>', perd.length + ' SKU venden con pérdida por mes') + '</div>';
    h += '<h3>Panel de oportunidades</h3><div class="grid g4">' +
      kpi('Productos analizados', fn(ev.length + S.nuevos.length), fn(S.nuevos.length) + ' nuevos cargados por vos') +
      kpi('Comprar / reponer', ev.concat(S.nuevos).filter(function (e) { return e.decision === 'COMPRAR'; }).length, 'Testear: ' + ev.concat(S.nuevos).filter(function (e) { return e.decision === 'COMPRAR PARA TESTEAR'; }).length) +
      kpi('Descartados', ev.concat(S.nuevos).filter(function (e) { return e.decision === 'DESCARTAR'; }).length, 'Negociar: ' + ev.concat(S.nuevos).filter(function (e) { return e.decision === 'NEGOCIAR PRECIO'; }).length) +
      kpi('Score promedio', fn(r2(ev.reduce(function (s, e) { return s + e.score; }, 0) / (ev.length || 1))), 'Sube cuando se conectan competencia y proveedores') +
      kpi('Alertas urgentes', crit.length, '<a href="#alertas">Ver alertas</a>') + '</div>';
    h += '<div class="grid g2" style="margin-top:12px"><div class="card"><h2>Top para comprar o reponer</h2><div class="list">' + top.slice(0, 8).map(function (e) { return itemEval(e); }).join('') + '</div></div>' +
      '<div class="card"><h2>Lo urgente</h2><div class="list">' + crit.slice(0, 8).map(itemAlerta).join('') + '</div><p class="small mute">Oportunidades en tu operación: ' + S.res.hunter.length + ' · <a href="#oportunidades">ver</a></p></div></div>';
    return h;
  };
  function heroK(l, v) { return '<div><div class="l small">' + l + '</div><div style="font-weight:600">' + v + '</div></div>'; }

  function itemAlerta(a) {
    return '<div class="it" data-open="sku:' + esc(a.sku) + '"><span class="chip lv-' + a.nivel + '">' + a.nivel + '</span><div style="flex:1;min-width:0"><div class="t">' + esc(a.titulo) + (a.nueva ? ' <span class="chip">nueva</span>' : '') + ' · ' + esc(a.nombre || a.sku) + '</div><div class="m">' + esc(a.detalle) + '</div><div class="small"><b>Acción:</b> ' + esc(a.accion) + '</div></div></div>';
  }

  VISTAS.oportunidades = function () {
    var f = S.filtro.op || 'todas';
    var hunter = S.res.hunter.filter(function (h) { return f === 'todas' || f === h.tipo; });
    var h = '<h1>Oportunidades</h1><p class="sub">Agente Hunter. Dentro de tu operación usa tus ventas reales; para productos nuevos evalúa lo que cargues o importes (listas de proveedores, ideas, links).</p>';
    h += vistaInvestigar();
    h += '<div class="card" style="margin-top:12px"><h2>Evaluar productos nuevos</h2><div class="btns"><button class="btn pri" data-act="nuevo">+ Cargar un producto</button><label class="btn">Importar lista (CSV / Excel)<input type="file" id="impLista" accept=".csv,.txt,.xlsx,.xls" hidden></label><button class="btn" data-act="plantilla">Descargar plantilla</button></div>' +
      '<p class="small mute">Columnas que entiende: producto, costo, moneda, iva (con/sin), pack, moq, proveedor, precio_venta (competencia), ventas_mes, vendedores, importado, link. Evalúa cientos de filas en segundos.</p>' +
      (S.nuevos.length ? '<div class="list">' + S.nuevos.slice().sort(function (a, b) { return b.score - a.score; }).map(function (e) { return itemEval(e, '<span class="chip">' + esc((e._o.proveedor && e._o.proveedor.nombre) || 'sin proveedor') + '</span>'); }).join('') + '</div>' : '<p class="mute">Todavía no cargaste productos nuevos.</p>') + '</div>';
    var mk = S.P.mercado;
    if (mk && mk.masVendidos) {
      var nc = mk.nombresCategorias || {};
      h += '<div class="card" style="margin-top:12px"><h2>Más vendidos de ML en tus categorías que no tenés (' + mk.masVendidos.length + ')</h2><p class="small mute">Fuente: API oficial de Mercado Libre, ' + new Date(mk.fecha).toLocaleDateString('es-AR') + '. Muestra cuánto podés pagar como máximo para cumplir tu margen y tu regla de ' + S.cfg.objetivos.multiploCosto + '×. Sin costo de proveedor todavía no hay decisión de compra.</p><div class="tbl"><table><tr><th>#</th><th>Producto</th><th>Categoría</th><th class="n">Precio ML</th><th class="n">Costo máx. (margen ' + S.cfg.objetivos.margenMinimoPct + '%)</th><th class="n">Costo máx. (' + S.cfg.objetivos.multiploCosto + '×)</th><th></th></tr>' +
        mk.masVendidos.slice(0, 120).map(function (x, i) { var cm = x.precio ? M.costoMaximo(x.precio, { costo: 0 }, S.cfg) : null; return '<tr><td>' + x.posicion + '</td><td>' + (x.link ? '<a target="_blank" rel="noopener" href="' + esc(x.link) + '">' + esc(x.nombre) + '</a>' : esc(x.nombre)) + '</td><td class="small">' + esc(nc[x.categoria] || x.categoria) + '</td><td class="n">' + fm(x.precio) + '</td><td class="n">' + fm(cm && cm.porMargen) + '</td><td class="n">' + fm(cm && cm.porMultiplo) + '</td><td><button class="btn sm" data-act="evaluarMV" data-i="' + i + '">Evaluar</button></td></tr>'; }).join('') + '</table></div></div>';
      if (mk.tendencias && mk.tendencias.length) h += '<div class="card" style="margin-top:12px"><h2>Búsquedas en tendencia en tus categorías</h2><div class="btns">' + mk.tendencias.map(function (t) { return '<a class="chip" target="_blank" rel="noopener" href="' + esc(t.link) + '">' + esc(t.palabra) + ' · ' + esc(nc[t.categoria] || t.categoria) + '</a>'; }).join(' ') + '</div></div>';
    }
    h += '<div class="card" style="margin-top:12px"><h2>En tu operación (' + S.res.hunter.length + ')</h2><div class="btns" style="margin-bottom:8px">' + ['todas', 'Escalar', 'Recuperar', 'Kit'].map(function (t) { return '<button class="btn sm' + (f === t ? ' pri' : '') + '" data-fop="' + t + '">' + t + '</button>'; }).join('') + '</div>' +
      '<p class="small mute"><b>Escalar</b>: rinde ≥' + S.cfg.objetivos.sobreCostoExcelentePct + '% sobre el costo y crece. <b>Recuperar</b>: vendía mucho y cayó (posible quiebre de stock). <b>Kit</b>: alta rotación y precio bajo donde el cargo fijo pesa.</p>' +
      '<div class="list">' + hunter.slice(0, 120).map(function (o) { var e = S.byId['sku:' + o.sku]; return e ? itemEval(e, '<span class="chip">' + o.tipo + '</span>').replace('</div></div></div>', '<div class="small" style="margin-top:4px">' + esc(o.texto) + '</div></div></div></div>') : ''; }).join('') + '</div></div>';
    return h;
  };

  /* -------- Investigar producto nuevo (foto / link / texto) -------- */
  function invCoef() { return S.L.invCoef != null ? S.L.invCoef : 3868.24; }
  var KEY_GEM = 'burdah-motor-gemini';
  function iaActiva() { return ls.get('burdah-motor-ia') || 'gemini'; }
  function vistaInvestigar() {
    var ia = iaActiva(), key = ls.get(ia === 'claude' ? KEY_API : KEY_GEM), hist = S.L.investigaciones || [];
    var h = '<div class="card"><h2>Investigar un producto nuevo</h2><p class="small mute">Sacale una foto, pegá el link (Alibaba, 1688, Mercado Libre, Temu, Instagram…) o describilo. La IA lo identifica y lee Mercado Libre Argentina y Alibaba para traer precios, vendidos y precio de fábrica, más NCM y requisitos. Después <b>el motor</b> aplica tus reglas (precio ≥ ' + S.cfg.objetivos.multiploCosto + '× costo, margen mínimo ' + S.cfg.objetivos.margenMinimoPct + '%, ML, IVA, IIBB, estructura ' + S.cfg.producto.estructuraPct + '%) y da el veredicto.</p>' +
      '<div class="form"><label class="f">IA<select id="invIA"><option value="gemini"' + (ia === 'gemini' ? ' selected' : '') + '>Gemini de Google (gratis, cupo diario)</option><option value="claude"' + (ia === 'claude' ? ' selected' : '') + '>Claude (pago por uso, más completo)</option></select></label></div>';
    if (!key) h += ia === 'gemini'
      ? '<div class="card" style="background:var(--warnb);margin-top:8px"><b>Falta la clave gratis de Gemini.</b> Entrá a <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener">aistudio.google.com/apikey</a> con tu cuenta de Google, tocá <i>Create API key</i> y pegala acá. No pide tarjeta. Queda guardada sólo en este dispositivo. Ojo: en el plan gratis Google puede usar lo que le mandás para mejorar sus productos; el motor sólo le manda la foto, el link y la descripción, nunca tus costos ni ventas.<div class="form" style="margin-top:8px"><label class="f">Clave de Gemini (empieza con AIza)<input type="password" id="invKey" autocomplete="off"></label><div style="align-self:end"><button class="btn pri" data-act="invGuardarKey">Guardar clave</button></div></div></div>'
      : '<div class="card" style="background:var(--warnb);margin-top:8px"><b>Falta la clave de API de Claude.</b> Creala en <a href="https://console.anthropic.com/settings/keys" target="_blank" rel="noopener">console.anthropic.com → API Keys</a> (necesita saldo cargado). Queda guardada sólo en este dispositivo.<div class="form" style="margin-top:8px"><label class="f">Clave (empieza con sk-ant-)<input type="password" id="invKey" autocomplete="off"></label><div style="align-self:end"><button class="btn pri" data-act="invGuardarKey">Guardar clave</button></div></div></div>';
    h += '<div class="form" style="margin-top:8px"><label class="f">Foto<input type="file" id="invFoto" accept="image/*"></label><label class="f">Link<input type="url" id="invLink" placeholder="https://…"></label><label class="f">Descripción (opcional)<input type="text" id="invTxt" placeholder="Ej. organizador de cubiertos de bambú extensible"></label><label class="f">Tu coeficiente: ARS de costo puesto por USD FOB<input type="number" step="any" id="invCoef" value="' + invCoef() + '"></label></div>' +
      '<div class="btns" style="margin-top:8px"><button class="btn pri" data-act="invIr"' + (key ? '' : ' disabled') + '>Investigar' + (ia === 'gemini' ? ' gratis' : '') + '</button>' + (key ? '<button class="btn sm" data-act="invBorrarKey">Quitar clave</button>' : '') + '</div><div id="invProg" class="small mute" style="margin-top:8px"></div><div id="invRes"></div>';
    h += '<details style="margin-top:10px"' + (key ? '' : ' open') + '><summary><b>Sin IA: calcular a mano</b> <span class="small mute">(gratis y sin límite)</span></summary><p class="small mute">Buscá el producto con los botones, mirá el precio en ML y el FOB del proveedor, y cargalos acá: el veredicto sale al instante con tus reglas.</p><div class="btns" id="manLinks"></div>' +
      '<div class="form" style="margin-top:8px"><label class="f">Producto<input type="text" id="manNom" placeholder="Nombre"></label><label class="f">Precio de venta en ML (final)<input type="number" step="any" id="manP"></label><label class="f">FOB por unidad (USD)<input type="number" step="any" id="manFob"></label><label class="f">o costo neto en pesos (sin IVA)<input type="number" step="any" id="manC"></label><label class="f">Ventas estimadas u/mes<input type="number" step="any" id="manU"></label><label class="f">Cantidad mínima (MOQ)<input type="number" step="any" id="manMoq"></label></div><div id="manRes" style="margin-top:8px"></div><div class="btns"><button class="btn" data-act="manGuardar">Guardar como oportunidad</button></div></details>';
    if (hist.length) h += '<h3 style="margin-top:12px">Investigados (' + hist.length + ')</h3><div class="list">' + hist.map(function (x, i) { var v = x.eval; return '<div class="it" data-invver="' + i + '">' + (v ? scBox(v.score) : '') + '<div style="min-width:0;flex:1"><div class="t">' + esc(x.datos.producto.nombre) + '</div><div class="m">' + new Date(x.fecha).toLocaleDateString('es-AR') + (x.num.precios ? ' · ML ' + fm(x.num.precios.mediana) : '') + (x.num.costo ? ' · costo ' + fm(x.num.costo.v) : '') + '</div>' + (v ? '<div class="row" style="margin-top:4px;gap:6px">' + chipDec(v.decision) + '</div>' : '') + '</div></div>'; }).join('') + '</div>';
    h += '</div>';
    var cz = S.P.cazador && S.P.cazador.ultima;
    h += '<div class="card" style="margin-top:12px"><h2>Propuestos por el Cazador' + (cz ? ' (' + cz.items.length + ')' : '') + '</h2>';
    if (!cz) h += '<p class="small mute">El Cazador busca solo productos nuevos lunes, miércoles y viernes a las 7:15: mira más vendidos y tendencias de ML en categorías afines a lo que ya vendés, busca el precio de fábrica y aplica tus reglas. Para activarlo gratis, cargá tu clave de Gemini como secreto <code>GEMINI_API_KEY</code> en GitHub (Settings → Secrets and variables → Actions).</p>';
    else h += '<p class="small mute">Corrida del ' + new Date(cz.fecha).toLocaleString('es-AR') + ' · ' + (cz.ia === 'gemini' ? 'Gemini (gratis)' : 'costo aprox. USD ' + String(cz.costoUSD).replace('.', ',')) + '. Precios de ML y de fábrica sacados de la web (ESTIMADO); demanda y NCM son estimaciones (INFERIDO). Tocá uno para ver el detalle.</p><div class="list">' + cz.items.map(function (x, i) { var v = x.eval; return '<div class="it" data-cazver="' + i + '">' + (v ? scBox(v.score) : '') + '<div style="min-width:0;flex:1"><div class="t">' + esc(x.datos.producto.nombre) + '</div><div class="m">' + (x.num.precios ? 'ML ' + fm(x.num.precios.mediana) : 'sin precio ML') + (x.num.costo ? ' · costo ' + fm(x.num.costo.v) + ' · ' + fn(r2(x.num.precios ? x.num.precios.mediana / x.num.costo.v : 0)) + '×' : '') + (x.datos.mercado.uMesEstimadas != null ? ' · ~' + fn(x.datos.mercado.uMesEstimadas) + ' u/mes' : '') + '</div>' + (v ? '<div class="row" style="margin-top:4px;gap:6px">' + chipDec(v.decision) + '</div>' : '') + '</div></div>'; }).join('') + '</div><div id="cazRes"></div>';
    return h + '</div>';
  }
  function cazItem(cz, i) { var it = cz.items[i]; return { cazador: true, datos: it.datos, num: it.num, eval: it.eval, fuentes: [], informe: '', fecha: cz.fecha + ':' + i }; }
  function evalInvestigacion(x) {
    var o = construirNuevo(x.num.raw, 'inv:' + x.fecha); var e = M.evaluar(o, S.cfg); return { o: o, e: e };
  }
  function pintarInvestigacion(x, idx) {
    var d = x.datos, n = x.num, ev = n.raw.precio !== '' && n.raw.costo !== '' ? evalInvestigacion(x).e : null, u = ev && ev.unitario;
    var h = '<div class="card" style="margin-top:12px;background:var(--bg)"><h2>' + esc(d.producto.nombre) + '</h2><p class="small">' + esc(d.producto.descripcion) + '</p>';
    if (ev) h += '<div class="row" style="gap:10px;align-items:center">' + scBox(ev.score) + '<div>' + chipDec(ev.decision) + ' <span class="chip">Confianza de la investigación: ' + esc(d.confianza) + '</span><div class="small" style="margin-top:4px">' + esc(ev.motivo) + '</div></div></div>';
    else h += '<p class="warn"><b>Sin veredicto todavía.</b> Falta: ' + esc(n.faltan.join(', ')) + '. Podés completarlo a mano con "Guardar como oportunidad" y editar.</p>';
    h += '<div class="grid g4" style="margin-top:10px">' +
      kpi('Precio en ML (mediana)', n.precios ? fm(n.precios.mediana) : '—', n.precios ? n.precios.n + ' publicaciones · ' + fm(n.precios.min) + ' a ' + fm(n.precios.max) + ' · ESTIMADO (web)' : 'no encontrado') +
      kpi('Costo puesto estimado', n.costo ? fm(n.costo.v) : '—', n.costo ? n.costo.base : 'sin proveedor con precio') +
      kpi('Precio ÷ costo', u ? fn(r2(n.precios.mediana / n.costo.v)) + '×' : '—', 'tu regla: ≥ ' + S.cfg.objetivos.multiploCosto + '×') +
      kpi('Te queda por venta', u ? fm(u.bolsillo) : '—', u ? fp(u.margenNetoPct) + ' neto · ' + fp(u.sobreCostoPct) + ' sobre costo' : '') + '</div>';
    if (n.limites) h += '<p class="small" style="margin-top:8px"><b>Para cumplir tus reglas a ' + fm(n.precios.mediana) + ':</b> costo máximo ' + fm(n.limites.costoMax6x) + ' (regla ' + S.cfg.objetivos.multiploCosto + '×)' + (n.limites.fobMax6x ? ' = <b>USD ' + String(n.limites.fobMax6x).replace('.', ',') + ' FOB</b> con tu coeficiente' : '') + ' · costo máximo por margen ' + S.cfg.objetivos.margenMinimoPct + '%: ' + fm(n.limites.costoMaxMargen) + '.</p>';
    h += '<p class="small"><b>Demanda:</b> ' + esc(d.mercado.senalesDemanda) + (d.mercado.uMesEstimadas != null ? ' Estimación: ' + fn(d.mercado.uMesEstimadas) + ' u/mes (INFERIDO: ' + esc(d.mercado.baseEstimacion) + ').' : '') + (d.mercado.vendedoresAprox != null ? ' Vendedores: ~' + d.mercado.vendedoresAprox + '.' : '') + '</p>';
    if (d.mercado.publicaciones.length) h += '<div class="tbl"><table><tr><th>Publicación en ML</th><th class="n">Precio</th><th>Vendidos</th></tr>' + d.mercado.publicaciones.map(function (p) { return '<tr><td><a href="' + esc(p.url) + '" target="_blank" rel="noopener">' + esc(p.titulo.slice(0, 70)) + '</a>' + (p.oficial ? ' <span class="chip">oficial</span>' : '') + '</td><td class="n">' + (p.precio != null ? fm(p.precio) : '—') + '</td><td class="small">' + esc(p.vendidos) + '</td></tr>'; }).join('') + '</table></div>';
    if (d.proveedores.length) h += '<div class="tbl" style="margin-top:8px"><table><tr><th>Proveedor</th><th class="n">Precio</th><th class="n">MOQ</th></tr>' + d.proveedores.map(function (p) { return '<tr><td><a href="' + esc(p.url) + '" target="_blank" rel="noopener">' + esc(p.sitio) + '</a> <span class="small mute">' + esc(p.titulo.slice(0, 50)) + '</span></td><td class="n">' + esc(p.moneda) + ' ' + [p.precioMin, p.precioMax].filter(function (v) { return v != null; }).map(function (v) { return String(v).replace('.', ','); }).join(' a ') + (p.moneda === 'ARS' ? (p.conIva ? ' c/IVA' : ' + IVA') : '') + '</td><td class="n">' + (p.moq != null ? p.moq : '—') + '</td></tr>'; }).join('') + '</table></div><p class="small mute">Un proveedor con página web no es un proveedor confiable: verificalo y calificalo en Proveedores antes de comprar.</p>';
    var im = d.importacion;
    h += '<p class="small"><b>Importación:</b> NCM probable ' + esc(im.ncm || 'sin dato') + (im.derechoPct != null ? ', derecho ~' + fn(im.derechoPct) + '%' : '') + (im.pesoKg != null ? ', ' + fn(im.pesoKg) + ' kg/u' : '') + ' (INFERIDO: confirmalo con tu despachante).' + (im.requisitos.length ? ' <b>Requisitos:</b> ' + esc(im.requisitos.join('; ')) + '.' : '') + '</p>';
    if (d.riesgos.length) h += '<p class="small"><b>Riesgos:</b> ' + esc(d.riesgos.join(' · ')) + '</p>';
    h += '<p class="small"><b>Resumen de la IA:</b> ' + esc(d.resumen) + '</p>';
    if (x.informe) h += '<details><summary class="small">Informe completo y ' + x.fuentes.length + ' fuentes</summary><pre class="rep" style="white-space:pre-wrap">' + esc(x.informe) + '</pre><ul class="small">' + x.fuentes.map(function (f) { return '<li><a href="' + esc(f.url) + '" target="_blank" rel="noopener">' + esc(f.titulo) + '</a></li>'; }).join('') + '</ul></details>';
    if (x.notas && x.notas.length) h += '<p class="small warn">' + esc(x.notas.join(' ')) + '</p>';
    if (x.uso) h += '<p class="small mute">Investigado con ' + esc(x.modelo) + (x.proveedorIA === 'gemini' ? ' · ' + (x.uso.pedidos || 0) + ' pedidos del cupo gratis del día' : ' · ' + x.uso.busquedas + ' búsquedas · costo aprox. USD ' + String(IV.costoUSD(x.uso)).replace('.', ',')) + '.</p>';
    h += x.cazador ? '<div class="btns"><button class="btn pri" data-act="cazGuardar" data-i="' + idx + '">Guardar como oportunidad</button></div></div>' : '<div class="btns"><button class="btn pri" data-act="invGuardar" data-i="' + idx + '">Guardar como oportunidad</button><button class="btn" data-act="invBorrar" data-i="' + idx + '">Borrar</button></div></div>';
    return h;
  }
  function correrInvestigacion() {
    var ia = iaActiva(), key = ls.get(ia === 'claude' ? KEY_API : KEY_GEM); if (!key) { toast('Falta la clave'); return; }
    var file = $('#invFoto').files[0], link = $('#invLink').value.trim(), txt = $('#invTxt').value.trim();
    var coef = Number($('#invCoef').value) || null; if (coef !== invCoef()) { S.L.invCoef = coef; guardarLocal(); }
    if (!file && !link && !txt) { toast('Cargá una foto, un link o una descripción'); return; }
    var prog = $('#invProg'), log = [], btn = $('[data-act=invIr]'); btn.disabled = true;
    var paso = function (t) { log.push(t); prog.innerHTML = '<b>Investigando…</b><br>' + log.slice(-6).map(esc).join('<br>'); };
    paso('Preparando el pedido');
    (file ? IV.prepararImagen(file) : Promise.resolve(null)).then(function (img) {
      return (ia === 'claude' ? IV.investigar : IV.investigarGemini)({ apiKey: key, imagen: img, link: link, texto: txt }, paso);
    }).then(function (r) {
      r.num = IV.aNumeros(r.datos, S.cfg, { coeficiente: coef });
      var v = r.num.raw.precio !== '' && r.num.raw.costo !== '' ? evalInvestigacion(r).e : null;
      r.eval = v ? { score: v.score, decision: v.decision } : null;
      r.pedido = { link: link, texto: txt, foto: !!file };
      S.L.investigaciones = [r].concat(S.L.investigaciones || []).slice(0, 30);
      auditar('investigación', r.datos.producto.nombre + (v ? ' → ' + v.decision : '')); guardarLocal();
      prog.innerHTML = ''; btn.disabled = false; $('#invRes').innerHTML = pintarInvestigacion(r, 0);
    }).catch(function (e) {
      btn.disabled = false;
      var m = ia === 'gemini' ? (e && e.message) || 'Error' : e && e.status === 401 ? 'La clave de API no es válida.' : e && e.status === 429 ? 'Claude está con mucha demanda o se terminó el saldo/límite de tu cuenta. Probá en un rato.' : e && e.status === 400 && /credit|balance/i.test(e.message || '') ? 'Tu cuenta de Claude no tiene saldo: cargalo en console.anthropic.com → Billing.' : (e && e.message) || 'Error';
      prog.innerHTML = '<span class="bad"><b>No se pudo investigar.</b> ' + esc(m) + '</span>';
    });
  }

  function manualCalc() {
    var g = function (id) { var v = $('#' + id).value; return v === '' ? null : Number(v); };
    var P = g('manP'), fob = g('manFob'), c = g('manC'), u = g('manU'), coef = Number($('#invCoef').value) || invCoef();
    var nom = $('#manNom').value.trim() || $('#invTxt').value.trim();
    $('#manLinks').innerHTML = nom ? linksProveedores(nom) : '<span class="small mute">Escribí el nombre del producto para ver los botones de búsqueda.</span>';
    var costo = c != null ? c : fob != null ? r2(fob * coef) : null;
    if (!P) { $('#manRes').innerHTML = ''; S._man = null; return; }
    var cm = M.costoMaximo(P, { costo: 0 }, S.cfg), h = '<p class="small"><b>A ' + fm(P) + ' podés pagar como máximo:</b> ' + fm(cm.porMultiplo) + ' (regla ' + S.cfg.objetivos.multiploCosto + '×) = <b>USD ' + String(r2(cm.porMultiplo / coef)).replace('.', ',') + ' FOB</b> · por margen ' + S.cfg.objetivos.margenMinimoPct + '%: ' + fm(cm.porMargen) + '.</p>';
    S._man = { nombre: nom || 'Producto calculado a mano', costo: costo, moneda: 'ARS', iva: 'sin', precio: P, uMes: u != null ? u : '', fuenteDem: 'Estimación propia', moq: g('manMoq') || '', importacion: c == null && fob != null };
    if (costo) {
      var e = M.evaluar(construirNuevo(S._man, 'man'), S.cfg), uu = e.unitario;
      h += '<div class="row" style="gap:10px;align-items:center">' + scBox(e.score) + '<div>' + chipDec(e.decision) + '<div class="small">' + fm(P) + ' ÷ ' + fm(costo) + ' = <b>' + fn(r2(P / costo)) + '×</b> · te queda ' + fm(uu.bolsillo) + ' por venta (' + fp(uu.margenNetoPct) + ' neto)</div><div class="small mute">' + esc(e.motivo) + '</div></div></div>';
    }
    $('#manRes').innerHTML = h;
  }
  AFTER.oportunidades = function () {
    var sel = $('#invIA'); if (sel) sel.addEventListener('change', function () { ls.set('burdah-motor-ia', sel.value); ir('oportunidades'); });
    $$('#manNom,#manP,#manFob,#manC,#manU,#manMoq,#invCoef,#invTxt').forEach(function (x) { x.addEventListener('input', manualCalc); }); manualCalc();
  };

  VISTAS.catalogo = function () {
    var q = S.filtro.q || '', d = S.filtro.d || '', o = S.filtro.o || 'score';
    var h = '<h1>Productos</h1><p class="sub">Tu catálogo con ventas reales de ' + esc(S.P.meta.desde) + ' a ' + esc(S.P.meta.hasta) + '. Tocá un producto para ver su ficha.</p>';
    h += '<div class="card"><div class="form"><label class="f">Buscar<input type="search" id="fq" value="' + esc(q) + '" placeholder="SKU o título"></label>' +
      '<label class="f">Decisión<select id="fd"><option value="">Todas</option>' + ['COMPRAR', 'COMPRAR PARA TESTEAR', 'NEGOCIAR PRECIO', 'BUSCAR OTRO PROVEEDOR', 'REVISAR', 'ESPERAR', 'DESCARTAR'].map(function (x) { return '<option' + (d === x ? ' selected' : '') + '>' + x + '</option>'; }).join('') + '</select></label>' +
      '<label class="f">Ordenar<select id="fo">' + [['score', 'Score'], ['gan', 'Ganancia/mes'], ['margen', 'Margen'], ['perdida', 'Pérdida/mes'], ['uMes', 'Ventas/mes'], ['roi', 'ROI mensual']].map(function (x) { return '<option value="' + x[0] + '"' + (o === x[0] ? ' selected' : '') + '>' + x[1] + '</option>'; }).join('') + '</select></label></div></div>';
    h += '<div class="card" style="margin-top:12px"><div class="tbl"><table id="tcat"></table></div><p class="small mute" id="tcatInfo"></p></div>';
    return h;
  };
  AFTER.catalogo = function () {
    function pintar() {
      var q = (S.filtro.q || '').toLowerCase(), d = S.filtro.d || '', o = S.filtro.o || 'score';
      var L = S.evals.concat(S.nuevos).filter(function (e) { return (!q || (e.sku + ' ' + e.nombre).toLowerCase().indexOf(q) >= 0) && (!d || e.decision === d); });
      var key = { score: function (e) { return e.score; }, gan: function (e) { return e.gananciaMes || -1e12; }, margen: function (e) { return e.unitario ? e.unitario.margenNetoPct : -1e9; }, perdida: function (e) { return e.unitario && e.uMes ? -e.unitario.bolsillo * e.uMes : -1e12; }, uMes: function (e) { return e.uMes || 0; }, roi: function (e) { return e.roiMensual || -1e9; } }[o];
      L.sort(function (a, b) { return key(b) - key(a); });
      $('#tcat').innerHTML = '<tr><th>Score</th><th>Producto</th><th>Decisión</th><th class="n">Precio</th><th class="n">Costo neto</th><th class="n">Margen neto</th><th class="n">u/mes</th><th class="n">Bolsillo/mes</th></tr>' + L.slice(0, 250).map(function (e) {
        var u = e.unitario;
        return '<tr data-open="' + esc(e.id) + '" style="cursor:pointer"><td>' + e.score + '</td><td><b>' + esc(e.sku || '') + '</b> ' + esc((e.nombre || '').slice(0, 60)) + '</td><td>' + chipDec(e.decision) + '</td><td class="n">' + fm(u ? u.P : null) + '</td><td class="n">' + fm(u ? u.mercaderia / u.q : null) + '</td><td class="n ' + (u && u.margenNetoPct < 0 ? 'bad' : '') + '">' + fp(u ? u.margenNetoPct : null) + '</td><td class="n">' + fn(e.uMes) + '</td><td class="n ' + (e.gananciaMes < 0 ? 'bad' : '') + '">' + fm(e.gananciaMes) + '</td></tr>';
      }).join('');
      $('#tcatInfo').textContent = L.length + ' productos' + (L.length > 250 ? ' (se muestran 250; usá la búsqueda)' : '');
    }
    var deb; $('#fq').addEventListener('input', function (ev) { S.filtro.q = ev.target.value; clearTimeout(deb); deb = setTimeout(pintar, 150); });
    $('#fd').addEventListener('change', function (ev) { S.filtro.d = ev.target.value; pintar(); });
    $('#fo').addEventListener('change', function (ev) { S.filtro.o = ev.target.value; pintar(); });
    pintar();
  };

  VISTAS.compras = function () {
    var cfg = S.cfg, k = M.cartera(S.evals.concat(S.nuevos), cfg);
    var h = '<h1>Compras</h1><p class="sub">Agente de compras + asignación del capital. Prioriza ROI mensual ajustado por riesgo y confianza, con topes por producto (' + cfg.capital.maxPorProductoPct + '%) y por familia (' + cfg.capital.maxPorFamiliaPct + '%), y reserva de liquidez (' + cfg.capital.reservaLiquidezPct + '%).</p>';
    h += '<div class="card"><div class="form"><label class="f">Capital disponible para mercadería (ARS)<input type="number" id="capIn" value="' + (cfg.capital.disponible || '') + '" placeholder="Ej. 10000000"></label><div style="align-self:end"><button class="btn pri" data-act="cap">Calcular cartera</button></div></div></div>';
    if (k.error) h += '<div class="card" style="margin-top:12px">' + esc(k.error) + '</div>';
    else {
      h += '<div class="grid g4" style="margin-top:12px">' + kpi('Asignado', fm(k.asignado), 'de ' + fm(k.capital)) + kpi('Libre', fm(k.libre), 'incluye reserva de liquidez') + kpi('Ganancia esperada', fm(k.gananciaEsperada), 'si se vende todo el lote (antes de Ganancias)') + kpi('ROI de la cartera', fp(k.roiCartera), k.items.length + ' productos') + '</div>';
      h += '<div class="card" style="margin-top:12px"><h2>Compras recomendadas</h2><div class="tbl"><table><tr><th>Producto</th><th>Decisión</th><th class="n">Cantidad</th><th class="n">Capital (c/IVA)</th><th class="n">Ganancia</th><th class="n">ROI/mes</th><th class="n">Días venta</th><th>Riesgo</th></tr>' + k.items.map(function (x) {
        return '<tr data-open="' + esc(x.id) + '" style="cursor:pointer"><td><b>' + esc(x.sku || '') + '</b> ' + esc((x.nombre || '').slice(0, 50)) + '</td><td>' + chipDec(x.decision) + '</td><td class="n">' + x.cantidad + '</td><td class="n">' + fm(x.capital) + '</td><td class="n">' + fm(x.gananciaEsperada) + '</td><td class="n">' + fp(x.roiMensual) + '</td><td class="n">' + fn(x.diasVenta) + '</td><td>' + x.riesgo + '</td></tr>';
      }).join('') + '</table></div><h3>Distribución por familia</h3>' + k.familias.map(function (f) { return '<div class="row small" style="margin:4px 0"><span style="width:70px">' + esc(f.familia) + '</span><div class="bar" style="flex:1"><i style="width:' + Math.min(100, f.pct / cfg.capital.maxPorFamiliaPct * 100) + '%"></i></div><span class="n" style="width:150px">' + fm(f.capital) + ' (' + fp(f.pct) + ')</span></div>'; }).join('') +
        '<div class="btns" style="margin-top:12px"><button class="btn" data-act="csvCartera">Descargar orden de compra (CSV)</button></div></div>';
    }
    h += vistaPlanCaja();
    h += '<div class="card" style="margin-top:12px" id="impCard"><h2>Calculadora de importación</h2><p class="small mute">Costo puesto en depósito. Separa lo que es <b>costo</b> (CIF, derechos, tasa, despachante, gastos locales) de lo que es <b>crédito fiscal o pago a cuenta</b> (IVA, IVA adicional, percepciones): eso último sale de la caja pero no es costo. Los derechos dependen de la posición arancelaria (NCM): confirmalos con tu despachante.</p><div class="form">' +
      [['iFob', 'FOB por unidad (USD)', ''], ['iU', 'Unidades', ''], ['iFlete', 'Flete internacional total (USD)', ''], ['iSeg', 'Seguro % s/FOB+flete', 1], ['iDer', 'Derecho de importación % (según NCM)', ''], ['iTe', 'Tasa estadística %', 3], ['iIva', 'IVA %', 21], ['iIvaAd', 'IVA adicional %', 20], ['iGan', 'Percepción Ganancias %', 6], ['iIibb', 'Percepción IIBB %', 2.5], ['iDesp', 'Despachante % s/CIF', 1], ['iGast', 'Gastos locales (ARS: terminal, flete interno)', 0], ['iTc', 'Tipo de cambio', S.cfg.compras.tc || ''], ['iCoef', 'Tu coeficiente ARS por USD FOB (opcional)', 3868.24]].map(function (x) { return '<label class="f">' + x[1] + '<input type="number" step="any" id="' + x[0] + '" value="' + x[2] + '"></label>'; }).join('') +
      '</div><div id="impOut" style="margin-top:10px"></div></div>';
    var dec = S.L.decisiones.slice(0, 30);
    h += '<div class="card" style="margin-top:12px"><h2>Decisiones y negociaciones registradas</h2>' + (dec.length ? '<div class="tbl"><table><tr><th>Fecha</th><th>Producto</th><th>Decisión</th><th class="n">Cantidad</th><th class="n">Costo</th><th>Nota</th></tr>' + dec.map(function (d) { return '<tr><td>' + new Date(d.t).toLocaleDateString('es-AR') + '</td><td>' + esc(d.nombre) + '</td><td>' + esc(d.decision) + '</td><td class="n">' + fn(d.cantidad) + '</td><td class="n">' + fm(d.costo) + '</td><td>' + esc(d.nota || '') + '</td></tr>'; }).join('') + '</table></div>' : '<p class="mute">Cuando registres una decisión en la ficha de un producto, queda acá para comparar proyección vs. realidad.</p>') + '</div>';
    return h;
  };

  function fechaDia(d) { var x = new Date(); x.setDate(x.getDate() + d); return x.toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit' }); }
  function graficoCaja(sem, cap) {
    var w = 560, h = 160, vals = sem.map(function (x) { return x.caja; }), mn = Math.min.apply(null, vals.concat([0])), mx = Math.max.apply(null, vals.concat([0, cap || 0]));
    var bw = w / sem.length, sy = function (v) { return 10 + (mx - v) / ((mx - mn) || 1) * (h - 20); };
    return '<svg viewBox="0 0 ' + w + ' ' + (h + 16) + '" width="100%" role="img" aria-label="Caja proyectada por semana"><line x1="0" x2="' + w + '" y1="' + sy(0) + '" y2="' + sy(0) + '" stroke="var(--line)"/>' + sem.map(function (x, i) {
      var y = sy(Math.max(0, x.caja)), y0 = sy(Math.min(0, x.caja)); return '<rect x="' + (i * bw + 1) + '" y="' + y + '" width="' + (bw - 2) + '" height="' + Math.max(1, y0 - y) + '" rx="2" fill="' + (x.caja < 0 ? 'var(--bad)' : 'var(--acc)') + '" opacity=".8"><title>Semana del ' + fechaDia(x.desde) + ': ' + fm(x.caja) + '</title></rect>';
    }).join('') + '<text x="0" y="' + (h + 14) + '">' + fechaDia(0) + '</text><text x="' + (w - 50) + '" y="' + (h + 14) + '">' + fechaDia(sem[sem.length - 1].desde) + '</text><text x="4" y="12">Caja más baja: ' + fm(mn) + '</text></svg>';
  }
  function vistaPlanCaja() {
    var cfg = S.cfg, cap = cfg.capital.disponible;
    var pl = PC.planificar(PC.candidatos(S.evals.concat(S.nuevos), S.P.catalogo, cfg), cfg, { capital: cap, reservaPct: cfg.capital.reservaLiquidezPct, horizonte: 120 });
    S._plan = pl;
    var h = '<div class="card" style="margin-top:12px"><h2>Plan de compras y caja (próximos 120 días)</h2><p class="small mute">Todo lo que el motor recomienda comprar, con la fecha en que conviene pedir cada producto para que la caja ' + (pl.conCapital ? 'no baje de tu reserva (' + fm(pl.reserva) + ')' : 'alcance') + '. Cuenta el pago al proveedor con IVA, lo que libera ML por cada venta, envíos y embalaje, y el IVA neto e IIBB del mes siguiente. No incluye sueldos, alquiler ni otros gastos fijos.' + (cfg.fiscal.ivaCompraRecuperable ? '' : ' El IVA de compra no vuelve (saldo a favor acumulado).') + '</p>';
    if (!pl.conCapital) h += '<p class="warn small"><b>Sin capital cargado:</b> el plan pide todo hoy y te dice cuánta plata hace falta. Cargá el capital arriba para escalonar las compras.</p>';
    h += '<div class="grid g4">' + kpi('Plata que hace falta', fm(pl.necesidadMaxima), 'el peor momento es el ' + fechaDia(pl.diaNecesidadMaxima)) + kpi('Compras', fm(pl.inversionTotal), pl.items.length + ' productos, con IVA') + kpi('Ganancia de los lotes', fm(pl.gananciaTotal), 'bolsillo, antes de Ganancias') + kpi('Caja al final', fm(pl.cajaFinal), (pl.conCapital ? 'empezando con ' + fm(pl.capital) : 'neto de lo invertido') + ' · ' + fechaDia(pl.semanas[pl.semanas.length - 1].hasta)) + '</div>';
    h += graficoCaja(pl.semanas, pl.capital);
    h += '<div class="tbl" style="margin-top:8px"><table><tr><th>Pedir</th><th>Producto</th><th class="n">Cantidad</th><th class="n">Pago c/IVA</th><th>Llega</th><th class="n">Días de venta</th><th class="n">Ganancia del lote</th></tr>' + pl.items.map(function (x) {
      return '<tr data-open="' + esc(x.id) + '" style="cursor:pointer"><td><b>' + (x.dia === 0 ? 'Hoy' : fechaDia(x.dia)) + '</b></td><td><b>' + esc(x.sku || '') + '</b> ' + esc((x.nombre || '').slice(0, 40)) + '</td><td class="n">' + x.Q + '</td><td class="n">' + fm(x.inversion) + '</td><td>' + fechaDia(x.llegaDia) + '</td><td class="n">' + fn(x.diasVenta) + '</td><td class="n">' + fm(x.gananciaLote) + '</td></tr>';
    }).join('') + '</table></div>' + (pl.sinLugar.length ? '<p class="small warn">No entran en 120 días con este capital: ' + esc(pl.sinLugar.map(function (x) { return x.sku; }).join(', ')) + '.</p>' : '');
    h += '<details style="margin-top:8px"><summary class="small">Caja semana por semana</summary><div class="tbl"><table><tr><th>Semana</th><th class="n">Proveedores</th><th class="n">Cobros ML</th><th class="n">Envíos y embalaje</th><th class="n">IVA neto e IIBB</th><th class="n">Caja</th></tr>' + pl.semanas.map(function (w) {
      return '<tr><td>' + fechaDia(w.desde) + '</td><td class="n">' + fm(w.proveedor) + '</td><td class="n">' + fm(w.cobrosML) + '</td><td class="n">' + fm(w.gastosVenta) + '</td><td class="n">' + fm(w.impuestos) + '</td><td class="n' + (w.caja < 0 ? ' bad' : '') + '"><b>' + fm(w.caja) + '</b></td></tr>';
    }).join('') + '</table></div></details><div class="btns" style="margin-top:8px"><button class="btn" data-act="csvPlan">Descargar plan (CSV)</button></div></div>';
    return h;
  }
  AFTER.compras = function () {
    function run() {
      var g = function (i) { var v = $('#' + i).value; return v === '' ? null : Number(v); };
      var p = { fobUSD: g('iFob'), unidades: g('iU'), fleteUSD: g('iFlete'), seguroPct: g('iSeg'), derechoPct: g('iDer'), tasaEstadisticaPct: g('iTe'), ivaPct: g('iIva'), ivaAdicionalPct: g('iIvaAd'), gananciasPct: g('iGan'), iibbPct: g('iIibb'), despachantePct: g('iDesp'), gastosLocalesARS: g('iGast'), tc: g('iTc'), coeficiente: g('iCoef') };
      if (!p.fobUSD || !p.unidades) { $('#impOut').innerHTML = '<p class="mute small">Cargá FOB y unidades.</p>'; return; }
      var faltan = []; if (!p.tc) faltan.push('tipo de cambio'); if (p.derechoPct == null) faltan.push('derecho de importación (NCM)');
      var r = AN.importacion(p);
      $('#impOut').innerHTML = (faltan.length ? '<p class="warn small"><b>Faltan:</b> ' + faltan.join(', ') + '. El resultado queda incompleto.</p>' : '') + '<div class="grid g4">' +
        kpi('Costo neto por unidad', fm(r.costoUnitarioARS), 'puesto en depósito, sin IVA ni percepciones') + kpi('Costo total del lote', fm(r.costoTotalARS), 'CIF ' + fn(r.cifUSD) + ' USD + derechos ' + fn(r.derechosUSD) + ' + tasa ' + fn(r.tasaUSD) + ' + despachante ' + fn(r.despachanteUSD)) +
        kpi('Crédito fiscal y pagos a cuenta', fm(r.recuperableARS), 'IVA ' + fm(r.recuperableDetalle.iva) + ' · IVA adic. ' + fm(r.recuperableDetalle.ivaAdicional) + ' · Ganancias ' + fm(r.recuperableDetalle.ganancias) + ' · IIBB ' + fm(r.recuperableDetalle.iibb)) +
        kpi('Caja que sale', fm(r.cajaTotalARS), 'costo + crédito fiscal') + (r.costoUnitarioPorCoeficiente ? kpi('Con tu coeficiente histórico', fm(r.costoUnitarioPorCoeficiente), 'FOB × ' + fn(p.coeficiente) + ' · este cálculo da ' + fn(r.coeficienteResultante) + ' ARS/USD') : '') + '</div>' +
        (r.costoUnitarioARS ? '<div class="btns" style="margin-top:10px"><button class="btn pri" data-act="impEvaluar" data-c="' + r.costoUnitarioARS + '" data-u="' + p.unidades + '">Evaluar este producto con este costo</button></div>' : '');
    }
    $$('#impCard input').forEach(function (x) { x.addEventListener('input', run); }); run();
  };

  VISTAS.proveedores = function () {
    var P = S.L.proveedores;
    var h = '<h1>Proveedores</h1><p class="sub">Registro y calificación (A excelente · B recomendable · C a investigar · D riesgo alto · E descartado). Nunca se califica como confiable sólo por tener página web: marcá qué verificaste.</p>';
    h += '<div class="card"><h2>Agregar proveedor</h2><div class="form" id="fprov">' +
      ['nombre|Nombre', 'web|Página web', 'pais|País', 'ubicacion|Ubicación', 'contacto|Contacto', 'whatsapp|WhatsApp', 'email|Email', 'moq|MOQ (u)', 'leadDias|Entrega (días)', 'pago|Condiciones de pago', 'antiguedad|Antigüedad (años)'].map(function (x) { var p = x.split('|'); return '<label class="f">' + p[1] + '<input type="text" data-k="' + p[0] + '"></label>'; }).join('') +
      '<label class="f">Calificación<select data-k="calif"><option>C</option><option>A</option><option>B</option><option>D</option><option>E</option></select></label></div>' +
      '<div class="row small" style="margin-top:8px">Verificado: ' + ['cuit|CUIT/registro', 'factura|Factura A', 'visita|Visita/videollamada', 'muestra|Muestra recibida', 'referencias|Referencias'].map(function (x) { var p = x.split('|'); return '<label><input type="checkbox" data-v="' + p[0] + '"> ' + p[1] + '</label>'; }).join(' ') + '</div>' +
      '<div class="btns" style="margin-top:10px"><button class="btn pri" data-act="addProv">Guardar proveedor</button></div></div>';
    h += '<div class="card" style="margin-top:12px"><h2>Registrados (' + P.length + ')</h2>' + (P.length ? '<div class="tbl"><table><tr><th>Calif.</th><th>Nombre</th><th>País</th><th>Contacto</th><th>MOQ</th><th>Entrega</th><th>Verificado</th><th></th></tr>' + P.map(function (p, i) {
      var v = Object.keys(p.verif || {}).filter(function (k) { return p.verif[k]; });
      return '<tr><td><span class="chip">' + esc(p.calif) + '</span></td><td><b>' + esc(p.nombre) + '</b>' + (p.web ? '<br><a href="' + esc(/^https?:/.test(p.web) ? p.web : 'https://' + p.web) + '" target="_blank" rel="noopener">' + esc(p.web) + '</a>' : '') + '</td><td>' + esc(p.pais || '') + '</td><td>' + esc([p.contacto, p.whatsapp, p.email].filter(Boolean).join(' · ')) + '</td><td>' + esc(p.moq || '') + '</td><td>' + esc(p.leadDias || '') + '</td><td class="small">' + (v.length ? esc(v.join(', ')) : '<span class="warn">Nada verificado</span>') + '</td><td><button class="btn sm" data-delprov="' + i + '">Borrar</button></td></tr>';
    }).join('') + '</table></div>' : '<p class="mute">Sin proveedores cargados. Los de tus compras anteriores figuran como hoja de costo en cada producto.</p>') + '</div>';
    h += vistaCotizaciones();
    h += '<div class="card" style="margin-top:12px"><h2>Buscar proveedores</h2><p class="small mute">Búsqueda asistida en fuentes públicas (se abre en otra pestaña; no se hace scraping).</p><div class="form"><label class="f">Producto<input type="text" id="bqProv" placeholder="Ej. organizador de zapatos 4 niveles"></label></div><div class="btns" style="margin-top:8px" id="bqLinks"></div></div>';
    return h;
  };
  function vistaCotizaciones() {
    var Q = S.L.cotizaciones || [], op = CQ.opciones(); if (S.L.cotOpc) op.tasaMensualPct = S.L.cotOpc.tasaMensualPct != null ? S.L.cotOpc.tasaMensualPct : op.tasaMensualPct;
    var comp = CQ.comparar(Q, S.P.catalogo, S.porSku, S.cfg, op, S.L.proveedores);
    var ahorro = comp.reduce(function (a, g) { return a + (g.mejor && g.mejor.ahorroMes > 0 ? g.mejor.ahorroMes : 0); }, 0);
    var h = '<div class="card" style="margin-top:12px"><h2>Cotizaciones (' + Q.length + ')</h2><p class="small mute">Cargá las respuestas de los proveedores (planilla CSV o pegada desde Excel). Para cada producto el motor calcula el costo puesto en depósito sin IVA, cuánto te deja por venta, el lote y el capital, el costo de inmovilizar el dinero según anticipo y plazo de pago, y lo compara con lo que pagás hoy. Un proveedor calificado D o E nunca se recomienda.</p>' +
      '<div class="btns"><label class="btn pri">Importar cotizaciones (CSV)<input type="file" id="impCot" accept=".csv,.txt" hidden></label><button class="btn" data-act="plantillaCot">Descargar planilla modelo</button>' + (Q.length ? '<button class="btn" data-act="borrarCot">Borrar todas</button>' : '') + '</div>' +
      '<details style="margin-top:8px"><summary class="small">Pegar desde Excel</summary><textarea id="pegCot" rows="5" style="width:100%" placeholder="Copiá las filas con encabezado (sku, proveedor, precio, moneda, moq, entrega_dias, anticipo_pct, plazo_pago_dias, iva_incluido, origen, coeficiente…)"></textarea><button class="btn sm" data-act="pegarCot">Agregar</button></details>' +
      '<div class="form" style="margin-top:8px"><label class="f">Costo del dinero inmovilizado %/mes <span class="small warn">(supuesto)</span><input type="number" step="any" id="cotTasa" value="' + op.tasaMensualPct + '"></label></div>';
    if (comp.length) {
      h += '<p style="margin-top:10px"><b>Más bolsillo si comprás a la mejor opción de cada producto: ' + fm(ahorro) + '/mes</b> <span class="small mute">(sólo donde mejora tu costo actual)</span></p>';
      h += comp.map(function (g) {
        var a = g.actual;
        return '<div class="card" style="margin-top:10px;background:var(--bg)"><h3 style="margin:0 0 4px">' + (g.sku ? '<span data-open="sku:' + esc(g.sku) + '" style="cursor:pointer;text-decoration:underline">' + esc(g.sku) + '</span> ' : '<span class="chip">Nuevo</span> ') + esc((g.nombre || '').slice(0, 60)) + '</h3>' +
          '<p class="small">' + (a ? 'Hoy: costo ' + fm(a.costo) + ' <span class="mute">(' + esc(a.hoja || '') + ')</span> · ' + fm(a.bolsillo) + ' por venta · ' + fp(a.margenPct) + (g.uMes != null ? ' · ' + fn(g.uMes) + ' u/mes' : '') : 'Sin costo actual para comparar') + '</p>' +
          '<p class="' + (g.mejor && g.mejor.ahorroMes > 0 ? 'ok' : 'warn') + '"><b>' + esc(g.recomendacion) + '</b></p>' +
          '<div class="tbl"><table><tr><th>Proveedor</th><th class="n">Costo puesto</th><th class="n">Bolsillo/venta</th><th class="n">Margen</th><th class="n">Lote</th><th class="n">Capital c/IVA</th><th class="n">Costo financiero</th><th class="n">Ganancia/mes</th><th>Riesgos y faltantes</th></tr>' + g.cotizaciones.map(function (x) {
            var pv = x.proveedor;
            return '<tr' + (x.estado !== 'ok' ? ' style="opacity:.6"' : '') + '><td><b>' + esc(x.q.proveedor) + '</b> ' + (pv.calif ? '<span class="chip">' + esc(pv.calif) + '</span>' : '') + '<br><span class="small mute">' + esc(x.q.moneda + ' ' + String(x.q.precio).replace('.', ',')) + (x.q.moq ? ' · MOQ ' + x.q.moq : '') + (x.q.entregaDias != null ? ' · ' + x.q.entregaDias + ' días' : '') + '</span></td>' +
              '<td class="n">' + (x.costo != null ? fm(x.costo) + '<br><span class="small mute">' + esc(x.calidad) + '</span>' : '—') + '</td><td class="n' + (x.bolsillo < 0 ? ' bad' : '') + '">' + (x.bolsillo != null ? fm(x.bolsillo) : '—') + '</td><td class="n">' + (x.margenPct != null ? fp(x.margenPct) : '—') + '</td><td class="n">' + (x.Q || '—') + '</td><td class="n">' + (x.capital != null ? fm(x.capital) : '—') + '</td><td class="n">' + (x.financiero != null ? fm(x.financiero) + '<br><span class="small mute">' + x.diasFinanciados + ' días</span>' : '—') + '</td><td class="n">' + (x.gananciaMes != null ? fm(x.gananciaMes) : '—') + '</td>' +
              '<td class="small">' + esc(x.faltan.map(function (f) { return 'Falta ' + f; }).concat(x.riesgos).join(' · ') || 'Sin observaciones') + '<br><span class="mute">' + esc(x.base || '') + '</span></td></tr>';
          }).join('') + '</table></div></div>';
      }).join('');
    }
    h += '</div>';
    var cand = CQ.candidatosRFQ(S.P.catalogo, S.porSku, S.cfg, 30);
    h += '<div class="card" style="margin-top:12px"><h2>Pedir cotización</h2><p class="small mute">Elegí productos y el motor arma el mensaje para mandar a varios proveedores, con la cantidad según tu venta (3 meses) y, si querés, tu precio objetivo (el menor entre lo que pagás hoy y el costo que te da tu margen mínimo). Nunca incluye tu precio de venta. Arriba están los que más pesan: mucha venta y costo alto, primero los de margen bajo.</p>' +
      '<div class="form"><label class="f">Proveedor<select id="rfqOri"><option value="local">Mayorista local (ARS)</option><option value="importacion">Fábrica del exterior (USD FOB)</option></select></label><label class="f">Idioma<select id="rfqIdi"><option value="es">Español</option><option value="en">Inglés</option></select></label><label class="f">Coeficiente ARS por USD FOB (para el objetivo en dólares)<input type="number" step="any" id="rfqCoef" placeholder="Ej. 3868,24 de tu última importación"></label><label class="f" style="align-self:end"><span><input type="checkbox" id="rfqObj" checked> Incluir precio objetivo</span></label></div>' +
      '<div class="tbl" style="margin-top:8px;max-height:320px;overflow:auto"><table><tr><th></th><th>Producto</th><th class="n">u/mes</th><th class="n">Costo hoy</th><th class="n">Objetivo</th><th class="n">Margen</th><th class="n">Cantidad</th></tr>' + cand.map(function (c, i) {
        return '<tr><td><input type="checkbox" data-rfq="' + i + '"' + (i < 5 ? ' checked' : '') + '></td><td><b>' + esc(c.sku) + '</b> ' + esc((c.nombre || '').slice(0, 40)) + '</td><td class="n">' + fn(c.uMes) + '</td><td class="n">' + fm(c.costoActual) + '</td><td class="n">' + fm(c.objetivo) + '</td><td class="n' + (c.margenPct < S.cfg.objetivos.margenMinimoPct ? ' bad' : '') + '">' + fp(c.margenPct) + '</td><td class="n"><input type="number" data-rfqq="' + i + '" value="' + c.cantidad + '" style="width:80px"></td></tr>';
      }).join('') + '</table></div>' +
      '<textarea id="rfqTxt" rows="12" style="width:100%;margin-top:8px"></textarea><div class="btns"><button class="btn pri" data-act="rfqCopiar">Copiar mensaje</button><a class="btn" id="rfqWa" target="_blank" rel="noopener" href="#">Enviar por WhatsApp</a><button class="btn" data-act="rfqPlanilla">Planilla para que completen</button></div><p class="small mute">El motor no envía nada: copiás el mensaje y lo mandás vos. Las respuestas se importan arriba con la planilla.</p></div>';
    S._rfqCand = cand;
    return h;
  }
  function rfqSel() {
    var o = { origen: $('#rfqOri').value, idioma: $('#rfqIdi').value, coeficiente: Number($('#rfqCoef').value) || null, conObjetivo: $('#rfqObj').checked };
    var items = $$('[data-rfq]').filter(function (x) { return x.checked; }).map(function (x) { var c = S._rfqCand[+x.dataset.rfq]; return { sku: c.sku, nombre: c.nombre, objetivo: c.objetivo, cantidad: Number($('[data-rfqq="' + x.dataset.rfq + '"]').value) || c.cantidad }; });
    return { o: o, items: items };
  }
  function agregarCot(txt, origen) {
    var r = CQ.leerCSV(txt);
    if (!r.filas.length) { toast('No se pudo leer: ' + r.errores.join('; ')); return; }
    S.L.cotizaciones = (S.L.cotizaciones || []).concat(r.filas); auditar('cotizaciones', 'Importadas ' + r.filas.length + ' (' + origen + ')'); guardarLocal(); ir('proveedores');
    toast(r.filas.length + ' cotizaciones cargadas' + (r.errores.length ? ' · ' + r.errores.length + ' filas con error' : ''));
  }
  AFTER.proveedores = function () {
    var pintRfq = function () { var x = rfqSel(); $('#rfqTxt').value = x.items.length ? CQ.rfqTexto(x.items, x.o) : ''; $('#rfqWa').href = 'https://wa.me/?text=' + encodeURIComponent($('#rfqTxt').value.slice(0, 3500)); };
    $$('#rfqOri,#rfqIdi,#rfqCoef,#rfqObj,[data-rfq],[data-rfqq]').forEach(function (x) { x.addEventListener('change', pintRfq); x.addEventListener('input', pintRfq); }); pintRfq();
    $('#impCot').addEventListener('change', function () { var f = this.files[0]; if (f) f.text().then(function (t) { agregarCot(t, f.name); }); });
    $('#cotTasa').addEventListener('change', function () { S.L.cotOpc = { tasaMensualPct: Number(this.value) }; auditar('cotizaciones', 'Costo financiero ' + this.value + '%'); guardarLocal(); ir('proveedores'); });
    var inp = $('#bqProv'); var pint = function () { $('#bqLinks').innerHTML = linksProveedores(inp.value); }; inp.addEventListener('input', pint); pint();
  };
  function linksProveedores(q) {
    var e = encodeURIComponent(q || ''), en = encodeURIComponent(q || '');
    return [['Alibaba', 'https://www.alibaba.com/trade/search?SearchText=' + en], ['Made-in-China', 'https://www.made-in-china.com/products-search/hot-china-products/' + en + '.html'], ['Global Sources', 'https://www.globalsources.com/searchList/products?keyWord=' + en],
      ['1688', 'https://s.1688.com/selloffer/offer_search.htm?keywords=' + en], ['Mayoristas AR (Google)', 'https://www.google.com/search?q=' + encodeURIComponent((q || '') + ' mayorista argentina')], ['Fabricantes AR (Google)', 'https://www.google.com/search?q=' + encodeURIComponent((q || '') + ' fabricante argentina')],
      ['Mercado Libre (precios)', 'https://listado.mercadolibre.com.ar/' + e.replace(/%20/g, '-')], ['Google Trends AR', 'https://trends.google.com/trends/explore?geo=AR&q=' + e]].map(function (x) { return '<a class="btn sm" target="_blank" rel="noopener" href="' + x[1] + '">' + x[0] + '</a>'; }).join('');
  }

  VISTAS.inventario = function () {
    var cfg = S.cfg, conStock = Object.keys(S.L.stock || {}).length;
    var rows = S.evals.filter(function (e) { return e.uMes >= 1 && e.unitario; }).map(function (e) { return e; });
    var est = function (e) { return e.cantidades.estado; };
    var orden = { 'agotado': 0, 'reponer-ahora': 1, 'reponer-pronto': 2, 'sin-stock-cargado': 3, 'ok': 4, 'exceso': 5 };
    rows.sort(function (a, b) { return (orden[est(a)] - orden[est(b)]) || ((b.gananciaMes || 0) - (a.gananciaMes || 0)); });
    var cnt = function (s) { return rows.filter(function (e) { return est(e) === s; }).length; };
    var h = '<h1>Inventario y reposición</h1><p class="sub">Compra = demanda × (plazo ' + cfg.compras.leadDias + ' d + cobertura ' + cfg.compras.coberturaDias + ' d) + stock de seguridad (' + cfg.compras.seguridadDias + ' d) − stock disponible.</p>';
    if (!conStock) h += '<div class="card" style="background:var(--warnb)"><b>Falta el stock actual.</b> Sin stock, el agente calcula demanda y cantidad ideal pero no puede avisar quiebres ni excesos. Importá un CSV con columnas <code>sku, stock, en_transito</code> (podés exportarlo de Mercado Libre → Publicaciones o de tu planilla). Cuando conectemos la API de ML se actualiza solo.</div>';
    h += '<div class="card" style="margin-top:12px"><div class="btns"><label class="btn pri">Importar stock (CSV / Excel)<input type="file" id="impStock" accept=".csv,.txt,.xlsx,.xls" hidden></label>' + (conStock ? '<span class="small mute">' + conStock + ' SKU con stock cargado</span>' : '') + '</div></div>';
    h += '<div class="grid g4" style="margin-top:12px">' + kpi('Agotados', cnt('agotado')) + kpi('Reponer ahora', cnt('reponer-ahora')) + kpi('Reponer pronto', cnt('reponer-pronto')) + kpi('Exceso (>120 días)', cnt('exceso')) + kpi('Sin stock cargado', cnt('sin-stock-cargado')) + '</div>';
    h += '<div class="card" style="margin-top:12px"><div class="tbl"><table><tr><th>Producto</th><th>Estado</th><th class="n">u/mes</th><th class="n">Stock</th><th class="n">Días cob.</th><th class="n">Punto repos.</th><th class="n">Comprar</th><th class="n">Capital</th></tr>' + rows.slice(0, 200).map(function (e) {
      var c = e.cantidades, st = S.L.stock[e.sku];
      return '<tr data-open="' + esc(e.id) + '" style="cursor:pointer"><td><b>' + esc(e.sku) + '</b> ' + esc(e.nombre.slice(0, 45)) + '</td><td><span class="chip">' + esc(c.estado.replace(/-/g, ' ')) + '</span></td><td class="n">' + fn(e.uMes) + '</td><td class="n">' + (st ? fn(st.stock) : '—') + '</td><td class="n">' + fn(c.diasCobertura) + '</td><td class="n">' + fn(c.puntoReposicion) + '</td><td class="n">' + fn(c.ideal) + '</td><td class="n">' + fm(c.ideal * (e.unitario.mercaderia / e.unitario.q) * 1.21) + '</td></tr>';
    }).join('') + '</table></div></div>';
    return h;
  };

  VISTAS.alertas = function () {
    var al = alertasVisibles(), f = S.filtro.al || '';
    var L = al.filter(function (a) { return !f || a.nivel === f; });
    var h = '<h1>Alertas</h1><p class="sub">Sin repetidas: cada alerta tiene un identificador por tipo y producto. Marcá “No me sirve” y el tipo baja de prioridad.</p><div class="btns">' + ['', 'CRÍTICO', 'URGENTE', 'IMPORTANTE', 'INFORMATIVO'].map(function (n) { return '<button class="btn sm' + (f === n ? ' pri' : '') + '" data-fal="' + n + '">' + (n || 'Todas') + ' (' + al.filter(function (a) { return !n || a.nivel === n; }).length + ')</button>'; }).join('') + '</div>';
    var fb = S.L.feedback || {};
    L.sort(function (a, b) { var ta = a.id.split(':')[0], tb = b.id.split(':')[0]; return (fb[ta] || 0) - (fb[tb] || 0); });
    h += '<div class="card" style="margin-top:12px"><div class="list">' + L.slice(0, 200).map(function (a) { return itemAlerta(a).replace(/<\/div><\/div>$/, '<div class="btns" style="margin-top:6px"><button class="btn sm" data-alok="' + esc(a.id) + '">Resuelta</button><button class="btn sm" data-alno="' + esc(a.id) + '">No me sirve</button></div></div></div>'); }).join('') + '</div>' + (L.length ? '' : '<p class="mute">Sin alertas.</p>') + '</div>';
    return h;
  };

  VISTAS.analisis = function () {
    var h = '<h1>Análisis</h1><p class="sub">Temporada, rentabilidad por familia y por compra, proyección vs. realidad y auditoría de datos. Todo sobre tus ventas reales.</p>';
    var ev = AN.eventos(new Date(), 120);
    h += '<div class="card"><h2>Calendario comercial (próximos 120 días)</h2><div class="tbl"><table><tr><th>Evento</th><th>Fecha</th><th class="n">Faltan</th><th>Qué se mueve</th></tr>' + ev.map(function (e) { return '<tr><td><b>' + esc(e.nombre) + '</b></td><td>' + e.fecha.split('-').reverse().join('/') + (e.estimada ? ' <span class="small warn">(estimada)</span>' : '') + '</td><td class="n">' + (e.faltan < 0 ? 'en curso' : e.faltan + ' días') + '</td><td class="small">' + esc(e.rubros) + '</td></tr>'; }).join('') + '</table></div></div>';
    S.temporada.forEach(function (t) {
      h += '<div class="card" style="margin-top:12px"><h2>Temporada de ' + esc(t.mes) + ': ' + t.items.length + ' productos que suben</h2><p class="small mute">Según lo que vendiste en ' + esc(t.etiqueta || t.mes) + '. Familias que más suben: ' + esc(t.familias.slice(0, 6).map(function (f) { return f.familia + ' ' + fn(f.indice) + '×'; }).join(', ')) + '.</p>' +
        (t.items.length ? '<div class="tbl"><table><tr><th>Producto</th><th class="n">Índice</th><th class="n">Vendiste ese mes</th><th class="n">Hoy u/mes</th><th class="n">Objetivo u</th><th class="n">Capital c/IVA</th><th class="n">Ganancia temporada</th></tr>' + t.items.slice(0, 40).map(function (x) { return '<tr data-open="sku:' + esc(x.sku) + '" style="cursor:pointer"><td><b>' + esc(x.sku) + '</b> ' + esc((x.nombre || '').slice(0, 45)) + '</td><td class="n">' + fn(x.indice) + '×</td><td class="n">' + fn(x.ventasMesAnterior) + '</td><td class="n">' + fn(x.uMesActual) + '</td><td class="n">' + fn(x.uMesObjetivo) + '</td><td class="n">' + fm(x.capital) + '</td><td class="n">' + fm(x.gananciaTemporada) + '</td></tr>'; }).join('') + '</table></div>' : '<p class="mute">Sin picos marcados.</p>') + '</div>';
    });
    var po = AN.preciosOptimos(S.P.catalogo, S.porSku, S.cfg);
    h += '<div class="card" style="margin-top:12px"><h2>Precio que más ganancia deja (' + po.length + ' productos)</h2><p class="small mute">Medido con tus ventas semanales de 12 meses: cuánto cambian las unidades cuando cambiás el precio (descontando la tendencia y la inflación). Sólo dentro del rango de precios que ya probaste y a ±20% del actual. Mejora total estimada: <b>' + fm(po.reduce(function (a, x) { return a + x.mejora; }, 0)) + '/mes</b>. Es una estimación: cambiá el precio en escalones y mirá 2 semanas.</p>' +
      (po.length ? '<div class="tbl"><table><tr><th>Producto</th><th class="n">Precio hoy</th><th class="n">Precio sugerido</th><th class="n">u/mes hoy → sugerido</th><th class="n">Bolsillo/mes hoy</th><th class="n">Sugerido</th><th class="n">Mejora</th><th>Confianza</th></tr>' + po.slice(0, 60).map(function (x) {
        return '<tr data-open="sku:' + esc(x.sku) + '" style="cursor:pointer"><td><b>' + esc(x.sku) + '</b> ' + esc((x.nombre || '').slice(0, 40)) + '</td><td class="n">' + fm(x.precioActual) + '</td><td class="n"><b>' + fm(x.precioOptimo) + '</b> ' + (x.direccion === 'subir' ? '▲' : '▼') + '</td><td class="n">' + fn(x.uMesActual) + ' → ' + fn(x.uMesOptimo) + '</td><td class="n">' + fm(x.gananciaActual) + '</td><td class="n">' + fm(x.gananciaOptima) + '</td><td class="n ok">' + fm(x.mejora) + '</td><td class="small">' + x.confianza + ' (R² ' + fn(x.r2) + ', ' + x.semanas + ' sem.)</td></tr>';
      }).join('') + '</table></div>' : '<p class="mute">No hay productos con suficiente variación de precio para medirlo.</p>') + '</div>';
    function tablaGrupo(titulo, G, sub) {
      return '<div class="card" style="margin-top:12px"><h2>' + titulo + '</h2>' + (sub ? '<p class="small mute">' + sub + '</p>' : '') + '<div class="tbl"><table><tr><th>Grupo</th><th class="n">SKU</th><th class="n">u/mes</th><th class="n">Bruto/mes</th><th class="n">Bolsillo/mes</th><th class="n">Margen</th><th class="n">Pérdida/mes</th></tr>' + G.slice(0, 30).map(function (g) { return '<tr><td>' + esc(g.grupo) + '</td><td class="n">' + g.skus + '</td><td class="n">' + fn(g.uMes) + '</td><td class="n">' + fm(g.brutoMes) + '</td><td class="n">' + fm(g.bolsilloMes) + '</td><td class="n ' + (g.margenPct < S.cfg.objetivos.margenMinimoPct ? 'warn' : '') + '">' + fp(g.margenPct) + '</td><td class="n ' + (g.perdidaMes ? 'bad' : '') + '">' + fm(-g.perdidaMes) + '</td></tr>'; }).join('') + '</table></div></div>';
    }
    h += tablaGrupo('Rentabilidad por familia (prefijo de SKU)', AN.porGrupo(S.evals, function (e) { return e.familia; }));
    h += tablaGrupo('Rentabilidad por compra / proveedor', AN.porGrupo(S.evals, function (e) { return e._s && e._s.hoja; }), 'Agrupado por la hoja de costo (la compra más reciente de cada SKU).');
    var pv = AN.proyeccionVsReal(S.L.decisiones, S.P.diario, new Date(), S.byId);
    h += '<div class="card" style="margin-top:12px"><h2>Proyección vs. realidad</h2><p><b>' + esc(pv.aprendizaje) + '</b></p>' + (pv.filas.length ? '<div class="tbl"><table><tr><th>Compra</th><th>Producto</th><th class="n">Cant.</th><th class="n">Vendidas</th><th class="n">u/mes proy.</th><th class="n">u/mes real</th><th class="n">Error</th><th class="n">Margen proy. / hoy</th><th>Estado</th></tr>' + pv.filas.map(function (f) { return '<tr><td>' + f.fecha.split('-').reverse().join('/') + '</td><td>' + esc(f.nombre) + '</td><td class="n">' + fn(f.cantidad) + '</td><td class="n">' + fn(f.vendidas) + '</td><td class="n">' + fn(f.uMesProyectado) + '</td><td class="n">' + fn(f.uMesReal) + '</td><td class="n">' + fp(f.errorPct) + '</td><td class="n">' + fp(f.margenProyectado) + ' / ' + fp(f.margenActual) + '</td><td class="small">' + esc(f.estado) + '</td></tr>'; }).join('') + '</table></div>' : '<p class="mute">Registrá “Compré” en la ficha de un producto y acá se compara lo proyectado con lo que realmente se vende.</p>') + '<p class="small mute">Las ventas reales se actualizan con cada sincronización de Mercado Libre.</p></div>';
    var au = AN.auditarDatos(S.P.catalogo, S.porSku);
    h += '<div class="card" style="margin-top:12px"><h2>Auditor de datos (' + au.length + ')</h2><p class="small mute">El motor revisa sus propios datos. Si un costo está mal, todas las recomendaciones de ese producto están mal.</p><div class="list">' + au.slice(0, 60).map(function (a) { return '<div class="it" data-open="sku:' + esc(a.sku) + '"><span class="chip ' + (a.gravedad === 'alta' ? 'lv-CRÍTICO' : a.gravedad === 'media' ? 'lv-URGENTE' : 'lv-INFORMATIVO') + '">' + a.gravedad + '</span><div style="flex:1;min-width:0"><div class="t">' + esc(a.tipo) + ' · ' + esc(a.sku) + '</div><div class="m">' + esc(a.detalle) + '</div><div class="small mute">' + esc(a.fuente || '') + '</div></div></div>'; }).join('') + '</div></div>';
    return h;
  };

  VISTAS.agentes = function () {
    var log = (S.P.agentes || []);
    var A = [
      ['Datos', 'Lee el reporte de ventas de ML y las planillas de costos (compra más reciente, costo neto).'],
      ['Rentabilidad', 'Modelo fiscal completo por SKU: comisión real, cargo fijo, envío, IVA neto, IIBB, embalaje, estructura y Ganancias.'],
      ['Monitoreo', 'Compara cada corrida con la anterior: cambios de precio y alertas nuevas.'],
      ['Inventario', 'Pronóstico de demanda, punto de reposición, stock de seguridad y cantidad a comprar.'],
      ['Hunter interno', 'Busca oportunidades en tu operación: escalar, recuperar quiebres, kits.'],
      ['Alertas', 'Prioriza por impacto en pesos y evita repetidas.']];
    if (S.P.cazador) A.push(['Cazador', 'La IA lee los más vendidos de ML, propone productos que no tenés y el motor los evalúa con tus reglas.']);
    var conML = !!(S.P.mercado && S.P.mercado.ultimaSync);
    if (conML) A = [['ML ventas', 'Suma las órdenes nuevas desde la API oficial.'], ['ML stock', 'Stock de cada publicación activa (incluye Full).'], ['Competencia', 'Vendedores y precios del mismo producto de catálogo.'], ['Mercado y tendencias', 'Más vendidos y búsquedas en tendencia de tus categorías.']].concat(A);
    var esp = [
      ['Mercado ML', 'Más vendidos por categoría, precios de competidores, cantidad de vendedores, tendencias de búsqueda.', 'Esperando credenciales de la API oficial de Mercado Libre'],
      ['Competencia', 'Seguimiento de precios y publicaciones de competidores de tus productos.', 'Depende de la API de ML'],
      ['Tendencias', 'Google Trends, calendario comercial argentino (Hot Sale, CyberMonday, Día del Padre/Madre, Navidad, vuelta al colegio).', 'Fase 2'],
      ['Proveedores', 'Búsqueda y calificación de proveedores con verificación.', 'Activo: investigación con foto o link en Oportunidades y comparador de cotizaciones'],
      ['Cazador', 'Busca solo productos nuevos 3 veces por semana con IA gratis (Gemini).', 'Falta el secreto GEMINI_API_KEY en GitHub'],
      ['Negociación', 'Precio objetivo, máximo aceptable y mensaje por estrategia.', 'Activo en la ficha de cada producto'],
      ['Importaciones', 'Costo puesto en depósito, aranceles y riesgos regulatorios.', 'Manual: requiere posición arancelaria (NCM) por producto']];
    var porNom = {}; log.forEach(function (l) { porNom[l.agente] = l; });
    var h = '<h1>Agentes</h1><p class="sub">Última corrida programada: ' + esc(S.P.generadoAR || '—') + ' (motor v' + esc(S.P.motor || '') + '). Recalculado en este dispositivo: ' + (S.ms / 1000).toFixed(2).replace('.', ',') + ' s.</p>';
    h += '<div class="card"><h2>Trabajando</h2>' + A.map(function (a) { var l = porNom[a[0]] || {}; var st = l.estado === 'error' ? 'error' : l.estadoExtra === 'parcial' ? 'parcial' : l.estado ? 'ok' : 'espera';
      return '<div class="agent" style="padding:8px 0;border-bottom:1px solid var(--line)"><span class="dot ' + st + '"></span><div style="flex:1"><b>' + a[0] + '</b> <span class="small mute">' + esc(a[1]) + '</span><div class="small">' + esc(l.resumen || l.error || 'Sin corrida') + '</div><div class="small mute">Analizados ' + fn(l.analizados) + ' · hallazgos ' + fn(l.hallazgos) + ' · ' + fn(l.ms) + ' ms</div></div></div>'; }).join('') + '</div>';
    if (conML) esp = esp.slice(2);
    if (S.P.cazador) esp = esp.filter(function (a) { return a[0] !== 'Cazador'; });
    h += '<div class="card" style="margin-top:12px"><h2>Por conectar</h2>' + esp.map(function (a) { return '<div class="agent" style="padding:8px 0;border-bottom:1px solid var(--line)"><span class="dot ' + (/Activo/.test(a[2]) ? 'parcial' : 'espera') + '"></span><div><b>' + a[0] + '</b> <span class="small mute">' + esc(a[1]) + '</span><div class="small">' + esc(a[2]) + '</div></div></div>'; }).join('') + '</div>';
    var hi = (S.P.historial || []).slice().reverse();
    h += '<div class="card" style="margin-top:12px"><h2>Historial de corridas</h2><div class="tbl"><table><tr><th>Fecha</th><th class="n">Analizados</th><th class="n">Comprar</th><th class="n">Alertas</th><th class="n">Con pérdida</th><th class="n">Score prom.</th></tr>' + hi.map(function (x) { return '<tr><td>' + new Date(x.fecha).toLocaleString('es-AR') + '</td><td class="n">' + fn(x.analizados) + '</td><td class="n">' + fn(x.comprar) + '</td><td class="n">' + fn(x.alertas) + '</td><td class="n">' + fn(x.perdidas) + '</td><td class="n">' + fn(x.scorePromedio) + '</td></tr>'; }).join('') + '</table></div></div>';
    h += '<div class="card" style="margin-top:12px"><h2>Registro de acciones (auditoría)</h2>' + (S.L.auditoria.length ? '<div class="tbl"><table>' + S.L.auditoria.slice(0, 50).map(function (a) { return '<tr><td class="small">' + new Date(a.t).toLocaleString('es-AR') + '</td><td>' + esc(a.accion) + '</td><td class="small">' + esc(a.detalle || '') + '</td></tr>'; }).join('') + '</table></div>' : '<p class="mute">Sin acciones registradas.</p>') + '</div>';
    return h;
  };

  VISTAS.informe = function () {
    var inf = M.informe({ evals: S.evals.concat(S.nuevos), alertas: alertasVisibles() }, S.cfg, { fecha: new Date().toLocaleDateString('es-AR'), hasta: S.P.meta.hasta });
    var rep = S.evals.filter(function (e) { return e.decision === 'COMPRAR' && e.uMes >= 10; }).sort(function (a, b) { return (b.gananciaMes || 0) - (a.gananciaMes || 0); }).slice(0, 10);
    var liq = S.evals.filter(function (e) { return e.cantidades.estado === 'exceso'; }).slice(0, 10);
    var neg = S.evals.filter(function (e) { return e.decision === 'NEGOCIAR PRECIO' && e.uMes >= 3; }).slice(0, 8);
    var cam = (S.P.analisis.cambios || []).slice(0, 10);
    var lines = inf.lineas.slice();
    lines.push('', 'PRODUCTOS A REPONER:'); rep.forEach(function (e) { lines.push('· ' + e.sku + ' ' + e.nombre.slice(0, 50) + ': ' + e.cantidades.ideal + ' u (' + fm(e.capital) + '), ganancia ' + fm(e.gananciaMes) + '/mes'); });
    lines.push('', 'NEGOCIAR COSTO (margen bajo el mínimo):'); neg.forEach(function (e) { lines.push('· ' + e.sku + ': costo objetivo ' + fm(e.costoMaximo && e.costoMaximo.porMargen) + ' o precio ' + fm(e.precioMargenMin)); });
    if (liq.length) { lines.push('', 'A LIQUIDAR / NO REPONER:'); liq.forEach(function (e) { lines.push('· ' + e.sku + ': ' + fn(e.cantidades.diasCobertura) + ' días de stock'); }); }
    if (cam.length) { lines.push('', 'CAMBIOS DE PRECIO (tus publicaciones):'); cam.forEach(function (c) { lines.push('· ' + c.sku + ': ' + fm(c.antes) + ' → ' + fm(c.ahora) + ' (' + fp(c.pct) + ')'); }); }
    var tp = S.temporada && S.temporada[0];
    if (tp && tp.items.length) { lines.push('', 'SE VIENE TEMPORADA (' + tp.mes.toUpperCase() + '):'); tp.items.slice(0, 8).forEach(function (x) { lines.push('· ' + x.sku + ': el año pasado ' + x.ventasMesAnterior + ' u (' + fn(x.indice) + '×). Tener ~' + x.uMesObjetivo + ' u, capital ' + fm(x.capital)); }); }
    var evc = AN.eventos(new Date(), 45); if (evc.length) lines.push('', 'CALENDARIO (45 días): ' + evc.map(function (e) { return e.nombre + ' ' + e.fecha.split('-').reverse().join('/') + (e.estimada ? ' (estimada)' : ''); }).join(' · '));
    lines.push('', 'CAPITAL DISPONIBLE: ' + (S.cfg.capital.disponible ? fm(S.cfg.capital.disponible) : 'sin cargar'));
    lines.push('', 'PRÓXIMAS ACCIONES:', '1. Corregir precio o costo de los SKU con pérdida (pestaña Alertas).', '2. Confirmar stock de los productos a reponer y pedir cotización.', '3. Cargar capital disponible y stock para que la cartera y los quiebres sean exactos.');
    S._informe = lines.join('\n');
    return '<h1>Informe del Director de Compras</h1><p class="sub">Generado ahora con tus datos reales. También se genera en cada corrida programada.</p><div class="btns" style="margin-bottom:10px"><button class="btn pri" data-act="copiarInf">Copiar</button><a class="btn" target="_blank" rel="noopener" href="https://wa.me/?text=' + encodeURIComponent(S._informe.slice(0, 3500)) + '">Enviar por WhatsApp</a></div><div class="card"><pre class="rep">' + esc(S._informe) + '</pre></div>';
  };

  function cfgCanales() { var b = CN.configCanales(), u = S.L.canales || {}; ['tienda', 'b2b'].forEach(function (k) { Object.keys(u[k] || {}).forEach(function (x) { if (u[k][x] != null) b[k][x] = u[k][x]; }); }); return b; }
  VISTAS.canales = function () {
    var cc = cfgCanales(), comp = CN.compararCatalogo(S.P.catalogo, S.porSku, S.cfg, cc, 5); S._canales = comp;
    var viables = comp.filter(function (c) { return c.b2bViable; }), tGana = comp.filter(function (c) { return c.mejorCanal === 'Tienda propia'; });
    var difMes = comp.reduce(function (a, c) { return a + (c.tienda.bolsillo - c.ml.bolsillo) * c.uMes; }, 0);
    function f(k, x, label) { var v = cc[k][x]; return '<label class="f">' + label + (cc[k].origen && cc[k].origen[x] ? ' <span class="small warn">(' + esc(cc[k].origen[x]) + ')</span>' : '') + '<input type="number" step="any" data-cc="' + k + '.' + x + '" value="' + v + '"></label>'; }
    var h = '<h1>Canales de venta</h1><p class="sub">Cuánto te queda por unidad vendiendo el mismo producto en Mercado Libre, en tu tienda propia o al por mayor. Productos con 5 o más u/mes (' + comp.length + '). Los valores marcados “supuesto” no son datos tuyos: cambialos y se recalcula.</p>';
    h += '<div class="grid g4">' + kpi('Mayorista viable', fn(viables.length) + ' productos', 'tu margen objetivo y el revendedor también gana') + kpi('Tienda propia deja más que ML', fn(tGana.length) + ' de ' + fn(comp.length), 'con los supuestos de abajo') + kpi('Diferencia tienda vs ML', fm(difMes) + '/mes', 'si vendieras lo mismo en la tienda (no es una proyección de ventas)') + '</div>';
    h += '<div class="card" style="margin-top:12px"><h2>Supuestos</h2><div class="form">' + f('tienda', 'precioVsMLPct', 'Tienda: precio vs ML %') + f('tienda', 'pasarelaPct', 'Tienda: pasarela de pago %') + f('tienda', 'plataformaPct', 'Tienda: comisión plataforma %') + f('tienda', 'marketingPct', 'Tienda: publicidad % de la venta') + f('tienda', 'envioVendedor', 'Tienda: envío a tu cargo por venta') +
      f('b2b', 'margenObjetivoPct', 'Mayorista: tu margen neto objetivo %') + f('b2b', 'margenRevendedorPct', 'Margen que necesita el revendedor %') + f('b2b', 'cobroDias', 'Mayorista: días de cobro') + f('b2b', 'costoFinancieroMensualPct', 'Costo financiero mensual %') + f('b2b', 'fletePorUnidad', 'Flete por unidad') + f('b2b', 'margenPisoPct', 'Margen piso con descuento por volumen %') + '</div><div class="btns" style="margin-top:8px"><button class="btn" data-act="resetCanales">Volver a los valores por defecto</button></div></div>';
    h += '<div class="card" style="margin-top:12px"><h2>Lista de precios mayorista (' + viables.length + ' productos)</h2><p class="small mute">Precio neto para que vos ganes tu margen objetivo. “Máx. reventa” = lo más que puede pagar un revendedor inscripto que vende en ML a tu mismo precio y gana su margen: la diferencia es tu espacio para negociar. La lista que se descarga NO tiene costos ni márgenes, se puede mandar a clientes.</p><div class="btns" style="margin-bottom:8px"><button class="btn pri" data-act="listaB2B">Descargar lista para clientes (CSV)</button></div>' +
      (viables.length ? '<div class="tbl"><table><tr><th>Producto</th><th class="n">u/mes ML</th><th class="n">Precio ML</th><th class="n">Neto x12+</th><th class="n">Final c/IVA</th><th class="n">Máx. reventa</th><th class="n">Margen</th><th class="n">x50+</th><th class="n">x100+</th></tr>' + viables.slice(0, 80).map(function (c) {
        var e = c.escalas; return '<tr data-open="sku:' + esc(c.sku) + '" style="cursor:pointer"><td><b>' + esc(c.sku) + '</b> ' + esc((c.nombre || '').slice(0, 38)) + '</td><td class="n">' + fn(c.uMes) + '</td><td class="n">' + fm(c.ml.P) + '</td><td class="n"><b>' + fm(c.b2bPrecioMinimo) + '</b></td><td class="n">' + fm(c.b2b.precioFinal) + '</td><td class="n">' + fm(c.b2bPrecioMaxReventa) + '</td><td class="n">' + fp(c.b2b.margenNetoPct) + '</td>' + e.slice(1).map(function (x) { return '<td class="n">' + (x.permitido ? fm(x.precioNeto) : '<span class="mute">—</span>') + '</td>'; }).join('') + '</tr>';
      }).join('') + '</table></div>' : '<p class="mute">Con estos supuestos ningún producto deja margen a vos y al revendedor a la vez.</p>') + '</div>';
    h += '<div class="card" style="margin-top:12px"><h2>Mercado Libre vs tienda propia, por unidad</h2><div class="tbl"><table><tr><th>Producto</th><th class="n">u/mes</th><th class="n">Precio ML</th><th class="n">Bolsillo ML</th><th class="n">Precio tienda</th><th class="n">Bolsillo tienda</th><th class="n">Mayorista</th><th>Mejor</th></tr>' + comp.slice(0, 80).map(function (c) {
      return '<tr data-open="sku:' + esc(c.sku) + '" style="cursor:pointer"><td><b>' + esc(c.sku) + '</b> ' + esc((c.nombre || '').slice(0, 38)) + '</td><td class="n">' + fn(c.uMes) + '</td><td class="n">' + fm(c.ml.P) + '</td><td class="n' + (c.ml.bolsillo < 0 ? ' bad' : '') + '">' + fm(c.ml.bolsillo) + '</td><td class="n">' + fm(c.tienda.P) + '</td><td class="n' + (c.tienda.bolsillo < 0 ? ' bad' : '') + '">' + fm(c.tienda.bolsillo) + '</td><td class="n">' + (c.b2b ? fm(c.b2b.bolsillo) + (c.b2bViable ? '' : ' <span class="small warn">no viable</span>') : '—') + '</td><td class="small">' + esc(c.mejorCanal) + '</td></tr>';
    }).join('') + '</table></div><p class="small mute">La tienda propia no tiene el tráfico de ML: este cuadro dice cuánto deja cada venta, no cuántas vas a hacer. Mayorista: bolsillo por unidad a tu precio neto objetivo.</p></div>';
    h += '<div class="card" style="margin-top:12px"><h2>Qué hace falta para cada canal</h2><div class="tbl"><table><tr><th>Canal / fuente</th><th>Estado</th><th>Qué necesito de vos</th><th>Qué aporta</th></tr>' + CN.accesos().map(function (a) { return '<tr><td><b>' + esc(a.canal) + '</b></td><td class="small">' + esc(a.estado) + '</td><td class="small">' + esc(a.necesita) + '</td><td class="small">' + esc(a.da) + '</td></tr>'; }).join('') + '</table></div></div>';
    return h;
  };
  AFTER.canales = function () {
    $$('[data-cc]').forEach(function (inp) { inp.addEventListener('change', function () { var k = inp.dataset.cc.split('.'), v = inp.value === '' ? null : Number(inp.value); S.L.canales = S.L.canales || {}; S.L.canales[k[0]] = S.L.canales[k[0]] || {}; S.L.canales[k[0]][k[1]] = v; auditar('canales', inp.dataset.cc + ' = ' + v); ir('canales'); toast('Recalculado'); }); });
  };

  VISTAS.config = function () {
    var c = S.cfg;
    function f(path, label, step) { var v = path.split('.').reduce(function (o, k) { return o == null ? o : o[k]; }, c); return '<label class="f">' + label + '<input type="number" step="' + (step || 'any') + '" data-cfg="' + path + '" value="' + (v == null ? '' : v) + '" placeholder="sin dato"></label>'; }
    var h = '<h1>Configuración</h1><p class="sub">Todo es editable y se guarda en este dispositivo. Los valores precargados son los que ya confirmaste.</p>';
    h += '<div class="card"><h2>Capital</h2><div class="form">' + f('capital.disponible', 'Capital disponible (ARS)') + f('capital.maxPorProductoPct', 'Máx. por producto %') + f('capital.maxPorFamiliaPct', 'Máx. por familia %') + f('capital.reservaLiquidezPct', 'Reserva de liquidez %') + '</div></div>';
    h += '<div class="card" style="margin-top:12px"><h2>Fiscal</h2><div class="form">' + f('fiscal.ivaPct', 'IVA %') + f('fiscal.iibbPct', 'IIBB efectivo % (s/neto)') + f('fiscal.gananciasPct', 'Reserva Ganancias %') + '<label class="f">IVA de compra en caja<select data-cfgb="fiscal.ivaCompraRecuperable"><option value="false"' + (!c.fiscal.ivaCompraRecuperable ? ' selected' : '') + '>No vuelve (saldo a favor acumulado)</option><option value="true"' + (c.fiscal.ivaCompraRecuperable ? ' selected' : '') + '>Se recupera</option></select></label>' + f('fiscal.mesesRecuperoIva', 'Meses para recuperarlo') + '</div><p class="small mute">El IVA de la compra nunca se mezcla con la rentabilidad económica (el costo es neto); sólo afecta el flujo de caja. Retenciones y percepciones = pago a cuenta.</p></div>';
    h += '<div class="card" style="margin-top:12px"><h2>Mercado Libre</h2><div class="form">' + f('ml.comisionPct', 'Comisión % (si el SKU no tiene la real)') + f('ml.cuotasPct', 'Costo cuotas %') + f('ml.publicidadPct', 'Publicidad % de la venta') + f('ml.fijos.0.monto', 'Cargo fijo < $15.000') + f('ml.fijos.1.monto', 'Cargo fijo $15.000-$23.999') + f('ml.fijos.2.monto', 'Cargo fijo $24.000-$32.999') + f('ml.umbralEnvioGratis', 'Umbral envío gratis') + f('ml.envioVendedorAlto', 'Envío a tu cargo ≥ umbral') + f('ml.diasLiberacion', 'Días hasta liberar el dinero') + f('full.costoUnidad', 'Costo Full por unidad (si usás Full)') + '</div></div>';
    h += '<div class="card" style="margin-top:12px"><h2>Producto, compras y objetivos</h2><div class="form">' + f('producto.estructuraPct', 'Estructura % s/costo') + f('producto.embalaje', 'Embalaje por unidad') + f('producto.devolucionesPct', 'Devoluciones % (si no hay dato real)') + f('compras.tc', 'Tipo de cambio USD') + f('compras.leadDias', 'Plazo de reposición (días)') + f('compras.coberturaDias', 'Cobertura objetivo (días)') + f('compras.seguridadDias', 'Stock de seguridad (días)') + f('compras.costoFinanciacionMensualPct', 'Costo financiero mensual %') + f('objetivos.margenMinimoPct', 'Margen neto mínimo %') + f('objetivos.sobreCostoExcelentePct', 'Excelente: % sobre costo') + f('objetivos.multiploCosto', 'Regla de compra: precio ≥ N× costo') + '</div></div>';
    h += '<div class="card" style="margin-top:12px"><h2>Pesos del score (suman ' + Object.keys(c.pesos).reduce(function (s, k) { return s + c.pesos[k]; }, 0) + ')</h2><div class="form">' + Object.keys(c.pesos).map(function (k) { return f('pesos.' + k, k.charAt(0).toUpperCase() + k.slice(1)); }).join('') + '</div></div>';
    h += '<div class="card" style="margin-top:12px"><h2>Autonomía</h2><div class="form"><label class="f">Nivel<select data-cfgn="autonomia.nivel">' + [[1, '1 · Investigación'], [2, '2 · Decisión (recomienda compras)'], [3, '3 · Operación (prepara órdenes y mensajes; no compromete dinero)'], [4, '4 · Autonomía controlada (bloqueado)']].map(function (x) { return '<option value="' + x[0] + '"' + (c.autonomia.nivel === x[0] ? ' selected' : '') + (x[0] === 4 ? ' disabled' : '') + '>' + x[1] + '</option>'; }).join('') + '</select></label>' + f('autonomia.limites.capitalMax', 'Límite: capital máximo') + f('autonomia.limites.porProveedor', 'Límite por proveedor') + f('autonomia.limites.porProducto', 'Límite por producto') + f('autonomia.limites.presupuestoMensual', 'Presupuesto mensual') + '</div><p class="small mute">El nivel 4 (compras automáticas) queda bloqueado: no hay integración de pagos y ninguna compra o pago se ejecuta sin tu autorización expresa.</p></div>';
    var mk = S.P.mercado || {};
    h += '<div class="card" style="margin-top:12px"><h2>Mercado Libre (API oficial)</h2>' + (mk.ultimaSync ? '<p class="ok"><b>Conectado.</b> Última sincronización: ' + new Date(mk.ultimaSync).toLocaleString('es-AR') + ' · ' + fn(mk.publicaciones) + ' publicaciones · ' + fn(mk.llamadas) + ' consultas.</p>' : '<p class="warn"><b>Sin conectar.</b> Seguí la guía: crear la app de desarrollador, cargar los secretos en GitHub y tocar Conectar.</p>') +
      '<div class="form"><label class="f">App ID de tu aplicación de ML<input type="text" data-cfgt="ml.appId" value="' + esc(c.ml.appId || '') + '" placeholder="Ej. 1234567890123456"></label><div style="align-self:end"><button class="btn pri" data-act="conectarML">Conectar Mercado Libre</button></div></div><p class="small mute">Permisos que pide: lectura y acceso sin conexión. El motor no publica, no cambia precios y no compra.</p></div>';
    h += '<div class="card" style="margin-top:12px"><h2>Respaldo</h2><p class="small mute">Productos nuevos, proveedores, stock, decisiones y configuración viven en este dispositivo. Exportá un respaldo cifrado para pasarlo a otro equipo.</p><div class="btns"><button class="btn" data-act="exportar">Exportar respaldo cifrado</button><label class="btn">Importar respaldo<input type="file" id="impResp" accept=".json,.enc" hidden></label><button class="btn" data-act="resetCfg">Restaurar configuración</button></div></div>';
    return h;
  };
  AFTER.config = function () {
    function setPath(path, val) { var ks = path.split('.'), o = S.L.config; for (var i = 0; i < ks.length - 1; i++) { if (o[ks[i]] == null || typeof o[ks[i]] !== 'object') o[ks[i]] = /^\d+$/.test(ks[i + 1]) ? JSON.parse(JSON.stringify(path.split('.').slice(0, i + 1).reduce(function (a, k) { return a[k]; }, S.cfg))) : {}; o = o[ks[i]]; } o[ks[ks.length - 1]] = val; }
    $$('[data-cfg]').forEach(function (inp) { inp.addEventListener('change', function () { var v = inp.value === '' ? null : Number(inp.value); setPath(inp.dataset.cfg, v); guardarCfg('Configuración: ' + inp.dataset.cfg + ' = ' + (v == null ? 'sin dato' : v)); }); });
    $$('[data-cfgt]').forEach(function (inp) { inp.addEventListener('change', function () { setPath(inp.dataset.cfgt, inp.value.trim() || null); guardarCfg('Configuración: ' + inp.dataset.cfgt); }); });
    $$('[data-cfgb]').forEach(function (inp) { inp.addEventListener('change', function () { setPath(inp.dataset.cfgb, inp.value === 'true'); guardarCfg('Configuración: ' + inp.dataset.cfgb); }); });
    $$('[data-cfgn]').forEach(function (inp) { inp.addEventListener('change', function () { setPath(inp.dataset.cfgn, Number(inp.value)); guardarCfg('Autonomía nivel ' + inp.value); }); });
  };
  function guardarCfg(msg) {
    S.cfg = M.mergeConfig(M.configBase(), S.L.config); auditar('config', msg); recalcular(); toast('Guardado y recalculado');
  }

  /* ---------------- Ficha de producto ---------------- */
  function abrirFicha(id) {
    var e = S.byId[id]; if (!e) return;
    var s = e._s, o = e._o, u = e.unitario, c = e.cantidades;
    var h = '<div class="hd">' + scBox(e.score) + '<div style="flex:1;min-width:0"><div style="font-weight:700">' + esc(e.nombre) + '</div><div class="small mute">' + esc(e.sku || '') + (s ? ' · ' + esc(s.familia) + ' · publicación ' + esc(s.publicacion) : ' · producto nuevo') + '</div><div class="row" style="gap:6px;margin-top:4px">' + chipDec(e.decision) + '<span class="chip">' + esc(e.nivel) + '</span></div></div><button class="btn sm" data-act="cerrar">Cerrar</button></div><div class="bd">';
    h += '<div class="btns" style="margin-bottom:12px"><button class="btn pri" data-act="fondo" data-id="' + esc(id) + '">ANALIZAR A FONDO</button><button class="btn" data-act="buscarProv" data-id="' + esc(id) + '">BUSCAR PROVEEDORES</button><button class="btn" data-act="calc" data-id="' + esc(id) + '">CALCULAR COMPRA</button><button class="btn" data-act="comparar" data-id="' + esc(id) + '">COMPARAR CON MI CATÁLOGO</button><button class="btn" data-act="negociar" data-id="' + esc(id) + '">GENERAR NEGOCIACIÓN</button><button class="btn" data-act="monitorear" data-id="' + esc(id) + '">' + (S.L.monitoreo.indexOf(id) >= 0 ? 'DEJAR DE MONITOREAR' : 'MONITOREAR PRODUCTO') + '</button>' + (o ? '<button class="btn" data-act="editar" data-id="' + esc(id) + '">Editar datos</button>' : '') + '</div>';
    h += '<div class="card"><b>' + esc(e.decision) + ':</b> ' + esc(e.motivo) + '<div class="small mute" style="margin-top:4px">Confianza ' + e.confianzaTxt + ' (' + fp(e.confianza) + ' del score con datos) · Riesgo ' + e.nivelRiesgo + (e.riesgos.length ? ': ' + esc(e.riesgos.join('; ')) : '') + '</div></div>';
    h += '<div class="grid g4" style="margin-top:12px">' + kpi('Precio de venta', fm(u && u.P), s ? 'Último vendido ' + esc(s.fechaPrecio) + (s.precioProm30 ? ' · prom. 30 d ' + fm(s.precioProm30) : '') : '') + kpi('Costo neto', fm(u && u.mercaderia / u.q), esc(s ? (s.hoja || 'sin costo') : (o.costo && o.costo.fuente) || '')) +
      kpi('Margen neto', u ? '<span class="' + (u.margenNetoPct < 0 ? 'bad' : '') + '">' + fp(u.margenNetoPct) + '</span>' : '—', u ? fp(u.sobreCostoPct) + ' sobre costo · después de Ganancias ' + fp(u.margenNetoDespuesPct) : '') + kpi('Bolsillo por unidad', fm(u && u.bolsillo), u ? 'después de Ganancias ' + fm(u.despuesGanancias) : '') +
      kpi('Ventas', e.uMes != null ? fn(e.uMes) + ' u/mes' : '—', s ? '30 d: ' + s.u30 + ' · 90 d: ' + s.u90 + ' · 12 m: ' + s.u365 : 'estimadas') + kpi('Ganancia mensual', fm(e.gananciaMes), 'ROI lote ' + fp(e.roi) + ' · mensual ' + fp(e.roiMensual)) +
      kpi('Capital del lote', fm(e.capital), e.loteBase + ' u · recupero ' + (e.diasRecupero != null ? e.diasRecupero + ' días' : '—')) + kpi('Cantidades', c.inicial + ' / ' + c.ideal + ' / ' + c.maxima, 'inicial / ideal / máxima' + (c.puntoReposicion ? ' · repos. en ' + c.puntoReposicion + ' u' : '')) + '</div>';
    h += '<div class="grid g2" style="margin-top:12px"><div class="card"><h2>Precios</h2><table>' +
      trr('Precio mínimo sin pérdida', fm(e.precioMinimo)) + trr('Precio para margen ' + S.cfg.objetivos.margenMinimoPct + '%', fm(e.precioMargenMin)) + trr('Precio excelente (' + S.cfg.objetivos.sobreCostoExcelentePct + '% s/costo)', fm(e.precioExcelente)) + trr('<b>Precio recomendado</b>', '<b>' + fm(e.precioRecomendado) + '</b>') +
      trr('Costo máximo de compra (margen ' + S.cfg.objetivos.margenMinimoPct + '%)', fm(e.costoMaximo && e.costoMaximo.porMargen)) + trr('Costo máximo por regla ' + S.cfg.objetivos.multiploCosto + '×', fm(e.costoMaximo && e.costoMaximo.porMultiplo)) + '</table></div>';
    var pox = s ? AN.precioOptimo(s, e, S.cfg) : null;
    if (pox) h = h.replace(/<\/table><\/div>$/, trr('<b>Precio que más ganancia deja</b> <span class="small mute">(elasticidad medida, confianza ' + pox.confianza + ')</span>', '<b>' + fm(pox.precioOptimo) + '</b>') + '</table><p class="small mute">' + esc(pox.lectura) + ' A ' + fm(pox.precioOptimo) + ': ' + fn(pox.uMesOptimo) + ' u/mes y ' + fm(pox.gananciaOptima) + '/mes de bolsillo (hoy ' + fm(pox.gananciaActual) + '). Rango probado: ' + fm(pox.rango[0]) + ' a ' + fm(pox.rango[1]) + '.</p></div>');
    h += '<div class="card"><h2>Score ' + e.score + '/100</h2>' + e.componentes.map(function (k) { return '<div style="margin:6px 0"><div class="row small" style="justify-content:space-between"><span><b>' + k.nombre + '</b> ' + (k.conocido ? '' : '<span class="q-DESCONOCIDO">(sin dato)</span>') + '</span><span>' + fn(k.puntos) + ' / ' + k.max + '</span></div><div class="bar"><i style="width:' + (k.max ? k.puntos / k.max * 100 : 0) + '%"></i></div><div class="small mute">' + esc(k.motivo) + '</div></div>'; }).join('') + '</div></div>';
    if (u) h += '<div class="grid g2" style="margin-top:12px"><div class="card"><h2>Rentabilidad económica por unidad</h2><table>' + desglose(u) + '</table><p class="small mute">Comisión ' + fp(u.comisionPct) + (s && s.comisionPct ? ' (real de tus ventas)' : ' (configurada)') + ' · logística ' + esc(u.logistica) + '. La estructura (' + S.cfg.producto.estructuraPct + '%) reparte sueldos, alquiler y gastos fijos.</p></div>' +
      '<div class="card"><h2>Flujo de caja del lote (' + e.loteBase + ' u)</h2>' + curvaCaja(e.flujo) + '<table>' + trr('Pago al proveedor (mercadería + IVA)', fm(e.flujo.inversionMercaderia + e.flujo.ivaCompra)) + trr('Desembolso máximo', fm(e.flujo.desembolsoMaximo)) + trr('Caja al final', fm(e.flujo.cajaFinal)) + trr('Recupero de la inversión', e.flujo.diasRecupero != null ? 'día ' + e.flujo.diasRecupero : 'no recupera en el horizonte') + '</table><p class="small mute">Económico ≠ caja: el IVA de compra ' + (S.cfg.fiscal.ivaCompraRecuperable ? 'vuelve en ' + S.cfg.fiscal.mesesRecuperoIva + ' meses' : 'no vuelve a corto plazo (saldo a favor)') + ', ML libera a ' + S.cfg.ml.diasLiberacion + ' días, IVA e IIBB se pagan al mes siguiente.</p></div></div>';
    if (e.escenarios.length) h += '<div class="card" style="margin-top:12px"><h2>Escenarios</h2><div class="tbl"><table><tr><th>Escenario</th><th class="n">Precio</th><th class="n">u/mes</th><th class="n">Margen</th><th class="n">Ganancia/mes</th><th class="n">Ganancia lote</th><th class="n">Días venta</th><th class="n">Recupero</th></tr>' + e.escenarios.map(function (x) { return '<tr><td>' + x.nombre + '</td><td class="n">' + fm(x.precio) + '</td><td class="n">' + fn(x.uMes) + '</td><td class="n">' + fp(x.margenNetoPct) + '</td><td class="n">' + fm(x.gananciaMes) + '</td><td class="n">' + fm(x.gananciaLote) + '</td><td class="n">' + fn(x.diasVenta) + '</td><td class="n">' + (x.diasRecupero != null ? x.diasRecupero + ' d' : '—') + '</td></tr>'; }).join('') + '</table></div><p class="small mute">Optimista: +30% demanda. Pesimista: −40% demanda y −10% precio.</p></div>';
    if (s) h += '<div class="card" style="margin-top:12px"><h2>Evolución (unidades por mes)</h2>' + spark(s.meses, 520, 80) + '<div class="small mute">' + esc(S.P.meta.meses[0]) + ' a ' + esc(S.P.meta.meses[11]) + ' · logística: ' + esc(Object.keys(s.logistica || {}).map(function (k) { return k + ' ' + s.logistica[k]; }).join(', ')) + ' · cancelaciones ' + fp(s.cancelPct) + ' · devoluciones/reclamos ' + fp(s.devPct) + '</div></div>';
    h += '<div class="card" style="margin-top:12px"><h2>Datos usados y faltantes</h2><table>' + e.datosUsados.map(function (d) { return '<tr><td>' + esc(d.campo) + '</td><td class="n">' + (typeof d.valor === 'number' ? fm(d.valor) : esc(d.valor)) + '</td><td class="small"><span class="q-' + esc(String(d.calidad).split(' ')[0]) + '">' + esc(d.calidad) + '</span> · ' + esc(d.fuente) + '</td></tr>'; }).join('') + '</table>' + (e.datosFaltantes.length ? '<p class="small"><b>Faltan:</b> ' + esc(e.datosFaltantes.join(' · ')) + '</p>' : '') + (s && !s.comp ? '<p class="small mute">Competencia: ' + (S.P.mercado && S.P.mercado.ultimaSync ? 'este producto no está en el catálogo de ML, así que no hay comparación directa.' : 'se mide cuando conectes la API de ML.') + '</p>' : '') + (s && s.stock != null ? '<p class="small mute">Stock en ML: ' + fn(s.stock) + ' u (' + esc(String(s.stockFecha || '').slice(0, 10)) + ').</p>' : '') + '</div>';
    h += '<div class="card" style="margin-top:12px"><h2>Registrar decisión</h2><div class="form"><label class="f">Decisión<select id="rdDec"><option>Compré</option><option>Pedí cotización</option><option>Negociando</option><option>Descarté</option><option>Espero</option></select></label><label class="f">Cantidad<input type="number" id="rdQ" value="' + (c.ideal || c.inicial) + '"></label><label class="f">Costo neto/u<input type="number" id="rdC" value="' + (u ? r2(u.mercaderia / u.q) : '') + '"></label><label class="f">SKU con que lo publicás<input type="text" id="rdS" value="' + esc(e.sku || '') + '"></label><label class="f">Nota<input type="text" id="rdN"></label></div><div class="btns" style="margin-top:8px"><button class="btn pri" data-act="regDec" data-id="' + esc(id) + '">Registrar</button></div><p class="small mute">Queda guardada la proyección (ventas, margen, ganancia) para compararla después con la realidad.</p></div>';
    h += '<div id="extra"></div></div>';
    $('#sheet').innerHTML = h; $('#modal').hidden = false; $('#sheet').scrollTop = 0;
  }
  function trr(a, b) { return '<tr><td>' + a + '</td><td class="n">' + b + '</td></tr>'; }
  function desglose(u) {
    var L = [['Precio de venta (final con IVA)', u.bruto]];
    if (u.ingresoEnvio) L.push(['+ Bonificación de envío Flex', u.ingresoEnvio]);
    L.push(['− Comisión ML', -u.comision], ['− Cargo fijo ML', -u.fijo]);
    if (u.cuotas) L.push(['− Cuotas', -u.cuotas]); if (u.publicidad) L.push(['− Publicidad', -u.publicidad]);
    if (u.costoEnvio) L.push(['− Envío a tu cargo', -u.costoEnvio]); if (u.cadete) L.push(['− Cadete Flex', -u.cadete]); if (u.full) L.push(['− Costo Full', -u.full]);
    L.push(['− IVA neto (débito − crédito ML/envío)', -u.ivaNeto], ['− IIBB', -u.iibb], ['− Embalaje', -u.embalaje], ['− Mercadería (costo neto)', -u.mercaderia]);
    if (u.devoluciones) L.push(['− Devoluciones esperadas', -u.devoluciones]);
    L.push(['= Contribución', u.contribucion], ['− Estructura', -u.estructura], ['= Bolsillo (ganancia neta)', u.bolsillo], ['− Reserva Ganancias', -u.reservaGanancias], ['= Después de Ganancias', u.despuesGanancias]);
    return L.map(function (x) { return '<tr' + (x[0][0] === '=' ? ' style="font-weight:700"' : '') + '><td>' + x[0] + '</td><td class="n ' + (x[1] < 0 ? '' : '') + '">' + fm(x[1]) + '</td></tr>'; }).join('');
  }

  /* -------- Simulador -------- */
  function simulador(id) {
    var e = S.byId[id], u = e.unitario; if (!u) { $('#extra').innerHTML = '<div class="card" style="margin-top:12px">Falta precio o costo para simular.</div>'; return; }
    var costo0 = u.mercaderia / u.q, s = e._s;
    var h = '<div class="card" style="margin-top:12px" id="simCard"><h2>Simulador de compra</h2><div class="form">' +
      inS('sQ', 'Unidades a comprar', e.loteBase) + inS('sC', 'Variación del costo %', 0) + inS('sP', 'Variación del precio %', 0) + inS('sU', 'Ventas por mes', e.uMes || 20) +
      '<label class="f">Logística<select id="sL">' + [['colecta', 'Colecta / Mercado Envíos'], ['full', 'Full'], ['caba', 'Flex CABA'], ['c1', 'Flex cordón 1'], ['c2', 'Flex cordón 2'], ['c3', 'Flex cordón 3']].map(function (x) { return '<option value="' + x[0] + '">' + x[1] + '</option>'; }).join('') + '</select></label>' +
      inS('sAd', 'Publicidad % de la venta', S.cfg.ml.publicidadPct || 0) + inS('sPago', 'Pago al proveedor a (días)', 0) + inS('sFin', 'Costo financiero mensual %', S.cfg.compras.costoFinanciacionMensualPct || 0) + inS('sLead', 'Llega en (días)', S.cfg.compras.leadDias) +
      '<label class="f">IVA de compra<select id="sIva"><option value="0">No vuelve (saldo a favor)</option><option value="1">Se recupera</option></select></label></div><div id="simOut" style="margin-top:12px"></div></div>';
    $('#extra').innerHTML = h;
    function run() {
      var g = function (i) { return Number($('#' + i).value) || 0; };
      var Q = Math.max(1, g('sQ')), C = costo0 * (1 + g('sC') / 100), P = u.P * (1 + g('sP') / 100), um = Math.max(0, g('sU'));
      var op = { costo: C, q: 1, logistica: $('#sL').value, comisionPct: s ? s.comisionPct : (e._o && e._o.comisionPct), envioAlto: s ? s.envioAlto : null, publicidadPct: g('sAd') };
      var v = M.venta(P, op, S.cfg);
      var fl = M.flujoLote({ Q: Q, costo: C, P: P, uMes: um, logistica: op.logistica, comisionPct: op.comisionPct, envioAlto: op.envioAlto, leadDias: g('sLead'), pagoDias: g('sPago'), financiacionMensualPct: g('sFin'), ivaCompraRecuperable: $('#sIva').value === '1' }, M.mergeConfig(S.cfg, { ml: { publicidadPct: g('sAd') } }));
      var inv = C * Q, gan = v.bolsillo * Q, cajaU = v.deposito - v.ivaNeto - v.iibb - v.embalaje - v.cadete;
      var eq = cajaU > 0 ? Math.ceil(fl.desembolsoMaximo / cajaU) : null;
      $('#simOut').innerHTML = '<div class="grid g4">' + kpi('Margen neto', fp(v.margenNetoPct), fm(v.bolsillo) + ' por unidad') + kpi('Ganancia del lote', fm(gan), 'después de Ganancias ' + fm(v.despuesGanancias * Q)) + kpi('ROI', fp(inv ? gan / inv * 100 : 0), um ? 'mensual ' + fp(inv ? gan / inv * 100 / Math.max(0.5, Q / um) : 0) : '') +
        kpi('Capital necesario', fm(fl.desembolsoMaximo), 'mercadería ' + fm(inv) + ' + IVA ' + fm(fl.ivaCompra) + (fl.financiacion ? ' + financ. ' + fm(fl.financiacion) : '')) + kpi('Punto de equilibrio', eq != null ? eq + ' u' : 'no hay', 'unidades para recuperar la caja') + kpi('Recupero', fl.diasRecupero != null ? fl.diasRecupero + ' días' : 'no recupera', um ? 'vende el lote en ' + Math.round(Q / (um / 30)) + ' días' : 'sin ventas') + '</div>' + curvaCaja(fl);
    }
    $$('#simCard input, #simCard select').forEach(function (x) { x.addEventListener('input', run); x.addEventListener('change', run); }); run();
    $('#simCard').scrollIntoView({ behavior: 'smooth' });
  }
  function inS(id, l, v) { return '<label class="f">' + l + '<input type="number" step="any" id="' + id + '" value="' + v + '"></label>'; }

  function comparar(id) {
    var e = S.byId[id], words = (e.nombre || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').split(/[^a-z0-9]+/).filter(function (w) { return w.length > 3; });
    var sc = S.evals.filter(function (x) { return x.id !== id; }).map(function (x) { var t = (x.nombre || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''); var m = words.filter(function (w) { return t.indexOf(w) >= 0; }).length; return { x: x, m: m }; }).filter(function (o) { return o.m >= Math.min(2, words.length); }).sort(function (a, b) { return b.m - a.m || (b.x.uMes || 0) - (a.x.uMes || 0); }).slice(0, 12);
    $('#extra').innerHTML = '<div class="card" style="margin-top:12px"><h2>Parecidos en tu catálogo</h2>' + (sc.length ? '<div class="tbl"><table><tr><th>Producto</th><th class="n">Precio</th><th class="n">Margen</th><th class="n">u/mes</th><th class="n">Bolsillo/mes</th></tr>' + sc.map(function (o) { var x = o.x, u = x.unitario; return '<tr data-open="' + esc(x.id) + '" style="cursor:pointer"><td><b>' + esc(x.sku) + '</b> ' + esc(x.nombre.slice(0, 55)) + '</td><td class="n">' + fm(u && u.P) + '</td><td class="n">' + fp(u && u.margenNetoPct) + '</td><td class="n">' + fn(x.uMes) + '</td><td class="n">' + fm(x.gananciaMes) + '</td></tr>'; }).join('') + '</table></div><p class="small mute">Sirve como referencia de demanda y precio cuando el producto nuevo no tiene datos propios.</p>' : '<p class="mute">No hay productos parecidos por título.</p>') + '</div>';
    $('#extra').scrollIntoView({ behavior: 'smooth' });
  }
  function negociar(id) {
    var e = S.byId[id], prov = e._o && e._o.proveedor;
    var ests = [['prueba', 'Compra de prueba'], ['volumen', 'Volumen'], ['contado', 'Pago contado'], ['financiado', 'Pago financiado'], ['reposicion', 'Reposición'], ['exclusividad', 'Exclusividad'], ['marca', 'Marca propia']];
    $('#extra').innerHTML = '<div class="card" style="margin-top:12px" id="negCard"><h2>Negociación</h2><div class="btns" id="negEst">' + ests.map(function (x) { return '<button class="btn sm" data-est="' + x[0] + '">' + x[1] + '</button>'; }).join('') + '</div><div id="negOut" style="margin-top:10px"></div></div>';
    function pint(est) {
      var n = M.negociacion(e, prov, S.cfg, est);
      $$('#negEst button').forEach(function (b) { b.classList.toggle('pri', b.dataset.est === n.estrategia); });
      $('#negOut').innerHTML = '<table>' + trr('Precio objetivo (neto)', fm(n.precioObjetivo)) + trr('Máximo aceptable (neto)', fm(n.precioMaximo)) + trr('Volumen a ofrecer', n.volumen + ' u') + '</table><p class="small"><b>Poder de negociación:</b> ' + esc(n.poder.join(' · ')) + '</p><textarea id="negMsg">' + esc(n.mensaje) + '</textarea><div class="btns" style="margin-top:8px"><button class="btn pri" data-act="copiarNeg">Copiar</button><a class="btn" target="_blank" rel="noopener" href="https://wa.me/' + esc(((prov && prov.whatsapp) || '').replace(/\D/g, '')) + '?text=' + encodeURIComponent(n.mensaje) + '">WhatsApp</a>' + (prov && prov.email ? '<a class="btn" href="mailto:' + esc(prov.email) + '?subject=' + encodeURIComponent('Cotización ' + e.nombre) + '&body=' + encodeURIComponent(n.mensaje) + '">Email</a>' : '') + '</div><p class="small mute">Nivel 3: el sistema prepara el mensaje; lo enviás vos.</p>';
    }
    $('#negEst').addEventListener('click', function (ev) { var b = ev.target.closest('[data-est]'); if (b) pint(b.dataset.est); });
    pint(); $('#negCard').scrollIntoView({ behavior: 'smooth' });
  }

  /* -------- Alta / edición de producto nuevo -------- */
  function formNuevo(o) {
    o = o || { id: 'n:' + Date.now().toString(36), tipo: 'nuevo', proveedor: {}, logistica: 'colecta' };
    var pv = o.proveedor || {}, raw = o._raw || {};
    var provOpts = S.L.proveedores.map(function (p) { return '<option' + (pv.nombre === p.nombre ? ' selected' : '') + '>' + esc(p.nombre) + '</option>'; }).join('');
    var h = '<div class="hd"><div style="flex:1;font-weight:700">' + (o.nombre ? 'Editar ' + esc(o.nombre) : 'Cargar producto para evaluar') + '</div><button class="btn sm" data-act="cerrar">Cerrar</button></div><div class="bd"><div class="form" id="fNuevo">' +
      fi('nombre', 'Producto', o.nombre, 'text') + fi('costoV', 'Precio del proveedor', raw.costo) + '<label class="f">Moneda<select data-k="moneda"><option' + (raw.moneda !== 'USD' ? ' selected' : '') + '>ARS</option><option' + (raw.moneda === 'USD' ? ' selected' : '') + '>USD</option></select></label>' +
      '<label class="f">IVA en el precio<select data-k="iva"><option value="sin"' + (raw.iva !== 'con' ? ' selected' : '') + '>Sin IVA (neto)</option><option value="con"' + (raw.iva === 'con' ? ' selected' : '') + '>Con IVA</option></select></label>' + fi('pack', 'Unidades por pack', raw.pack || 1) + fi('extraPct', 'Flete/importación/otros % sobre costo', raw.extraPct || 0) +
      fi('precioV', 'Precio de venta en ML (competencia)', o.precio && o.precio.v) + fi('uMes', 'Ventas/mes estimadas', o.uMesManual && o.uMesManual.v) + '<label class="f">Fuente de la demanda<select data-k="fuenteDem"><option>Estimación propia</option><option>Dato del proveedor</option><option>Ventas de competidor en ML</option><option>Producto parecido de mi catálogo</option></select></label>' +
      fi('vendedores', 'Vendedores compitiendo', o.competencia && o.competencia.vendedores) + fi('comisionPct', 'Comisión ML % de la categoría', o.comisionPct) +
      '<label class="f">Logística<select data-k="logistica">' + [['colecta', 'Colecta'], ['full', 'Full'], ['caba', 'Flex CABA'], ['c1', 'Flex cordón 1']].map(function (x) { return '<option value="' + x[0] + '"' + (o.logistica === x[0] ? ' selected' : '') + '>' + x[1] + '</option>'; }).join('') + '</select></label>' +
      '<label class="f">Proveedor<input type="text" data-k="provNombre" list="provList" value="' + esc(pv.nombre || '') + '"><datalist id="provList">' + provOpts + '</datalist></label>' +
      '<label class="f">Calificación proveedor<select data-k="calif"><option value="">Sin evaluar</option>' + ['A', 'B', 'C', 'D', 'E'].map(function (x) { return '<option' + (pv.calif === x ? ' selected' : '') + '>' + x + '</option>'; }).join('') + '</select></label>' +
      fi('moq', 'MOQ (u)', pv.moq) + fi('leadDias', 'Plazo de entrega (días)', pv.leadDias) + fi('pagoDias', 'Pago a (días)', pv.pagoDias) +
      '<label class="f">Diferenciación posible<select data-k="dif"><option value="">Sin evaluar</option><option value="0.2"' + (o.diferenciacion === 0.2 ? ' selected' : '') + '>Baja (commodity)</option><option value="0.5"' + (o.diferenciacion === 0.5 ? ' selected' : '') + '>Media</option><option value="0.85"' + (o.diferenciacion === 0.85 ? ' selected' : '') + '>Alta (kit, marca, mejora)</option></select></label>' +
      fi('link', 'Link de referencia', o.link, 'text') + '</div><div class="row small" style="margin-top:8px"><label><input type="checkbox" data-k="importacion"' + (o.importacion ? ' checked' : '') + '> Es importación</label><label><input type="checkbox" data-k="regRev"' + (o.regulacionRevisada ? ' checked' : '') + '> Revisé NCM, licencias y certificaciones</label><label><input type="checkbox" data-k="regulado"' + (o.regulado ? ' checked' : '') + '> Puede estar regulado</label></div>' +
      '<div class="btns" style="margin-top:12px"><button class="btn pri" data-act="guardarNuevo" data-id="' + esc(o.id) + '">Evaluar y guardar</button>' + (o.nombre ? '<button class="btn bad" data-act="borrarNuevo" data-id="' + esc(o.id) + '">Borrar</button>' : '') + '</div></div>';
    $('#sheet').innerHTML = h; $('#modal').hidden = false;
  }
  function fi(k, l, v, t) { return '<label class="f">' + l + '<input type="' + (t || 'number') + '" step="any" data-k="' + k + '" value="' + esc(v == null ? '' : v) + '"></label>'; }
  function construirNuevo(raw, id) {
    var tc = S.cfg.compras.tc, n = function (x) { var v = parseNum(x); return isNaN(v) ? null : v; };
    var c = n(raw.costo), faltaTc = false;
    if (c != null) {
      if (raw.moneda === 'USD') { if (tc) c = c * tc; else { faltaTc = true; c = null; } }
      if (c != null) { c = c / (raw.iva === 'con' ? 1 + S.cfg.fiscal.ivaPct / 100 : 1) / (n(raw.pack) || 1) * (1 + (n(raw.extraPct) || 0) / 100); c = r2(c); }
    }
    var o = { id: id || 'n:' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), tipo: 'nuevo', nombre: raw.nombre || 'Sin nombre', familia: raw.familia || 'NUEVOS', _raw: raw,
      costo: c != null ? { v: c, fuente: (raw.provNombre || 'Proveedor') + (raw.moneda === 'USD' ? ' (USD × TC ' + tc + ')' : '') + (raw.iva === 'con' ? ', sin IVA' : '') + ((n(raw.extraPct) || 0) ? ', +' + raw.extraPct + '% costos' : ''), calidad: 'VERIFICADO' } : null,
      precio: n(raw.precio) != null ? { v: n(raw.precio), fuente: 'Precio de competencia cargado', calidad: 'VERIFICADO' } : null,
      uMesManual: n(raw.uMes) != null ? { v: n(raw.uMes), fuente: raw.fuenteDem || 'Estimación propia', calidad: raw.fuenteDem === 'Ventas de competidor en ML' || raw.fuenteDem === 'Producto parecido de mi catálogo' ? 'ESTIMADO' : 'INFERIDO' } : null,
      competencia: n(raw.vendedores) != null ? { vendedores: n(raw.vendedores), calidad: 'VERIFICADO' } : null,
      comisionPct: n(raw.comisionPct), logistica: raw.logistica || 'colecta',
      proveedor: { nombre: raw.provNombre || '', calif: raw.calif || '', moq: n(raw.moq), leadDias: n(raw.leadDias), pagoDias: n(raw.pagoDias) },
      diferenciacion: n(raw.dif), importacion: !!raw.importacion, regulacionRevisada: !!raw.regRev, regulado: !!raw.regulado, link: raw.link || '', creado: new Date().toISOString() };
    if (faltaTc) o.nota = 'Falta tipo de cambio en Configuración para convertir USD';
    return o;
  }
  function parseNum(s) {
    if (s == null) return NaN; if (typeof s === 'number') return s; s = String(s).trim().replace(/\s|\$|US|USD|ARS/gi, ''); if (!s) return NaN;
    if (s.indexOf(',') >= 0) s = s.replace(/\./g, '').replace(',', '.'); else { var d = (s.match(/\./g) || []).length; if (d > 1) s = s.replace(/\./g, ''); else if (d === 1 && /\.\d{3}$/.test(s)) s = s.replace('.', ''); }
    var x = Number(s); return isFinite(x) ? x : NaN;
  }

  /* -------- Importaciones de archivos -------- */
  function leerTabla(file) {
    if (/\.xlsx?$/i.test(file.name)) {
      return cargarXLSX().then(function () { return file.arrayBuffer(); }).then(function (buf) { var wb = XLSX.read(buf, { type: 'array' }); return XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: true, defval: '' }); });
    }
    return file.text().then(function (t) { var sep = (t.split('\n')[0].match(/;/g) || []).length > (t.split('\n')[0].match(/,/g) || []).length ? ';' : ','; return csv(t, sep); });
  }
  function csv(t, sep) {
    var rows = [], row = [], cur = '', q = false;
    for (var i = 0; i < t.length; i++) { var ch = t[i];
      if (q) { if (ch === '"') { if (t[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
      else if (ch === '"') q = true; else if (ch === sep) { row.push(cur); cur = ''; } else if (ch === '\n' || ch === '\r') { if (ch === '\r' && t[i + 1] === '\n') i++; row.push(cur); rows.push(row); row = []; cur = ''; } else cur += ch; }
    if (cur || row.length) { row.push(cur); rows.push(row); }
    return rows.filter(function (r) { return r.some(function (x) { return String(x).trim(); }); });
  }
  var xlsxP = null;
  function cargarXLSX() { if (window.XLSX) return Promise.resolve(); if (xlsxP) return xlsxP; xlsxP = new Promise(function (res, rej) { var s = document.createElement('script'); s.src = 'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js'; s.onload = res; s.onerror = function () { rej(new Error('No se pudo cargar el lector de Excel; probá con CSV')); }; document.head.appendChild(s); }); return xlsxP; }
  var norm = function (s) { return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, ''); };
  function mapear(head, alias) { var idx = {}; head.forEach(function (h, i) { var n = norm(h); Object.keys(alias).forEach(function (k) { if (idx[k] == null && alias[k].some(function (a) { return n === a || n.indexOf(a) === 0; })) idx[k] = i; }); }); return idx; }
  function importarLista(file) {
    leerTabla(file).then(function (rows) {
      var head = rows[0] || [], idx = mapear(head, { nombre: ['producto', 'nombre', 'descripcion', 'titulo', 'item'], costo: ['costo', 'precioproveedor', 'preciocompra', 'fob', 'unitprice', 'precio'], moneda: ['moneda', 'currency'], iva: ['iva'], pack: ['pack', 'unidadesporpack'], moq: ['moq', 'minimo', 'cantidadminima'], provNombre: ['proveedor', 'supplier'], precio: ['precioventa', 'preciocompetencia', 'precioml', 'pvp'], uMes: ['ventasmes', 'ventas', 'demanda'], vendedores: ['vendedores', 'competidores'], importacion: ['importado', 'importacion'], link: ['link', 'url'], extraPct: ['extra', 'flete', 'gastos'] });
      if (idx.nombre == null || idx.costo == null) { toast('La lista necesita al menos columnas de producto y costo'); return; }
      var n = 0;
      rows.slice(1).forEach(function (r) {
        var g = function (k) { return idx[k] != null ? r[idx[k]] : ''; };
        if (!String(g('nombre')).trim()) return;
        var mon = /usd|u\$s|dolar/i.test(String(g('moneda'))) ? 'USD' : 'ARS';
        var raw = { nombre: String(g('nombre')).trim(), costo: g('costo'), moneda: mon, iva: /con|si|incl/i.test(String(g('iva'))) ? 'con' : 'sin', pack: g('pack') || 1, moq: g('moq'), provNombre: String(g('provNombre') || file.name.replace(/\.\w+$/, '')), precio: g('precio'), uMes: g('uMes'), fuenteDem: 'Dato del proveedor', vendedores: g('vendedores'), importacion: /si|sí|true|1|x/i.test(String(g('importacion'))), link: g('link'), extraPct: g('extraPct') };
        S.L.oportunidades.push(construirNuevo(raw)); n++;
      });
      auditar('importar lista', file.name + ': ' + n + ' productos'); guardarLocal(); recalcular(); ir('oportunidades'); toast(n + ' productos evaluados');
    }).catch(function (e) { toast('Error al leer: ' + e.message); });
  }
  function importarStock(file) {
    leerTabla(file).then(function (rows) {
      var idx = mapear(rows[0] || [], { sku: ['sku', 'codigo'], stock: ['stock', 'disponible', 'cantidad'], enTransito: ['entransito', 'transito'] });
      if (idx.sku == null || idx.stock == null) { toast('El archivo necesita columnas sku y stock'); return; }
      var n = 0; rows.slice(1).forEach(function (r) { var k = String(r[idx.sku] || '').toUpperCase().replace(/\s+/g, ''); var v = parseNum(r[idx.stock]); if (!k || isNaN(v)) return; S.L.stock[k] = { stock: v, enTransito: idx.enTransito != null ? (parseNum(r[idx.enTransito]) || 0) : 0, fecha: new Date().toISOString() }; n++; });
      auditar('importar stock', file.name + ': ' + n + ' SKU'); guardarLocal(); recalcular(); ir('inventario'); toast('Stock de ' + n + ' SKU cargado');
    }).catch(function (e) { toast('Error al leer: ' + e.message); });
  }
  function descargar(nombre, txt, tipo) { var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([txt], { type: tipo || 'text/csv;charset=utf-8' })); a.download = nombre; document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500); }

  /* ---------------- Eventos ---------------- */
  document.addEventListener('click', function (ev) {
    var t = ev.target;
    var tab = t.closest('#tabs [data-t]'); if (tab) { ir(tab.dataset.t); return; }
    var op = t.closest('[data-open]'); var act = t.closest('[data-act]');
    if (op && !act && !t.closest('button,a,input,select,label')) { abrirFicha(op.dataset.open); return; }
    var x;
    if ((x = t.closest('[data-fop]'))) { S.filtro.op = x.dataset.fop; ir('oportunidades'); return; }
    if ((x = t.closest('[data-fal]'))) { S.filtro.al = x.dataset.fal; ir('alertas'); return; }
    if ((x = t.closest('[data-alok]'))) { S.L.descartadas[x.dataset.alok] = 'resuelta'; auditar('alerta resuelta', x.dataset.alok); guardarLocal(); ir('alertas'); return; }
    if ((x = t.closest('[data-alno]'))) { var ty = x.dataset.alno.split(':')[0]; S.L.feedback[ty] = (S.L.feedback[ty] || 0) + 1; S.L.descartadas[x.dataset.alno] = 'no-sirve'; auditar('alerta no sirve', x.dataset.alno); guardarLocal(); ir('alertas'); return; }
    if ((x = t.closest('[data-cazver]'))) { var cz = S.P.cazador.ultima, ci = +x.dataset.cazver; $('#cazRes').innerHTML = pintarInvestigacion(cazItem(cz, ci), ci); $('#cazRes').scrollIntoView({ behavior: 'smooth' }); return; }
    if ((x = t.closest('[data-invver]'))) { var iv = S.L.investigaciones[+x.dataset.invver]; $('#invRes').innerHTML = pintarInvestigacion(iv, +x.dataset.invver); $('#invRes').scrollIntoView({ behavior: 'smooth' }); return; }
    if ((x = t.closest('[data-delprov]'))) { S.L.proveedores.splice(+x.dataset.delprov, 1); guardarLocal(); ir('proveedores'); return; }
    if (t.closest('a[href^="#"]') && !act) { var hh = t.closest('a').getAttribute('href').slice(1); if (VISTAS[hh]) { ev.preventDefault(); $('#modal').hidden = true; ir(hh); } return; }
    if (!act) { if (t.id === 'modal') $('#modal').hidden = true; return; }
    var a = act.dataset.act, id = act.dataset.id;
    var acciones = {
      cerrar: function () { $('#modal').hidden = true; },
      fondo: function () { abrirFicha(id); auditar('analizar a fondo', id); toast('Análisis completo con todos los agentes disponibles'); },
      buscarProv: function () { var e = S.byId[id]; $('#extra').innerHTML = '<div class="card" style="margin-top:12px"><h2>Buscar proveedores</h2><div class="btns">' + linksProveedores((e.nombre || '').split(' ').slice(0, 6).join(' ')) + '</div><p class="small mute">Cargá cada cotización en Proveedores y como producto nuevo para compararlas. Buscá al menos 3.</p></div>'; $('#extra').scrollIntoView({ behavior: 'smooth' }); },
      calc: function () { simulador(id); }, comparar: function () { comparar(id); }, negociar: function () { negociar(id); auditar('negociación', id); },
      monitorear: function () { var i = S.L.monitoreo.indexOf(id); if (i >= 0) S.L.monitoreo.splice(i, 1); else S.L.monitoreo.push(id); guardarLocal(); auditar(i >= 0 ? 'deja de monitorear' : 'monitorear', id); abrirFicha(id); },
      editar: function () { formNuevo(S.byId[id]._o); },
      nuevo: function () { formNuevo(); },
      guardarNuevo: function () {
        var raw = {}; $$('#sheet [data-k]').forEach(function (i) { raw[i.dataset.k] = i.type === 'checkbox' ? i.checked : i.value; });
        raw.costo = raw.costoV; raw.precio = raw.precioV;
        var o = construirNuevo(raw, id); var ix = S.L.oportunidades.findIndex(function (z) { return z.id === id; });
        if (ix >= 0) S.L.oportunidades[ix] = o; else S.L.oportunidades.unshift(o);
        auditar('producto nuevo', o.nombre); guardarLocal(); recalcular(); if (o.nota) toast(o.nota); abrirFicha(o.id); if (S.tab === 'oportunidades') $('#main').innerHTML = VISTAS.oportunidades();
      },
      borrarNuevo: function () { S.L.oportunidades = S.L.oportunidades.filter(function (z) { return z.id !== id; }); guardarLocal(); recalcular(); $('#modal').hidden = true; ir('oportunidades'); },
      plantilla: function () { descargar('plantilla-productos.csv', '﻿producto;costo;moneda;iva;pack;moq;proveedor;precio_venta;ventas_mes;vendedores;importado;link\nOrganizador de ejemplo;2500;ARS;sin;1;50;Proveedor SA;15999;40;12;no;\n'); },
      regDec: function () { var e = S.byId[id]; S.L.decisiones.unshift({ t: new Date().toISOString(), id: id, sku: ($('#rdS').value || '').toUpperCase().replace(/\s+/g, '') || null, nombre: e.nombre, decision: $('#rdDec').value, cantidad: Number($('#rdQ').value) || null, costo: Number($('#rdC').value) || null, nota: $('#rdN').value, proyeccion: { uMes: e.uMes, margenNetoPct: e.unitario && e.unitario.margenNetoPct, gananciaMes: e.gananciaMes, score: e.score, decisionMotor: e.decision } }); auditar('decisión', e.nombre + ': ' + $('#rdDec').value); guardarLocal(); toast('Decisión registrada'); },
      cap: function () { S.L.config.capital = Object.assign({}, S.L.config.capital, { disponible: Number($('#capIn').value) || null }); guardarCfg('Capital disponible ' + $('#capIn').value); ir('compras'); },
      csvCartera: function () { var k = M.cartera(S.evals.concat(S.nuevos), S.cfg); descargar('orden-compra-sugerida.csv', '﻿sku;producto;cantidad;capital_con_iva;ganancia_esperada;roi_mensual\n' + k.items.map(function (x) { return [x.sku || '', '"' + (x.nombre || '').replace(/"/g, "'") + '"', x.cantidad, String(x.capital).replace('.', ','), String(x.gananciaEsperada).replace('.', ','), String(x.roiMensual).replace('.', ',')].join(';'); }).join('\n')); auditar('orden de compra', k.items.length + ' ítems'); },
      copiarInf: function () { copiar(S._informe); },
      invGuardarKey: function () { var k = $('#invKey').value.trim(), cl = iaActiva() === 'claude'; if (cl ? !/^sk-ant-/.test(k) : k.length < 20) { toast(cl ? 'La clave empieza con sk-ant-' : 'Esa clave parece incompleta'); return; } ls.set(cl ? KEY_API : KEY_GEM, k); auditar('config', 'Clave de ' + (cl ? 'Claude' : 'Gemini') + ' cargada en este dispositivo'); ir('oportunidades'); },
      manGuardar: function () { if (!S._man || !S._man.costo) { toast('Cargá precio de ML y FOB o costo'); return; } var o = construirNuevo(S._man); S.L.oportunidades.unshift(o); auditar('producto nuevo', o.nombre + ' (a mano)'); guardarLocal(); recalcular(); abrirFicha(o.id); },
      invBorrarKey: function () { var cl = iaActiva() === 'claude'; ls.set(cl ? KEY_API : KEY_GEM, null); auditar('config', 'Clave de ' + (cl ? 'Claude' : 'Gemini') + ' quitada'); ir('oportunidades'); },
      invIr: function () { correrInvestigacion(); },
      invGuardar: function () { var x = S.L.investigaciones[+t.closest('[data-act]').dataset.i]; var o = construirNuevo(x.num.raw); o.investigacion = { fecha: x.fecha, confianza: x.datos.confianza, resumen: x.datos.resumen }; S.L.oportunidades.unshift(o); auditar('producto nuevo', o.nombre + ' (investigado)'); guardarLocal(); recalcular(); abrirFicha(o.id); },
      cazGuardar: function () { var x = cazItem(S.P.cazador.ultima, +t.closest('[data-act]').dataset.i); var o = construirNuevo(x.num.raw); o.investigacion = { fecha: S.P.cazador.ultima.fecha, confianza: x.datos.confianza, resumen: x.datos.resumen, cazador: true }; S.L.oportunidades.unshift(o); auditar('producto nuevo', o.nombre + ' (Cazador)'); guardarLocal(); recalcular(); abrirFicha(o.id); },
      invBorrar: function () { S.L.investigaciones.splice(+t.closest('[data-act]').dataset.i, 1); guardarLocal(); ir('oportunidades'); }, csvPlan: function () { var pl = S._plan; descargar('plan-compras-burdah-' + new Date().toISOString().slice(0, 10) + '.csv', '\ufeffPedir;SKU;Producto;Cantidad;Pago c/IVA;Llega;Dias de venta;Ganancia lote\n' + pl.items.map(function (x) { return [fechaDia(x.dia), x.sku, '"' + String(x.nombre || '').replace(/"/g, "'") + '"', x.Q, String(x.inversion).replace('.', ','), fechaDia(x.llegaDia), x.diasVenta, String(x.gananciaLote).replace('.', ',')].join(';'); }).join('\n') + '\n'); }, plantillaCot: function () { descargar('cotizaciones-modelo.csv', CQ.plantillaCSV()); }, borrarCot: function () { S.L.cotizaciones = []; auditar('cotizaciones', 'Borradas todas'); guardarLocal(); ir('proveedores'); }, pegarCot: function () { agregarCot($('#pegCot').value, 'pegado'); }, rfqCopiar: function () { copiar($('#rfqTxt').value); auditar('rfq', 'Mensaje copiado'); }, rfqPlanilla: function () { var x = rfqSel(); descargar('pedido-cotizacion-burdah.csv', CQ.rfqCSV(x.items, x.o)); }, listaB2B: function () { descargar('lista-mayorista-burdah-' + new Date().toISOString().slice(0, 10) + '.csv', CN.listaMayoristaCSV(S._canales || [], S.cfg)); auditar('canales', 'Descarga lista mayorista'); }, resetCanales: function () { S.L.canales = {}; auditar('canales', 'Valores por defecto'); ir('canales'); }, copiarNeg: function () { copiar($('#negMsg').value); },
      reanudar: function () { S.L.config.autonomia = Object.assign({}, S.L.config.autonomia, { detenido: false }); guardarCfg('Agentes reanudados'); ir(S.tab); },
      impEvaluar: function () { formNuevo({ id: 'n:' + Date.now().toString(36), tipo: 'nuevo', nombre: '', logistica: 'colecta', importacion: true, proveedor: { moq: Number(act.dataset.u) }, _raw: { costo: act.dataset.c, moneda: 'ARS', iva: 'sin' } }); },
      conectarML: function () {
        var id = String(S.cfg.ml.appId || '').trim(); if (!/^[0-9]{6,}$/.test(id)) { toast('Primero pegá el App ID (sólo números)'); return; }
        var cb = location.origin + location.pathname.replace(/[^/]*$/, '') + 'ml-callback.html';
        auditar('conectar ML', 'App ' + id);
        location.href = 'https://auth.mercadolibre.com.ar/authorization?response_type=code&client_id=' + encodeURIComponent(id) + '&redirect_uri=' + encodeURIComponent(cb);
      },
      evaluarMV: function () { var x = (S.P.mercado.masVendidos || [])[+act.dataset.i]; formNuevo({ id: 'n:' + Date.now().toString(36), tipo: 'nuevo', nombre: x.nombre, precio: { v: x.precio }, link: x.link, logistica: 'colecta', proveedor: {}, _raw: { precio: x.precio } }); },
      exportar: function () { if (!S.clave) { toast('En la demo no hay respaldo'); return; } cifrar(S.L, S.clave).then(function (t) { descargar('respaldo-motor-burdah-' + new Date().toISOString().slice(0, 10) + '.json', t, 'application/json'); }); },
      resetCfg: function () { S.L.config = {}; guardarCfg('Configuración restaurada'); ir('config'); },
      addProv: function () { var p = { verif: {} }; $$('#fprov [data-k]').forEach(function (i) { p[i.dataset.k] = i.value.trim(); }); $$('[data-v]').forEach(function (i) { p.verif[i.dataset.v] = i.checked; }); if (!p.nombre) { toast('Falta el nombre'); return; } if (p.calif === 'A' && Object.keys(p.verif).filter(function (k) { return p.verif[k]; }).length < 2) { p.calif = 'B'; toast('Para calificar A hacen falta 2 verificaciones: quedó en B'); } S.L.proveedores.push(p); auditar('proveedor', p.nombre); guardarLocal(); ir('proveedores'); }
    };
    if (acciones[a]) acciones[a]();
  });
  document.addEventListener('change', function (ev) {
    var t = ev.target; if (!t.files || !t.files[0] || t.id === 'invFoto') return;
    if (t.id === 'impLista') importarLista(t.files[0]);
    if (t.id === 'impStock') importarStock(t.files[0]);
    if (t.id === 'impResp') t.files[0].text().then(function (txt) { return descifrar(JSON.parse(txt), S.clave); }).then(function (L) { S.L = Object.assign({}, LOCAL0, L); S.cfg = M.mergeConfig(M.configBase(), S.L.config); guardarLocal(); recalcular(); ir('inicio'); toast('Respaldo importado'); }).catch(function () { toast('No se pudo abrir el respaldo (¿otra clave?)'); });
    t.value = '';
  });
  function copiar(txt) { (navigator.clipboard ? navigator.clipboard.writeText(txt) : Promise.reject()).then(function () { toast('Copiado'); }, function () { toast('No se pudo copiar'); }); }

  $('#abrir').addEventListener('click', function () { var c = $('#clave').value.trim(); if (c) abrir(c); });
  $('#clave').addEventListener('keydown', function (e) { if (e.key === 'Enter') $('#abrir').click(); });
  $('#demoBtn').addEventListener('click', abrirDemo);
  $('#salirBtn').addEventListener('click', function () { ls.set(KEY_CLAVE, null); location.hash = ''; location.reload(); });
  $('#stopBtn').addEventListener('click', function () {
    S.L.config.autonomia = Object.assign({}, S.L.config.autonomia, { detenido: true });
    guardarCfg('BOTÓN DE EMERGENCIA: agentes detenidos'); ir(S.tab);
    toast('Agentes detenidos en este dispositivo. Para frenar las corridas programadas: GitHub → Actions → Disable workflow.');
  });
  var tema = ls.get(KEY_TEMA); if (tema) document.documentElement.dataset.theme = tema;
  $('#temaBtn').addEventListener('click', function () { var cur = document.documentElement.dataset.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'); var nx = cur === 'dark' ? 'light' : 'dark'; document.documentElement.dataset.theme = nx; ls.set(KEY_TEMA, nx); });
  window.addEventListener('hashchange', function () { if (S.P) ir(location.hash.replace('#', '')); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') $('#modal').hidden = true; });

  /* ---------------- Demo (ficticia) ---------------- */
  function demoPaquete() {
    var nombres = ['Organizador DEMO A', 'Lámpara DEMO B', 'Termo DEMO C', 'Set cocina DEMO D', 'Mochila DEMO E', 'Bandeja DEMO F', 'Reloj DEMO G', 'Maceta DEMO H'];
    var cat = nombres.map(function (n, i) { var u90 = [320, 45, 150, 12, 90, 260, 30, 5][i]; return { sku: 'DEMO' + (i + 1), titulo: n, familia: ['HOG', 'HOG', 'HOG', 'COC', 'ACC', 'HOG', 'REL', 'JAR'][i], publicacion: 'MLA-DEMO', costo: [2500, 9000, 6000, 15000, 7000, 1200, 8000, 3000][i], hoja: 'DEMO', precio: [14999, 12999, 24999, 29999, 26999, 7999, 18999, 9999][i], fechaPrecio: 'demo', u30: Math.round(u90 / 3 * [1.3, 0.8, 1, 1, 1.2, 1.1, 0.5, 0.2][i]), u90: u90, u90prev: [250, 60, 140, 10, 60, 200, 70, 30][i], u365: u90 * 4, meses: [5, 8, 6, 9, 12, 10, 8, 11, 13, 15, 14, 16].map(function (m) { return Math.round(m * u90 / 40); }), comisionPct: 14, envioAlto: null, cancelPct: 2, devPct: [1, 4, 1, 2, 1, 0.5, 6, 1][i], logistica: { Flex: 10 } }; });
    return { demo: true, generadoAR: 'demo', motor: M.VERSION, meta: { hasta: 'demo', desde: 'demo', meses: ['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 'm7', 'm8', 'm9', 'm10', 'm11', 'm12'] }, catalogo: cat, analisis: { alertas: [], hunter: [], cambios: [] }, agentes: [{ agente: 'Datos', estado: 'ok', resumen: 'DEMO: datos ficticios', ms: 0 }], historial: [] };
  }

  // Autoapertura con clave recordada
  var rec = ls.get(KEY_CLAVE); if (rec) { $('#clave').value = rec; $('#recordar').checked = true; abrir(rec); }
})();

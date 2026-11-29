/* BURDAH · Motor de Compras — comparador de cotizaciones de proveedores y pedido de cotización (RFQ). Funciones puras.
 * Navegador: window.MotorCotizaciones (requiere MotorCompras y MotorAnalisis). Node: require('./cotizaciones.js')(M, AN).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory;
  else root.MotorCotizaciones = factory(root.MotorCompras, root.MotorAnalisis);
})(typeof self !== 'undefined' ? self : this, function (M, AN) {
  'use strict';
  var r2 = M.r2;
  var has = function (x) { return typeof x === 'number' && isFinite(x); };

  /** Opciones por defecto. "supuesto" = no es dato tuyo. */
  function opciones() {
    return { tasaMensualPct: 3, maxDiasMOQ: 120,
      imp: { seguroPct: 1, derechoPct: null, tasaEstadisticaPct: 3, despachantePct: 1, ivaPct: 21, ivaAdicionalPct: 20, gananciasPct: 6, iibbPct: 2.5 },
      origen: { tasaMensualPct: 'supuesto: costo del dinero inmovilizado', imp: 'derecho de importación: lo da la NCM de tu despachante' } };
  }

  /* ---------------- Lectura de CSV ---------------- */
  var ALIAS = {
    sku: ['sku', 'codigo', 'código', 'cod'], producto: ['producto', 'descripcion', 'descripción', 'product', 'item'],
    proveedor: ['proveedor', 'supplier', 'vendor', 'fabrica', 'fábrica'], precio: ['precio', 'precio_unitario', 'price', 'unit_price', 'fob', 'costo'],
    moneda: ['moneda', 'currency'], moq: ['moq', 'minimo', 'mínimo', 'cantidad_minima'], entregaDias: ['entrega_dias', 'entrega', 'lead', 'lead_time', 'plazo_entrega'],
    anticipoPct: ['anticipo_pct', 'anticipo', 'deposit', 'deposito_pct'], pagoDias: ['plazo_pago_dias', 'plazo_pago', 'pago_dias', 'saldo_dias'],
    fleteUnidad: ['flete_unidad', 'flete', 'freight'], ivaIncluido: ['iva_incluido', 'con_iva'], origen: ['origen', 'tipo'],
    coeficiente: ['coeficiente', 'coef'], fleteUSD: ['flete_usd', 'flete_total_usd'], derechoPct: ['derecho_pct', 'derecho', 'arancel'],
    precioVenta: ['precio_venta', 'precio_ml'], uMes: ['u_mes', 'unidades_mes'], notas: ['notas', 'observaciones', 'notes']
  };
  function normHead(h) { return String(h || '').trim().toLowerCase().replace(/^﻿/, '').replace(/\s+/g, '_'); }
  function numAR(v) {
    if (v == null) return null; var s = String(v).trim().replace(/[$\s]|usd|ars/gi, ''); if (!s) return null;
    if (/,\d{1,2}$/.test(s)) s = s.replace(/\./g, '').replace(',', '.'); else s = s.replace(/,/g, '');
    var n = Number(s); return isFinite(n) ? n : null;
  }
  function splitLinea(l, sep) {
    var out = [], cur = '', q = false;
    for (var i = 0; i < l.length; i++) { var c = l[i]; if (c === '"') { if (q && l[i + 1] === '"') { cur += '"'; i++; } else q = !q; } else if (c === sep && !q) { out.push(cur); cur = ''; } else cur += c; }
    out.push(cur); return out.map(function (x) { return x.trim(); });
  }
  function leerCSV(txt) {
    var lineas = String(txt || '').replace(/\r/g, '').split('\n').filter(function (l) { return l.trim(); });
    if (lineas.length < 2) return { filas: [], errores: ['El archivo no tiene filas de datos'] };
    var sep = [';', '\t', ','].sort(function (a, b) { return lineas[0].split(b).length - lineas[0].split(a).length; })[0];
    var heads = splitLinea(lineas[0], sep).map(normHead), idx = {};
    Object.keys(ALIAS).forEach(function (k) { var i = heads.findIndex(function (h) { return ALIAS[k].indexOf(h) >= 0; }); if (i >= 0) idx[k] = i; });
    var errores = []; if (idx.precio == null) errores.push('Falta la columna "precio"'); if (idx.proveedor == null) errores.push('Falta la columna "proveedor"');
    if (idx.sku == null && idx.producto == null) errores.push('Falta "sku" o "producto"');
    if (errores.length) return { filas: [], errores: errores };
    var filas = lineas.slice(1).map(function (l, n) {
      var c = splitLinea(l, sep), g = function (k) { return idx[k] == null ? '' : c[idx[k]] || ''; };
      var mon = g('moneda').toUpperCase().indexOf('USD') >= 0 || g('moneda').toUpperCase() === 'U$S' ? 'USD' : 'ARS';
      var ori = /imp|china|fob|exterior/i.test(g('origen')) ? 'importacion' : (mon === 'USD' && !g('origen') ? 'importacion' : 'local');
      return { fila: n + 2, sku: g('sku').toUpperCase(), producto: g('producto'), proveedor: g('proveedor'), precio: numAR(g('precio')), moneda: mon, origen: ori,
        moq: numAR(g('moq')), entregaDias: numAR(g('entregaDias')), anticipoPct: numAR(g('anticipoPct')), pagoDias: numAR(g('pagoDias')),
        fleteUnidad: numAR(g('fleteUnidad')), ivaIncluido: /^(s|si|sí|y|yes|true|1)$/i.test(g('ivaIncluido')), coeficiente: numAR(g('coeficiente')),
        fleteUSD: numAR(g('fleteUSD')), derechoPct: numAR(g('derechoPct')), precioVenta: numAR(g('precioVenta')), uMes: numAR(g('uMes')), notas: g('notas') };
    }).filter(function (f) { if (!has(f.precio) || f.precio <= 0) { errores.push('Fila ' + f.fila + ': sin precio'); return false; } return true; });
    return { filas: filas, errores: errores };
  }
  function plantillaCSV() {
    return '﻿sku;producto;proveedor;precio;moneda;moq;entrega_dias;anticipo_pct;plazo_pago_dias;flete_unidad;iva_incluido;origen;coeficiente;derecho_pct;notas\n' +
      'HOG0000826;Carrito organizador metálico;Proveedor local SA;15900;ARS;24;7;0;30;0;no;local;;;precio neto + IVA\n' +
      'HOG0000826;Carrito organizador metálico;Fábrica Ningbo;4,20;USD;300;60;30;0;;;importacion;3868,24;;FOB, coeficiente de tu última importación\n';
  }

  /* ---------------- Costo puesto en depósito (neto, sin IVA) ---------------- */
  function costoPuesto(q, cfg, op) {
    var iva = cfg.fiscal.ivaPct / 100, faltan = [], base;
    var flete = has(q.fleteUnidad) ? q.fleteUnidad : 0;
    if (q.origen === 'importacion') {
      if (has(q.coeficiente) && q.coeficiente > 0) return { costo: r2(q.precio * q.coeficiente + flete), base: 'FOB USD ' + q.precio + ' × coeficiente ' + q.coeficiente, calidad: 'ESTIMADO', faltan: [] };
      var tc = cfg.compras.tc, der = has(q.derechoPct) ? q.derechoPct : op.imp.derechoPct;
      if (!has(tc)) faltan.push('tipo de cambio (Configuración)'); if (!has(der)) faltan.push('derecho de importación (NCM) o tu coeficiente');
      if (faltan.length) return { costo: null, base: 'Importación incompleta', calidad: 'DESCONOCIDO', faltan: faltan };
      var u = Math.max(1, q.moq || 1);
      var r = AN.importacion(Object.assign({}, op.imp, { fobUSD: q.precio, unidades: u, fleteUSD: q.fleteUSD || 0, derechoPct: der, tc: tc }));
      return { costo: r2(r.costoUnitarioARS + flete), base: 'Importación calculada: FOB + flete + seguro + derecho ' + der + '% + tasa + despachante, TC ' + tc, calidad: 'ESTIMADO', faltan: has(q.fleteUSD) ? [] : ['flete internacional (calculado en 0)'] };
    }
    var p = q.moneda === 'USD' ? (has(cfg.compras.tc) ? q.precio * cfg.compras.tc : null) : q.precio;
    if (p == null) return { costo: null, base: 'Falta tipo de cambio', calidad: 'DESCONOCIDO', faltan: ['tipo de cambio (Configuración)'] };
    base = q.ivaIncluido ? 'Precio con IVA ÷ ' + (1 + iva) : 'Precio neto (sin IVA)';
    return { costo: r2((q.ivaIncluido ? p / (1 + iva) : p) + flete), base: base + (flete ? ' + flete ' + flete : ''), calidad: 'VERIFICADO', faltan: [] };
  }

  /* ---------------- Evaluación de una cotización ---------------- */
  function califDe(nombre, proveedores) {
    var n = String(nombre || '').trim().toLowerCase();
    var p = (proveedores || []).find(function (x) { return String(x.nombre || '').trim().toLowerCase() === n; });
    if (!p) return { calif: null, registrado: false, verificado: 0 };
    return { calif: p.calif || 'C', registrado: true, verificado: Object.keys(p.verif || {}).filter(function (k) { return p.verif[k]; }).length, moq: p.moq, leadDias: p.leadDias };
  }

  function evaluar(q, s, e, cfg, op, proveedores) {
    var cp = costoPuesto(q, cfg, op), pv = califDe(q.proveedor, proveedores), riesgos = [];
    var P = s ? s.precio : q.precioVenta, uMes = e && e.uMes != null ? e.uMes : q.uMes;
    var r = { q: q, costo: cp.costo, base: cp.base, calidad: cp.calidad, faltan: cp.faltan.slice(), proveedor: pv };
    if (!P) r.faltan.push('precio de venta (no está en tu catálogo: agregá la columna precio_venta)');
    if (!has(uMes)) r.faltan.push('demanda (u/mes)');
    if (!pv.registrado) riesgos.push('Proveedor no registrado: cargalo y calificalo en Proveedores');
    else if (!pv.verificado) riesgos.push('Proveedor sin nada verificado');
    if (pv.calif === 'D' || pv.calif === 'E') riesgos.push('Proveedor calificado ' + pv.calif);
    if (q.origen === 'importacion') riesgos.push('Importación: revisar NCM, licencias y certificaciones antes de comprar');
    if (r.costo == null || !P) { r.riesgos = riesgos; r.estado = 'incompleta'; return r; }
    var opV = { costo: r.costo, q: 1, logistica: 'colecta', comisionPct: s && s.comisionPct, envioAlto: s && s.envioAlto };
    var u = M.venta(P, opV, cfg);
    r.P = P; r.bolsillo = u.bolsillo; r.margenPct = r2(u.margenNetoPct); r.sobreCostoPct = r.costo ? r2(u.bolsillo / r.costo * 100) : null;
    r.multiplo = r.costo ? r2(P / r.costo) : null;
    if (cfg.objetivos.multiploCosto && r.multiplo < cfg.objetivos.multiploCosto) riesgos.push('Precio de venta ' + String(r.multiplo).replace('.', ',') + '× el costo (tu regla pide ' + cfg.objetivos.multiploCosto + '×)');
    if (r.margenPct < cfg.objetivos.margenMinimoPct) riesgos.push('Margen ' + String(r.margenPct).replace('.', ',') + '% bajo tu mínimo');
    var uDia = has(uMes) ? uMes / 30 : 0, lead = has(q.entregaDias) ? q.entregaDias : cfg.compras.leadDias;
    var cant = M.cantidades({ uMes: uMes || 0, moq: q.moq || 1, leadDias: lead }, cfg);
    var Q = Math.max(q.moq || 1, cant.ideal || 0, 1);
    r.Q = Q; r.diasMOQ = uDia && q.moq ? r2(q.moq / uDia) : null;
    if (r.diasMOQ != null && r.diasMOQ > op.maxDiasMOQ) riesgos.push('El mínimo (' + q.moq + ' u) son ' + Math.round(r.diasMOQ) + ' días de venta');
    var ivaF = 1 + cfg.fiscal.ivaPct / 100;
    r.capital = r2(Q * r.costo * ivaF);
    // dinero inmovilizado: anticipo desde el pedido, saldo desde el plazo de pago, hasta la venta promedio + liberación de ML
    var venta = lead + (uDia ? Q / uDia / 2 : 60) + cfg.ml.diasLiberacion;
    var ant = has(q.anticipoPct) ? q.anticipoPct / 100 : (q.origen === 'importacion' ? 0.3 : 0), pagoDias = has(q.pagoDias) ? q.pagoDias : 0;
    var diasPond = ant * Math.max(0, venta) + (1 - ant) * Math.max(0, venta - pagoDias);
    r.diasFinanciados = Math.round(diasPond);
    r.financiero = r2(r.capital * op.tasaMensualPct / 100 * diasPond / 30);
    r.financieroUnidad = r2(r.financiero / Q);
    r.bolsilloAjustado = r2(r.bolsillo - r.financieroUnidad);
    r.gananciaMes = has(uMes) ? r2(r.bolsilloAjustado * uMes) : null;
    r.gananciaLote = r2(r.bolsilloAjustado * Q);
    r.riesgos = riesgos;
    r.bloqueada = pv.calif === 'D' || pv.calif === 'E';
    r.estado = r.bloqueada ? 'descartada' : 'ok';
    return r;
  }

  /** Compara todas las cotizaciones por producto contra lo que pagás hoy. */
  function comparar(cotizaciones, catalogo, porSku, cfg, op, proveedores) {
    var cat = {}; (catalogo || []).forEach(function (s) { cat[s.sku] = s; });
    var grupos = {};
    cotizaciones.forEach(function (q) { var k = q.sku || ('NUEVO:' + q.producto.toLowerCase()); (grupos[k] = grupos[k] || []).push(q); });
    return Object.keys(grupos).map(function (k) {
      var s = cat[k] || null, e = s ? porSku[k] : null, qs = grupos[k];
      var ev = qs.map(function (q) { return evaluar(q, s, e, cfg, op, proveedores); });
      var ok = ev.filter(function (x) { return x.estado === 'ok'; }).sort(function (a, b) { return (b.gananciaMes != null ? b.gananciaMes : b.bolsilloAjustado) - (a.gananciaMes != null ? a.gananciaMes : a.bolsilloAjustado); });
      var resto = ev.filter(function (x) { return x.estado !== 'ok'; });
      var actual = null;
      if (s && s.costo && s.precio) {
        var ua = M.venta(s.precio, { costo: s.costo, q: 1, logistica: 'colecta', comisionPct: s.comisionPct, envioAlto: s.envioAlto }, cfg);
        actual = { costo: s.costo, hoja: s.hoja, bolsillo: ua.bolsillo, margenPct: r2(ua.margenNetoPct), gananciaMes: e && e.uMes != null ? r2(ua.bolsillo * e.uMes) : null };
      }
      var mejor = ok[0] || null, rec;
      if (!mejor) rec = resto.length && resto.every(function (x) { return x.estado === 'descartada'; }) ? 'Ninguna cotización de un proveedor confiable.' : 'Faltan datos: ' + Array.from(new Set([].concat.apply([], resto.map(function (x) { return x.faltan; })))).join(', ') + '.';
      else {
        var ahorroU = actual ? r2(actual.costo - mejor.costo) : null;
        mejor.ahorroUnidad = ahorroU; mejor.ahorroMes = actual && e && e.uMes != null ? r2((mejor.bolsillo - actual.bolsillo) * e.uMes) : null;
        if (actual && ahorroU <= 0) rec = 'Ninguna mejora tu costo actual (' + M.fmtM(actual.costo) + '). Negociá con ' + mejor.q.proveedor + ' a ' + M.fmtM(actual.costo) + ' o menos.';
        else rec = 'Comprar a ' + mejor.q.proveedor + ': costo ' + M.fmtM(mejor.costo) + (ahorroU != null ? ' (' + M.fmtM(ahorroU) + ' menos por unidad, ' + M.fmtM(mejor.ahorroMes) + '/mes más de bolsillo)' : '') + ', lote ' + mejor.Q + ' u, capital ' + M.fmtM(mejor.capital) + '.';
        if (mejor.riesgos.length) rec += ' Antes: ' + mejor.riesgos.join('; ') + '.';
      }
      return { clave: k, sku: s ? s.sku : (qs[0].sku || null), nombre: s ? s.titulo : qs[0].producto, uMes: e ? e.uMes : qs[0].uMes, actual: actual, cotizaciones: ok.concat(resto), mejor: mejor, recomendacion: rec };
    }).sort(function (a, b) { return ((b.mejor && b.mejor.ahorroMes) || 0) - ((a.mejor && a.mejor.ahorroMes) || 0); });
  }

  /* ---------------- Pedido de cotización (RFQ) ---------------- */
  /** Candidatos: productos que más venden donde el costo pesa (margen bajo o reposición). */
  function candidatosRFQ(catalogo, porSku, cfg, n) {
    return catalogo.map(function (s) { var e = porSku[s.sku]; return { s: s, e: e }; })
      .filter(function (x) { return x.e && x.e.unitario && x.s.costo && x.e.uMes >= 5; })
      .map(function (x) {
        var cm = x.e.costoMaximo, obj = cm && cm.porMargen > 0 ? Math.min(x.s.costo, cm.porMargen) : x.s.costo;
        var cant = M.cantidades({ uMes: x.e.uMes }, cfg);
        return { sku: x.s.sku, nombre: x.s.titulo, uMes: x.e.uMes, costoActual: x.s.costo, hoja: x.s.hoja, objetivo: r2(obj), cantidad: Math.max(1, Math.ceil(x.e.uMes * 3)), cantidadMin: Math.max(1, cant.ideal || Math.ceil(x.e.uMes)), margenPct: r2(x.e.unitario.margenNetoPct),
          prioridad: r2(x.e.uMes * x.s.costo * (x.e.unitario.margenNetoPct < cfg.objetivos.margenMinimoPct ? 2 : 1)) };
      }).sort(function (a, b) { return b.prioridad - a.prioridad; }).slice(0, n || 30);
  }
  function fmtUSD(x) { return 'USD ' + r2(x).toFixed(2); }
  /** Texto del pedido. items: [{sku,nombre,cantidad,objetivo}], o: {idioma:'es'|'en', origen:'local'|'importacion', coeficiente, conObjetivo, empresa} */
  function rfqTexto(items, o) {
    o = o || {}; var en = o.idioma === 'en', imp = o.origen === 'importacion';
    var obj = function (it) {
      if (!o.conObjetivo || !it.objetivo) return '';
      if (imp) return o.coeficiente ? (en ? ' — target ' : ' — precio objetivo ') + fmtUSD(it.objetivo / o.coeficiente) + ' FOB' : '';
      return ' — precio objetivo ' + M.fmtM(it.objetivo) + ' + IVA';
    };
    var lista = items.map(function (it, i) { return (i + 1) + '. ' + (it.nombre || it.sku) + ' (ref. ' + it.sku + ') — ' + (en ? 'qty ' : 'cantidad ') + it.cantidad + (en ? ' pcs' : ' u') + obj(it); }).join('\n');
    if (en) return 'Hello,\n\nWe are ' + (o.empresa || 'BURDAH') + ', an e-commerce company in Argentina. We would like a quotation for:\n\n' + lista +
      '\n\nPlease include for each item:\n- Unit price FOB (port) and EXW\n- MOQ and price breaks by quantity\n- Production and shipping lead time\n- Payment terms (deposit / balance)\n- Packaging: units per carton, carton size and gross weight\n- Certifications available and sample cost\n\nPhotos or specs of each item are attached. Thank you.';
    return 'Hola, ¿cómo están?\n\nSomos ' + (o.empresa || 'BURDAH') + ', vendemos online en Argentina. Queremos cotizar:\n\n' + lista +
      '\n\nPor favor indiquen para cada producto:\n- Precio unitario neto (sin IVA) y si emiten factura A\n- Cantidad mínima y precio por volumen\n- Plazo de entrega\n- Condiciones de pago (anticipo, plazo)\n- Si el flete a CABA está incluido\n- Stock disponible hoy\n\nGracias.';
  }
  /** Planilla para que el proveedor complete y se importe tal cual. */
  function rfqCSV(items, o) {
    var imp = o && o.origen === 'importacion';
    return '﻿sku;producto;proveedor;precio;moneda;moq;entrega_dias;anticipo_pct;plazo_pago_dias;flete_unidad;iva_incluido;origen;coeficiente;derecho_pct;notas\n' +
      items.map(function (it) { return [it.sku, '"' + String(it.nombre || '').replace(/"/g, "'") + '"', '', '', imp ? 'USD' : 'ARS', '', '', '', '', '', imp ? '' : 'no', imp ? 'importacion' : 'local', imp && o.coeficiente ? String(o.coeficiente).replace('.', ',') : '', '', ''].join(';'); }).join('\n') + '\n';
  }

  return { opciones: opciones, leerCSV: leerCSV, plantillaCSV: plantillaCSV, costoPuesto: costoPuesto, evaluar: evaluar, comparar: comparar, candidatosRFQ: candidatosRFQ, rfqTexto: rfqTexto, rfqCSV: rfqCSV };
});

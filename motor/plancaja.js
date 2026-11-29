/* BURDAH · Motor de Compras — plan de compras con fechas y caja consolidada (funciones puras).
 * Navegador: window.MotorPlanCaja (requiere MotorCompras). Node: require('./plancaja.js')(M).
 * Misma lógica de caja que flujoLote: pago al proveedor (mercadería + IVA) en el plazo de pago; cada venta
 * cobra el depósito de ML a los días de liberación; IVA neto e IIBB salen al mes siguiente; cadete, embalaje y Full
 * el día de la venta. La estructura (13,96%) y los gastos fijos NO están: son reparto contable, no salen por compra.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory;
  else root.MotorPlanCaja = factory(root.MotorCompras);
})(typeof self !== 'undefined' ? self : this, function (M) {
  'use strict';
  var r2 = M.r2;
  var has = function (x) { return typeof x === 'number' && isFinite(x); };

  /** Movimientos de caja de un lote por día (relativos al pedido), separados por rubro. */
  function movimientos(l, cfg, H) {
    var iva = cfg.fiscal.ivaPct / 100, recup = cfg.fiscal.ivaCompraRecuperable;
    var lead = has(l.leadDias) ? l.leadDias : cfg.compras.leadDias, pago = l.pagoDias || 0, uDia = l.uMes / 30;
    var u = M.venta(l.P, { costo: l.costo, q: 1, logistica: l.logistica || 'colecta', comisionPct: l.comisionPct, envioAlto: l.envioAlto }, cfg);
    var mv = [], add = function (d, rubro, v) { if (d <= H && v) mv.push([d, rubro, v]); };
    var merc = r2(l.Q * l.costo), ivaC = r2(merc * iva);
    add(pago, 'proveedor', -(merc + ivaC));
    if (recup) add(pago + 30 * Math.max(1, cfg.fiscal.mesesRecuperoIva || 1), 'ivaRecupero', ivaC);
    var vend = 0, acum = 0, ultimo = null;
    for (var d = lead; vend < l.Q && uDia > 0 && d <= H; d++) {
      acum += uDia; var hoy = Math.min(l.Q - vend, Math.floor(acum) - vend); if (hoy <= 0) continue; vend += hoy; ultimo = d;
      add(d, 'gastosVenta', -(u.cadete + u.embalaje + u.full) * hoy);
      add(d + cfg.ml.diasLiberacion, 'cobrosML', u.deposito * hoy);
      add(d + 30, 'impuestos', -(u.ivaNeto + u.iibb) * hoy);
    }
    return { mv: mv, unitario: u, vendidasEnHorizonte: vend, diaUltimaVenta: ultimo, inversion: r2(merc + ivaC) };
  }

  function curva(lotes, cfg, H, capital) {
    var dias = new Array(H + 1).fill(0);
    lotes.forEach(function (x) { x.m.mv.forEach(function (m) { var d = m[0] + x.dia; if (d <= H) dias[d] += m[2]; }); });
    var c = has(capital) ? capital : 0, out = [];
    for (var i = 0; i <= H; i++) { c += dias[i]; out.push(c); }
    return out;
  }

  /**
   * Plan de compras: candidatos en orden de prioridad; cada uno se pide el primer día (de a 7) en que la caja
   * proyectada no baja de la reserva en todo el horizonte. Sin capital cargado: todo se pide hoy y se informa cuánta plata hace falta.
   * cands: [{id, sku, nombre, Q, costo, P, uMes, comisionPct, envioAlto, leadDias, pagoDias, prioridad}]
   */
  function planificar(cands, cfg, o) {
    o = o || {}; var H = o.horizonte || 120, paso = o.paso || 7;
    var conCap = has(o.capital) && o.capital > 0, reserva = conCap ? o.capital * (o.reservaPct || 0) / 100 : 0;
    var orden = cands.slice().sort(function (a, b) { return b.prioridad - a.prioridad; });
    var plan = [], sinLugar = [];
    orden.forEach(function (c) {
      var m = movimientos(c, cfg, H + 400);
      if (!conCap) { plan.push({ c: c, m: m, dia: 0 }); return; }
      for (var d = 0; d <= H; d += paso) {
        var prueba = plan.concat([{ c: c, m: m, dia: d }]);
        var cv = curva(prueba, cfg, H + 120, o.capital);
        if (Math.min.apply(null, cv) >= reserva) { plan.push({ c: c, m: m, dia: d }); return; }
      }
      sinLugar.push({ sku: c.sku, nombre: c.nombre, inversion: m.inversion, motivo: 'No entra en ' + H + ' días con este capital' });
    });
    var HH = H + 120, dias = new Array(HH + 1).fill(0), rub = {};
    ['proveedor', 'cobrosML', 'gastosVenta', 'impuestos', 'ivaRecupero'].forEach(function (k) { rub[k] = new Array(HH + 1).fill(0); });
    plan.forEach(function (x) { x.m.mv.forEach(function (m) { var d = m[0] + x.dia; if (d <= HH) { dias[d] += m[2]; rub[m[1]][d] += m[2]; } }); });
    var c0 = conCap ? o.capital : 0, c = c0, minC = c0, diaMin = 0, semanas = [];
    for (var i = 0; i <= HH; i++) {
      c += dias[i]; if (c < minC) { minC = c; diaMin = i; }
      if (i % 7 === 6 || i === HH) {
        var s = Math.floor(i / 7) * 7, w = { desde: s, hasta: i, caja: r2(c) };
        Object.keys(rub).forEach(function (k) { var t = 0; for (var j = s; j <= i; j++) t += rub[k][j]; w[k] = r2(t); });
        semanas.push(w);
      }
    }
    var items = plan.map(function (x) {
      var c = x.c, u = x.m.unitario;
      return { id: c.id, sku: c.sku, nombre: c.nombre, dia: x.dia, Q: c.Q, inversion: x.m.inversion, pagoDia: x.dia + (c.pagoDias || 0),
        llegaDia: x.dia + (has(c.leadDias) ? c.leadDias : cfg.compras.leadDias), gananciaLote: r2(u.bolsillo * c.Q), diasVenta: c.uMes ? Math.round(c.Q / (c.uMes / 30)) : null };
    }).sort(function (a, b) { return a.dia - b.dia || b.gananciaLote - a.gananciaLote; });
    return {
      conCapital: conCap, capital: conCap ? o.capital : null, reserva: r2(reserva), horizonte: H,
      items: items, sinLugar: sinLugar, semanas: semanas,
      inversionTotal: r2(items.reduce(function (a, x) { return a + x.inversion; }, 0)),
      gananciaTotal: r2(items.reduce(function (a, x) { return a + x.gananciaLote; }, 0)),
      necesidadMaxima: r2(c0 - minC), diaNecesidadMaxima: diaMin, cajaMinima: r2(minC), cajaFinal: r2(c)
    };
  }

  /** Candidatos desde las evaluaciones del catálogo (y productos nuevos), como la cartera. */
  function candidatos(evals, catalogo, cfg) {
    var cat = {}; (catalogo || []).forEach(function (s) { cat[s.sku] = s; });
    return evals.filter(function (e) { return (e.decision === 'COMPRAR' || e.decision === 'COMPRAR PARA TESTEAR') && e.unitario && e.uMes > 0 && e.loteBase > 0; }).map(function (e) {
      var s = cat[e.sku] || {}, u = e.unitario;
      var Q = e.decision === 'COMPRAR PARA TESTEAR' ? e.cantidades.inicial : e.loteBase;
      return { id: e.id, sku: e.sku, nombre: e.nombre, Q: Q, costo: u.mercaderia / u.q, P: u.P, uMes: e.uMes, comisionPct: s.comisionPct, envioAlto: s.envioAlto,
        prioridad: num(e.roiMensual) * (1 - e.riesgo / 100 * 0.6) * (0.5 + e.confianza / 200) };
    });
  }
  function num(x) { return has(x) ? x : 0; }

  return { movimientos: movimientos, planificar: planificar, candidatos: candidatos };
});

/* BURDAH · Motor de Compras — análisis adicionales (funciones puras).
 * Estacionalidad + calendario comercial, proyección vs realidad, importación, rentabilidad por grupo y auditor de datos.
 * Navegador: window.MotorAnalisis (requiere window.MotorCompras). Node: require('./analisis.js')(require('./engine.js')).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory;
  else root.MotorAnalisis = factory(root.MotorCompras);
})(typeof self !== 'undefined' ? self : this, function (M) {
  'use strict';
  var r2 = M.r2, fm = M.fmtM, fp = M.fmtPct, fn = M.fmtN;
  var num = function (x) { return typeof x === 'number' && isFinite(x) ? x : 0; };
  var MES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

  /* ---------------- Calendario comercial argentino ---------------- */
  function tercerDomingo(anio, mes0) { var d = new Date(Date.UTC(anio, mes0, 1)); var off = (7 - d.getUTCDay()) % 7; return new Date(Date.UTC(anio, mes0, 1 + off + 14)); }
  function eventos(desde, dias) {
    var out = [], y0 = desde.getUTCFullYear();
    for (var y = y0; y <= y0 + 1; y++) {
      [['Navidad', new Date(Date.UTC(y, 11, 25)), false, 'Regalos, decoración, hogar'],
        ['Reyes', new Date(Date.UTC(y, 0, 6)), false, 'Juguetes y regalos chicos'],
        ['San Valentín', new Date(Date.UTC(y, 1, 14)), false, 'Regalos de pareja, bijouterie, relojes'],
        ['Vuelta al colegio', new Date(Date.UTC(y, 1, 25)), true, 'Útiles, mochilas, loncheras, termos'],
        ['Hot Sale', new Date(Date.UTC(y, 4, 11)), true, 'Evento de descuentos (fecha oficial a confirmar por la CACE)'],
        ['Día del Padre', tercerDomingo(y, 5), false, 'Herramientas, relojes, accesorios de auto, mate'],
        ['Vacaciones de invierno', new Date(Date.UTC(y, 6, 14)), true, 'Juegos, invierno, hogar'],
        ['Día del Niño', tercerDomingo(y, 7), false, 'Juguetes'],
        ['Día de la Madre', tercerDomingo(y, 9), false, 'Bijouterie, cocina, hogar, deco'],
        ['CyberMonday', new Date(Date.UTC(y, 10, 2)), true, 'Evento de descuentos (fecha oficial a confirmar por la CACE)'],
        ['Black Friday', (function () { var d = new Date(Date.UTC(y, 10, 30)); while (d.getUTCDay() !== 5) d = new Date(d.getTime() - 864e5); return d; })(), false, 'Descuentos'],
        ['Verano', new Date(Date.UTC(y, 11, 21)), false, 'Pileta, playa, ventiladores, organización de vacaciones']
      ].forEach(function (e) {
        var falta = Math.round((e[1] - desde) / 864e5);
        if (falta >= -3 && falta <= dias) out.push({ nombre: e[0], fecha: e[1].toISOString().slice(0, 10), estimada: e[2], rubros: e[3], faltan: falta, mes: e[1].getUTCMonth() });
      });
    }
    return out.sort(function (a, b) { return a.faltan - b.faltan; });
  }

  /* ---------------- Estacionalidad (sobre tus ventas reales) ---------------- */
  /** Índice estacional por SKU y por familia para un mes calendario (0-11).
   * meses: etiquetas 'AAAA-MM' de la serie de 12 meses del catálogo. Índice = ventas de ese mes / promedio de los meses con ventas. */
  function estacionalidad(catalogo, meses, mesObjetivo, cfg, evalsPorSku) {
    var idx = meses.findIndex(function (m) { return +m.slice(5, 7) - 1 === mesObjetivo; });
    if (idx < 0) return { mes: MES[mesObjetivo], items: [], familias: [] };
    var fam = {}, items = [];
    catalogo.forEach(function (s) {
      var v = s.meses || []; if (v.length !== 12) return;
      var activos = v.filter(function (x) { return x > 0; }).length;
      var f = fam[s.familia] = fam[s.familia] || { familia: s.familia, mes: 0, total: 0 };
      f.mes += v[idx]; f.total += v.reduce(function (a, b) { return a + b; }, 0);
      if (activos < 6 || v[idx] < 10) return;
      var prom = v.reduce(function (a, b) { return a + b; }, 0) / activos;
      var ind = prom ? v[idx] / prom : 0;
      if (ind < 1.4) return;
      var e = evalsPorSku && evalsPorSku[s.sku];
      var u = e && e.unitario;
      if (!u || u.bolsillo <= 0) return;
      var uObj = Math.round(Math.max(num(e.uMes), prom) * ind);
      items.push({ sku: s.sku, nombre: s.titulo, indice: r2(ind), ventasMesAnterior: v[idx], promedio: r2(prom), uMesActual: e.uMes, uMesObjetivo: uObj,
        gananciaTemporada: r2(u.bolsillo * uObj), capital: r2(uObj * u.mercaderia / u.q * (1 + cfg.fiscal.ivaPct / 100)) });
    });
    var familias = Object.keys(fam).map(function (k) { var f = fam[k]; var prom = f.total / 12; return { familia: k, indice: prom ? r2(f.mes / prom) : 0, unidades: f.mes }; })
      .filter(function (f) { return f.unidades >= 30; }).sort(function (a, b) { return b.indice - a.indice; });
    items.sort(function (a, b) { return b.gananciaTemporada - a.gananciaTemporada; });
    return { mes: MES[mesObjetivo], etiqueta: meses[idx], items: items, familias: familias };
  }

  /* ---------------- Proyección vs realidad ---------------- */
  /** decisiones: [{t, id, sku?, cantidad, costo, proyeccion:{uMes, margenNetoPct, gananciaMes}}]; diario: sku → día → u */
  function proyeccionVsReal(decisiones, diario, hoy, evalsPorId) {
    hoy = hoy || new Date();
    var filas = decisiones.filter(function (d) { return /Compr/.test(d.decision) && d.proyeccion; }).map(function (d) {
      var sku = d.sku || (String(d.id).indexOf('sku:') === 0 ? d.id.slice(4) : null);
      var desde = String(d.t).slice(0, 10), dias = Math.max(1, Math.round((hoy - new Date(d.t)) / 864e5));
      var real = null;
      if (sku && diario && diario[sku]) { real = 0; Object.keys(diario[sku]).forEach(function (k) { if (k >= desde) real += diario[sku][k]; }); }
      var realMes = real != null ? r2(real / dias * 30) : null;
      var proy = d.proyeccion.uMes;
      var e = evalsPorId && (evalsPorId['sku:' + sku] || evalsPorId[d.id]);
      return { fecha: desde, nombre: d.nombre, sku: sku, dias: dias, cantidad: d.cantidad, uMesProyectado: proy, uMesReal: realMes,
        errorPct: realMes != null && proy ? r2((realMes / proy - 1) * 100) : null, margenProyectado: d.proyeccion.margenNetoPct,
        margenActual: e && e.unitario ? r2(e.unitario.margenNetoPct) : null, vendidas: real, avance: real != null && d.cantidad ? r2(real / d.cantidad * 100) : null,
        estado: real == null ? (sku ? 'sin ventas registradas' : 'falta el SKU con que lo publicaste') : dias < 14 ? 'muy pronto para medir' : Math.abs(realMes / (proy || realMes || 1) - 1) <= 0.25 ? 'en línea' : realMes > proy ? 'vende más de lo previsto' : 'vende menos de lo previsto' };
    });
    var med = filas.filter(function (f) { return f.errorPct != null && f.dias >= 14; });
    var sesgo = med.length ? r2(med.reduce(function (s, f) { return s + f.errorPct; }, 0) / med.length) : null;
    return { filas: filas, medidas: med.length, sesgoPct: sesgo,
      aprendizaje: sesgo == null ? 'Todavía no hay compras con 14 días o más para medir.' : Math.abs(sesgo) <= 10 ? 'Las proyecciones vienen acertando (error promedio ' + fp(sesgo) + ').' : 'Las proyecciones vienen ' + (sesgo > 0 ? 'por debajo' : 'por encima') + ' de la realidad en ' + fp(Math.abs(sesgo)) + ': conviene ' + (sesgo > 0 ? 'comprar algo más' : 'comprar lotes más chicos') + ' hasta que se corrija.' };
  }

  /* ---------------- Importación: costo puesto en depósito ---------------- */
  /** p: {fobUSD, unidades, fleteUSD, seguroPct, derechoPct, tasaEstadisticaPct, ivaPct, ivaAdicionalPct, gananciasPct, iibbPct, despachantePct, gastosLocalesARS, tc, coeficiente}
   * Separa COSTO (lo que no se recupera) de CRÉDITO FISCAL / PAGOS A CUENTA (IVA, IVA adicional, percepciones). */
  function importacion(p) {
    var u = Math.max(1, num(p.unidades)), tc = num(p.tc);
    var fob = num(p.fobUSD) * u, flete = num(p.fleteUSD), seguro = (fob + flete) * num(p.seguroPct) / 100;
    var cif = fob + flete + seguro;
    var der = cif * num(p.derechoPct) / 100, te = cif * num(p.tasaEstadisticaPct) / 100;
    var baseIva = cif + der + te;
    var iva = baseIva * num(p.ivaPct) / 100, ivaAd = baseIva * num(p.ivaAdicionalPct) / 100, gan = baseIva * num(p.gananciasPct) / 100, iibb = baseIva * num(p.iibbPct) / 100;
    var desp = cif * num(p.despachantePct) / 100;
    var costoUSD = cif + der + te + desp;
    var costoARS = costoUSD * tc + num(p.gastosLocalesARS);
    var det = { iva: r2(iva * tc), ivaAdicional: r2(ivaAd * tc), ganancias: r2(gan * tc), iibb: r2(iibb * tc) };
    var recup = r2(det.iva + det.ivaAdicional + det.ganancias + det.iibb);
    costoARS = r2(costoARS);
    var r = {
      cifUSD: r2(cif), derechosUSD: r2(der), tasaUSD: r2(te), despachanteUSD: r2(desp),
      costoTotalARS: r2(costoARS), costoUnitarioARS: tc ? r2(costoARS / u) : null,
      recuperableARS: recup, recuperableDetalle: det,
      cajaTotalARS: r2(costoARS + recup), coeficienteResultante: num(p.fobUSD) && tc ? r2(costoARS / u / num(p.fobUSD)) : null
    };
    if (num(p.coeficiente)) r.costoUnitarioPorCoeficiente = r2(num(p.fobUSD) * num(p.coeficiente));
    return r;
  }

  /* ---------------- Rentabilidad por grupo ---------------- */
  function porGrupo(evals, clave) {
    var g = {};
    evals.forEach(function (e) {
      var k = clave(e) || '(sin dato)'; var x = g[k] = g[k] || { grupo: k, skus: 0, uMes: 0, brutoMes: 0, bolsilloMes: 0, perdidaMes: 0, conPerdida: 0, capitalLote: 0 };
      x.skus++;
      if (e.unitario && e.uMes) {
        var um = e.uMes, u = e.unitario;
        x.uMes += um; x.brutoMes += u.bruto / u.q * um; x.bolsilloMes += u.bolsillo / u.q * um;
        if (u.bolsillo < 0) { x.perdidaMes += -u.bolsillo / u.q * um; x.conPerdida++; }
        x.capitalLote += num(e.capital);
      }
    });
    return Object.keys(g).map(function (k) { var x = g[k]; ['uMes', 'brutoMes', 'bolsilloMes', 'perdidaMes', 'capitalLote'].forEach(function (c) { x[c] = r2(x[c]); }); x.margenPct = x.brutoMes ? r2(x.bolsilloMes / x.brutoMes * 100) : null; return x; })
      .sort(function (a, b) { return b.bolsilloMes - a.bolsilloMes; });
  }

  /* ---------------- Auditor: el motor revisa sus propios datos ---------------- */
  function auditarDatos(catalogo, evalsPorSku) {
    var out = [];
    catalogo.forEach(function (s) {
      var e = evalsPorSku[s.sku], u = e && e.unitario;
      if (!u || !(s.u90 > 0)) return;
      var costo = u.mercaderia / u.q, neto = s.precio / 1.21;
      if (costo > neto) out.push({ sku: s.sku, nombre: s.titulo, tipo: 'Costo mayor al precio neto', detalle: 'Costo ' + fm(costo) + ' vs precio sin IVA ' + fm(neto) + '. ¿El costo es de un set y se vende por unidad, o el SKU está mal asignado?', fuente: s.hoja, gravedad: 'alta' });
      else if (u.sobreCostoPct > 1500) out.push({ sku: s.sku, nombre: s.titulo, tipo: 'Costo sospechosamente bajo', detalle: 'Rinde ' + fp(u.sobreCostoPct) + ' sobre el costo (' + fm(costo) + '). ¿El costo es de una unidad y se vende un pack?', fuente: s.hoja, gravedad: 'media' });
      if (s.comisionPct != null && (s.comisionPct < 9 || s.comisionPct > 20)) out.push({ sku: s.sku, nombre: s.titulo, tipo: 'Comisión atípica', detalle: 'Comisión real medida ' + fp(s.comisionPct) + ' (lo normal en tu cuenta es 11%-17%). Puede incluir promociones o reembolsos.', fuente: 'Reporte de ventas', gravedad: 'baja' });
      if (s.precioProm30 && s.precio < s.precioProm30 * 0.6) out.push({ sku: s.sku, nombre: s.titulo, tipo: 'Último precio atípico', detalle: 'La última venta fue a ' + fm(s.precio) + ' y el promedio de 30 días es ' + fm(s.precioProm30) + '. El análisis usa el último precio.', fuente: 'Reporte de ventas', gravedad: 'media' });
      if (s.comprasPrevias >= 1 && /\(set x|÷|ajuste/.test(s.hoja || '')) out.push({ sku: s.sku, nombre: s.titulo, tipo: 'Costo derivado', detalle: 'El costo sale de una regla (' + s.hoja + '). Verificalo una vez.', fuente: s.hoja, gravedad: 'baja' });
    });
    var ord = { alta: 0, media: 1, baja: 2 };
    return out.sort(function (a, b) { return ord[a.gravedad] - ord[b.gravedad]; });
  }

  /* ---------------- Precio que más ganancia deja (elasticidad medida) ---------------- */
  /** s.elast = {b, r2, n, pMin, pMax} medido con ventas semanales reales. Busca el precio que maximiza bolsillo × unidades,
   * sólo dentro del rango de precios que ya probaste y a ±20% del actual (no extrapola). */
  function precioOptimo(s, e, cfg) {
    var el = s.elast, u = e && e.unitario;
    if (!el || !u || !e.uMes || !(el.b < -0.2 && el.b > -6) || el.r2 < 0.25) return null;
    var P0 = u.P, lo = Math.max(el.pMin, P0 * 0.8), hi = Math.min(el.pMax, P0 * 1.2);
    if (hi <= lo) return null;
    var op = { costo: u.mercaderia / u.q, logistica: u.logistica, comisionPct: s.comisionPct, envioAlto: s.envioAlto };
    var gan = function (P) { var v = M.venta(P, op, cfg); var um = e.uMes * Math.pow(P / P0, el.b); return { P: P, um: um, g: v.bolsillo * um, margen: v.margenNetoPct }; };
    var act = gan(P0), best = act;
    for (var i = 0; i <= 80; i++) { var P = M.terminar99(lo + (hi - lo) * i / 80) ; if (P > hi + 99) continue; var x = gan(P); if (x.g > best.g) best = x; }
    var conf = el.r2 >= 0.45 && el.n >= 20 ? 'media' : 'baja';
    return { elasticidad: el.b, r2: el.r2, semanas: el.n, confianza: conf, precioActual: P0, gananciaActual: r2(act.g), uMesActual: r2(act.um),
      precioOptimo: best.P, gananciaOptima: r2(best.g), uMesOptimo: r2(best.um), margenOptimo: r2(best.margen), mejora: r2(best.g - act.g),
      direccion: best.P > P0 * 1.005 ? 'subir' : best.P < P0 * 0.995 ? 'bajar' : 'mantener', rango: [el.pMin, el.pMax],
      lectura: (el.b > -1 ? 'Demanda poco sensible al precio' : el.b > -2.5 ? 'Demanda sensible al precio' : 'Demanda muy sensible al precio') + ' (cada 10% de suba, las ventas cambian ' + fp(r2((Math.pow(1.1, el.b) - 1) * 100)) + ').' };
  }
  function preciosOptimos(catalogo, evalsPorSku, cfg) {
    var out = [];
    catalogo.forEach(function (s) { var r = precioOptimo(s, evalsPorSku[s.sku], cfg); if (r && r.mejora > 0 && r.direccion !== 'mantener') { r.sku = s.sku; r.nombre = s.titulo; out.push(r); } });
    return out.sort(function (a, b) { return b.mejora - a.mejora; });
  }

  return { MES: MES, precioOptimo: precioOptimo, preciosOptimos: preciosOptimos, eventos: eventos, estacionalidad: estacionalidad, proyeccionVsReal: proyeccionVsReal, importacion: importacion, porGrupo: porGrupo, auditarDatos: auditarDatos };
});

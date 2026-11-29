/* BURDAH · Motor de Inteligencia de Compras — núcleo de cálculo.
 * Funciones puras (sin pantalla, sin red). Corren igual en el navegador (window.MotorCompras)
 * y en Node (require / import) para los agentes programados y las pruebas.
 *
 * Convenciones fiscales (reglas confirmadas por Jose):
 * - Precios de venta en ML: FINALES con IVA. Cargos de ML: con IVA (el IVA es crédito fiscal).
 * - Costo de mercadería: NETO sin IVA. El IVA de la compra es crédito fiscal: NO entra en la
 *   rentabilidad económica, pero SÍ en el flujo de caja (se paga al proveedor y se recupera, o no,
 *   según el saldo técnico a favor de IVA).
 * - IVA neto por venta = débito (venta + ingreso de envío) − crédito (cargos ML + envío + cadete con factura A).
 * - IIBB 4,67% sobre el neto de la venta y del ingreso de envío Flex.
 * - Retenciones y percepciones = pago a cuenta (no son costo).
 * - Estructura 13,96% sobre costo neto; embalaje $90,92 por unidad; reserva Ganancias 35%.
 * Montos: se redondea cada componente a centavos y el resultado es la suma de los redondeados.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MotorCompras = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var VERSION = '1.0.0';
  var r2 = function (x) { return Math.round((x + Number.EPSILON * Math.sign(x)) * 100) / 100; };
  var num = function (x) { return typeof x === 'number' && isFinite(x) ? x : 0; };
  var has = function (x) { return typeof x === 'number' && isFinite(x); };
  var clamp = function (x, a, b) { return Math.max(a, Math.min(b, x)); };

  /* ------------------------------------------------------------------ */
  /* Configuración                                                        */
  /* ------------------------------------------------------------------ */
  function configBase() {
    return {
      version: 1,
      fiscal: { ivaPct: 21, iibbPct: 4.67, gananciasPct: 35,
        ivaCompraRecuperable: false, // saldo técnico a favor de IVA (~$35,9 M oct-26): el IVA de compra no vuelve en caja a corto plazo
        mesesRecuperoIva: 12 },
      ml: { comisionPct: 14, cuotasPct: 0, publicidadPct: 0,
        fijos: [{ hasta: 14999.99, monto: 1370 }, { hasta: 23999.99, monto: 2860 }, { hasta: 32999.99, monto: 4020 }, { hasta: null, monto: 0 }],
        umbralEnvioGratis: 33000, envioVendedorAlto: 8890, bonifFlexAlta: 899, diasLiberacion: 10 },
      flex: { zonas: {
        caba: { nombre: 'Flex CABA', bonif: 4990, costo: 2960 },
        c1: { nombre: 'Flex cordón 1', bonif: 6990, costo: 6050 },
        c2: { nombre: 'Flex cordón 2', bonif: 8990, costo: 7990 },
        c3: { nombre: 'Flex cordón 3', bonif: 10490, costo: 7990 } }, facturaA: true },
      full: { costoUnidad: null }, // tarifa Full por unidad (almacenamiento + preparación): falta dato
      producto: { estructuraPct: 13.96, embalaje: 90.92, devolucionesPct: null },
      objetivos: { margenMinimoPct: 10, sobreCostoExcelentePct: 200, multiploCosto: 6, multiploObligatorioNuevos: true, roiMinimoPct: 20 },
      compras: { tc: null, leadDias: 30, coberturaDias: 45, seguridadDias: 10, costoFinanciacionMensualPct: 0,
        costoImportacionPct: null },
      capital: { disponible: null, maxPorProductoPct: 15, maxPorFamiliaPct: 35, reservaLiquidezPct: 10 },
      pesos: { demanda: 20, margen: 20, rotacion: 15, competencia: 10, riesgo: 10, capital: 10, proveedor: 5, tendencia: 5, diferenciacion: 5 },
      autonomia: { nivel: 2, detenido: false,
        limites: { capitalMax: null, porProveedor: null, porProducto: null, margenMinPct: null, roiMinPct: null, riesgoMax: 'medio', presupuestoDiario: null, presupuestoMensual: null } },
      origen: {
        'fiscal.iibbPct': 'Alícuota efectiva 2026 (DDJJ CM03 ene-abr)',
        'fiscal.ivaCompraRecuperable': 'Saldo a favor de IVA oct-2026 ≈ 11 meses de cobertura',
        'ml.fijos': 'Cargos fijos vistos en ventas de nov-2026 (subieron el 26/11)',
        'ml.envioVendedorAlto': 'Mediana del envío a cargo del vendedor ≥ $33.000 (nov-2026)',
        'producto.estructuraPct': 'Planilla Cálculo de costos 2026',
        'flex.zonas': 'Tarifas JMK y bonificación Flex informadas por Jose'
      }
    };
  }

  function mergeConfig(base, over) {
    if (!over || typeof over !== 'object') return base;
    var out = Array.isArray(base) ? base.slice() : Object.assign({}, base);
    Object.keys(over).forEach(function (k) {
      var b = base ? base[k] : undefined, o = over[k];
      if (o && typeof o === 'object' && !Array.isArray(o) && b && typeof b === 'object' && !Array.isArray(b)) out[k] = mergeConfig(b, o);
      else if (o !== undefined) out[k] = o;
    });
    return out;
  }

  function cargoFijo(cfg, P) {
    var t = cfg.ml.fijos || [];
    for (var i = 0; i < t.length; i++) if (t[i].hasta == null || P <= t[i].hasta) return num(t[i].monto);
    return 0;
  }

  /* ------------------------------------------------------------------ */
  /* Rentabilidad económica por venta                                     */
  /* ------------------------------------------------------------------ */
  /**
   * Resultado económico de vender q unidades a precio final P (con IVA).
   * op: { costo (neto/u), q, logistica: 'colecta'|'full'|'caba'|'c1'|'c2'|'c3', comisionPct?, envioAlto?, publicidadPct?, devolucionesPct? }
   * Devuelve todos los componentes y: contribucion (antes de estructura), bolsillo (después de estructura),
   * despuesGanancias, margen bruto/contribución/neto.
   */
  function venta(P, op, cfg) {
    cfg = cfg || configBase();
    var iva = cfg.fiscal.ivaPct / 100, k = iva / (1 + iva);
    var q = Math.max(1, Math.round(num(op.q) || 1));
    var costo = num(op.costo);
    var bruto = r2(P * q), alta = P >= cfg.ml.umbralEnvioGratis;
    var comPct = has(op.comisionPct) ? op.comisionPct : cfg.ml.comisionPct;
    var cf = alta ? 0 : cargoFijo(cfg, P);
    var com = r2(bruto * comPct / 100), cuo = r2(bruto * num(cfg.ml.cuotasPct) / 100), fijo = r2(cf * q);
    var pubPct = has(op.publicidadPct) ? op.publicidadPct : num(cfg.ml.publicidadPct);
    var pub = r2(bruto * pubPct / 100);
    var cargos = r2(com + cuo + fijo);
    var log = op.logistica || 'colecta', ingEnv = 0, cosEnv = 0, cadete = 0, full = 0;
    var envAlto = has(op.envioAlto) ? op.envioAlto : cfg.ml.envioVendedorAlto;
    if (log === 'colecta' || log === 'full') {
      cosEnv = alta ? r2(envAlto) : 0;
      if (log === 'full') full = r2(num(cfg.full.costoUnidad) * q);
    } else {
      var z = cfg.flex.zonas[log] || cfg.flex.zonas.caba;
      ingEnv = alta ? num(cfg.ml.bonifFlexAlta) : num(z.bonif);
      cadete = num(z.costo);
    }
    var debito = (bruto + ingEnv) * k;
    var credito = (cargos + pub + cosEnv + full) * k + (cfg.flex.facturaA ? cadete * k : 0);
    var ivaNeto = r2(debito - credito);
    var iibb = r2((bruto + ingEnv) / (1 + iva) * cfg.fiscal.iibbPct / 100);
    var emb = r2(cfg.producto.embalaje * q), merc = r2(costo * q);
    var devPct = has(op.devolucionesPct) ? op.devolucionesPct : num(cfg.producto.devolucionesPct);
    var dev = r2(bruto / (1 + iva) * devPct / 100); // pérdida esperada por devoluciones/cancelaciones (neto)
    var estr = r2(merc * cfg.producto.estructuraPct / 100);
    var ventaNeta = r2(bruto / (1 + iva));
    var contribucion = r2(bruto + ingEnv - cargos - pub - cosEnv - cadete - full - ivaNeto - iibb - emb - merc - dev);
    var bolsillo = r2(contribucion - estr);
    var reserva = bolsillo > 0 ? r2(bolsillo * cfg.fiscal.gananciasPct / 100) : 0;
    var despues = r2(bolsillo - reserva);
    var margenBruto = ventaNeta ? (ventaNeta - merc) / ventaNeta : 0;
    return {
      P: P, q: q, bruto: bruto, alta: alta, logistica: log, comisionPct: comPct,
      comision: com, cuotas: cuo, fijo: fijo, cargos: cargos, publicidad: pub,
      ingresoEnvio: ingEnv, costoEnvio: cosEnv, cadete: cadete, full: full,
      ivaNeto: ivaNeto, iibb: iibb, embalaje: emb, mercaderia: merc, devoluciones: dev, estructura: estr,
      ventaNeta: ventaNeta, contribucion: contribucion, bolsillo: bolsillo, reservaGanancias: reserva, despuesGanancias: despues,
      margenBrutoPct: margenBruto * 100,
      margenContribucionPct: bruto ? contribucion / bruto * 100 : 0,
      margenNetoPct: bruto ? bolsillo / bruto * 100 : 0,
      margenNetoDespuesPct: bruto ? despues / bruto * 100 : 0,
      sobreCostoPct: merc ? bolsillo / merc * 100 : 0,
      // depósito de ML (caja que entra por la venta, antes de impuestos)
      deposito: r2(bruto + ingEnv - cargos - pub - cosEnv - full)
    };
  }

  /** Menor precio final que cumple cond(resultado). Búsqueda de a $100 y luego de a $1 (como la calculadora ¿Lo compro?). */
  function precioMinimo(cond, op, cfg) {
    var lo = null;
    for (var p = 100; p <= 3000000; p += 100) { if (cond(venta(p, op, cfg))) { lo = p; break; } }
    if (lo === null) return null;
    for (var x = Math.max(1, lo - 99); x <= lo; x++) if (cond(venta(x, op, cfg))) return x;
    return lo;
  }
  function terminar99(p) { var x = Math.ceil(p); var b = Math.floor(x / 100) * 100 + 99; return b >= x ? b : b + 100; }

  /** Precio máximo de compra (costo neto/u) para lograr margen neto objetivo a precio P. El resultado es lineal en el costo. */
  function costoMaximo(P, op, cfg, margenPct) {
    var m = has(margenPct) ? margenPct : cfg.objetivos.margenMinimoPct;
    var a = venta(P, Object.assign({}, op, { costo: 0 }), cfg), b = venta(P, Object.assign({}, op, { costo: 1000 }), cfg);
    var obj = a.bruto * m / 100, pend = (b.bolsillo - a.bolsillo) / 1000; // < 0
    if (pend >= 0) return null;
    var c = (obj - a.bolsillo) / pend;
    // tope por regla de compra (precio ≥ múltiplo × costo neto) si está configurada
    var tope = cfg.objetivos.multiploCosto ? P * a.q / cfg.objetivos.multiploCosto / a.q : Infinity;
    return { porMargen: c > 0 ? r2(c) : 0, porMultiplo: isFinite(tope) ? r2(tope) : null, recomendado: r2(Math.max(0, Math.min(c, tope))) };
  }

  /* ------------------------------------------------------------------ */
  /* Demanda, rotación y cantidades                                       */
  /* ------------------------------------------------------------------ */
  /** Pronóstico de unidades/mes a partir del historial real. h: { u30, u90, u90prev, meses:[12 valores, último = mes actual], mismoMesAnio? } */
  function pronostico(h) {
    if (!h) return { uMes: null, conf: 'desconocido', base: 'sin historial' };
    var u30 = num(h.u30), m90 = num(h.u90) / 3, prev = num(h.u90prev) / 3;
    var est = u30 > 0 || m90 > 0 ? 0.55 * u30 + 0.45 * m90 : 0;
    var tend = prev > 0 ? m90 / prev : (m90 > 0 ? 2 : null);
    var conf = num(h.u90) >= 30 ? 'alto' : num(h.u90) >= 8 ? 'medio' : num(h.u90) > 0 ? 'bajo' : 'desconocido';
    return { uMes: r2(est), tendencia: tend, conf: conf, base: 'ML real: 55% últimos 30 días + 45% promedio 90 días' };
  }

  /** Cantidades de compra. d: {uMes, stock?, enTransito?, moq?, leadDias?} */
  function cantidades(d, cfg) {
    var c = cfg.compras, uDia = num(d.uMes) / 30;
    var lead = has(d.leadDias) ? d.leadDias : c.leadDias;
    var ss = Math.ceil(uDia * c.seguridadDias);
    var moq = Math.max(1, Math.round(num(d.moq) || 1));
    var stockConocido = has(d.stock);
    var disp = num(d.stock) + num(d.enTransito);
    var puntoRepo = Math.ceil(uDia * lead + ss);
    var ideal = Math.ceil(uDia * (lead + c.coberturaDias) + ss - (stockConocido ? disp : 0));
    if (!uDia) { // demanda desconocida: lote de prueba
      return { uDia: 0, stockConocido: stockConocido, puntoReposicion: null, seguridad: 0, inicial: moq, ideal: moq, maxima: moq, diasCobertura: null, estado: 'sin-demanda' };
    }
    ideal = Math.max(0, ideal);
    var inicial = Math.max(moq, Math.ceil(uDia * 30 * 0.5)); // medio mes para testear
    var maxima = Math.max(moq, Math.ceil(uDia * 90));
    if (ideal > 0) ideal = Math.max(moq, ideal);
    var diasCob = stockConocido && uDia ? disp / uDia : null;
    var estado = !stockConocido ? 'sin-stock-cargado' : disp <= 0 ? 'agotado' : disp <= puntoRepo ? 'reponer-ahora' : diasCob <= lead + c.seguridadDias + 15 ? 'reponer-pronto' : diasCob > 120 ? 'exceso' : 'ok';
    return { uDia: r2(uDia), stockConocido: stockConocido, puntoReposicion: puntoRepo, seguridad: ss, inicial: inicial, ideal: ideal, maxima: maxima, diasCobertura: diasCob == null ? null : r2(diasCob), estado: estado };
  }

  /* ------------------------------------------------------------------ */
  /* Flujo de caja de un lote                                             */
  /* ------------------------------------------------------------------ */
  /**
   * Simula la caja día a día de comprar Q unidades y venderlas a uMes.
   * l: { Q, costo, P, uMes, logistica, comisionPct, envioAlto, leadDias, pagoDias (plazo proveedor), financiacionMensualPct, ivaCompraRecuperable }
   * Ingresa el depósito de ML a los diasLiberacion; IVA neto e IIBB se pagan el mes siguiente; el IVA de compra
   * sale con el pago al proveedor y vuelve sólo si es recuperable. La estructura es reparto contable, no caja.
   */
  function flujoLote(l, cfg) {
    var Q = Math.max(1, Math.round(num(l.Q))), uDia = num(l.uMes) / 30;
    var lead = has(l.leadDias) ? l.leadDias : cfg.compras.leadDias;
    var pagoDia = num(l.pagoDias);
    var iva = cfg.fiscal.ivaPct / 100;
    var recup = l.ivaCompraRecuperable != null ? l.ivaCompraRecuperable : cfg.fiscal.ivaCompraRecuperable;
    var u = venta(l.P, { costo: l.costo, q: 1, logistica: l.logistica, comisionPct: l.comisionPct, envioAlto: l.envioAlto }, cfg);
    var merc = r2(Q * num(l.costo)), ivaCompra = r2(merc * iva);
    var fin = pagoDia > 0 ? r2(merc * (1 + iva) * num(l.financiacionMensualPct) / 100 * pagoDia / 30) : 0;
    var horizonte = uDia > 0 ? Math.min(730, Math.ceil(lead + Q / uDia + cfg.ml.diasLiberacion + 40)) : lead + 60;
    var dias = new Array(horizonte + 1).fill(0);
    dias[Math.min(horizonte, pagoDia)] -= r2(merc + ivaCompra + fin);
    if (recup) dias[Math.min(horizonte, pagoDia + 30 * Math.max(1, num(cfg.fiscal.mesesRecuperoIva) || 1))] += ivaCompra;
    var vendidas = 0, acum = 0;
    for (var d = lead; d <= horizonte && vendidas < Q && uDia > 0; d++) {
      acum += uDia; var hoy = Math.min(Q - vendidas, Math.floor(acum) - vendidas);
      if (hoy <= 0) continue; vendidas += hoy;
      var dl = Math.min(horizonte, d + cfg.ml.diasLiberacion), dm = Math.min(horizonte, d + 30);
      dias[d] -= (u.cadete + u.embalaje + u.full) * hoy;
      dias[dl] += u.deposito * hoy;
      dias[dm] -= (u.ivaNeto + u.iibb) * hoy;
    }
    var serie = [], cum = 0, min = 0, payback = null, semanas = [];
    for (var i = 0; i <= horizonte; i++) {
      cum += dias[i]; serie.push(r2(cum));
      if (cum < min) min = cum;
      if (payback === null && i > pagoDia && cum >= 0 && vendidas > 0) payback = i;
      if (i % 7 === 0 || i === horizonte) semanas.push({ dia: i, caja: r2(cum) });
    }
    return { Q: Q, inversionMercaderia: merc, ivaCompra: ivaCompra, financiacion: fin, desembolsoMaximo: r2(-min),
      cajaFinal: r2(cum), diasRecupero: payback, horizonte: horizonte, semanas: semanas, unidadesVendidas: vendidas, unitario: u };
  }

  /* ------------------------------------------------------------------ */
  /* Evaluación completa de una oportunidad                               */
  /* ------------------------------------------------------------------ */
  var NIVELES = [
    { min: 90, txt: 'OPORTUNIDAD EXCEPCIONAL' }, { min: 80, txt: 'COMPRAR / VALIDAR INMEDIATAMENTE' },
    { min: 70, txt: 'OPORTUNIDAD INTERESANTE' }, { min: 60, txt: 'INVESTIGAR MÁS' },
    { min: 40, txt: 'OBSERVAR' }, { min: 0, txt: 'DESCARTAR' }];
  function nivelScore(s) { for (var i = 0; i < NIVELES.length; i++) if (s >= NIVELES[i].min) return NIVELES[i].txt; return 'DESCARTAR'; }
  var PROV = { A: 1, B: 0.75, C: 0.45, D: 0.15, E: 0 };

  /**
   * p (oportunidad): {
   *   id, nombre, sku, tipo: 'catalogo'|'nuevo', familia,
   *   costo: {v, fuente, calidad}, precio: {v, fuente, calidad}, historial: {u30,u90,u90prev,meses,...} | null,
   *   uMesManual: {v, fuente, calidad}, competencia: {vendedores, precioMin, precioProm, calidad}, proveedor: {nombre, calif, moq, leadDias, pagoDias},
   *   logistica, comisionPct, envioAlto, devolucionesPct, cancelPct, diferenciacion (0-1), stock, enTransito, importacion (bool), regulado (bool)
   * }
   */
  function evaluar(p, cfg, ctx) {
    cfg = cfg || configBase(); ctx = ctx || {};
    var faltan = [], usados = [], riesgos = [];
    var P = p.precio && has(p.precio.v) ? p.precio.v : null;
    var C = p.costo && has(p.costo.v) ? p.costo.v : null;
    if (P == null) faltan.push('Precio de venta (competencia o tu publicación)');
    else usados.push(dato('Precio de venta', P, p.precio));
    if (C == null) faltan.push('Costo neto de compra');
    else usados.push(dato('Costo neto/u', C, p.costo));
    var prov = p.proveedor || {};
    var op = { costo: C || 0, q: 1, logistica: p.logistica || 'colecta', comisionPct: p.comisionPct, envioAlto: p.envioAlto, devolucionesPct: p.devolucionesPct };

    // Demanda
    var pr = p.historial ? pronostico(p.historial) : null;
    var uMes = pr && pr.uMes != null ? pr.uMes : (p.uMesManual && has(p.uMesManual.v) ? p.uMesManual.v : null);
    var calidadDemanda = pr && pr.uMes != null ? 'VERIFICADO' : (p.uMesManual && p.uMesManual.calidad) || 'DESCONOCIDO';
    if (uMes == null) faltan.push('Demanda (ventas/mes): ML API, tu historial o un dato del proveedor');
    else usados.push({ campo: 'Demanda estimada', valor: uMes + ' u/mes', fuente: pr && pr.uMes != null ? pr.base : (p.uMesManual.fuente || 'manual'), calidad: pr && pr.uMes != null ? 'ESTIMADO (sobre ventas reales)' : calidadDemanda });

    if (p.competencia && has(p.competencia.vendedores)) usados.push({ campo: 'Competencia', valor: p.competencia.vendedores + ' vendedores' + (has(p.competencia.precioMin) ? ' · mín. ' + fmtM(p.competencia.precioMin) + ' · prom. ' + fmtM(p.competencia.precioProm) : ''), fuente: p.competencia.fuente || 'manual', calidad: p.competencia.calidad || 'DESCONOCIDO' });
    var u = P != null && C != null ? venta(P, op, cfg) : null;
    var cmax = P != null ? costoMaximo(P, op, cfg) : null;
    var precioMin = C != null ? precioMinimo(function (r) { return r.bolsillo >= 0; }, op, cfg) : null;
    var precio10 = C != null ? precioMinimo(function (r) { return r.margenNetoPct >= cfg.objetivos.margenMinimoPct; }, op, cfg) : null;
    var precioExc = C != null ? precioMinimo(function (r) { return r.sobreCostoPct >= cfg.objetivos.sobreCostoExcelentePct; }, op, cfg) : null;

    var q = cantidades({ uMes: uMes, stock: p.stock, enTransito: p.enTransito, moq: prov.moq, leadDias: prov.leadDias }, cfg);

    // Capital y ROI del lote ideal (o inicial si no hay demanda)
    var Qbase = q.ideal > 0 ? q.ideal : q.inicial;
    var lote = u ? flujoLote({ Q: Qbase, costo: C, P: P, uMes: uMes, logistica: op.logistica, comisionPct: p.comisionPct, envioAlto: p.envioAlto, leadDias: prov.leadDias, pagoDias: prov.pagoDias, financiacionMensualPct: cfg.compras.costoFinanciacionMensualPct }, cfg) : null;
    var capital = lote ? lote.desembolsoMaximo : (C != null ? r2(Qbase * C * (1 + cfg.fiscal.ivaPct / 100)) : null);
    var ganLote = u ? r2(u.bolsillo * Qbase) : null;
    var inv = C != null ? r2(C * Qbase) : null;
    var mesesVenta = uMes ? Qbase / uMes : null;
    var roi = u && inv ? ganLote / inv * 100 : null;
    var roiMensual = roi != null && mesesVenta ? roi / Math.max(mesesVenta, 0.5) : null;
    var roiAnual = roiMensual != null ? roiMensual * 12 : null;

    // Riesgo (0 = bajo, 1 = alto)
    var r = 0.25;
    if (has(p.devolucionesPct) && p.devolucionesPct > 3) { r += Math.min(0.25, p.devolucionesPct / 40); riesgos.push('Devoluciones/reclamos ' + fmtPct(p.devolucionesPct)); }
    if (has(p.cancelPct) && p.cancelPct > 5) { r += 0.08; riesgos.push('Cancelaciones ' + fmtPct(p.cancelPct)); }
    if (u && u.margenNetoPct < cfg.objetivos.margenMinimoPct) { r += 0.2; riesgos.push('Margen neto menor al mínimo de ' + cfg.objetivos.margenMinimoPct + '%'); }
    if (uMes == null) { r += 0.2; riesgos.push('Demanda desconocida'); }
    else if (pr && pr.tendencia != null && pr.tendencia < 0.7) { r += 0.12; riesgos.push('Demanda cayendo (' + fmtPct((pr.tendencia - 1) * 100) + ' vs trimestre anterior)'); }
    if (p.importacion) { r += 0.1; riesgos.push('Importación: revisar posición arancelaria, licencias y certificaciones antes de comprar'); }
    if (p.regulado) { r += 0.2; riesgos.push('Producto con posible regulación (certificación / ANMAT / seguridad eléctrica / juguetes)'); }
    if (prov.calif === 'D') { r += 0.25; riesgos.push('Proveedor riesgo alto'); }
    if (prov.calif === 'E') { r += 0.5; riesgos.push('Proveedor descartado'); }
    if (p.competencia && has(p.competencia.vendedores) && p.competencia.vendedores > 40) { r += 0.1; riesgos.push('Mucha competencia: posible guerra de precios'); }
    if (capital && cfg.capital.disponible && capital > cfg.capital.disponible * cfg.capital.maxPorProductoPct / 100) { r += 0.1; riesgos.push('El lote ideal supera el ' + cfg.capital.maxPorProductoPct + '% del capital'); }
    r = clamp(r, 0, 1);
    var nivelRiesgo = r < 0.35 ? 'Bajo' : r < 0.6 ? 'Medio' : 'Alto';

    // Score
    var w = cfg.pesos, tot = 0, sumW = 0, comps = [], conocido = 0;
    function comp(clave, nombre, valor, conocidoFlag, motivo) {
      var peso = num(w[clave]); sumW += peso; var pts = clamp(valor, 0, 1) * peso; tot += pts;
      if (conocidoFlag) conocido += peso;
      comps.push({ clave: clave, nombre: nombre, puntos: r2(pts), max: peso, conocido: !!conocidoFlag, motivo: motivo });
    }
    comp('demanda', 'Demanda', uMes == null ? 0.25 : Math.log10(1 + uMes) / Math.log10(121), uMes != null, uMes == null ? 'Sin dato de demanda' : fmtN(uMes) + ' u/mes estimadas');
    comp('margen', 'Margen neto', u ? u.margenNetoPct / 30 : 0, !!u, u ? fmtPct(u.margenNetoPct) + ' sobre la venta (' + fmtPct(u.sobreCostoPct) + ' sobre el costo)' : 'Falta precio o costo');
    var dRot = uMes ? Qbase / (uMes / 30) : null;
    comp('rotacion', 'Rotación', dRot == null ? 0.25 : 1 - (dRot - 20) / 130, dRot != null, dRot == null ? 'Sin demanda no se puede medir' : 'El lote se vende en ' + Math.round(dRot) + ' días');
    var vend = p.competencia && has(p.competencia.vendedores) ? p.competencia.vendedores : null;
    comp('competencia', 'Competencia', vend == null ? (p.tipo === 'catalogo' ? 0.55 : 0.45) : 1 - Math.log10(Math.max(1, vend)) / Math.log10(60), vend != null, vend == null ? 'Sin dato de competidores (requiere API de ML)' : vend + ' vendedores');
    comp('riesgo', 'Riesgo', 1 - r, true, 'Riesgo ' + nivelRiesgo.toLowerCase() + (riesgos.length ? ': ' + riesgos.slice(0, 2).join('; ') : ''));
    var capPct = capital && cfg.capital.disponible ? capital / cfg.capital.disponible * 100 : null;
    comp('capital', 'Capital requerido', capPct == null ? (capital ? clamp(1 - capital / 5e6, 0, 1) : 0.3) : 1 - (capPct - 1) / 20, capital != null, capital == null ? 'Sin costo' : fmtM(capital) + (capPct != null ? ' (' + fmtPct(capPct) + ' del capital)' : ' (capital disponible sin cargar)'));
    var pv = prov.calif ? PROV[prov.calif] : (p.tipo === 'catalogo' && C != null ? 0.75 : null);
    comp('proveedor', 'Proveedor', pv == null ? 0.35 : pv, pv != null, prov.calif ? 'Calificación ' + prov.calif : (p.tipo === 'catalogo' && C != null ? 'Proveedor conocido (compra anterior: ' + (p.costo.fuente || '') + ')' : 'Proveedor sin evaluar'));
    var tn = pr ? pr.tendencia : (p.tendencia && has(p.tendencia.v) ? p.tendencia.v : null);
    comp('tendencia', 'Tendencia', tn == null ? 0.4 : (tn - 0.5) / 1.5, tn != null, tn == null ? 'Sin serie histórica' : (tn >= 1 ? '+' : '') + fmtPct((tn - 1) * 100) + ' últimos 90 días vs 90 anteriores');
    comp('diferenciacion', 'Diferenciación', has(p.diferenciacion) ? p.diferenciacion : 0.5, has(p.diferenciacion), has(p.diferenciacion) ? 'Evaluada' : 'Sin evaluar');
    var score = sumW ? Math.round(tot / sumW * 100) : 0;
    var confianza = sumW ? conocido / sumW : 0;
    var confTxt = confianza >= 0.8 ? 'Alta' : confianza >= 0.55 ? 'Media' : 'Baja';

    // Decisión
    var decision, motivo;
    if (cfg.autonomia && cfg.autonomia.detenido) { decision = 'REVISAR'; motivo = 'Agentes detenidos por el botón de emergencia.'; }
    else if (P == null || C == null) { decision = 'REVISAR'; motivo = 'Faltan datos críticos: ' + faltan.slice(0, 2).join(' y ') + '.'; }
    else if (prov.calif === 'E') { decision = 'BUSCAR OTRO PROVEEDOR'; motivo = 'El proveedor está descartado.'; }
    else if (u.bolsillo <= 0 || u.margenNetoPct < cfg.objetivos.margenMinimoPct) {
      var gap = cmax && cmax.porMargen > 0 ? (C / cmax.porMargen - 1) * 100 : Infinity;
      if (gap <= 25) { decision = 'NEGOCIAR PRECIO'; motivo = 'El costo está ' + fmtPct(gap) + ' por encima del máximo para ganar ' + cfg.objetivos.margenMinimoPct + '% (' + fmtM(cmax.porMargen) + ').'; }
      else if (gap <= 60) { decision = 'BUSCAR OTRO PROVEEDOR'; motivo = 'El costo debería bajar ' + fmtPct(gap) + ' para cumplir el margen mínimo.'; }
      else { decision = 'DESCARTAR'; motivo = 'Con el precio de mercado no hay margen: ' + fmtPct(u.margenNetoPct) + ' neto.'; }
    } else if (p.tipo === 'nuevo' && cfg.objetivos.multiploObligatorioNuevos && cmax.porMultiplo && C > cmax.porMultiplo) {
      var g6 = (C / cmax.porMultiplo - 1) * 100;
      decision = g6 <= 30 ? 'NEGOCIAR PRECIO' : 'BUSCAR OTRO PROVEEDOR';
      motivo = 'Gana ' + fmtPct(u.margenNetoPct) + ', pero no cumple tu regla de compra: el precio es ' + (P / C).toFixed(2).replace('.', ',') + '× el costo (pedís ' + cfg.objetivos.multiploCosto + '×). Costo objetivo: ' + fmtM(cmax.porMultiplo) + '.';
    } else if (p.regulado || p.importacion && !p.regulacionRevisada) {
      decision = score >= 60 ? 'REVISAR' : 'ESPERAR'; motivo = 'Rentable, pero antes hay que revisar riesgos regulatorios y de clasificación de la importación.';
    } else if (uMes === 0) {
      decision = 'ESPERAR'; motivo = 'Sin ventas en los últimos 90 días. Si fue por falta de stock, revisá la pestaña Oportunidades → Recuperar.';
    } else if (uMes == null) {
      decision = score >= 55 ? 'COMPRAR PARA TESTEAR' : 'REVISAR'; motivo = 'Margen correcto pero la demanda no está verificada: comprar lote chico y medir.';
    } else if (q.estado === 'exceso') { decision = 'ESPERAR'; motivo = 'Tenés stock para más de 120 días.'; }
    else if (score >= 80 && confianza >= 0.55) { decision = 'COMPRAR'; motivo = 'Score ' + score + ' con datos ' + confTxt.toLowerCase() + 's: demanda, margen y rotación alcanzan.'; }
    else if (score >= 68) { decision = confianza >= 0.7 && p.tipo === 'catalogo' ? 'COMPRAR' : 'COMPRAR PARA TESTEAR'; motivo = 'Score ' + score + ': interesante; ' + (p.tipo === 'catalogo' && confianza >= 0.7 ? 'producto probado en tu catálogo con margen y rotación correctos.' : 'la demanda no está probada en tu operación: comprar lote inicial y medir.'); }
    else if (score >= 55) { decision = 'REVISAR'; motivo = 'Score ' + score + ': investigar más antes de invertir.'; }
    else if (score >= 40) { decision = 'ESPERAR'; motivo = 'Score ' + score + ': observar.'; }
    else { decision = 'DESCARTAR'; motivo = 'Score ' + score + ': no compensa el capital.'; }
    if (decision === 'COMPRAR' && cfg.objetivos.multiploCosto && P < C * cfg.objetivos.multiploCosto && u.sobreCostoPct < cfg.objetivos.sobreCostoExcelentePct) {
      motivo += ' Ojo: el precio es ' + (P / C).toFixed(2).replace('.', ',') + '× el costo (regla de compra: ' + cfg.objetivos.multiploCosto + '×).';
    }

    // Escenarios (mismo lote)
    function escenario(nombre, fDem, fPrecio) {
      if (!u || !uMes) return null;
      var Pp = P * fPrecio, um = uMes * fDem;
      var uu = venta(Pp, op, cfg), fl = flujoLote({ Q: Qbase, costo: C, P: Pp, uMes: um, logistica: op.logistica, comisionPct: p.comisionPct, envioAlto: p.envioAlto, leadDias: prov.leadDias, pagoDias: prov.pagoDias }, cfg);
      return { nombre: nombre, precio: r2(Pp), uMes: r2(um), margenNetoPct: uu.margenNetoPct, gananciaMes: r2(uu.bolsillo * Math.min(um, Qbase)), gananciaLote: r2(uu.bolsillo * Qbase), diasVenta: Math.round(Qbase / (um / 30)), diasRecupero: fl.diasRecupero };
    }
    var escenarios = [escenario('Optimista', 1.3, 1), escenario('Probable', 1, 1), escenario('Pesimista', 0.6, 0.9)].filter(Boolean);

    return {
      id: p.id, nombre: p.nombre, sku: p.sku, tipo: p.tipo, familia: p.familia,
      score: score, nivel: nivelScore(score), componentes: comps, confianza: r2(confianza * 100), confianzaTxt: confTxt,
      decision: decision, motivo: motivo, riesgo: r2(r * 100), nivelRiesgo: nivelRiesgo, riesgos: riesgos,
      datosUsados: usados, datosFaltantes: faltan,
      unitario: u, pronostico: pr, uMes: uMes, cantidades: q, loteBase: Qbase,
      costoMaximo: cmax, precioMinimo: precioMin, precioMargenMin: precio10, precioExcelente: precioExc ? terminar99(precioExc) : null,
      precioRecomendado: recomendarPrecio(P, precio10, precioExc, cfg),
      capital: capital, inversion: inv, gananciaLote: ganLote, roi: roi == null ? null : r2(roi), roiMensual: roiMensual == null ? null : r2(roiMensual), roiAnual: roiAnual == null ? null : r2(roiAnual),
      gananciaMes: u && uMes ? r2(u.bolsillo * uMes) : null, mesesVenta: mesesVenta == null ? null : r2(mesesVenta),
      diasRecupero: lote ? lote.diasRecupero : null, flujo: lote, escenarios: escenarios
    };
  }

  function recomendarPrecio(P, p10, pExc, cfg) {
    // Mantener el precio de mercado si es rentable; si no, el mínimo con margen objetivo terminado en 99.
    if (P != null && p10 != null && P >= p10) return P;
    if (p10 != null) { var x = terminar99(p10); var u = cfg.ml.umbralEnvioGratis; if (x >= u && p10 < u) x = u - 1; return x; }
    return P;
  }

  function dato(campo, v, d) { return { campo: campo, valor: v, fuente: (d && d.fuente) || 'manual', calidad: (d && d.calidad) || 'DESCONOCIDO', fecha: d && d.fecha }; }

  /* ------------------------------------------------------------------ */
  /* Cartera de compras: asignación del capital                            */
  /* ------------------------------------------------------------------ */
  /**
   * evals: resultados de evaluar(). Elige qué comprar y cuánto con el capital disponible.
   * Prioriza ROI mensual ajustado por riesgo y confianza; limita % por producto y por familia; deja reserva de liquidez.
   */
  function cartera(evals, cfg, opciones) {
    opciones = opciones || {};
    var cap = has(opciones.capital) ? opciones.capital : cfg.capital.disponible;
    if (!has(cap) || cap <= 0) return { error: 'Cargá el capital disponible en Configuración para armar la cartera.', items: [] };
    var usable = cap * (1 - num(cfg.capital.reservaLiquidezPct) / 100);
    var topeProd = cap * cfg.capital.maxPorProductoPct / 100, topeFam = cap * cfg.capital.maxPorFamiliaPct / 100;
    var cands = evals.filter(function (e) { return (e.decision === 'COMPRAR' || e.decision === 'COMPRAR PARA TESTEAR') && e.unitario && e.roiMensual > 0 && e.capital > 0; })
      .map(function (e) {
        var adj = e.roiMensual * (1 - e.riesgo / 100 * 0.6) * (0.5 + e.confianza / 200);
        return { e: e, adj: adj };
      }).sort(function (a, b) { return b.adj - a.adj; });
    var usado = 0, porFam = {}, items = [], descartados = [];
    cands.forEach(function (c) {
      var e = c.e, unitCash = e.capital / e.loteBase;
      var qMax = e.decision === 'COMPRAR PARA TESTEAR' ? e.cantidades.inicial : e.loteBase;
      var fam = e.familia || 'otros';
      var lim = Math.min(topeProd, topeFam - (porFam[fam] || 0), usable - usado);
      var q = Math.min(qMax, Math.floor(lim / unitCash));
      var qMin = Math.max(1, e.cantidades.inicial && e.decision === 'COMPRAR' ? Math.min(e.cantidades.inicial, qMax) : 1);
      if (q < qMin) { descartados.push({ id: e.id, nombre: e.nombre, motivo: lim <= 0 ? 'Sin capital disponible' : 'Supera el tope por producto/familia' }); return; }
      var monto = r2(q * unitCash);
      usado += monto; porFam[fam] = (porFam[fam] || 0) + monto;
      items.push({ id: e.id, nombre: e.nombre, sku: e.sku, familia: fam, decision: e.decision, cantidad: q, capital: monto,
        gananciaEsperada: r2(q * e.unitario.bolsillo), roiMensual: e.roiMensual, riesgo: e.nivelRiesgo, score: e.score,
        diasVenta: e.uMes ? Math.round(q / (e.uMes / 30)) : null });
    });
    var gan = items.reduce(function (s, x) { return s + x.gananciaEsperada; }, 0);
    return { capital: cap, usable: r2(usable), asignado: r2(usado), libre: r2(cap - usado), gananciaEsperada: r2(gan),
      roiCartera: usado ? r2(gan / usado * 100) : 0, items: items, descartados: descartados,
      familias: Object.keys(porFam).map(function (f) { return { familia: f, capital: r2(porFam[f]), pct: r2(porFam[f] / cap * 100) }; }).sort(function (a, b) { return b.capital - a.capital; }) };
  }

  /* ------------------------------------------------------------------ */
  /* Agente de catálogo: oportunidades y alertas sobre ventas reales       */
  /* ------------------------------------------------------------------ */
  /** Convierte un SKU del catálogo (datos reales de ML) en oportunidad evaluable. */
  function oportunidadDesdeSku(s, cfg, extra) {
    extra = extra || {};
    return {
      id: 'sku:' + s.sku, sku: s.sku, nombre: s.titulo || s.sku, tipo: 'catalogo', familia: s.familia,
      costo: s.costo != null ? { v: s.costo, fuente: s.hoja, calidad: 'VERIFICADO' } : null,
      precio: s.precio != null ? { v: s.precio, fuente: 'Último precio vendido en ML (' + (s.fechaPrecio || '') + ')', calidad: 'VERIFICADO' } : null,
      historial: { u30: s.u30, u90: s.u90, u90prev: s.u90prev, meses: s.meses },
      comisionPct: s.comisionPct, envioAlto: s.envioAlto, devolucionesPct: s.devPct, cancelPct: s.cancelPct,
      logistica: extra.logistica || 'colecta', stock: extra.stock != null ? extra.stock : s.stock, enTransito: extra.enTransito,
      competencia: s.comp ? { vendedores: s.comp.vendedores, precioMin: s.comp.precioMin, precioProm: s.comp.precioProm, calidad: 'VERIFICADO', fuente: s.comp.fuente } : null,
      proveedor: extra.proveedor || {}, diferenciacion: extra.diferenciacion
    };
  }

  /** Clasifica el catálogo y arma alertas accionables (sin repetidas: id estable por tipo+SKU). */
  function analizarCatalogo(catalogo, cfg, extras) {
    extras = extras || {};
    var evals = [], alertas = [], hunter = [];
    catalogo.forEach(function (s) {
      var ex = extras[s.sku] || {};
      var op = oportunidadDesdeSku(s, cfg, ex);
      var e = evaluar(op, cfg);
      evals.push(e);
      var u = e.unitario, um = e.uMes || 0;
      var perdidaMes = u && u.bolsillo < 0 ? r2(-u.bolsillo * um) : 0;
      if (u && u.bolsillo < 0 && um >= 2) alertas.push(alerta('perdida:' + s.sku, perdidaMes > 50000 ? 'CRÍTICO' : 'URGENTE', 'Margen deteriorado', s, 'Cada venta pierde ' + fmtM(-u.bolsillo) + ' a ' + fmtM(s.precio) + '. Pérdida estimada ' + fmtM(perdidaMes) + '/mes con ' + fmtN(um) + ' u/mes.', 'Subir precio a ' + fmtM(e.precioRecomendado) + ' o negociar costo a ' + fmtM(e.costoMaximo && e.costoMaximo.recomendado), perdidaMes));
      else if (u && u.margenNetoPct < cfg.objetivos.margenMinimoPct && um >= 3) alertas.push(alerta('margen:' + s.sku, 'IMPORTANTE', 'Margen bajo el objetivo', s, 'Margen neto ' + fmtPct(u.margenNetoPct) + ' (objetivo ' + cfg.objetivos.margenMinimoPct + '%).', 'Precio para ' + cfg.objetivos.margenMinimoPct + '%: ' + fmtM(e.precioMargenMin), r2(um * Math.max(0, (cfg.objetivos.margenMinimoPct - u.margenNetoPct) / 100 * s.precio))));
      var t = e.pronostico && e.pronostico.tendencia;
      if (s.u30 >= 15 && t != null && s.u30 >= 1.6 * (s.u90prev / 3) && s.u30 >= 1.4 * (s.u90 / 3)) alertas.push(alerta('acelera:' + s.sku, 'URGENTE', 'Ventas aceleradas', s, fmtN(s.u30) + ' u en 30 días vs ' + fmtN(s.u90prev / 3) + ' u/mes el trimestre anterior.', 'Verificá stock: punto de reposición ' + (e.cantidades.puntoReposicion || '—') + ' u, compra ideal ' + e.cantidades.ideal + ' u.', u ? r2(u.bolsillo * s.u30) : 0));
      if (s.u90prev >= 30 && s.u90 <= s.u90prev * 0.45) alertas.push(alerta('cae:' + s.sku, 'IMPORTANTE', 'Pierde demanda', s, 'Últimos 90 días: ' + s.u90 + ' u vs ' + s.u90prev + ' u en los 90 anteriores.', 'Revisar si es falta de stock, precio o competencia antes de reponer.', 0));
      if (s.costo == null && s.u90 >= 10) alertas.push(alerta('sincosto:' + s.sku, 'INFORMATIVO', 'Vende sin costo cargado', s, s.u90 + ' u en 90 días sin costo en las planillas.', 'Cargar el costo para medir la rentabilidad.', 0));
      if (s.comp && s.comp.precioMin && u) {
        var vc = venta(s.comp.precioMin, { costo: s.costo, logistica: 'colecta', comisionPct: s.comisionPct, envioAlto: s.envioAlto }, cfg);
        if (s.comp.cambioPct != null && s.comp.cambioPct <= -5) alertas.push(alerta('comp:' + s.sku, um >= 10 ? 'URGENTE' : 'IMPORTANTE', 'Competidor bajó precio', s, 'El precio más bajo de la competencia bajó ' + fmtPct(-s.comp.cambioPct) + ' a ' + fmtM(s.comp.precioMin) + '. A ese precio tu margen pasaría de ' + fmtPct(u.margenNetoPct) + ' a ' + fmtPct(vc.margenNetoPct) + '.', vc.margenNetoPct < cfg.objetivos.margenMinimoPct ? 'No seguir la baja; negociar costo a ' + fmtM(costoMaximo(s.comp.precioMin, { costo: 0, comisionPct: s.comisionPct, envioAlto: s.envioAlto }, cfg).porMargen) : 'Podés igualar y seguir sobre el margen mínimo.', r2(um * Math.max(0, u.bolsillo - vc.bolsillo))));
      }
      if (q2(e) && e.cantidades.stockConocido) {
        var st = e.cantidades.estado;
        if (st === 'agotado') alertas.push(alerta('agotado:' + s.sku, 'CRÍTICO', 'Producto agotado', s, 'Stock 0 (' + (s.stockFecha ? 'ML ' + String(s.stockFecha).slice(0, 10) : 'cargado') + ') con ' + fmtN(um) + ' u/mes de demanda.', 'Reponer ' + e.cantidades.ideal + ' u.', u ? r2(u.bolsillo * um) : 0));
        else if (st === 'reponer-ahora') alertas.push(alerta('repo:' + s.sku, 'URGENTE', 'Reponer ahora', s, 'Quedan ' + fmtN(e.cantidades.stockConocido ? (ex.stock != null ? ex.stock : s.stock) : null) + ' u (' + fmtN(e.cantidades.diasCobertura) + ' días).', 'Comprar ' + e.cantidades.ideal + ' u.', u ? r2(u.bolsillo * um) : 0));
        else if (st === 'exceso') alertas.push(alerta('exceso:' + s.sku, 'IMPORTANTE', 'Exceso de inventario', s, fmtN(e.cantidades.diasCobertura) + ' días de stock.', 'No reponer; evaluar promoción o kit.', 0));
      }
      // Hunter interno: oportunidades dentro de tu operación real
      if (u && u.sobreCostoPct >= cfg.objetivos.sobreCostoExcelentePct && t != null && t >= 1.15 && s.u30 >= 5) hunter.push(op2(e, s, 'Escalar', 'Rinde ' + fmtPct(u.sobreCostoPct) + ' sobre el costo y crece ' + fmtPct((t - 1) * 100) + '. Ampliar stock, variantes o kit.'));
      var pico = Math.max.apply(null, (s.meses || [0]).slice(0, 9));
      if (u && u.margenNetoPct >= 15 && pico >= 20 && s.u30 <= pico * 0.25) hunter.push(op2(e, s, 'Recuperar', 'Vendía hasta ' + pico + ' u/mes y en los últimos 30 días ' + s.u30 + '. Si fue falta de stock, es una reposición rentable (margen ' + fmtPct(u.margenNetoPct) + ').'));
      if (u && u.margenNetoPct >= 25 && s.u30 >= 20 && s.precio < cfg.ml.umbralEnvioGratis * 0.45) hunter.push(op2(e, s, 'Kit', 'Alta rotación y buen margen a ' + fmtM(s.precio) + ': un kit x2/x3 reparte el cargo fijo de ML y sube el ticket.'));
    });
    var orden = { 'CRÍTICO': 0, 'URGENTE': 1, 'IMPORTANTE': 2, 'INFORMATIVO': 3 };
    alertas.sort(function (a, b) { return orden[a.nivel] - orden[b.nivel] || b.impacto - a.impacto; });
    hunter.sort(function (a, b) { return b.score - a.score; });
    return { evals: evals, alertas: alertas, hunter: hunter };
  }
  function q2(e) { return e && e.cantidades; }
  function op2(e, s, tipo, txt) { return { id: tipo.toLowerCase() + ':' + s.sku, tipo: tipo, sku: s.sku, nombre: s.titulo, score: e.score, decision: e.decision, texto: txt, gananciaMes: e.gananciaMes }; }
  function alerta(id, nivel, titulo, s, detalle, accion, impacto) {
    return { id: id, nivel: nivel, titulo: titulo, sku: s.sku, nombre: s.titulo, detalle: detalle, accion: accion, impacto: r2(num(impacto)) };
  }

  /* ------------------------------------------------------------------ */
  /* Negociación                                                           */
  /* ------------------------------------------------------------------ */
  function negociacion(e, prov, cfg, estrategia) {
    var objetivo = e.costoMaximo ? e.costoMaximo.recomendado : null;
    var actual = e.unitario ? e.unitario.mercaderia / e.unitario.q : null;
    var meta = objetivo != null && actual != null ? Math.min(actual * 0.9, objetivo) : objetivo;
    var vol = Math.max(e.cantidades.ideal || 0, e.cantidades.inicial || 0);
    var nombre = (prov && prov.nombre) || 'equipo comercial';
    var base = {
      prueba: 'Queremos hacer una primera compra de prueba de ' + e.cantidades.inicial + ' unidades y, si rota como esperamos, pasar a reposición mensual.',
      volumen: 'Estamos evaluando una compra de ' + vol + ' unidades con reposición mensual estimada de ' + Math.ceil(e.uMes || vol) + ' unidades.',
      contado: 'Podemos pagar de contado contra entrega si el precio refleja ese beneficio.',
      financiado: 'Nos interesa una condición de pago a 30/60 días para sostener una reposición constante.',
      reposicion: 'Buscamos un proveedor estable para reponer todos los meses; valoramos precio fijo por 90 días.',
      exclusividad: 'Si el precio es competitivo, podemos comprometer volumen a cambio de exclusividad en el canal online.',
      marca: 'Nos interesa desarrollar el producto con marca propia (packaging y logo BURDAH).'
    };
    var est = estrategia || (e.decision === 'COMPRAR PARA TESTEAR' ? 'prueba' : 'volumen');
    var msg = 'Hola ' + nombre + ', ¿cómo están? Somos BURDAH, e-commerce con operación diaria en Mercado Libre Argentina. ' + base[est] +
      ' ¿Nos podrían enviar su mejor precio mayorista' + (meta != null ? ' (nuestro objetivo es cerca de ' + fmtM(meta) + ' + IVA por unidad)' : '') +
      ', escalas de descuento por cantidad, disponibilidad, plazo de entrega y condiciones de pago? Muchas gracias.';
    return {
      estrategia: est, precioObjetivo: meta == null ? null : r2(meta), precioMaximo: objetivo, volumen: vol, mensaje: msg,
      poder: [e.uMes ? 'Demanda probada: ' + fmtN(e.uMes) + ' u/mes' : 'Demanda aún no probada (negociar compra de prueba)',
        'Reposición recurrente', prov && prov.alternativas ? prov.alternativas + ' proveedores alternativos' : 'Pedir 3 cotizaciones antes de cerrar']
    };
  }

  /* ------------------------------------------------------------------ */
  /* Informe diario                                                        */
  /* ------------------------------------------------------------------ */
  function informe(res, cfg, meta) {
    meta = meta || {};
    var ev = res.evals, com = ev.filter(function (e) { return e.decision === 'COMPRAR'; }), test = ev.filter(function (e) { return e.decision === 'COMPRAR PARA TESTEAR'; });
    var exc = ev.filter(function (e) { return e.score >= 90; });
    var mejores = ev.filter(function (e) { return e.unitario && e.uMes; }).sort(function (a, b) { return b.score - a.score || (b.gananciaMes || 0) - (a.gananciaMes || 0); }).slice(0, 5);
    var crit = res.alertas.filter(function (a) { return a.nivel === 'CRÍTICO' || a.nivel === 'URGENTE'; });
    var perd = ev.filter(function (e) { return e.unitario && e.unitario.bolsillo < 0 && e.uMes >= 2; });
    var lineas = [];
    lineas.push('BUENOS DÍAS. INFORME DE INTELIGENCIA COMERCIAL · ' + (meta.fecha || ''));
    lineas.push('Datos: ventas reales de Mercado Libre hasta ' + (meta.hasta || '—') + ' y costos de tus planillas.');
    lineas.push('Productos analizados: ' + fmtN(ev.length) + ' · Para comprar/reponer: ' + com.length + ' · Para testear: ' + test.length + ' · Excepcionales (≥90): ' + exc.length + '.');
    lineas.push('Alertas críticas/urgentes: ' + crit.length + ' · SKUs que venden con pérdida: ' + perd.length + ' (' + fmtM(perd.reduce(function (s, e) { return s - e.unitario.bolsillo * e.uMes; }, 0)) + '/mes).');
    mejores.forEach(function (e, i) {
      lineas.push((i + 1) + '. ' + e.nombre + ' [' + e.sku + '] → ' + e.decision + ' · score ' + e.score + ' · margen ' + fmtPct(e.unitario.margenNetoPct) + ' · ' + fmtN(e.uMes) + ' u/mes · ganancia ' + fmtM(e.gananciaMes) + '/mes · ' + e.motivo);
    });
    return { titulo: 'Informe del Director de Compras', lineas: lineas, analizados: ev.length, comprar: com.length, testear: test.length, excepcionales: exc.length, criticas: crit.length, perdidas: perd.length };
  }

  /* ------------------------------------------------------------------ */
  /* Formato                                                               */
  /* ------------------------------------------------------------------ */
  function fmtM(x) { if (!has(x)) return '—'; return (x < 0 ? '−$' : '$') + Math.abs(x).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function fmtPct(x) { if (!has(x)) return '—'; return x.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + '%'; }
  function fmtN(x) { if (!has(x)) return '—'; return x.toLocaleString('es-AR', { maximumFractionDigits: 1 }); }

  return { VERSION: VERSION, configBase: configBase, mergeConfig: mergeConfig, cargoFijo: cargoFijo, venta: venta,
    precioMinimo: precioMinimo, terminar99: terminar99, costoMaximo: costoMaximo, pronostico: pronostico, cantidades: cantidades,
    flujoLote: flujoLote, evaluar: evaluar, nivelScore: nivelScore, cartera: cartera, oportunidadDesdeSku: oportunidadDesdeSku,
    analizarCatalogo: analizarCatalogo, negociacion: negociacion, informe: informe, fmtM: fmtM, fmtPct: fmtPct, fmtN: fmtN, r2: r2 };
});

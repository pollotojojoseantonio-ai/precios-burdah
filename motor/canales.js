/* BURDAH · Motor de Compras — canales de venta más allá de Mercado Libre (funciones puras).
 * Tienda propia (Tiendanube / Shopify), mayorista B2B y viabilidad de reventa.
 * Navegador: window.MotorCanales (requiere window.MotorCompras). Node: require('./canales.js')(require('./engine.js')).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory;
  else root.MotorCanales = factory(root.MotorCompras);
})(typeof self !== 'undefined' ? self : this, function (M) {
  'use strict';
  var r2 = M.r2;
  var num = function (x) { return typeof x === 'number' && isFinite(x) ? x : 0; };

  /** Parámetros por defecto. Los marcados "supuesto" no son datos de BURDAH: hay que confirmarlos. */
  function configCanales() {
    return {
      tienda: { precioVsMLPct: -10, pasarelaPct: 4.39, plataformaPct: 0, marketingPct: 10, envioVendedor: 0,
        origen: { pasarelaPct: 'Mercado Pago (tu modelo 2026)', plataformaPct: 'supuesto: Tiendanube plan sin comisión', marketingPct: 'supuesto: costo de publicidad para atraer al comprador', precioVsMLPct: 'supuesto: 10% más barato que en ML' } },
      b2b: { margenObjetivoPct: 15, margenRevendedorPct: 15, cobroDias: 30, costoFinancieroMensualPct: 3, embalajePorUnidad: 0, fletePorUnidad: 0,
        escalas: [{ desde: 12, descuentoPct: 0 }, { desde: 50, descuentoPct: 5 }, { desde: 100, descuentoPct: 8 }], margenPisoPct: 8,
        origen: { costoFinancieroMensualPct: 'supuesto: costo del dinero por cobrar a plazo', escalas: 'supuesto: escalas de volumen a definir' } }
    };
  }

  /** Resultado por unidad vendiendo en la tienda propia a precio final P (con IVA). */
  function tienda(P, costo, cfg, cc) {
    var iva = cfg.fiscal.ivaPct / 100, k = iva / (1 + iva), t = cc.tienda;
    var pas = r2(P * t.pasarelaPct / 100), pla = r2(P * t.plataformaPct / 100), mkt = r2(P * t.marketingPct / 100), env = r2(num(t.envioVendedor));
    var ivaNeto = r2(P * k - (pas + pla + mkt + env) * k);
    var iibb = r2(P / (1 + iva) * cfg.fiscal.iibbPct / 100);
    var emb = r2(cfg.producto.embalaje), merc = r2(costo), estr = r2(costo * cfg.producto.estructuraPct / 100);
    var bolsillo = r2(P - pas - pla - mkt - env - ivaNeto - iibb - emb - merc - estr);
    return { canal: 'Tienda propia', P: r2(P), pasarela: pas, plataforma: pla, marketing: mkt, envio: env, ivaNeto: ivaNeto, iibb: iibb, embalaje: emb, mercaderia: merc, estructura: estr, bolsillo: bolsillo, margenNetoPct: P ? bolsillo / P * 100 : 0 };
  }

  /** Resultado por unidad vendiendo al por mayor a precio NETO pn (el IVA se factura aparte y no es ganancia). */
  function b2b(pn, costo, cfg, cc) {
    var b = cc.b2b;
    var iibb = r2(pn * cfg.fiscal.iibbPct / 100);
    var fin = r2(pn * (1 + cfg.fiscal.ivaPct / 100) * b.costoFinancieroMensualPct / 100 * b.cobroDias / 30);
    var emb = r2(num(b.embalajePorUnidad)), fle = r2(num(b.fletePorUnidad)), merc = r2(costo), estr = r2(costo * cfg.producto.estructuraPct / 100);
    var bolsillo = r2(pn - iibb - fin - emb - fle - merc - estr);
    return { canal: 'Mayorista', precioNeto: r2(pn), precioFinal: r2(pn * (1 + cfg.fiscal.ivaPct / 100)), iibb: iibb, financiero: fin, embalaje: emb, flete: fle, mercaderia: merc, estructura: estr, bolsillo: bolsillo, margenNetoPct: pn ? bolsillo / pn * 100 : 0 };
  }
  /** Precio neto mínimo para un margen dado (lineal en el precio). */
  function b2bPrecioPara(costo, margenPct, cfg, cc) {
    var a = b2b(0, costo, cfg, cc), z = b2b(10000, costo, cfg, cc);
    var pend = (z.bolsillo - a.bolsillo) / 10000, m = margenPct / 100;
    if (pend - m <= 0) return null;
    return Math.ceil((-a.bolsillo) / (pend - m) * 100) / 100;
  }
  /** Precio neto máximo al que un revendedor (RI, vende en ML a tu mismo precio) gana su margen objetivo. */
  function precioMaxReventa(Pml, s, cfg, cc) {
    var sinEstr = M.mergeConfig(cfg, { producto: { estructuraPct: 0 } });
    var c = M.costoMaximo(Pml, { costo: 0, comisionPct: s.comisionPct, envioAlto: s.envioAlto }, sinEstr, cc.b2b.margenRevendedorPct);
    return c ? c.porMargen : null;
  }

  /** Compara canales para un SKU del catálogo (e = evaluación del motor). */
  function compararSku(s, e, cfg, cc) {
    var u = e && e.unitario; if (!u || !s.costo) return null;
    var costo = u.mercaderia / u.q, Pml = u.P;
    var Pt = M.terminar99(Pml * (1 + cc.tienda.precioVsMLPct / 100));
    var ti = tienda(Pt, costo, cfg, cc);
    var pMin = b2bPrecioPara(costo, cc.b2b.margenObjetivoPct, cfg, cc), pMaxR = precioMaxReventa(Pml, s, cfg, cc);
    var viable = pMin != null && pMaxR != null && pMin <= pMaxR;
    var pB = pMin; // cobrás tu margen objetivo; la diferencia hasta el máximo de reventa es espacio para negociar
    var bb = pB != null ? b2b(pB, costo, cfg, cc) : null;
    var escalas = viable ? cc.b2b.escalas.map(function (x) {
      var p = r2(pB * (1 - x.descuentoPct / 100)); var r = b2b(p, costo, cfg, cc);
      return { desde: x.desde, precioNeto: p, precioFinal: r.precioFinal, margenNetoPct: r2(r.margenNetoPct), permitido: r.margenNetoPct >= cc.b2b.margenPisoPct };
    }) : [];
    return { sku: s.sku, nombre: s.titulo, uMes: e.uMes, ml: { P: Pml, bolsillo: u.bolsillo, margen: r2(u.margenNetoPct) }, tienda: ti,
      b2b: bb, b2bPrecioMinimo: pMin, b2bPrecioMaxReventa: pMaxR, b2bViable: viable, espacioNegociacion: viable ? r2(pMaxR - pMin) : null, escalas: escalas,
      mejorCanal: [['Mercado Libre', u.bolsillo], ['Tienda propia', ti.bolsillo]].sort(function (a, b) { return b[1] - a[1]; })[0][0] };
  }

  function compararCatalogo(catalogo, evalsPorSku, cfg, cc, minUMes) {
    var out = [];
    catalogo.forEach(function (s) { var e = evalsPorSku[s.sku]; if (!e || !(e.uMes >= (minUMes || 0))) return; var r = compararSku(s, e, cfg, cc); if (r) out.push(r); });
    return out.sort(function (a, b) { return (b.uMes || 0) - (a.uMes || 0); });
  }

  /** Lista de precios mayorista para enviar a clientes (SIN costos ni márgenes). */
  function listaMayoristaCSV(comp, cfg) {
    var head = ['SKU', 'Producto', 'Precio neto x12+', 'Precio final c/IVA x12+'];
    var esc = comp[0] ? comp.find(function (c) { return c.escalas.length; }) : null;
    var extra = esc ? esc.escalas.slice(1).map(function (x) { return 'Neto x' + x.desde + '+'; }) : [];
    var rows = comp.filter(function (c) { return c.b2bViable; }).map(function (c) {
      var base = c.escalas[0];
      return [c.sku, '"' + String(c.nombre || '').replace(/"/g, "'") + '"', fmtCsv(base.precioNeto), fmtCsv(base.precioFinal)].concat(c.escalas.slice(1).map(function (x) { return x.permitido ? fmtCsv(x.precioNeto) : ''; })).join(';');
    });
    return '﻿' + head.concat(extra).join(';') + '\n' + rows.join('\n') + '\n';
  }
  function fmtCsv(x) { return String(r2(x)).replace('.', ','); }

  /** Qué accesos hacen falta para cada canal o fuente. */
  function accesos() {
    return [
      { canal: 'Mercado Libre Argentina', estado: 'Listo para conectar', necesita: 'App de desarrollador de ML + 3 secretos en GitHub (guía enviada)', da: 'Ventas, stock, competencia, más vendidos, tendencias' },
      { canal: 'Tienda propia (Tiendanube)', estado: 'Calculado con supuestos', necesita: 'Si ya tenés tienda: token de API (Tiendanube → Mi cuenta → Aplicaciones → Crear app privada). Si no tenés, el comparador te dice si conviene abrirla.', da: 'Ventas y stock de la tienda; precios propios' },
      { canal: 'Shopify', estado: 'Calculado con supuestos', necesita: 'Token de Admin API (Shopify → Configuración → Apps → Desarrollar apps), sólo lectura', da: 'Ventas, stock y catálogo' },
      { canal: 'Mayorista / B2B', estado: 'Activo', necesita: 'Nada: usa tus costos. Para medir resultado real: exportar ventas mayoristas de Contabilium (puntos de venta 0009 y 0010)', da: 'Lista de precios con escalas y precio máximo de reventa' },
      { canal: 'Otros marketplaces (Frávega, Megatone, Coto Digital)', estado: 'Sin integrar', necesita: 'Alta como vendedor; cada uno tiene comisión y API propias. Pasame el tarifario y lo sumo al comparador', da: 'Margen por canal' },
      { canal: 'Proveedores de China (Alibaba, 1688, Made-in-China)', estado: 'Búsqueda asistida', necesita: 'Las plataformas no publican precios por API abierta y bloquean lectura automática. Lo viable: cotizaciones (RFQ) desde tu cuenta de Alibaba y cargar las respuestas en el motor (lista CSV/Excel)', da: 'Comparación de proveedores y costo puesto en depósito' },
      { canal: 'Importación directa', estado: 'Activo (calculadora)', necesita: 'Posición arancelaria (NCM) y derechos de cada producto, de tu despachante', da: 'Costo puesto en depósito separado del crédito fiscal' },
      { canal: 'Latinoamérica (ML México, Chile, Colombia)', estado: 'Preparado', necesita: 'La misma app de desarrollador de ML sirve para otros países si abrís cuenta allá; hacen falta tarifas locales e impuestos de cada país', da: 'Comparar precios y demanda entre países' }
    ];
  }

  return { configCanales: configCanales, tienda: tienda, b2b: b2b, b2bPrecioPara: b2bPrecioPara, precioMaxReventa: precioMaxReventa, compararSku: compararSku, compararCatalogo: compararCatalogo, listaMayoristaCSV: listaMayoristaCSV, accesos: accesos };
});

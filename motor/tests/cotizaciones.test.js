'use strict';
const M = require('../engine.js'), A = require('../analisis.js')(M), Q = require('../cotizaciones.js')(M, A), assert = require('assert');
let ok = 0; const t = (n, f) => { f(); ok++; console.log('✓', n); };
const cfg = M.configBase(), op = Q.opciones();
const s = { sku: 'X1', titulo: 'Producto X', costo: 5000, hoja: 'H1', precio: 29999, comisionPct: 14, envioAlto: 9000 };
const e = { uMes: 60 };
const prov = [{ nombre: 'Buena SA', calif: 'A', verif: { cuit: true, factura: true } }, { nombre: 'Mala SRL', calif: 'E', verif: {} }];

t('Lee CSV con punto y coma, coma decimal y alias de columnas', () => {
  const r = Q.leerCSV('﻿SKU;Proveedor;Precio;Moneda;MOQ;IVA incluido\nx1;Buena SA;4.840,00;ARS;24;si\nx1;China Co;1,25;USD;500;\n');
  assert.deepStrictEqual(r.errores, []);
  assert.strictEqual(r.filas.length, 2);
  assert.strictEqual(r.filas[0].precio, 4840); assert.strictEqual(r.filas[0].ivaIncluido, true); assert.strictEqual(r.filas[0].sku, 'X1');
  assert.strictEqual(r.filas[1].precio, 1.25); assert.strictEqual(r.filas[1].origen, 'importacion');
});
t('Costo puesto: IVA incluido se descuenta, coeficiente multiplica FOB, importación sin NCM queda incompleta', () => {
  assert.strictEqual(Q.costoPuesto({ precio: 6050, moneda: 'ARS', origen: 'local', ivaIncluido: true }, cfg, op).costo, 5000);
  assert.strictEqual(Q.costoPuesto({ precio: 1.25, moneda: 'USD', origen: 'importacion', coeficiente: 3868.24 }, cfg, op).costo, 4835.3);
  const inc = Q.costoPuesto({ precio: 1.25, moneda: 'USD', origen: 'importacion' }, cfg, op);
  assert.strictEqual(inc.costo, null); assert.ok(inc.faltan.length >= 2);
});
t('Compara: elige la mejor confiable, descarta proveedor E y calcula ahorro contra el costo actual', () => {
  const qs = [
    { sku: 'X1', proveedor: 'Buena SA', precio: 4500, moneda: 'ARS', origen: 'local', moq: 24, entregaDias: 7, pagoDias: 30 },
    { sku: 'X1', proveedor: 'Mala SRL', precio: 3000, moneda: 'ARS', origen: 'local', moq: 24 },
    { sku: 'X1', proveedor: 'Sin registrar', precio: 4800, moneda: 'ARS', origen: 'local', moq: 2000 }];
  const [g] = Q.comparar(qs, [s], { X1: e }, cfg, op, prov);
  assert.strictEqual(g.mejor.q.proveedor, 'Buena SA');
  assert.strictEqual(g.mejor.ahorroUnidad, 500);
  const b0 = M.venta(29999, { costo: 5000, q: 1, logistica: 'colecta', comisionPct: 14, envioAlto: 9000 }, cfg).bolsillo;
  assert.strictEqual(g.mejor.ahorroMes, M.r2((g.mejor.bolsillo - b0) * 60));
  assert.ok(g.mejor.ahorroMes > 500 * 60, 'el ahorro incluye la estructura sobre costo');
  assert.strictEqual(g.cotizaciones.find(x => x.q.proveedor === 'Mala SRL').estado, 'descartada');
  const sr = g.cotizaciones.find(x => x.q.proveedor === 'Sin registrar');
  assert.ok(sr.riesgos.some(r => /no registrado/.test(r)) && sr.riesgos.some(r => /días de venta/.test(r)));
  assert.ok(/Comprar a Buena SA/.test(g.recomendacion));
});
t('Costo financiero: pagar a plazo cuesta menos que pagar por adelantado', () => {
  const base = { sku: 'X1', proveedor: 'Buena SA', precio: 4500, moneda: 'ARS', origen: 'local', moq: 24, entregaDias: 7 };
  const contado = Q.evaluar(Object.assign({}, base, { anticipoPct: 100 }), s, e, cfg, op, prov);
  const plazo = Q.evaluar(Object.assign({}, base, { pagoDias: 60 }), s, e, cfg, op, prov);
  assert.ok(contado.financiero > plazo.financiero);
  assert.strictEqual(contado.bolsilloAjustado, M.r2(contado.bolsillo - contado.financieroUnidad));
});
t('RFQ: texto sin costos de venta, objetivo FOB con coeficiente y planilla importable', () => {
  const it = [{ sku: 'X1', nombre: 'Producto X', cantidad: 180, objetivo: 4835.3 }];
  const txt = Q.rfqTexto(it, { idioma: 'en', origen: 'importacion', coeficiente: 3868.24, conObjetivo: true });
  assert.ok(/USD 1\.25 FOB/.test(txt) && !/29999|29\.999/.test(txt));
  const csv = Q.rfqCSV(it, { origen: 'importacion', coeficiente: 3868.24 });
  const r = Q.leerCSV(csv.replace('";;;USD', '";Fab;1,1;USD'));
  assert.deepStrictEqual(r.errores, []); assert.strictEqual(r.filas[0].coeficiente, 3868.24);
});
console.log(ok + ' pruebas de cotizaciones OK');

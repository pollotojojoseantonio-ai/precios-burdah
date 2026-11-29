'use strict';
const M = require('../engine.js'), A = require('../analisis.js')(M), assert = require('assert');
let ok = 0; const t = (n, f) => { f(); ok++; console.log('✓', n); };
const cfg = M.configBase();
t('calendario: Día del Padre 2027 = 20/06, Día de la Madre 2027 = 17/10, Black Friday 2026 = 27/11', () => {
  const ev = A.eventos(new Date('2026-11-01T00:00:00Z'), 400);
  assert.strictEqual(ev.find(e => e.nombre === 'Día del Padre').fecha, '2027-06-20');
  assert.strictEqual(ev.find(e => e.nombre === 'Día de la Madre' && e.fecha > '2027').fecha, '2027-10-17');
  assert.strictEqual(ev.find(e => e.nombre === 'Black Friday').fecha, '2026-11-27');
});
t('importación: separa costo de crédito fiscal y cierra', () => {
  const r = A.importacion({ fobUSD: 2, unidades: 1000, fleteUSD: 300, seguroPct: 1, derechoPct: 20, tasaEstadisticaPct: 3, ivaPct: 21, ivaAdicionalPct: 20, gananciasPct: 6, iibbPct: 2.5, despachantePct: 1, gastosLocalesARS: 200000, tc: 1500 });
  // CIF = 2000 + 300 + 23 = 2323; derechos 464,6; tasa 69,69; desp 23,23 → costo USD 2880,52 → ARS 4.320.780 + 200.000
  assert.strictEqual(r.cifUSD, 2323); assert.strictEqual(r.costoTotalARS, 4520780); assert.strictEqual(r.costoUnitarioARS, 4520.78);
  const d = r.recuperableDetalle; assert.strictEqual(r.recuperableARS, M.r2(d.iva + d.ivaAdicional + d.ganancias + d.iibb)); assert.ok(Math.abs(r.recuperableARS - (2323 + 464.6 + 69.69) * 0.495 * 1500) < 0.05);
  assert.strictEqual(r.cajaTotalARS, M.r2(r.costoTotalARS + r.recuperableARS));
});
t('estacionalidad: detecta pico de diciembre y estima capital', () => {
  const cat = [{ sku: 'X', titulo: 'X', familia: 'HOG', costo: 1000, precio: 9999, u30: 20, u90: 60, u90prev: 60, meses: [100, 20, 20, 20, 20, 20, 20, 20, 20, 20, 20, 20] }];
  const ev = M.analizarCatalogo(cat, cfg).evals; const por = { X: ev[0] };
  const s = A.estacionalidad(cat, ['2025-12', '2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11'], 11, cfg, por);
  assert.strictEqual(s.items.length, 1); assert.ok(s.items[0].indice > 3); assert.ok(s.items[0].capital > 0);
});
t('proyección vs realidad: mide unidades reales desde la compra', () => {
  const r = A.proyeccionVsReal([{ t: '2026-11-01T12:00:00Z', id: 'sku:X', nombre: 'X', decision: 'Compré', cantidad: 100, proyeccion: { uMes: 30, margenNetoPct: 20 } }],
    { X: { '2026-10-30': 50, '2026-11-05': 20, '2026-11-20': 25 } }, new Date('2026-12-01T12:00:00Z'), {});
  assert.strictEqual(r.filas[0].vendidas, 45); assert.strictEqual(r.filas[0].uMesReal, 45); assert.strictEqual(r.filas[0].errorPct, 50); assert.strictEqual(r.medidas, 1);
});
t('auditor: costo mayor al precio y comisión atípica', () => {
  const cat = [{ sku: 'A', titulo: 'A', familia: 'X', costo: 20000, precio: 9999, u30: 5, u90: 9, u90prev: 0, comisionPct: 25, hoja: 'h' }];
  const ev = M.analizarCatalogo(cat, cfg).evals; const r = A.auditarDatos(cat, { A: ev[0] });
  assert.ok(r.find(x => x.tipo === 'Costo mayor al precio neto')); assert.ok(r.find(x => x.tipo === 'Comisión atípica'));
});
t('precio óptimo: con demanda poco sensible conviene subir, con muy sensible bajar, sin salir del rango probado', () => {
  const base = { sku: 'E', titulo: 'E', familia: 'X', costo: 2000, precio: 12000, u30: 60, u90: 180, u90prev: 170, meses: [] };
  const ev = M.analizarCatalogo([base], cfg).evals[0];
  const sube = A.precioOptimo(Object.assign({ elast: { b: -0.5, r2: 0.6, n: 30, pMin: 9000, pMax: 14500 } }, base), ev, cfg);
  assert.strictEqual(sube.direccion, 'subir'); assert.ok(sube.precioOptimo <= 14500 + 99 && sube.precioOptimo <= 12000 * 1.2 + 99); assert.ok(sube.mejora > 0);
  const baja = A.precioOptimo(Object.assign({ elast: { b: -5, r2: 0.6, n: 30, pMin: 9000, pMax: 14500 } }, base), ev, cfg);
  assert.strictEqual(baja.direccion, 'bajar'); assert.ok(baja.precioOptimo >= 9000);
  assert.strictEqual(A.precioOptimo(Object.assign({ elast: { b: -2, r2: 0.1, n: 30, pMin: 9000, pMax: 14500 } }, base), ev, cfg), null);
});
console.log(`\n${ok} pruebas de análisis OK`);

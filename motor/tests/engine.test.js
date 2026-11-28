/* Pruebas del motor: node motor/tests/engine.test.js */
'use strict';
const M = require('../engine.js');
const assert = require('assert');
let ok = 0; const t = (n, f) => { f(); ok++; console.log('✓', n); };
const cfg = M.configBase();

// Oráculo: fórmula de la calculadora ¿Lo compro? (validada contra ventas reales el 27/11/2026)
const S = { com: 14, cuotas: 0, cf1: 1370, cf2: 2860, cf3: 4020, envAlto: 8890, bonAlta: 899, estr: 13.96, emb: 90.92, iibb: 4.67 };
const FLEX = { caba: { bon: 4990, jmk: 2960 }, c1: { bon: 6990, jmk: 6050 }, c2: { bon: 8990, jmk: 7990 }, c3: { bon: 10490, jmk: 7990 } };
const r2 = x => Math.round((x + Number.EPSILON * Math.sign(x)) * 100) / 100;
function calc(P, c, q, mode, S) {
  const bruto = r2(P * q), alta = P >= 33000; const cf = P < 15000 ? S.cf1 : P < 24000 ? S.cf2 : P < 33000 ? S.cf3 : 0;
  const com = r2(bruto * S.com / 100), cuo = r2(bruto * S.cuotas / 100), fijo = r2(cf * q); const cargos = r2(com + cuo + fijo);
  let ingEnv = 0, cosEnv = 0; if (mode === 'colecta') { cosEnv = alta ? S.envAlto : 0; } else { const f = FLEX[mode]; ingEnv = alta ? S.bonAlta : f.bon; cosEnv = f.jmk; }
  const ivaNeto = r2(bruto * 0.21 / 1.21 + ingEnv * 0.21 / 1.21 - cargos * 0.21 / 1.21 - cosEnv * 0.21 / 1.21);
  const iibb = r2((bruto / 1.21 + ingEnv / 1.21) * S.iibb / 100); const emb = r2(S.emb * q), merc = r2(c * q), estr = r2(c * q * S.estr / 100);
  return r2(bruto + ingEnv - cargos - cosEnv - ivaNeto - iibb - emb - merc - estr);
}

t('venta() coincide al centavo con la calculadora ¿Lo compro? en 5.000 casos al azar', () => {
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const modos = ['colecta', 'caba', 'c1', 'c2', 'c3'];
  for (let i = 0; i < 5000; i++) {
    const P = Math.round(1000 + rnd() * 80000), c = r2(100 + rnd() * 20000), q = 1 + Math.floor(rnd() * 4), m = modos[i % 5];
    const a = M.venta(P, { costo: c, q, logistica: m }, cfg).bolsillo, b = calc(P, c, q, m, S);
    assert.ok(Math.abs(a - b) <= 0.02, `P=${P} c=${c} q=${q} ${m}: motor ${a} vs calc ${b}`);
  }
});

t('las partes suman el bruto al centavo', () => {
  const v = M.venta(24999, { costo: 4321.55, q: 2, logistica: 'c1' }, cfg);
  const suma = r2(v.cargos + v.publicidad + v.costoEnvio + v.cadete + v.full + v.ivaNeto + v.iibb + v.embalaje + v.mercaderia + v.devoluciones + v.estructura + v.bolsillo - v.ingresoEnvio);
  assert.strictEqual(suma, v.bruto);
});

t('IVA de compra no entra en la ganancia económica (costo neto)', () => {
  const a = M.venta(10000, { costo: 2000 }, cfg), b = M.venta(10000, { costo: 2000 * 1.21 }, cfg);
  assert.ok(a.bolsillo - b.bolsillo > 400); // tratar el IVA como costo baja ~$420 + estructura
});

t('Flex CABA FB0635 a $6.599 con comisión real 18,74% ≈ $3.330 (validación 27/11)', () => {
  const v = M.venta(6599, { costo: 972.99, logistica: 'caba', comisionPct: 18.74 }, cfg);
  assert.ok(Math.abs(v.bolsillo - 3330) < 2, String(v.bolsillo));
});

t('costoMaximo() da exactamente el margen objetivo', () => {
  const op = { costo: 0, logistica: 'colecta' }; const cm = M.costoMaximo(19999, op, cfg, 10);
  const v = M.venta(19999, { costo: cm.porMargen, logistica: 'colecta' }, cfg);
  assert.ok(Math.abs(v.margenNetoPct - 10) < 0.01, String(v.margenNetoPct));
  assert.strictEqual(cm.porMultiplo, r2(19999 / 6));
});

t('precioMinimo() es el menor precio sin pérdida', () => {
  const op = { costo: 5000, logistica: 'colecta' }; const p = M.precioMinimo(r => r.bolsillo >= 0, op, cfg);
  assert.ok(M.venta(p, op, cfg).bolsillo >= 0 && M.venta(p - 1, op, cfg).bolsillo < 0);
});

t('cantidades(): punto de reposición, ideal y estados', () => {
  const q = M.cantidades({ uMes: 90, stock: 20, moq: 10 }, cfg); // 3/día, lead 30, SS 10 días
  assert.strictEqual(q.puntoReposicion, 120); assert.strictEqual(q.estado, 'reponer-ahora');
  assert.strictEqual(q.ideal, Math.ceil(3 * 75 + 30 - 20));
  assert.strictEqual(M.cantidades({ uMes: 30, stock: 0 }, cfg).estado, 'agotado');
  assert.strictEqual(M.cantidades({ uMes: 3, stock: 50 }, cfg).estado, 'exceso');
  assert.strictEqual(M.cantidades({ uMes: null, moq: 40 }, cfg).inicial, 40);
});

t('flujoLote(): desembolso = mercadería + IVA y recupera cuando vende todo', () => {
  const f = M.flujoLote({ Q: 60, costo: 3000, P: 15999, uMes: 60, leadDias: 0 }, cfg);
  assert.strictEqual(f.inversionMercaderia, 180000); assert.strictEqual(f.ivaCompra, 37800);
  assert.ok(f.desembolsoMaximo >= 217800 - 1); assert.ok(f.diasRecupero > 10 && f.diasRecupero < 60, String(f.diasRecupero));
  assert.strictEqual(f.unidadesVendidas, 60);
  const sinIva = M.flujoLote({ Q: 60, costo: 3000, P: 15999, uMes: 60, leadDias: 0, ivaCompraRecuperable: true }, M.mergeConfig(cfg, { fiscal: { mesesRecuperoIva: 1 } }));
  assert.ok(sinIva.cajaFinal > f.cajaFinal);
});

t('evaluar(): producto rentable con demanda real → COMPRAR', () => {
  const e = M.evaluar({ id: 'a', nombre: 'Test', tipo: 'catalogo', costo: { v: 2500, calidad: 'VERIFICADO' }, precio: { v: 14999, calidad: 'VERIFICADO' },
    historial: { u30: 120, u90: 330, u90prev: 250 }, proveedor: { calif: 'A', moq: 50 } }, M.mergeConfig(cfg, { capital: { disponible: 10000000 } }));
  assert.strictEqual(e.decision, 'COMPRAR', e.motivo + ' score ' + e.score);
  assert.ok(e.score >= 75 && e.score <= 100); assert.strictEqual(e.escenarios.length, 3);
});

t('evaluar(): costo apenas alto → NEGOCIAR; muy alto → DESCARTAR', () => {
  const base = { id: 'b', nombre: 'X', tipo: 'nuevo', _: 0, precio: { v: 12000, calidad: 'VERIFICADO' }, uMesManual: { v: 40, calidad: 'ESTIMADO' } };
  const cm = M.costoMaximo(12000, { costo: 0 }, cfg);
  assert.strictEqual(M.evaluar(Object.assign({ costo: { v: cm.porMargen * 1.15 } }, base), cfg).decision, 'NEGOCIAR PRECIO');
  // margen OK pero no cumple la regla 6× (sólo productos nuevos)
  const e6 = M.evaluar(Object.assign({ costo: { v: cm.porMultiplo * 1.2 } }, base), cfg);
  assert.strictEqual(e6.decision, 'NEGOCIAR PRECIO', e6.motivo);
  assert.strictEqual(M.evaluar(Object.assign({ costo: { v: cm.porMargen * 3 } }, base), cfg).decision, 'DESCARTAR');
});

t('evaluar(): sin demanda → TESTEAR o REVISAR, y lista lo que falta', () => {
  const e = M.evaluar({ id: 'c', nombre: 'Y', tipo: 'nuevo', costo: { v: 1500 }, precio: { v: 12999 } }, cfg);
  assert.ok(['COMPRAR PARA TESTEAR', 'REVISAR'].includes(e.decision)); assert.ok(e.datosFaltantes.some(x => /Demanda/.test(x)));
  assert.strictEqual(M.evaluar({ id: 'd', nombre: 'Z', tipo: 'nuevo' }, cfg).decision, 'REVISAR');
});

t('importación sin revisión regulatoria nunca da COMPRAR', () => {
  const e = M.evaluar({ id: 'i', nombre: 'Imp', tipo: 'nuevo', costo: { v: 1000 }, precio: { v: 14999 }, uMesManual: { v: 200 }, importacion: true }, cfg);
  assert.ok(!/COMPRAR/.test(e.decision), e.decision);
});

t('cartera(): respeta capital, reserva y tope por producto', () => {
  const c2 = M.mergeConfig(cfg, { capital: { disponible: 2000000 } });
  const evs = [1, 2, 3, 4, 5].map(i => M.evaluar({ id: 'p' + i, nombre: 'P' + i, familia: i < 4 ? 'HOG' : 'REL', tipo: 'catalogo', costo: { v: 2000 + i * 300 }, precio: { v: 14999 },
    historial: { u30: 100 * i, u90: 280 * i, u90prev: 250 * i }, proveedor: { calif: 'A' } }, c2));
  const k = M.cartera(evs, c2);
  assert.ok(k.asignado <= 2000000 * 0.9 + 0.01, String(k.asignado));
  k.items.forEach(x => assert.ok(x.capital <= 300000 + 0.01, x.capital));
  assert.ok(k.items.length > 0);
  assert.ok(M.cartera(evs, cfg).error);
});

t('analizarCatalogo(): alerta de pérdida y orden por nivel', () => {
  const cat = [{ sku: 'A1', titulo: 'Pierde', familia: 'HOG', costo: 9000, precio: 12000, u30: 30, u90: 80, u90prev: 70, meses: [] },
    { sku: 'B1', titulo: 'Sin costo', familia: 'HOG', costo: null, precio: 9999, u30: 10, u90: 30, u90prev: 20, meses: [] }];
  const r = M.analizarCatalogo(cat, cfg);
  assert.ok(r.alertas.find(a => a.id === 'perdida:A1')); assert.ok(r.alertas.find(a => a.id === 'sincosto:B1'));
  assert.strictEqual(r.alertas[r.alertas.length - 1].nivel, 'INFORMATIVO');
});

t('negociacion(): mensaje con precio objetivo ≤ máximo', () => {
  const e = M.evaluar({ id: 'n', nombre: 'N', tipo: 'nuevo', costo: { v: 3000 }, precio: { v: 14999 }, uMesManual: { v: 50 } }, cfg);
  const n = M.negociacion(e, { nombre: 'Proveedor' }, cfg);
  assert.ok(n.precioObjetivo <= n.precioMaximo); assert.ok(/BURDAH/.test(n.mensaje));
});

console.log(`\n${ok} pruebas OK`);

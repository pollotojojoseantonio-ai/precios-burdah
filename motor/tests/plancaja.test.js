'use strict';
const M = require('../engine.js'), PC = require('../plancaja.js')(M), assert = require('assert');
let ok = 0; const t = (n, f) => { f(); ok++; console.log('✓', n); };
const cfg = M.configBase();
const lote = (id, prio, extra) => Object.assign({ id: id, sku: id, nombre: id, Q: 60, costo: 4000, P: 24999, uMes: 30, comisionPct: 14, envioAlto: 9000, leadDias: 20, pagoDias: 0, prioridad: prio }, extra || {});

t('Un lote: la caja final coincide con flujoLote', () => {
  const l = lote('A', 1);
  const p = PC.planificar([l], cfg, { horizonte: 120 });
  const f = M.flujoLote({ Q: 60, costo: 4000, P: 24999, uMes: 30, logistica: 'colecta', comisionPct: 14, envioAlto: 9000, leadDias: 20, pagoDias: 0 }, cfg);
  assert.ok(Math.abs(p.cajaFinal - f.cajaFinal) < 0.05, p.cajaFinal + ' vs ' + f.cajaFinal);
  assert.ok(Math.abs(p.necesidadMaxima - f.desembolsoMaximo) < 0.05);
});
t('Las semanas suman por rubro lo mismo que la caja', () => {
  const p = PC.planificar([lote('A', 2), lote('B', 1, { pagoDias: 30 })], cfg, {});
  const tot = p.semanas.reduce((a, w) => a + w.proveedor + w.cobrosML + w.gastosVenta + w.impuestos + w.ivaRecupero, 0);
  assert.ok(Math.abs(tot - p.cajaFinal) < 0.5);
  assert.strictEqual(p.items.length, 2); assert.ok(p.items.every(x => x.dia === 0));
});
t('Con capital: nunca baja de la reserva, escalona y deja afuera lo que no entra', () => {
  const inv = M.r2(60 * 4000 * 1.21);
  const cands = [lote('A', 3), lote('B', 2), lote('C', 1)];
  const p = PC.planificar(cands, cfg, { capital: inv * 1.5, reservaPct: 0, horizonte: 120 });
  assert.ok(p.cajaMinima >= -0.01, 'caja mínima ' + p.cajaMinima);
  assert.strictEqual(p.items[0].sku, 'A'); assert.strictEqual(p.items[0].dia, 0);
  assert.ok(p.items.some(x => x.dia > 0), 'algo se pide más adelante');
  const chico = PC.planificar(cands, cfg, { capital: inv * 0.5, horizonte: 60 });
  assert.strictEqual(chico.items.length, 0); assert.strictEqual(chico.sinLugar.length, 3);
});
console.log(ok + ' pruebas del plan de caja OK');

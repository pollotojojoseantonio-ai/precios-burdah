'use strict';
const M = require('../engine.js'), C = require('../canales.js')(M), assert = require('assert');
let ok = 0; const t = (n, f) => { f(); ok++; console.log('✓', n); };
const cfg = M.configBase(), cc = C.configCanales();
t('B2B: el precio mínimo da exactamente el margen objetivo y las partes cierran', () => {
  const p = C.b2bPrecioPara(3000, 15, cfg, cc), r = C.b2b(p, 3000, cfg, cc);
  assert.ok(Math.abs(r.margenNetoPct - 15) < 0.01, r.margenNetoPct);
  assert.strictEqual(M.r2(r.iibb + r.financiero + r.embalaje + r.flete + r.mercaderia + r.estructura + r.bolsillo), r.precioNeto);
});
t('Tienda propia: las partes cierran con el precio', () => {
  const r = C.tienda(13499, 3000, cfg, cc);
  assert.strictEqual(M.r2(r.pasarela + r.plataforma + r.marketing + r.envio + r.ivaNeto + r.iibb + r.embalaje + r.mercaderia + r.estructura + r.bolsillo), r.P);
});
t('Reventa: a precio máximo el revendedor gana su margen en ML', () => {
  const s = { sku: 'A', comisionPct: 14 }; const pm = C.precioMaxReventa(19999, s, cfg, cc);
  const v = M.venta(19999, { costo: pm, comisionPct: 14 }, M.mergeConfig(cfg, { producto: { estructuraPct: 0 } }));
  assert.ok(Math.abs(v.margenNetoPct - 15) < 0.01);
});
t('compararSku: viable sólo si tu precio mínimo ≤ máximo de reventa; escalas respetan el piso', () => {
  const s = { sku: 'A', titulo: 'A', familia: 'X', costo: 2000, precio: 14999, u30: 50, u90: 150, u90prev: 140, comisionPct: 14 };
  const e = M.analizarCatalogo([s], cfg).evals[0]; const r = C.compararSku(s, e, cfg, cc);
  assert.strictEqual(r.b2bViable, true); assert.ok(r.espacioNegociacion > 0); assert.strictEqual(r.escalas.length, 3);
  const caro = Object.assign({}, s, { costo: 9000 }); const r2 = C.compararSku(caro, M.analizarCatalogo([caro], cfg).evals[0], cfg, cc);
  assert.strictEqual(r2.b2bViable, false);
  const csv = C.listaMayoristaCSV([r, r2], cfg); assert.ok(csv.includes('A;') && !/costo|margen/i.test(csv));
});
console.log(`\n${ok} pruebas de canales OK`);

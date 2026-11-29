'use strict';
const M = require('../engine.js'), IV = require('../investigar.js')(M), assert = require('assert');
let ok = 0; const t = (n, f) => { f(); ok++; console.log('✓', n); };
const cfg = M.configBase();
const base = () => ({
  producto: { nombre: 'Organizador de cubiertos bambú', descripcion: 'x', busqueda: 'organizador cubiertos bambu' },
  mercado: { publicaciones: [{ titulo: 'A', precio: 15999, vendidos: '+100', url: 'u1', oficial: false }, { titulo: 'B', precio: 18999, vendidos: '', url: 'u2', oficial: false }, { titulo: 'C', precio: 21999, vendidos: '+50', url: 'u3', oficial: true }, { titulo: 'D', precio: null, vendidos: '', url: 'u4', oficial: false }],
    vendedoresAprox: 25, senalesDemanda: 's', uMesEstimadas: 40, baseEstimacion: 'b' },
  proveedores: [{ sitio: 'alibaba.com', titulo: 'p', moneda: 'USD', precioMin: 0.6, precioMax: 1.0, moq: 500, conIva: false, url: 'a1' }],
  importacion: { ncm: '4419.90', derechoPct: 20, requisitos: [], pesoKg: 0.4, volumenM3: 0.002 },
  riesgos: [], confianza: 'media', resumen: 'r'
});

t('Mediana de precios ignora publicaciones sin precio; FOB × coeficiente da el costo', () => {
  const n = IV.aNumeros(base(), cfg, { coeficiente: 3868.24 });
  assert.deepStrictEqual(n.precios, { min: 15999, mediana: 18999, max: 21999, n: 3 });
  assert.strictEqual(n.costo.v, M.r2(0.8 * 3868.24)); assert.strictEqual(n.costo.fobUSD, 0.8);
  assert.strictEqual(n.raw.precio, 18999); assert.strictEqual(n.raw.importacion, true); assert.deepStrictEqual(n.faltan, []);
  assert.strictEqual(n.limites.costoMax6x, M.r2(18999 / 6));
  assert.strictEqual(n.limites.fobMax6x, M.r2(M.r2(18999 / 6) / 3868.24));
});
t('Mayorista local con IVA: se descuenta el IVA y tiene prioridad sobre el FOB', () => {
  const d = base(); d.proveedores.push({ sitio: 'Mayorista Once', titulo: 'p', moneda: 'ARS', precioMin: 3630, precioMax: null, moq: 12, conIva: true, url: 'l1' });
  const n = IV.aNumeros(d, cfg, { coeficiente: 3868.24 });
  assert.strictEqual(n.costo.v, 3000); assert.strictEqual(n.raw.importacion, false); assert.strictEqual(n.raw.moq, 12);
});
t('Sin coeficiente ni precio de ML: marca lo que falta y no inventa costo', () => {
  const d = base(); d.mercado.publicaciones = [];
  const n = IV.aNumeros(d, cfg, {});
  assert.strictEqual(n.costo, null); assert.strictEqual(n.precios, null); assert.strictEqual(n.raw.costo, '');
  assert.ok(n.faltan.some(f => /precio de venta/.test(f)) && n.faltan.some(f => /coeficiente/.test(f)));
});
t('El veredicto lo da el motor: producto nuevo bajo 6× no se compra', () => {
  const d = base(); d.proveedores[0].precioMin = 1.5; d.proveedores[0].precioMax = 1.5; // costo ~5.802 vs precio 18.999 = 3,3×
  const n = IV.aNumeros(d, cfg, { coeficiente: 3868.24 });
  const o = { id: 'n:t', tipo: 'nuevo', nombre: 'x', costo: { v: n.costo.v, calidad: 'ESTIMADO' }, precio: { v: n.raw.precio, calidad: 'ESTIMADO' }, uMesManual: { v: 40, calidad: 'INFERIDO' }, proveedor: {}, importacion: true };
  const e = M.evaluar(o, cfg);
  assert.ok(e.decision !== 'COMPRAR' && e.decision !== 'COMPRAR PARA TESTEAR', e.decision);
});
t('Esquema de salida estricto: todos los objetos cierran propiedades y las piden todas', () => {
  (function walk(s) {
    if (s.type === 'object') { assert.strictEqual(s.additionalProperties, false); assert.deepStrictEqual(s.required.slice().sort(), Object.keys(s.properties).sort()); Object.values(s.properties).forEach(walk); }
    if (s.type === 'array') walk(s.items);
    if (s.anyOf) s.anyOf.forEach(walk);
  })(IV.ESQUEMA);
});
console.log(ok + ' pruebas de investigación OK');

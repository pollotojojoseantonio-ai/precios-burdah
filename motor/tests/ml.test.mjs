// Prueba del conector de ML con una API simulada (no toca Mercado Libre): node motor/tests/ml.test.mjs
import assert from 'node:assert';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crearCliente, sincronizar, sumarOrdenes, recalcularDesdeDiario, stockPorSku } from '../agentes/ml.mjs';
import { descifrar } from '../agentes/cifrado.mjs';

const env = { ML_CLIENT_ID: '123', ML_CLIENT_SECRET: 'secreto-de-prueba-xyz', MOTOR_CLAVE: 'clave-de-prueba-1234' };
const tokenFile = join(tmpdir(), 'ml-token-test.enc'); rmSync(tokenFile, { force: true });
let refreshUsados = [], n = 0;
const R = (o, st = 200) => ({ ok: st < 400, status: st, json: async () => o, text: async () => JSON.stringify(o) });
async function fakeFetch(url, opt = {}) {
  const u = new URL(url); const p = u.pathname;
  if (p === '/oauth/token') { const b = new URLSearchParams(opt.body); if (b.get('grant_type') === 'refresh_token') refreshUsados.push(b.get('refresh_token')); n++; return R({ access_token: 'AT' + n, refresh_token: 'RT' + n, user_id: 999, expires_in: 21600, scope: 'offline_access read' }); }
  assert.ok(/^Bearer AT\d+$/.test(opt.headers.authorization));
  if (p === '/orders/search') { const off = +u.searchParams.get('offset'); const all = [
      { id: 1, status: 'paid', date_created: '2026-11-28T10:00:00.000-03:00', order_items: [{ item: { id: 'MLA1', seller_sku: 'AAA1', title: 'Prod A nuevo' }, quantity: 2, unit_price: 15999, sale_fee: 2239.86 }] },
      { id: 2, status: 'cancelled', date_created: '2026-11-28T11:00:00.000-03:00', order_items: [{ item: { id: 'MLA1', seller_sku: 'AAA1' }, quantity: 5, unit_price: 15999 }] },
      { id: 3, status: 'paid', date_created: '2026-11-28T12:00:00.000-03:00', order_items: [{ item: { id: 'MLA9', seller_custom_field: 'ZZZ9' }, quantity: 1, unit_price: 9999 }] }];
    return R({ paging: { total: all.length }, results: all.slice(off, off + 50) }); }
  if (p === '/users/999/items/search') return R(u.searchParams.get('scroll_id') ? { results: [] } : { results: ['MLA1', 'MLA2'], scroll_id: 's1' });
  if (p === '/items') return R([{ code: 200, body: { id: 'MLA1', price: 15999, available_quantity: 40, seller_custom_field: 'AAA1', catalog_product_id: 'MLA_P1', category_id: 'MLA1000', shipping: { logistic_type: 'fulfillment' } } },
    { code: 200, body: { id: 'MLA2', price: 8000, category_id: 'MLA1000', variations: [{ available_quantity: 3, seller_custom_field: 'BBB1' }, { available_quantity: 4, attributes: [{ id: 'SELLER_SKU', value_name: 'bbb 2' }] }] } }]);
  if (p === '/products/MLA_P1/items') return R({ results: [{ seller_id: 999, price: 15999 }, { seller_id: 5, price: 14500 }, { seller_id: 6, price: 16500 }, { seller_id: 6, price: 17000 }] });
  if (p === '/highlights/MLA/category/MLA1000') return R({ content: [{ id: 'MLA_P1', type: 'PRODUCT', position: 1 }, { id: 'MLA_P7', type: 'PRODUCT', position: 2 }, { id: 'MLA77', type: 'ITEM', position: 3 }] });
  if (p === '/products/MLA_P7') return R({ name: 'Producto top ajeno', buy_box_winner: { price: 22999 }, permalink: 'https://x' });
  if (p === '/trends/MLA/MLA1000') return R([{ keyword: 'organizador', url: 'https://y' }]);
  if (p === '/categories/MLA1000') return R({ name: 'Hogar' });
  return R({ message: 'not found' }, 404);
}
let ok = 0; const t = async (nm, f) => { await f(); ok++; console.log('✓', nm); };

await t('conectar guarda el refresh token cifrado (no en texto plano)', async () => {
  const cli = crearCliente({ fetchFn: fakeFetch, env, tokenFile, log() {} });
  await cli.conectar('TG-codigo');
  const raw = readFileSync(tokenFile, 'utf8'); assert.ok(!raw.includes('RT1'));
  assert.strictEqual(descifrar(raw, env.ML_CLIENT_SECRET + '|' + env.MOTOR_CLAVE).refresh, 'RT1');
  assert.throws(() => descifrar(raw, env.MOTOR_CLAVE));
});

await t('sincronizar: ventas nuevas, stock, competencia, más vendidos y rotación del token', async () => {
  const cli = crearCliente({ fetchFn: fakeFetch, env, tokenFile, log() {} });
  const paquete = { meta: { corteExcel: '2026-11-27T20:11:00-03:00' }, catalogo: [{ sku: 'AAA1', titulo: 'Prod A', u30: 0, comp: { precioMin: 15500 } }, { sku: 'BBB1', titulo: 'B' }],
    diario: { AAA1: { '2026-11-20': 3, '2026-08-01': 10 } } };
  const r = await sincronizar(cli, paquete, { ahora: new Date('2026-11-29T12:00:00Z') });
  assert.deepStrictEqual(refreshUsados, ['RT1']); // usó el token guardado y lo rotó
  assert.strictEqual(descifrar(readFileSync(tokenFile, 'utf8'), env.ML_CLIENT_SECRET + '|' + env.MOTOR_CLAVE).refresh, 'RT2');
  r.pasos.forEach(p => assert.strictEqual(p.estado, 'ok', p.agente + ': ' + p.error));
  const a = paquete.catalogo.find(s => s.sku === 'AAA1');
  assert.strictEqual(a.u30, 5); assert.strictEqual(a.u90, 5); assert.strictEqual(a.u90prev, 10); // cancelada no suma
  assert.strictEqual(a.precio, 15999); assert.strictEqual(a.stock, 40); assert.strictEqual(a.catalogoML, 'MLA_P1');
  assert.deepStrictEqual([a.comp.vendedores, a.comp.precioMin, a.comp.precioProm], [2, 14500, 16000]);
  assert.strictEqual(a.comp.cambioPct, -6.45);
  assert.strictEqual(paquete.catalogo.find(s => s.sku === 'BBB1').stock, 3);
  assert.ok(paquete.catalogo.find(s => s.sku === 'ZZZ9')); // SKU nuevo vendido por API
  assert.deepStrictEqual(paquete.mercado.masVendidos.map(x => x.id), ['MLA_P7']); // excluye tu producto
  assert.strictEqual(paquete.mercado.tendencias[0].palabra, 'organizador');
  // segunda corrida: no duplica órdenes
  await sincronizar(crearCliente({ fetchFn: fakeFetch, env, tokenFile, log() {} }), paquete, { ahora: new Date('2026-11-29T12:00:00Z') });
  assert.strictEqual(paquete.catalogo.find(s => s.sku === 'AAA1').u30, 5);
});

await t('stockPorSku suma variaciones y normaliza SKU', async () => {
  const s = stockPorSku([{ id: 'X', variations: [{ available_quantity: 2, seller_custom_field: 'ab 1' }, { available_quantity: 5, seller_custom_field: 'AB1' }] }]);
  assert.strictEqual(s.AB1.stock, 7);
});
rmSync(tokenFile, { force: true });
console.log(`\n${ok} pruebas del conector OK`);

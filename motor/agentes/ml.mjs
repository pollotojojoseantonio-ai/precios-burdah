// Conector oficial de Mercado Libre (API con OAuth). Sólo LECTURA: no publica, no cambia precios, no compra.
//
//   node ml.mjs conectar CODIGO                → canjea el código de autorización y guarda el token cifrado
//   node ml.mjs sync motor.enc salida.json      → lee el paquete, suma ventas nuevas, stock, competencia,
//                                                más vendidos y tendencias, y deja el catálogo listo para ejecutar.mjs
// Variables: MOTOR_CLAVE, ML_CLIENT_ID, ML_CLIENT_SECRET, ML_REDIRECT_URI (opcional).
// El refresh token de ML cambia en cada uso: se guarda en motor/data/ml-token.enc, cifrado con una clave
// derivada de ML_CLIENT_SECRET + MOTOR_CLAVE (sin los dos secretos de GitHub no se puede leer).
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { cifrar, descifrar, abrir } from './cifrado.mjs';

const AQUI = dirname(fileURLToPath(import.meta.url));
export const TOKEN_FILE = join(AQUI, '..', 'data', 'ml-token.enc');
export const REDIRECT = process.env.ML_REDIRECT_URI || 'https://pollotojojoseantonio-ai.github.io/precios-burdah/motor/ml-callback.html';
const API = 'https://api.mercadolibre.com';
const norm = s => String(s == null ? '' : s).toUpperCase().replace(/\s+/g, '');
const r2 = x => Math.round((x + Number.EPSILON * Math.sign(x)) * 100) / 100;
const sleep = ms => new Promise(r => setTimeout(r, ms));

export function crearCliente({ fetchFn = globalThis.fetch, env = process.env, tokenFile = TOKEN_FILE, log = console.log } = {}) {
  const claveToken = () => { if (!env.ML_CLIENT_SECRET || !env.MOTOR_CLAVE) throw new Error('Faltan ML_CLIENT_SECRET o MOTOR_CLAVE'); return env.ML_CLIENT_SECRET + '|' + env.MOTOR_CLAVE; };
  let tok = null, llamadas = 0;

  async function oauth(params) {
    const body = new URLSearchParams({ client_id: env.ML_CLIENT_ID, client_secret: env.ML_CLIENT_SECRET, ...params });
    const r = await fetchFn(API + '/oauth/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' }, body });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.access_token) throw new Error('OAuth ML: ' + (j.message || j.error || r.status));
    tok = { access: j.access_token, refresh: j.refresh_token, user: j.user_id, vence: Date.now() + (j.expires_in || 21600) * 1000 - 60000, scope: j.scope };
    writeFileSync(tokenFile, cifrar({ refresh: tok.refresh, user: tok.user, scope: tok.scope, guardado: new Date().toISOString() }, claveToken()));
    return tok;
  }
  async function conectar(code) { if (!env.ML_CLIENT_ID) throw new Error('Falta ML_CLIENT_ID'); return oauth({ grant_type: 'authorization_code', code: String(code).trim(), redirect_uri: REDIRECT }); }
  async function token() {
    if (tok && Date.now() < tok.vence) return tok;
    if (!existsSync(tokenFile)) throw new Error('Mercado Libre no está conectado (falta ml-token.enc)');
    const g = descifrar(readFileSync(tokenFile, 'utf8'), claveToken());
    return oauth({ grant_type: 'refresh_token', refresh_token: g.refresh });
  }
  async function get(path, { opcional = false } = {}) {
    for (let intento = 0; intento < 4; intento++) {
      const t = await token(); llamadas++;
      const r = await fetchFn(API + path, { headers: { authorization: 'Bearer ' + t.access, accept: 'application/json' } });
      if (r.status === 429 || r.status >= 500) { await sleep(1500 * (intento + 1)); continue; }
      if (r.status === 401 && intento === 0) { tok = null; continue; }
      if (!r.ok) { if (opcional) return null; const tx = await r.text().catch(() => ''); throw new Error(`GET ${path.split('?')[0]} → ${r.status} ${tx.slice(0, 160)}`); }
      return r.json();
    }
    if (opcional) return null; throw new Error('GET ' + path + ' sin respuesta');
  }
  return { conectar, token, get, llamadas: () => llamadas, log };
}

/* ---------- Ventas nuevas (órdenes) ---------- */
export async function traerOrdenes(cli, sellerId, desdeISO, hastaMs = Date.now()) {
  const out = []; let offset = 0, total = Infinity;
  while (offset < total && offset < 9950) {
    const j = await cli.get(`/orders/search?seller=${sellerId}&order.date_created.from=${encodeURIComponent(desdeISO)}&sort=date_asc&limit=50&offset=${offset}`);
    total = (j.paging && j.paging.total) || 0;
    (j.results || []).forEach(o => out.push(o));
    if (!(j.results || []).length) break;
    offset += 50;
  }
  return out.filter(o => new Date(o.date_created).getTime() <= hastaMs);
}
export function skuDeItem(it) { return norm(it.seller_sku || it.seller_custom_field || (it.item && (it.item.seller_sku || it.item.seller_custom_field)) || ''); }
const fechaAR = iso => new Date(new Date(iso).getTime() - 3 * 3600e3).toISOString().slice(0, 10);

/** Suma órdenes al diario (sku → día → unidades), sin repetir órdenes ya contadas. */
export function sumarOrdenes(diario, ordenes, vistas) {
  const visto = new Set(vistas || []); let n = 0; const precios = {};
  for (const o of ordenes) {
    if (visto.has(String(o.id))) continue; visto.add(String(o.id));
    if (o.status === 'cancelled' || o.status === 'invalid') continue;
    const dia = fechaAR(o.date_created);
    for (const it of o.order_items || []) {
      const sku = skuDeItem(it); if (!sku) continue;
      diario[sku] = diario[sku] || {}; diario[sku][dia] = (diario[sku][dia] || 0) + (it.quantity || 1);
      precios[sku] = { precio: it.unit_price, fecha: dia, titulo: it.item && it.item.title, comPct: it.sale_fee && it.unit_price ? it.sale_fee / it.unit_price * 100 : null };
      n++;
    }
  }
  return { nuevas: n, vistas: [...visto].slice(-20000), precios };
}

/** Recalcula u30/u90/u90prev/u365/meses del catálogo a partir del diario. */
export function recalcularDesdeDiario(catalogo, diario, hasta = new Date()) {
  const d = n => new Date(hasta.getTime() - n * 864e5).toISOString().slice(0, 10);
  const d30 = d(30), d90 = d(90), d180 = d(180), d365 = d(365);
  const meses = []; let y = hasta.getUTCFullYear(), m = hasta.getUTCMonth() + 1;
  for (let i = 0; i < 12; i++) { meses.unshift(`${y}-${String(m).padStart(2, '0')}`); m--; if (!m) { y--; m = 12; } }
  const por = new Map(catalogo.map(s => [s.sku, s]));
  for (const [sku, dias] of Object.entries(diario)) {
    let s = por.get(sku);
    if (!s) { s = { sku, titulo: sku, familia: (sku.match(/^[A-Z]{2,4}/) || ['OTROS'])[0], costo: null, hoja: null, precio: null, comisionPct: null, envioAlto: null, cancelPct: 0, devPct: 0, logistica: {} }; catalogo.push(s); por.set(sku, s); }
    let u30 = 0, u90 = 0, u90p = 0, u365 = 0; const mm = {};
    for (const [dia, u] of Object.entries(dias)) {
      if (dia > d30) u30 += u; if (dia > d90) u90 += u; else if (dia > d180) u90p += u; if (dia > d365) u365 += u;
      mm[dia.slice(0, 7)] = (mm[dia.slice(0, 7)] || 0) + u;
    }
    Object.assign(s, { u30, u90, u90prev: u90p, u365, meses: meses.map(k => mm[k] || 0) });
  }
  return meses;
}

/* ---------- Publicaciones y stock ---------- */
export async function traerPublicaciones(cli, sellerId) {
  const ids = []; let scroll = null;
  for (let i = 0; i < 200; i++) {
    const j = await cli.get(`/users/${sellerId}/items/search?search_type=scan&limit=100&status=active${scroll ? '&scroll_id=' + scroll : ''}`);
    (j.results || []).forEach(x => ids.push(x)); scroll = j.scroll_id;
    if (!(j.results || []).length || !scroll) break;
  }
  const items = [];
  for (let i = 0; i < ids.length; i += 20) {
    const j = await cli.get(`/items?ids=${ids.slice(i, i + 20).join(',')}&include_attributes=all&attributes=id,title,price,available_quantity,seller_custom_field,catalog_product_id,category_id,attributes,variations,shipping,status`);
    (j || []).forEach(x => { if (x && x.code === 200 && x.body) items.push(x.body); });
  }
  return items;
}
const attrSku = attrs => { const a = (attrs || []).find(x => x.id === 'SELLER_SKU'); return a ? a.value_name : null; };
/** sku → {stock, precio, publicaciones, catalogo, categoria, full} */
export function stockPorSku(items) {
  const out = {};
  const add = (sku, it, qty, precio) => {
    sku = norm(sku); if (!sku) return;
    const o = out[sku] = out[sku] || { stock: 0, precio: null, publicaciones: [], catalogo: null, categoria: it.category_id, full: false };
    o.stock += qty || 0; o.precio = o.precio == null ? precio : Math.min(o.precio, precio);
    if (!o.publicaciones.includes(it.id)) o.publicaciones.push(it.id);
    o.catalogo = o.catalogo || it.catalog_product_id || null;
    o.full = o.full || (it.shipping && it.shipping.logistic_type === 'fulfillment');
  };
  for (const it of items) {
    if (it.variations && it.variations.length) it.variations.forEach(v => add(v.seller_custom_field || attrSku(v.attributes) || it.seller_custom_field || attrSku(it.attributes), it, v.available_quantity, v.price || it.price));
    else add(it.seller_custom_field || attrSku(it.attributes), it, it.available_quantity, it.price);
  }
  return out;
}

/* ---------- Competencia (productos de catálogo) ---------- */
export async function competencia(cli, productId, sellerId) {
  const j = await cli.get(`/products/${productId}/items?limit=100`, { opcional: true });
  if (!j || !j.results) return null;
  const otros = j.results.filter(x => String(x.seller_id) !== String(sellerId));
  const precios = otros.map(x => x.price).filter(x => x > 0);
  return { vendedores: new Set(otros.map(x => x.seller_id)).size, precioMin: precios.length ? Math.min(...precios) : null,
    precioProm: precios.length ? r2(precios.reduce((a, b) => a + b, 0) / precios.length) : null, fecha: new Date().toISOString(), fuente: 'API ML /products/items', calidad: 'VERIFICADO' };
}

/* ---------- Más vendidos y tendencias de tus categorías ---------- */
export async function mercadoCategorias(cli, categorias, propios) {
  const masVendidos = [], tendencias = [];
  for (const cat of categorias) {
    const h = await cli.get(`/highlights/MLA/category/${cat}`, { opcional: true });
    for (const c of ((h && h.content) || []).slice(0, 20)) {
      if (c.type !== 'PRODUCT') continue;
      if (propios.has(c.id)) continue;
      const p = await cli.get(`/products/${c.id}`, { opcional: true });
      if (!p) continue;
      const precio = p.buy_box_winner && p.buy_box_winner.price;
      masVendidos.push({ id: c.id, categoria: cat, posicion: c.position, nombre: p.name, precio: precio || null, imagen: p.pictures && p.pictures[0] && p.pictures[0].url, link: p.permalink, fuente: 'Más vendidos ML (API oficial)', fecha: new Date().toISOString() });
    }
    const t = await cli.get(`/trends/MLA/${cat}`, { opcional: true });
    (t || []).slice(0, 10).forEach((x, i) => tendencias.push({ categoria: cat, palabra: x.keyword, posicion: i + 1, link: x.url }));
  }
  const nombres = {};
  for (const cat of categorias) { const c = await cli.get(`/categories/${cat}`, { opcional: true }); if (c) nombres[cat] = c.name; }
  return { masVendidos, tendencias, nombresCategorias: nombres };
}

/* ---------- Sincronización completa ---------- */
export async function sincronizar(cli, paquete, { maxCompetencia = 150, maxCategorias = 12, ahora = new Date() } = {}) {
  const t = await cli.token(); const seller = t.user;
  const res = { pasos: [] };
  const paso = async (agente, fn) => { const t0 = Date.now(); try { const r = await fn(); res.pasos.push({ agente, estado: 'ok', ms: Date.now() - t0, ...r }); } catch (e) { res.pasos.push({ agente, estado: 'error', ms: Date.now() - t0, error: String(e.message || e).slice(0, 300) }); cli.log('ERROR', agente, e.message); } };
  const mk = paquete.mercado = paquete.mercado || {};
  paquete.diario = paquete.diario || {};

  await paso('ML ventas', async () => {
    const desde = mk.ultimaOrden || paquete.meta.corteExcel || new Date(ahora.getTime() - 30 * 864e5).toISOString();
    const ords = await traerOrdenes(cli, seller, desde, ahora.getTime());
    const s = sumarOrdenes(paquete.diario, ords, mk.ordenesVistas);
    mk.ordenesVistas = s.vistas;
    if (ords.length) mk.ultimaOrden = ords[ords.length - 1].date_created;
    const meses = recalcularDesdeDiario(paquete.catalogo, paquete.diario, ahora);
    paquete.meta.meses = meses; paquete.meta.hasta = ahora.toLocaleString('es-AR', { timeZone: 'America/Buenos_Aires', dateStyle: 'short', timeStyle: 'short' });
    paquete.meta.fuente = 'Reporte Ventas AR + API oficial de Mercado Libre';
    for (const s2 of paquete.catalogo) { const p = s.precios[s2.sku]; if (p) { s2.precio = p.precio; s2.fechaPrecio = p.fecha.split('-').reverse().join('/'); if (p.titulo) s2.titulo = p.titulo; } }
    return { resumen: `${ords.length} órdenes nuevas desde ${String(desde).slice(0, 10)} · ${s.nuevas} ítems sumados`, analizados: ords.length, hallazgos: s.nuevas };
  });

  let porSku = {};
  await paso('ML stock', async () => {
    const items = await traerPublicaciones(cli, seller); porSku = stockPorSku(items);
    const cat = new Map(paquete.catalogo.map(s => [s.sku, s]));
    let n = 0;
    for (const [sku, o] of Object.entries(porSku)) { const s = cat.get(sku); if (s) { s.stock = o.stock; s.stockFecha = ahora.toISOString(); s.categoria = o.categoria; s.catalogoML = o.catalogo; s.precioPublicado = o.precio; n++; } }
    mk.publicaciones = items.length;
    return { resumen: `${items.length} publicaciones activas · stock actualizado en ${n} SKU`, analizados: items.length, hallazgos: n };
  });

  await paso('Competencia', async () => {
    const top = paquete.catalogo.filter(s => s.catalogoML).sort((a, b) => (b.u90 || 0) - (a.u90 || 0)).slice(0, maxCompetencia);
    let n = 0;
    for (const s of top) { const c = await competencia(cli, s.catalogoML, seller); if (c) { if (s.comp && s.comp.precioMin && c.precioMin) c.cambioPct = r2((c.precioMin / s.comp.precioMin - 1) * 100); s.comp = c; n++; } }
    return { resumen: `${n} productos de catálogo con competidores medidos (de ${top.length})`, analizados: top.length, hallazgos: n };
  });

  await paso('Mercado y tendencias', async () => {
    const pesoCat = {};
    paquete.catalogo.forEach(s => { if (s.categoria) pesoCat[s.categoria] = (pesoCat[s.categoria] || 0) + (s.bruto365 || s.u90 || 0); });
    const cats = Object.keys(pesoCat).sort((a, b) => pesoCat[b] - pesoCat[a]).slice(0, maxCategorias);
    const propios = new Set(paquete.catalogo.map(s => s.catalogoML).filter(Boolean));
    const m = await mercadoCategorias(cli, cats, propios);
    Object.assign(mk, m, { fecha: ahora.toISOString() });
    return { resumen: `${cats.length} categorías tuyas · ${m.masVendidos.length} más vendidos que no tenés · ${m.tendencias.length} búsquedas en tendencia`, analizados: cats.length, hallazgos: m.masVendidos.length };
  });
  res.llamadas = cli.llamadas();
  mk.ultimaSync = ahora.toISOString(); mk.pasos = res.pasos; mk.llamadas = res.llamadas;
  return res;
}

/* ---------- CLI ---------- */
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [, , cmd, a, b] = process.argv;
  const cli = crearCliente();
  if (cmd === 'conectar') {
    cli.conectar(a).then(t => console.log('Mercado Libre conectado. Usuario', t.user, '· permisos:', t.scope)).catch(e => { console.error(e.message); process.exit(1); });
  } else if (cmd === 'sync') {
    let paquete;
    try { paquete = abrir(readFileSync(a, 'utf8'), process.env.MOTOR_CLAVE).datos; } catch (e) { console.error(e.message); process.exit(1); }
    sincronizar(cli, paquete).then(r => {
      writeFileSync(b, JSON.stringify({ meta: paquete.meta, catalogo: paquete.catalogo, diario: paquete.diario, mercado: paquete.mercado }));
      r.pasos.forEach(p => console.log(`${p.agente}: ${p.estado} · ${p.resumen || p.error} (${p.ms} ms)`));
      console.log('Llamadas a la API:', r.llamadas);
      if (r.pasos.every(p => p.estado === 'error')) process.exit(1);
    }).catch(e => { console.error(e.message); process.exit(1); });
  } else { console.error('Uso: node ml.mjs conectar CODIGO | sync motor.enc salida.json'); process.exit(1); }
}

// Corrida de agentes: toma el catálogo real, lo analiza con el motor y publica el paquete CIFRADO.
// Uso: MOTOR_CLAVE=... node ejecutar.mjs [catalogo.json | -] salida.enc
//   catalogo.json: salida de extraer_catalogo.py. Con "-" reutiliza el catálogo del paquete anterior (re-análisis diario).
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { cifrar, descifrar } from './cifrado.mjs';
const require = createRequire(import.meta.url);
const M = require('../engine.js');

const [, , entrada, salida] = process.argv;
const clave = process.env.MOTOR_CLAVE;
if (!clave || clave.length < 16) { console.error('Falta MOTOR_CLAVE (mínimo 16 caracteres)'); process.exit(1); }
const ahora = new Date();
const fechaAR = ahora.toLocaleString('es-AR', { timeZone: 'America/Buenos_Aires', dateStyle: 'short', timeStyle: 'short' });
const log = [];
const paso = (agente, fn) => { const t0 = Date.now(); try { const r = fn(); log.push({ agente, estado: 'ok', ms: Date.now() - t0, ...r }); return r; } catch (e) { log.push({ agente, estado: 'error', ms: Date.now() - t0, error: String(e && e.message || e) }); throw e; } };

let previo = null;
if (existsSync(salida)) { try { previo = descifrar(readFileSync(salida, 'utf8'), clave); } catch (e) { console.warn('No se pudo leer el paquete anterior:', e.message); } }

const datos = paso('Datos', () => {
  const d = entrada && entrada !== '-' ? JSON.parse(readFileSync(entrada, 'utf8')) : { meta: previo.meta, catalogo: previo.catalogo, diario: previo.diario, mercado: previo.mercado };
  if (!d.diario && previo && previo.diario) d.diario = previo.diario;
  if (!d.mercado && previo && previo.mercado) d.mercado = previo.mercado;
  return { d, resumen: `${d.meta.registros} ventas reales leídas · ${d.meta.skus} SKU · ${d.meta.conCosto} con costo`, analizados: d.meta.skus };
}).d;

const cfg = M.configBase();
const res = paso('Rentabilidad', () => {
  const r = M.analizarCatalogo(datos.catalogo, cfg);
  const perd = r.evals.filter(e => e.unitario && e.unitario.bolsillo < 0 && e.uMes >= 2).length;
  return { r, resumen: `${r.evals.length} SKU evaluados con el modelo fiscal completo · ${perd} venden con pérdida`, analizados: r.evals.length, hallazgos: perd };
}).r;

// cambios vs corrida anterior: precios propios y alertas nuevas
const cambios = paso('Monitoreo', () => {
  const out = [];
  if (previo && previo.catalogo) {
    const pm = new Map(previo.catalogo.map(s => [s.sku, s]));
    datos.catalogo.forEach(s => { const p = pm.get(s.sku); if (p && p.precio && s.precio && Math.abs(s.precio / p.precio - 1) >= 0.05) out.push({ sku: s.sku, nombre: s.titulo, antes: p.precio, ahora: s.precio, pct: M.r2((s.precio / p.precio - 1) * 100) }); });
  }
  const prevIds = new Set(((previo && previo.analisis && previo.analisis.alertas) || []).map(a => a.id));
  res.alertas.forEach(a => { a.nueva = previo ? !prevIds.has(a.id) : false; });
  return { out, resumen: previo ? `${out.length} cambios de precio ≥5% · ${res.alertas.filter(a => a.nueva).length} alertas nuevas` : 'Primera corrida (sin base de comparación)', analizados: datos.catalogo.length, hallazgos: out.length };
}).out;

const inv = paso('Inventario', () => {
  const rep = res.evals.filter(e => e.uMes >= 10 && e.unitario && e.unitario.bolsillo > 0).length;
  return { resumen: `Demanda y punto de reposición calculados para ${rep} SKU rentables con ≥10 u/mes. Falta el stock actual para alertas de quiebre.`, analizados: res.evals.length, hallazgos: rep, estadoExtra: 'parcial' };
});
paso('Hunter interno', () => ({ resumen: `${res.hunter.length} oportunidades en tu operación (escalar, recuperar quiebres, kits)`, analizados: res.evals.length, hallazgos: res.hunter.length }));
paso('Alertas', () => ({ resumen: `${res.alertas.length} alertas (${res.alertas.filter(a => a.nivel === 'CRÍTICO').length} críticas, ${res.alertas.filter(a => a.nivel === 'URGENTE').length} urgentes)`, analizados: res.evals.length, hallazgos: res.alertas.length }));

const inf = M.informe(res, cfg, { fecha: fechaAR, hasta: datos.meta.hasta });

// Resumen compacto por SKU (el navegador recalcula todo en vivo con tu configuración)
const resumenSku = {};
res.evals.forEach(e => { resumenSku[e.sku] = { sc: e.score, d: e.decision }; });
const historial = ((previo && previo.historial) || []).slice(-60);
historial.push({ fecha: ahora.toISOString(), analizados: res.evals.length, comprar: inf.comprar, testear: inf.testear, alertas: res.alertas.length, perdidas: inf.perdidas,
  scorePromedio: M.r2(res.evals.reduce((s, e) => s + e.score, 0) / (res.evals.length || 1)) });

const paquete = {
  version: 1, generado: ahora.toISOString(), generadoAR: fechaAR, motor: M.VERSION,
  meta: datos.meta, catalogo: datos.catalogo, diario: datos.diario || null, mercado: datos.mercado || null,
  analisis: { alertas: res.alertas.slice(0, 400), hunter: res.hunter.slice(0, 200), informe: inf, cambios, resumenSku },
  agentes: [...(((datos.mercado && datos.mercado.pasos) || []).map(p => ({ ...p, fecha: datos.mercado.ultimaSync }))), ...log.map(({ r, d, out, ...x }) => x), ...(((previo && previo.agentes) || []).filter(a => a.agente === 'Cazador'))], historial,
  cazador: (previo && previo.cazador) || null
};
writeFileSync(salida, cifrar(paquete, clave));
console.log(inf.lineas.join('\n'));
console.log('\nAgentes:', log.map(l => `${l.agente}: ${l.estado} (${l.ms} ms)`).join(' · '));

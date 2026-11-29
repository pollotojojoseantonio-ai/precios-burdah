// Agente Cazador: Claude busca en la web productos NUEVOS para BURDAH y el motor los evalúa con sus reglas.
// Uso: MOTOR_CLAVE=... GEMINI_API_KEY=... (gratis) o ANTHROPIC_API_KEY=... (pago) node cazador.mjs motor/data/motor.enc [cantidad]
// Lee el paquete cifrado (catálogo real), agrega "cazador" con los candidatos y lo vuelve a cifrar.
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { cifrar, descifrar, abrir } from './cifrado.mjs';
const require = createRequire(import.meta.url);
const M = require('../engine.js');
const IV = require('../investigar.js')(M);

const [, , archivo, cant] = process.argv;
let clave = process.env.MOTOR_CLAVE;
const GEM = process.env.GEMINI_API_KEY, CLA = process.env.ANTHROPIC_API_KEY;
if (!clave || (!GEM && !CLA)) { console.log('Falta MOTOR_CLAVE o una clave de IA (GEMINI_API_KEY gratis o ANTHROPIC_API_KEY): el cazador no corre.'); process.exit(0); }
let paquete;
try { ({ datos: paquete, clave } = abrir(readFileSync(archivo, 'utf8'), clave)); } catch (e) { console.error(e.message); process.exit(1); }
const cfg = M.configBase();
const coef = Number(process.env.COEFICIENTE_IMPORTACION) || 3868.24;
const t0 = Date.now();

let r, error = null;
try {
  if (GEM) r = await IV.cazarGemini(GEM, paquete.catalogo, Number(cant) || 6, t => console.log('·', t));
  else {
    const { default: Anthropic } = await import('@anthropic-ai/sdk');
    const client = new Anthropic({ maxRetries: 3, timeout: 15 * 60 * 1000 });
    r = await IV.correr(client, { sistema: IV.SISTEMA_CAZADOR, contenido: IV.contenidoCazador(paquete.catalogo, Number(cant) || 6), esquema: IV.ESQUEMA_CAZADOR, maxBusquedas: 25, maxLecturas: 10, effort: 'high' }, t => console.log('·', t));
  }
} catch (e) { error = String(e && e.message || e); console.error('Cazador:', error); }

const previo = paquete.cazador || { corridas: [] };
const corrida = { fecha: new Date().toISOString(), ms: Date.now() - t0, coeficiente: coef };
if (r) {
  corrida.items = r.datos.candidatos.map(d => {
    const num = IV.aNumeros(d, cfg, { coeficiente: coef });
    let ev = null;
    if (num.raw.precio !== '' && num.raw.costo !== '') {
      const o = { id: 'caz', tipo: 'nuevo', nombre: num.raw.nombre, costo: { v: num.raw.costo, calidad: 'ESTIMADO' }, precio: { v: num.raw.precio, calidad: 'ESTIMADO' },
        uMesManual: num.raw.uMes !== '' ? { v: num.raw.uMes, calidad: 'INFERIDO' } : null, competencia: num.raw.vendedores !== '' ? { vendedores: num.raw.vendedores, calidad: 'ESTIMADO' } : null,
        proveedor: { nombre: num.raw.provNombre, moq: num.raw.moq || null }, importacion: num.raw.importacion, regulado: num.raw.regulado };
      const e = M.evaluar(o, cfg);
      ev = { score: e.score, decision: e.decision, motivo: e.motivo, bolsillo: e.unitario && e.unitario.bolsillo, margenPct: e.unitario && M.r2(e.unitario.margenNetoPct) };
    }
    return { datos: d, num, eval: ev };
  }).sort((a, b) => ((b.eval && b.eval.score) || 0) - ((a.eval && a.eval.score) || 0));
  corrida.uso = r.uso; corrida.ia = GEM ? 'gemini' : 'claude'; corrida.modelo = r.modelo; corrida.costoUSD = GEM ? 0 : IV.costoUSD(r.uso); corrida.fuentes = r.fuentes.length; corrida.informe = r.informe;
} else corrida.error = error;
paquete.cazador = { ultima: corrida.items ? corrida : (previo.ultima || null), corridas: [{ fecha: corrida.fecha, ok: !!corrida.items, n: corrida.items ? corrida.items.length : 0, costoUSD: corrida.costoUSD || 0, error: corrida.error || null }].concat(previo.corridas || []).slice(0, 60) };
paquete.agentes = (paquete.agentes || []).filter(a => a.agente !== 'Cazador').concat([{ agente: 'Cazador', estado: corrida.items ? 'ok' : 'error', ms: corrida.ms,
  resumen: corrida.items ? `${corrida.items.length} productos nuevos investigados en la web · ${GEM ? 'Gemini gratis' : 'USD ' + String(corrida.costoUSD).replace('.', ',') + ' aprox.'}` : 'Error: ' + corrida.error, fecha: corrida.fecha }]);
writeFileSync(archivo, cifrar(paquete, clave));
if (corrida.items) corrida.items.forEach(x => console.log(`${x.eval ? x.eval.score + ' ' + x.eval.decision : 'sin veredicto'} · ${x.datos.producto.nombre} · ML ${x.num.precios ? x.num.precios.mediana : '—'} · costo ${x.num.costo ? x.num.costo.v : '—'}`));

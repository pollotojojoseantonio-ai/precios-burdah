// Cifrado compatible con WebCrypto del navegador: PBKDF2-SHA256 → AES-256-GCM (texto cifrado || tag de 16 bytes).
import { pbkdf2Sync, randomBytes, createCipheriv, createDecipheriv } from 'node:crypto';
import { gzipSync, gunzipSync } from 'node:zlib';
export const ITER = 600000;
export function cifrar(obj, clave) {
  const salt = randomBytes(16), iv = randomBytes(12);
  const key = pbkdf2Sync(clave, salt, ITER, 32, 'sha256');
  const c = createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([c.update(gzipSync(Buffer.from(JSON.stringify(obj)))), c.final(), c.getAuthTag()]);
  return JSON.stringify({ v: 1, kdf: 'PBKDF2-SHA256', iter: ITER, gzip: true, salt: salt.toString('base64'), iv: iv.toString('base64'), data: data.toString('base64') });
}
export function descifrar(txt, clave) {
  const o = JSON.parse(txt); const salt = Buffer.from(o.salt, 'base64'), iv = Buffer.from(o.iv, 'base64'), all = Buffer.from(o.data, 'base64');
  const key = pbkdf2Sync(clave, salt, o.iter, 32, 'sha256');
  const d = createDecipheriv('aes-256-gcm', key, iv); d.setAuthTag(all.subarray(all.length - 16));
  const plain = Buffer.concat([d.update(all.subarray(0, all.length - 16)), d.final()]);
  return JSON.parse((o.gzip ? gunzipSync(plain) : plain).toString());
}

// Abre el paquete con MOTOR_CLAVE y devuelve { datos, clave } (la clave que funcionó, para volver a cifrar con la misma) tolerando espacios o saltos de línea pegados al cargar el secreto.
export function abrir(txt, clave) {
  const prob = [...new Set([clave, String(clave || '').trim()])].filter(Boolean);
  for (const c of prob) { try { return { datos: descifrar(txt, c), clave: c }; } catch (e) { /* probar la siguiente */ } }
  throw new Error('MOTOR_CLAVE no coincide con la clave del Motor (no se pudieron abrir los datos cifrados). Revisá el secreto en GitHub: tiene que ser exactamente la misma clave con la que abrís el Motor.');
}

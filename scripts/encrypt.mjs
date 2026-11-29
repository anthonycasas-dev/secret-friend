// Cifra wishlists.json -> data/wishlists.enc.json
// Uso:  node scripts/encrypt.mjs "clave-del-grupo" [entrada.json]
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { webcrypto as crypto } from 'node:crypto';

const [pass, input = 'wishlists.json'] = process.argv.slice(2);
if (!pass) {
  console.error('Uso: node scripts/encrypt.mjs "clave-del-grupo" [wishlists.json]');
  process.exit(1);
}

const raw = await readFile(input, 'utf8');
const data = JSON.parse(raw);

// Validación básica para detectar errores antes de publicar
if (!Array.isArray(data.participants) || !data.participants.length) {
  throw new Error('El JSON debe tener un arreglo "participants" con al menos una persona.');
}
if (data.sheetCsv && !/^(https:\/\/|http:\/\/localhost[:/])/.test(data.sheetCsv)) {
  throw new Error('"sheetCsv" debe ser un enlace https://');
}
if (data.form) {
  const { id, nameEntry, wishesEntry } = data.form;
  if (!/^[\w-]{20,}$/.test(id || '')) throw new Error('"form.id" debe ser el código largo del Form (lo que va después de /forms/d/e/).');
  if (!/^\d+$/.test(nameEntry || '') || !/^\d+$/.test(wishesEntry || '')) {
    throw new Error('"form.nameEntry" y "form.wishesEntry" deben ser solo números (sin "entry.").');
  }
}
if (data.formUrl) console.warn('⚠ "formUrl" ya no se usa: reemplázalo por "form": { id, nameEntry, wishesEntry }.');
if (data.sheetCsv && !/output=csv/.test(data.sheetCsv)) {
  console.warn('⚠ "sheetCsv" debería ser el enlace de "Publicar en la web" en formato CSV (termina en output=csv).');
}
const names = new Set();
for (const p of data.participants) {
  if (!p.name) throw new Error('Cada participante necesita "name".');
  const key = p.name.trim().toLowerCase();
  if (names.has(key)) throw new Error(`Nombre repetido: ${p.name}`);
  names.add(key);
  if (!/^\d{4,6}$/.test(String(p.pin ?? ''))) {
    throw new Error(`"${p.name}" necesita un "pin" de 4 a 6 dígitos (ej. "pin": "4821").`);
  }
}

// El PIN se reemplaza por un hash con sal propia: nunca queda en claro en el archivo.
const PIN_ITER = 100_000;
for (const p of data.participants) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(String(p.pin)), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: PIN_ITER, hash: 'SHA-256' }, k, 256);
  p.pin = { iter: PIN_ITER, salt: Buffer.from(salt).toString('base64'), hash: Buffer.from(bits).toString('base64') };
}

const ITER = 250_000;
const salt = crypto.getRandomValues(new Uint8Array(16));
const iv = crypto.getRandomValues(new Uint8Array(12));
const baseKey = await crypto.subtle.importKey('raw', new TextEncoder().encode(pass), 'PBKDF2', false, ['deriveKey']);
const key = await crypto.subtle.deriveKey(
  { name: 'PBKDF2', salt, iterations: ITER, hash: 'SHA-256' },
  baseKey, { name: 'AES-GCM', length: 256 }, false, ['encrypt']
);
const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(data)));

const b64 = (buf) => Buffer.from(buf).toString('base64');
await mkdir('data', { recursive: true });
await writeFile(
  'data/wishlists.enc.json',
  JSON.stringify({ v: 1, iter: ITER, salt: b64(salt), iv: b64(iv), data: b64(cipher) }, null, 2)
);
console.log(`✔ ${data.participants.length} participantes cifrados en data/wishlists.enc.json`);

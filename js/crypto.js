// Chiffrement du fichier rangé dans Google Drive (AES-GCM 256 bits, Web Crypto du navigateur).
// Une clé de données aléatoire chiffre le fichier. Elle est elle-même enveloppée deux fois :
// par ta phrase secrète et par ta clé de récupération. Ni l'une ni l'autre ne quitte ton appareil.
const subtle = globalThis.crypto.subtle;
const te = new TextEncoder();
const td = new TextDecoder();
const PASS_ITER = 310000;
const REC_ITER = 100000;

export function toB64(bytes) {
  const u = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s);
}
export const fromB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const random = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n));

async function kek(secret, salt, iter) {
  const base = await subtle.importKey('raw', te.encode(secret), 'PBKDF2', false, ['deriveKey']);
  return subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

async function wrap(raw, secret, iter) {
  const salt = random(16);
  const iv = random(12);
  const data = await subtle.encrypt({ name: 'AES-GCM', iv }, await kek(secret, salt, iter), raw);
  return { salt: toB64(salt), iv: toB64(iv), iter, data: toB64(data) };
}

async function unwrap(w, secret) {
  try {
    return new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv: fromB64(w.iv) }, await kek(secret, fromB64(w.salt), w.iter), fromB64(w.data)));
  } catch {
    return null;
  }
}

// Clé de récupération : 32 caractères faciles à recopier (sans 0, O, 1, I).
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function makeRecoveryKey() {
  const b = random(32);
  const chars = [...b].map((x) => ALPHABET[x % ALPHABET.length]).join('');
  return chars.match(/.{4}/g).join('-');
}
export const normalizeRecovery = (k) => String(k).toUpperCase().replace(/[^A-Z0-9]/g, '');

// Crée la clé de données et ses deux enveloppes.
export async function createVault(passphrase) {
  const raw = random(32);
  const recoveryKey = makeRecoveryKey();
  const meta = {
    v: 1,
    keyId: toB64(random(9)),
    enabledAt: Date.now(),
    pass: await wrap(raw, passphrase, PASS_ITER),
    rec: await wrap(raw, normalizeRecovery(recoveryKey), REC_ITER),
  };
  return { key: { keyId: meta.keyId, raw: toB64(raw) }, meta, recoveryKey };
}

export async function unlockWithPassphrase(meta, passphrase) {
  const raw = await unwrap(meta.pass, passphrase);
  return raw ? { keyId: meta.keyId, raw: toB64(raw) } : null;
}

export async function unlockWithRecovery(meta, recoveryKey) {
  const raw = await unwrap(meta.rec, normalizeRecovery(recoveryKey));
  return raw ? { keyId: meta.keyId, raw: toB64(raw) } : null;
}

// Nouvelle phrase secrète : même clé de données, nouvelle enveloppe.
export async function rewrapPassphrase(meta, key, passphrase) {
  return { ...meta, pass: await wrap(fromB64(key.raw), passphrase, PASS_ITER) };
}

const aes = (key, usage) => subtle.importKey('raw', fromB64(key.raw), 'AES-GCM', false, [usage]);

export async function encryptJSON(obj, key, meta) {
  const iv = random(12);
  const data = await subtle.encrypt({ name: 'AES-GCM', iv }, await aes(key, 'encrypt'), te.encode(JSON.stringify(obj)));
  return { app: 'mon-organisateur', savedAt: obj.savedAt, enc: meta, iv: toB64(iv), data: toB64(data) };
}

export async function decryptJSON(file, key) {
  if (!file.enc) return file;
  if (!key || key.keyId !== file.enc.keyId) throw new LockedError(file.enc);
  try {
    const plain = await subtle.decrypt({ name: 'AES-GCM', iv: fromB64(file.iv) }, await aes(key, 'decrypt'), fromB64(file.data));
    return JSON.parse(td.decode(plain));
  } catch {
    throw new LockedError(file.enc);
  }
}

// Fichiers binaires (photos) : même clé, même chiffrement AES-GCM. Le résultat commence par les 12 octets de l'IV.
export async function encryptBytes(bytes, key) {
  const iv = random(12);
  const data = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv }, await aes(key, 'encrypt'), bytes));
  const out = new Uint8Array(12 + data.length);
  out.set(iv, 0);
  out.set(data, 12);
  return out;
}

export async function decryptBytes(bytes, key) {
  const all = new Uint8Array(bytes);
  return new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv: all.slice(0, 12) }, await aes(key, 'decrypt'), all.slice(12)));
}

export class LockedError extends Error {
  constructor(meta) {
    super('Tes données Drive sont chiffrées : saisis ta phrase secrète dans Réglages.');
    this.locked = true;
    this.meta = meta;
  }
}

// Code de verrouillage : seule une empreinte (PBKDF2) est gardée sur l'appareil.
export async function hashPin(pin, saltB64) {
  const salt = saltB64 ? fromB64(saltB64) : random(16);
  const base = await subtle.importKey('raw', te.encode(pin), 'PBKDF2', false, ['deriveBits']);
  const bits = await subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 150000 }, base, 256);
  return { salt: toB64(salt), hash: toB64(bits) };
}

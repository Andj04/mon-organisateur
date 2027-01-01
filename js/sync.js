// Synchronisation entre appareils via un dossier caché de ton Google Drive (appDataFolder).
// Seul cet appareil et ton compte Google voient ce fichier.
import { state, update, subscribe, SYNC_KEYS, migrate } from './store.js';
import { googleFetch, SCOPES, NeedAuthError, forgetGoogleToken } from './google.js';
import { mergeData } from './merge.js';
import { load, save } from './db.js';
import { encryptJSON, decryptJSON } from './crypto.js';
import { todayISO } from './dates.js';
import { syncImages } from './images.js';

const FILE_NAME = 'mon-organisateur.json';
const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
let running = null;
let timer = null;
let onSynced = () => {};
const KEEP_COPIES = 30;

// ---- Clé de chiffrement de cet appareil (rangée à part, jamais synchronisée en clair) ----
let key = null;
let keyLoaded = false;
export async function getKey() {
  if (!keyLoaded) { key = await load('dek'); keyLoaded = true; }
  return key;
}
export async function setKey(k, meta) {
  key = k;
  keyLoaded = true;
  await save('dek', k);
  update((s) => { s.settings.crypto = meta; }, { silent: true });
}
export async function clearKey({ disabledHere = false } = {}) {
  key = null;
  keyLoaded = true;
  await save('dek', null);
  update((s) => {
    s.settings.crypto = null;
    // Prévient les autres appareils que le chiffrement a été désactivé volontairement.
    if (disabledHere) s.shared.encryptionOffAt = Date.now();
  }, { silent: !disabledHere });
}
const passStamp = (m) => (m ? m.passAt || m.enabledAt || 0 : 0);
export function afterSync(fn) { onSynced = fn; }

const drive = (url, opts, interactive) =>
  googleFetch('drive', SCOPES.drive, state.settings.driveEmail, url, opts, interactive);

function payload() {
  const out = { app: 'mon-organisateur', savedAt: state.savedAt };
  for (const k of SYNC_KEYS) out[k] = state[k];
  return out;
}

function setStatus(status, error = '') {
  update((s) => { s.sync.status = status; s.sync.error = error; if (status === 'ok') s.sync.lastSync = Date.now(); }, { silent: true });
}

async function findFile(interactive) {
  const q = encodeURIComponent(`name='${FILE_NAME}'`);
  const res = await drive(`${API}/files?spaces=appDataFolder&q=${q}&fields=files(id,modifiedTime)`, {}, interactive);
  return (await res.json()).files?.[0] || null;
}

async function body() {
  const plain = { ...payload(), savedAt: state.savedAt };
  const k = await getKey();
  return k && state.settings.crypto ? encryptJSON(plain, k, state.settings.crypto) : plain;
}

async function upload(fileId, data, interactive, name = FILE_NAME) {
  const body = JSON.stringify(data);
  if (fileId) {
    await drive(`${UPLOAD}/files/${fileId}?uploadType=media`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body,
    }, interactive);
    return;
  }
  const boundary = 'mo' + Math.random().toString(36).slice(2);
  const meta = JSON.stringify({ name, parents: ['appDataFolder'] });
  const multipart = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${boundary}\r\nContent-Type: application/json\r\n\r\n${body}\r\n--${boundary}--`;
  await drive(`${UPLOAD}/files?uploadType=multipart`, {
    method: 'POST', headers: { 'Content-Type': `multipart/related; boundary=${boundary}` }, body: multipart,
  }, interactive);
}

async function run(interactive) {
  setStatus('syncing');
  try {
    if (!state.settings.driveEmail || interactive) {
      const res = await drive(`${API}/about?fields=user(emailAddress)`, {}, interactive);
      const email = (await res.json()).user?.emailAddress || '';
      update((s) => { s.settings.driveEmail = email; s.settings.syncEnabled = true; }, { silent: true });
    }
    const file = await findFile(interactive);
    let merged = payload();
    if (file) {
      const raw = await (await drive(`${API}/files/${file.id}?alt=media`, {}, interactive)).json();
      let remote;
      try {
        remote = await decryptJSON(raw, await getKey());
      } catch (e) {
        // Chiffré avec une clé que cet appareil n'a pas : on n'écrase surtout pas le fichier.
        if (e.locked) update((s) => { s.settings.crypto = e.meta; }, { silent: true });
        throw e;
      }
      if (raw.enc && passStamp(raw.enc) > passStamp(state.settings.crypto)) {
        update((s) => { s.settings.crypto = raw.enc; }, { silent: true }); // phrase changée sur un autre appareil
      }
      if (!raw.enc && key && (remote.shared?.encryptionOffAt || 0) > (state.settings.crypto?.enabledAt || 0)) {
        await clearKey(); // chiffrement désactivé sur un autre appareil
      }
      merged = mergeData(merged, remote);
      update((s) => {
        for (const k of SYNC_KEYS) s[k] = merged[k];
        s.savedAt = merged.savedAt;
        Object.assign(s, migrate(s)); // complète ce qui manquerait (données d'une ancienne version)
      }, { silent: true });
    }
    const data = await body();
    await upload(file?.id, data, interactive);
    setStatus('ok');
    dailyCopy(data).catch(() => {}); // une copie datée par jour, sans bloquer la synchro
    syncImages().catch((err) => console.warn('Photos du vision board', err.message)); // photos en qualité d'origine, à part
    onSynced();
    return true;
  } catch (e) {
    if (e.needAuth) setStatus('reconnect');
    else if (e.locked) setStatus('locked', e.message);
    else setStatus('error', e.message);
    if (interactive) throw e;
    return false;
  }
}

// ---- Copies datées : une par jour dans le même dossier caché, les 30 dernières sont gardées ----
async function dailyCopy(data) {
  const today = todayISO();
  if (state.settings.lastBackup === today) return;
  await upload(null, data, false, `copie-${today}.json`);
  update((s) => { s.settings.lastBackup = today; }, { silent: true });
  const old = (await listCopies()).slice(KEEP_COPIES);
  for (const f of old) await drive(`${API}/files/${f.id}`, { method: 'DELETE' }, false);
}

export async function listCopies() {
  const q = encodeURIComponent("name contains 'copie-'");
  const res = await drive(`${API}/files?spaces=appDataFolder&q=${q}&orderBy=name desc&pageSize=100&fields=files(id,name,size)`, {}, false);
  return ((await res.json()).files || []).filter((f) => /^copie-\d{4}-\d{2}-\d{2}\.json$/.test(f.name));
}

export async function readCopy(id) {
  const raw = await (await drive(`${API}/files/${id}?alt=media`, {}, false)).json();
  return decryptJSON(raw, await getKey());
}

// Après une restauration : remplace le fichier du Drive sans fusion, pour que les autres appareils reprennent cette version.
export async function forceUpload() {
  const file = await findFile(false);
  await upload(file?.id, await body(), false);
  setStatus('ok');
}

export function syncNow({ interactive = false } = {}) {
  if (!interactive && !state.settings.syncEnabled) return Promise.resolve(false);
  running ||= run(interactive).finally(() => { running = null; });
  return running;
}

export function disconnectSync() {
  forgetGoogleToken('drive');
  update((s) => { s.settings.syncEnabled = false; s.settings.driveEmail = ''; s.sync = { lastSync: null, status: 'off', error: '' }; }, { silent: true });
}

export function startAutoSync() {
  // Après chaque modification, synchronise quelques secondes plus tard.
  subscribe((s, info) => {
    if (info.silent || !s.settings.syncEnabled || s.sync.status === 'reconnect' || s.sync.status === 'locked') return;
    clearTimeout(timer);
    timer = setTimeout(() => syncNow(), 4000);
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) syncNow(); });
  window.addEventListener('online', () => syncNow());
  // Toutes les minutes tant que l'application est ouverte : les changements faits ailleurs arrivent vite.
  setInterval(() => { if (!document.hidden) syncNow(); }, 60 * 1000);
  syncNow();
}

export { NeedAuthError };

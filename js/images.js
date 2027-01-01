// Photos du vision board, gardées en qualité d'origine.
// - Sur l'appareil : le fichier d'origine, octet pour octet, dans IndexedDB (clé « img:<id> »).
// - Dans Google Drive : un fichier par photo dans le dossier caché de l'application, chiffré si le chiffrement est activé.
// Les données de l'application ne gardent que l'identifiant de la photo : elles restent légères à enregistrer et à synchroniser.
import { state, uid } from './store.js';
import { loadRaw, saveRaw } from './db.js';
import { googleFetch, SCOPES } from './google.js';
import { encryptBytes, decryptBytes } from './crypto.js';
import { getKey } from './sync.js';

const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const MAX_SIZE = 25 * 1024 * 1024;
const SIMPLE_LIMIT = 5 * 1024 * 1024; // au-delà, envoi en plusieurs temps (« resumable »)
const KEEP_ORPHANS_MS = 2 * 24 * 60 * 60 * 1000; // une photo sans carte n'est supprimée de Drive qu'après 2 jours

const urls = new Map(); // id → adresse locale (blob:) de la photo
const pending = new Map(); // id → chargement en cours
const failed = new Set(); // id introuvables pour l'instant (réessayés après la prochaine synchro)
let remote = null; // { at, files: Map(id → fichier Drive) }

const key = (id) => 'img:' + id;
const driveOn = () => Boolean(state.settings.syncEnabled && state.settings.driveEmail);
const drive = (url, opts = {}) => googleFetch('drive', SCOPES.drive, state.settings.driveEmail, url, opts, false);

// Anciennes photos (avant cette version) : réduites et rangées dans les données, toujours affichées.
export const legacyImage = (src) => (typeof src === 'string' && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(src) ? src : '');

// Enregistre le fichier choisi tel quel et renvoie son identifiant.
export async function storeImage(file) {
  if (!file || !/^image\//.test(file.type)) throw new Error('Ce fichier n\'est pas une image.');
  if (file.size > MAX_SIZE) throw new Error('Cette photo dépasse 25 Mo. Choisis une photo plus légère.');
  const id = uid();
  const bytes = await file.arrayBuffer();
  await saveRaw(key(id), { type: file.type, bytes, at: Date.now() });
  urls.set(id, URL.createObjectURL(new Blob([bytes], { type: file.type })));
  return id;
}

function show(id, url) {
  urls.set(id, url);
  document.querySelectorAll(`img[data-img="${id}"]`).forEach((el) => { if (el.getAttribute('src') !== url) el.src = url; });
}

async function listRemote(force = false) {
  if (!driveOn()) return new Map();
  if (remote && !force && Date.now() - remote.at < 5 * 60 * 1000) return remote.files;
  const files = new Map();
  let pageToken = '';
  do {
    const q = encodeURIComponent("name contains 'image-'");
    const res = await drive(`${API}/files?spaces=appDataFolder&q=${q}&pageSize=1000&fields=nextPageToken,files(id,name,createdTime,appProperties)${pageToken ? `&pageToken=${pageToken}` : ''}`);
    const data = await res.json();
    for (const f of data.files || []) { const m = f.name.match(/^image-(.+)$/); if (m) files.set(m[1], f); }
    pageToken = data.nextPageToken || '';
  } while (pageToken);
  remote = { at: Date.now(), files };
  return files;
}

async function download(id) {
  const f = (await listRemote()).get(id);
  if (!f) return null;
  const buf = await (await drive(`${API}/files/${f.id}?alt=media`)).arrayBuffer();
  const p = f.appProperties || {};
  let bytes = new Uint8Array(buf);
  if (p.enc === '1') {
    const k = await getKey();
    if (!k || k.keyId !== p.keyId) return null; // chiffrée avec une clé que cet appareil n'a pas encore
    bytes = await decryptBytes(bytes, k);
  }
  const rec = { type: p.type || 'image/jpeg', bytes: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), at: Date.now() };
  await saveRaw(key(id), rec);
  return rec;
}

function ensure(id) {
  if (urls.has(id) || pending.has(id) || failed.has(id)) return;
  const job = (async () => {
    try {
      const rec = (await loadRaw(key(id))) || (driveOn() ? await download(id) : null);
      if (rec) show(id, URL.createObjectURL(new Blob([rec.bytes], { type: rec.type })));
      else failed.add(id);
    } catch {
      failed.add(id);
    } finally {
      pending.delete(id);
    }
  })();
  pending.set(id, job);
}

// Balise <img> d'une carte photo (nouvelle photo d'origine ou ancienne photo réduite). Vide s'il n'y a pas de photo.
export function photoTag(card, attrs = '') {
  if (card?.imageId) {
    ensure(card.imageId);
    const src = urls.get(card.imageId);
    return `<img data-img="${card.imageId}" ${src ? `src="${src}"` : ''} alt="" decoding="async" ${attrs}>`;
  }
  const old = legacyImage(card?.image);
  return old ? `<img src="${old}" alt="" ${attrs}>` : '';
}
export const hasPhoto = (card) => Boolean(card?.imageId || legacyImage(card?.image));
export const previewURL = (id) => urls.get(id) || '';

// Fichier d'origine d'une photo (pour l'export en image) : depuis l'appareil, sinon depuis Drive.
export async function imageBlob(id) {
  const rec = (await loadRaw(key(id))) || (driveOn() ? await download(id) : null);
  return rec ? new Blob([rec.bytes], { type: rec.type }) : null;
}

async function upload(id, rec) {
  const k = await getKey();
  const enc = Boolean(k && state.settings.crypto);
  let bytes = new Uint8Array(rec.bytes);
  if (enc) bytes = await encryptBytes(bytes, k);
  const meta = { name: `image-${id}`, parents: ['appDataFolder'], appProperties: { type: rec.type, enc: enc ? '1' : '0', ...(enc ? { keyId: k.keyId } : {}) } };
  if (bytes.length <= SIMPLE_LIMIT) {
    const b = 'mo' + Math.random().toString(36).slice(2);
    const body = new Blob([
      `--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${b}\r\nContent-Type: application/octet-stream\r\n\r\n`,
      bytes,
      `\r\n--${b}--`,
    ]);
    await drive(`${UPLOAD}/files?uploadType=multipart`, { method: 'POST', headers: { 'Content-Type': `multipart/related; boundary=${b}` }, body });
    return;
  }
  const start = await drive(`${UPLOAD}/files?uploadType=resumable`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': 'application/octet-stream', 'X-Upload-Content-Length': String(bytes.length) },
    body: JSON.stringify(meta),
  });
  const session = start.headers.get('Location');
  if (!session) throw new Error('Envoi de la photo refusé par Google Drive.');
  const res = await fetch(session, { method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' }, body: bytes });
  if (!res.ok) throw new Error(`Envoi de la photo interrompu (${res.status}).`);
}

const removeRemote = (f) => drive(`${API}/files/${f.id}`, { method: 'DELETE' }).catch(() => {});

// Après chaque synchro : envoie les nouvelles photos, remplace celles dont le chiffrement a changé,
// retire celles qui n'ont plus de carte, et réessaie d'afficher celles qui manquaient.
export async function syncImages() {
  if (!driveOn()) return;
  const files = await listRemote(true);
  const k = await getKey();
  const enc = Boolean(k && state.settings.crypto);
  const used = new Set(state.vision.filter((c) => c.imageId).map((c) => c.imageId));
  for (const id of used) {
    const rec = await loadRaw(key(id));
    if (!rec) continue; // photo ajoutée sur un autre appareil : récupérée au besoin
    const f = files.get(id);
    const p = f?.appProperties || {};
    const stale = f && (enc ? p.enc !== '1' || p.keyId !== k.keyId : p.enc === '1');
    if (f && !stale) continue;
    try {
      await upload(id, rec);
      if (stale) await removeRemote(f);
    } catch (e) {
      console.warn('Photo non envoyée', id, e.message);
    }
  }
  // Par prudence, rien n'est supprimé si le vision board paraît vide.
  for (const [id, f] of state.vision.length ? files : []) {
    if (!used.has(id) && Date.now() - Date.parse(f.createdTime || 0) > KEEP_ORPHANS_MS) await removeRemote(f);
  }
  remote = null;
  failed.clear();
  document.querySelectorAll('img[data-img]:not([src])').forEach((el) => ensure(el.dataset.img));
}

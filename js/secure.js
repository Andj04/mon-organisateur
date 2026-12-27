// Compte et sécurité : chiffrement du Drive, verrouillage de l'appli, copies datées, premier lancement.
import { state, update, local, replaceState } from './store.js';
import { esc } from './text.js';
import { icon } from './icons.js';
import { createVault, unlockWithPassphrase, unlockWithRecovery, rewrapPassphrase, hashPin, toB64, fromB64 } from './crypto.js';
import { getKey, setKey, clearKey, syncNow, listCopies, readCopy, forceUpload } from './sync.js';
import { openSheet, closeSheet, focusSoon, openConfirm } from './sheets.js';
import { toast } from './toast.js';
import { fmt } from './dates.js';

const MIN_PASS = 8;
const RELOCK_MS = 5 * 60 * 1000;

// ======================================================================
// Verrouillage de l'appli (propre à chaque appareil)
// ======================================================================
const lockConf = () => { try { return JSON.parse(local.get('lock') || 'null'); } catch { return null; } };
export const lockEnabled = () => Boolean(lockConf()?.hash);

async function platformAuth() {
  try { return Boolean(window.PublicKeyCredential && await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()); } catch { return false; }
}

async function registerBiometric() {
  const cred = await navigator.credentials.create({
    publicKey: {
      challenge: crypto.getRandomValues(new Uint8Array(32)),
      rp: { name: 'Mon Organisateur', id: location.hostname },
      user: { id: crypto.getRandomValues(new Uint8Array(16)), name: 'mon-organisateur', displayName: 'Mon Organisateur' },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
      authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'discouraged' },
      timeout: 60000,
    },
  });
  return toB64(cred.rawId);
}

async function checkBiometric(credId) {
  try {
    await navigator.credentials.get({
      publicKey: {
        challenge: crypto.getRandomValues(new Uint8Array(32)),
        allowCredentials: [{ type: 'public-key', id: fromB64(credId) }],
        userVerification: 'required',
        timeout: 60000,
      },
    });
    return true;
  } catch {
    return false;
  }
}

let locked = false;
let hiddenAt = 0;
export const isLocked = () => locked;

export function showLock() {
  const conf = lockConf();
  if (!conf?.hash) return;
  locked = true;
  let el = document.getElementById('lock');
  if (!el) { el = document.createElement('div'); el.id = 'lock'; document.body.appendChild(el); }
  el.className = 'lock';
  el.innerHTML = `
    <div class="lock-box">
      <span class="lock-shapes" aria-hidden="true"><i></i><i></i></span>
      <span class="d-logo big"><i></i></span>
      <h1>Mon Organisateur</h1>
      <p>L'application est verrouillée.</p>
      ${conf.credId ? `<button class="btn primary block" data-lock="bio">${icon('user')}Déverrouiller avec l'empreinte</button>` : ''}
      <form class="lock-form" data-lock-form><input type="password" inputmode="numeric" autocomplete="off" name="pin" placeholder="Code" aria-label="Code de déverrouillage" maxlength="12"><button class="btn d-dark" type="submit">Ouvrir</button></form>
      <p class="lock-err" aria-live="polite"></p>
    </div>`;
  const pinInput = el.querySelector('[name="pin"]');
  el.querySelector('[data-lock-form]').addEventListener('submit', async (e) => {
    e.preventDefault();
    const h = await hashPin(pinInput.value, conf.salt);
    if (h.hash === conf.hash) unlock(); else { el.querySelector('.lock-err').textContent = 'Code incorrect.'; pinInput.value = ''; pinInput.focus(); }
  });
  el.querySelector('[data-lock="bio"]')?.addEventListener('click', async () => {
    if (await checkBiometric(conf.credId)) unlock(); else el.querySelector('.lock-err').textContent = 'Empreinte non reconnue. Utilise ton code.';
  });
  setTimeout(() => pinInput.focus(), 50);
}

function unlock() {
  locked = false;
  const el = document.getElementById('lock');
  if (el) { el.classList.add('leaving'); setTimeout(() => el.remove(), 350); }
}

export function initLock() {
  if (lockEnabled()) showLock();
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) hiddenAt = Date.now();
    else if (lockEnabled() && !locked && hiddenAt && Date.now() - hiddenAt > RELOCK_MS) showLock();
  });
}

async function openLockSetup() {
  const bioOk = await platformAuth();
  openSheet(`
    <form class="lock-setup">
      <h2 class="sheet-title">Verrouiller l'appli</h2>
      <p class="fine">À l'ouverture, et après 5 minutes en arrière-plan, l'appli demandera ton code${bioOk ? ' ou ton empreinte' : ''}. Ce réglage ne concerne que cet appareil.</p>
      <label class="field"><span>Code (4 à 12 chiffres)</span><input type="password" inputmode="numeric" name="pin" required pattern="[0-9]{4,12}" autocomplete="new-password"></label>
      <label class="field"><span>Confirme le code</span><input type="password" inputmode="numeric" name="pin2" required pattern="[0-9]{4,12}" autocomplete="new-password"></label>
      ${bioOk ? '<label class="check-row"><input type="checkbox" name="bio" checked> Utiliser aussi mon empreinte</label>' : '<p class="fine">Pas de lecteur d\'empreinte disponible dans ce navigateur : le code suffira.</p>'}
      <p class="fine">${icon('shield')}Le verrouillage empêche quelqu'un d'ouvrir l'appli sur ton appareil. Il ne chiffre pas les données de l'appareil : pour protéger la copie du Drive, active aussi le chiffrement.</p>
      <div class="sheet-actions"><button type="button" class="btn ghost" data-action="close-sheet">Annuler</button><button type="submit" class="btn primary">Activer</button></div>
    </form>`, (d) => {
    const form = d.querySelector('form');
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (form.pin.value !== form.pin2.value) { toast('Les deux codes sont différents'); return; }
      const conf = await hashPin(form.pin.value);
      if (form.bio?.checked) {
        try { conf.credId = await registerBiometric(); } catch { toast('Empreinte non enregistrée : le code sera utilisé'); }
      }
      local.set('lock', JSON.stringify(conf));
      closeSheet();
      toast('Verrouillage activé');
      update(() => {}, { silent: true });
    });
    focusSoon(form.pin);
  });
}

function openLockOff() {
  const conf = lockConf();
  openSheet(`
    <form class="lock-setup">
      <h2 class="sheet-title">Désactiver le verrouillage</h2>
      <label class="field"><span>Ton code actuel</span><input type="password" inputmode="numeric" name="pin" required autocomplete="off"></label>
      <div class="sheet-actions"><button type="button" class="btn ghost" data-action="close-sheet">Annuler</button><button type="submit" class="btn danger-fill">Désactiver</button></div>
    </form>`, (d) => {
    const form = d.querySelector('form');
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if ((await hashPin(form.pin.value, conf.salt)).hash !== conf.hash) { toast('Code incorrect'); return; }
      local.set('lock', '');
      closeSheet();
      toast('Verrouillage désactivé');
      update(() => {}, { silent: true });
    });
    focusSoon(form.pin);
  });
}

// ======================================================================
// Chiffrement du Drive
// ======================================================================
function showRecoveryKey(recoveryKey) {
  openSheet(`
    <div class="rec-sheet">
      <h2 class="sheet-title">Ta clé de récupération</h2>
      <p>Si tu oublies ta phrase secrète, cette clé est le seul moyen de retrouver tes données. Note-la sur papier ou dans un gestionnaire de mots de passe. Elle ne sera plus affichée.</p>
      <code class="rec-key">${esc(recoveryKey)}</code>
      <div class="row-gap wrap"><button class="btn" data-rec="copy">${icon('list')}Copier</button></div>
      <label class="check-row"><input type="checkbox" data-rec="ok"> Je l'ai notée en lieu sûr</label>
      <div class="sheet-actions"><button class="btn primary" data-rec="done" disabled>Terminé</button></div>
    </div>`, (d) => {
    const done = d.querySelector('[data-rec="done"]');
    d.querySelector('[data-rec="ok"]').addEventListener('change', (e) => { done.disabled = !e.target.checked; });
    d.querySelector('[data-rec="copy"]').addEventListener('click', () => navigator.clipboard?.writeText(recoveryKey).then(() => toast('Clé copiée'), () => toast('Copie impossible : recopie-la à la main')));
    done.addEventListener('click', () => closeSheet());
  });
}

function passFields(label = 'Phrase secrète') {
  return `
    <label class="field"><span>${label} (${MIN_PASS} caractères minimum)</span><input type="password" name="pass" required minlength="${MIN_PASS}" autocomplete="new-password"></label>
    <label class="field"><span>Confirme la phrase</span><input type="password" name="pass2" required minlength="${MIN_PASS}" autocomplete="new-password"></label>
    <p class="fine">Choisis plusieurs mots faciles à retenir pour toi, par exemple une petite phrase. Elle ne quitte jamais tes appareils.</p>`;
}

function openEncryptionSetup() {
  if (!state.settings.syncEnabled) { toast('Active d\'abord la synchronisation avec Google Drive'); return; }
  openSheet(`
    <form class="enc-form">
      <h2 class="sheet-title">Chiffrer mes données dans le Drive</h2>
      <p class="fine">Tes données seront chiffrées sur cet appareil avant l'envoi. Sans ta phrase, même ton Drive ne peut pas les lire. Sur un autre appareil, il faudra la saisir une fois.</p>
      ${passFields()}
      <div class="sheet-actions"><button type="button" class="btn ghost" data-action="close-sheet">Annuler</button><button type="submit" class="btn primary">${icon('shield')}Chiffrer</button></div>
    </form>`, (d) => {
    const form = d.querySelector('form');
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (form.pass.value !== form.pass2.value) { toast('Les deux phrases sont différentes'); return; }
      form.querySelector('[type="submit"]').disabled = true;
      const { key, meta, recoveryKey } = await createVault(form.pass.value);
      await setKey(key, meta);
      syncNow().catch(() => {});
      closeSheet(() => showRecoveryKey(recoveryKey));
    });
    focusSoon(form.pass);
  });
}

function openUnlockDrive() {
  const meta = state.settings.crypto;
  if (!meta) return;
  openSheet(`
    <form class="enc-form">
      <h2 class="sheet-title">Phrase secrète</h2>
      <p class="fine">Tes données du Drive sont chiffrées. Saisis ta phrase secrète une fois sur cet appareil.</p>
      <div class="segmented wide"><button type="button" class="on" data-mode="pass">Phrase secrète</button><button type="button" data-mode="rec">Clé de récupération</button></div>
      <label class="field"><span data-label>Phrase secrète</span><input type="password" name="secret" required autocomplete="current-password"></label>
      <div class="sheet-actions"><button type="button" class="btn ghost" data-action="close-sheet">Annuler</button><button type="submit" class="btn primary">Déverrouiller</button></div>
    </form>`, (d) => {
    const form = d.querySelector('form');
    let mode = 'pass';
    form.addEventListener('click', (e) => {
      const b = e.target.closest('[data-mode]');
      if (!b) return;
      mode = b.dataset.mode;
      form.querySelectorAll('[data-mode]').forEach((x) => x.classList.toggle('on', x === b));
      form.querySelector('[data-label]').textContent = mode === 'pass' ? 'Phrase secrète' : 'Clé de récupération (avec ou sans tirets)';
      form.secret.type = mode === 'pass' ? 'password' : 'text';
    });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = form.querySelector('[type="submit"]');
      btn.disabled = true;
      const key = mode === 'pass' ? await unlockWithPassphrase(meta, form.secret.value) : await unlockWithRecovery(meta, form.secret.value);
      btn.disabled = false;
      if (!key) { toast(mode === 'pass' ? 'Phrase incorrecte' : 'Clé de récupération incorrecte'); return; }
      await setKey(key, meta);
      update((s) => { s.sync.status = 'off'; }, { silent: true });
      syncNow().then(() => toast('Données déverrouillées et synchronisées')).catch(() => {});
      closeSheet(() => { if (mode === 'rec') openChangePass(true); });
    });
    focusSoon(form.secret);
  });
}

function openChangePass(afterRecovery = false) {
  openSheet(`
    <form class="enc-form">
      <h2 class="sheet-title">${afterRecovery ? 'Choisis une nouvelle phrase secrète' : 'Changer de phrase secrète'}</h2>
      ${passFields('Nouvelle phrase secrète')}
      <div class="sheet-actions"><button type="button" class="btn ghost" data-action="close-sheet">Plus tard</button><button type="submit" class="btn primary">Enregistrer</button></div>
    </form>`, (d) => {
    const form = d.querySelector('form');
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (form.pass.value !== form.pass2.value) { toast('Les deux phrases sont différentes'); return; }
      const key = await getKey();
      if (!key || !state.settings.crypto) { toast('Déverrouille d\'abord tes données'); return; }
      const meta = { ...(await rewrapPassphrase(state.settings.crypto, key, form.pass.value)), passAt: Date.now() };
      await setKey(key, meta);
      syncNow().catch(() => {});
      closeSheet();
      toast('Nouvelle phrase enregistrée');
    });
    focusSoon(form.pass);
  });
}

// ======================================================================
// Copies datées
// ======================================================================
async function openCopies() {
  openSheet('<div class="copies"><h2 class="sheet-title">Copies datées</h2><p class="loading">Lecture de ton Drive…</p></div>');
  let files = [];
  try { files = await listCopies(); } catch (e) { toast(e.message); }
  const box = document.querySelector('#sheet .copies');
  if (!box) return;
  box.innerHTML = `
    <h2 class="sheet-title">Copies datées</h2>
    <p class="fine">Une copie par jour dans le dossier caché de ton Drive, les ${files.length ? '30 dernières' : '30 derniers jours'} sont gardées. Restaurer remplace tes données actuelles sur tous tes appareils.</p>
    ${files.length ? `<div class="card list">${files.map((f) => {
      const day = f.name.slice(6, 16);
      return `<div class="row-item"><div class="ri-main static"><span><strong>${esc(fmt(day, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }))}</strong><small>${f.size ? Math.round(f.size / 1024) + ' Ko' : ''}</small></span></div><button class="btn small" data-copy="${esc(f.id)}" data-day="${esc(day)}">Restaurer</button></div>`;
    }).join('')}</div>` : '<p class="hint">Aucune copie pour l\'instant. La première sera faite à la prochaine synchronisation.</p>'}
    <div class="sheet-actions"><button class="btn ghost" data-action="close-sheet">Fermer</button></div>`;
  box.addEventListener('click', (e) => {
    const b = e.target.closest('[data-copy]');
    if (!b) return;
    openConfirm({
      title: `Restaurer la copie du ${fmt(b.dataset.day, { day: 'numeric', month: 'long' })} ?`,
      text: 'Tes données actuelles seront remplacées par celles de cette copie, sur cet appareil puis sur les autres. Exporte une sauvegarde avant si tu as un doute.',
      confirm: 'Restaurer',
      onConfirm: async () => {
        try {
          const data = await readCopy(b.dataset.copy);
          replaceState({ ...data, accounts: data.accounts || state.accounts, mails: state.mails, settings: state.settings, sync: state.sync });
          await forceUpload();
          toast('Copie restaurée');
        } catch (err) { toast(err.message); }
      },
    });
  });
}

// ======================================================================
// Section des réglages
// ======================================================================
export function securitySection() {
  const crypto = state.settings.crypto;
  const syncOn = state.settings.syncEnabled;
  const lockedDrive = state.sync.status === 'locked';
  let encStatus;
  if (!syncOn) encStatus = 'Disponible une fois la synchronisation Google Drive activée.';
  else if (lockedDrive) encStatus = 'Tes données du Drive sont chiffrées : saisis ta phrase secrète sur cet appareil.';
  else if (crypto) encStatus = 'Activé : le fichier du Drive est illisible sans ta phrase secrète.';
  else encStatus = 'Désactivé : le fichier du Drive est lisible par ton compte Google.';
  const lockOn = lockEnabled();
  return `
  <section class="group">
    <h3 class="group-title">Compte et sécurité</h3>
    <div class="card form-card">
      <div class="sec-row"><span class="sec-ic">${icon('user')}</span><div><strong>Compte</strong><p class="fine">${syncOn && state.settings.driveEmail ? `Connecté avec ${esc(state.settings.driveEmail)}. Tes données sont rangées dans ton propre Google Drive.` : 'Ton compte Google sert de compte : active la synchronisation ci-dessus pour retrouver tes données sur tous tes appareils.'}</p></div></div>
      <div class="sec-row"><span class="sec-ic">${icon('shield')}</span><div><strong>Chiffrement par phrase secrète</strong><p class="fine">${encStatus}</p>
        <div class="row-gap wrap">
          ${syncOn && lockedDrive ? `<button class="btn small primary" data-action="enc-unlock">Saisir ma phrase</button>` : ''}
          ${syncOn && !crypto && !lockedDrive ? `<button class="btn small primary" data-action="enc-setup">Chiffrer mes données</button>` : ''}
          ${crypto && !lockedDrive ? `<button class="btn small" data-action="enc-change">Changer de phrase</button><button class="btn small ghost danger" data-action="enc-off">Désactiver</button>` : ''}
        </div></div></div>
      <div class="sec-row"><span class="sec-ic">${icon('bell')}</span><div><strong>Verrouillage de l'appli</strong><p class="fine">${lockOn ? `Activé sur cet appareil${lockConf()?.credId ? ', avec empreinte' : ', avec code'}.` : 'Désactivé sur cet appareil.'}</p>
        <div class="row-gap wrap">${lockOn ? '<button class="btn small" data-action="lock-now">Verrouiller maintenant</button><button class="btn small ghost danger" data-action="lock-off">Désactiver</button>' : '<button class="btn small" data-action="lock-setup">Activer</button>'}</div></div></div>
      <div class="sec-row"><span class="sec-ic">${icon('database')}</span><div><strong>Copies datées</strong><p class="fine">${syncOn ? `Une copie par jour dans ton Drive, 30 jours gardés.${state.settings.lastBackup ? ` Dernière copie : ${esc(fmt(state.settings.lastBackup, { day: 'numeric', month: 'long' }))}.` : ''}` : 'Disponibles une fois la synchronisation activée.'} L'export complet reste disponible plus bas.</p>
        ${syncOn ? '<div class="row-gap wrap"><button class="btn small" data-action="copies">Voir les copies</button></div>' : ''}</div></div>
    </div>
  </section>`;
}

// ======================================================================
// Premier lancement
// ======================================================================
export function maybeWelcome() {
  if (local.get('welcome-done') || state.settings.syncEnabled || state.tasks.length || state.projects.length) return;
  openSheet(`
    <div class="welcome">
      <div class="welcome-hero"><span class="hero-shapes" aria-hidden="true"><i></i><i></i><i></i></span><h1>Mon Organisateur</h1><p>Tes projets, tes objectifs et ta vision, sur tous tes appareils.</p></div>
      <button class="btn block w-google" data-w="google">Se connecter avec Google</button>
      <p class="fine">Ton compte Google sert de compte. Tes données sont rangées dans ton propre Google Drive, dans un dossier que seule l'application voit. Tu pourras ensuite les chiffrer avec une phrase secrète.</p>
      <button class="btn ghost block" data-w="skip">Continuer sans compte</button>
    </div>`, (d) => {
    d.querySelector('.welcome').addEventListener('click', async (e) => {
      const b = e.target.closest('[data-w]');
      if (!b) return;
      local.set('welcome-done', '1');
      if (b.dataset.w === 'skip') { closeSheet(); return; }
      try {
        await syncNow({ interactive: true });
        closeSheet(() => toast('Compte connecté. Tu peux chiffrer tes données dans Réglages.'));
      } catch (err) { toast(err.message); }
    });
  });
}

export const secureHandlers = {
  'enc-setup': () => openEncryptionSetup(),
  'enc-unlock': () => openUnlockDrive(),
  'enc-change': () => openChangePass(false),
  'enc-off': () => openConfirm({
    title: 'Désactiver le chiffrement ?',
    text: 'Le fichier de ton Drive sera de nouveau enregistré en clair. Tes autres appareils arrêteront aussi de chiffrer.',
    confirm: 'Désactiver',
    onConfirm: async () => { await clearKey({ disabledHere: true }); syncNow().catch(() => {}); toast('Chiffrement désactivé'); },
  }),
  'lock-setup': () => openLockSetup(),
  'lock-off': () => openLockOff(),
  'lock-now': () => showLock(),
  copies: () => openCopies(),
};

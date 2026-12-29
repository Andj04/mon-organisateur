// Tutoriel du premier lancement : présentation, profil, apparence, tour des vues, puis compte.
// Il peut être revu à tout moment depuis les réglages.
import { state, update, local } from './store.js';
import { esc } from './text.js';
import { icon } from './icons.js';
import { openSheet, closeSheet } from './sheets.js';
import { appearancePicker } from './theme.js';
import { syncNow } from './sync.js';
import { toast } from './toast.js';

export const ROLES = [
  ['etudiant', 'Étudiant·e'],
  ['salarie', 'Salarié·e'],
  ['independant', 'Indépendant·e'],
  ['association', 'Responsable d\'association'],
  ['autre', 'Autre'],
];
export const roleLabel = (k) => ROLES.find(([x]) => x === k)?.[1] || '';

const desk = () => matchMedia('(min-width: 900px)').matches;

const TOUR = () => [
  ['sun', 'Accueil', 'Ta priorité du moment, ta progression du jour, tes rendez-vous et les projets qui n\'avancent plus.'],
  ['tasks', 'Tâches et projets', 'Écris comme tu parles : « réviser les stats demain 18h ». La date, l\'heure et le projet sont trouvés tout seuls.'],
  ['flag', 'Objectifs, vision, habitudes', 'Fixe tes objectifs de l\'année avec des jalons, garde ta vision sous les yeux et suis tes habitudes jour après jour.'],
  ['sparkles', 'Assistant', 'Pose une question ou demande « planifie ma journée ». Il peut ajouter, déplacer ou cocher tes tâches, et tout s\'annule d\'un clic.'],
  desk()
    ? ['monitor', 'Sur ordinateur', 'Change de vue avec les onglets, la molette ou les flèches ← →. Ctrl K ouvre la recherche, le bouton + ajoute une tâche.']
    : ['plus', 'Sur téléphone', 'Le bouton + en bas ajoute une tâche ou une idée. Installe l\'appli sur ton écran d\'accueil depuis le menu du navigateur.'],
];

let step = 0;
let tourIndex = 0;
const STEPS = 5;

function dots() {
  return `<div class="ob-dots" aria-hidden="true">${Array.from({ length: STEPS }, (_, i) => `<i class="${i === step ? 'on' : i < step ? 'done' : ''}"></i>`).join('')}</div>`;
}

function stepHtml() {
  const back = step > 0 ? '<button class="btn ghost" data-ob="back">Retour</button>' : '<button class="btn ghost" data-ob="skip">Passer</button>';
  const next = (label = 'Continuer') => `<button class="btn primary" data-ob="next">${label}</button>`;
  if (step === 0) {
    return `
      <div class="welcome-hero"><span class="hero-shapes" aria-hidden="true"><i></i><i></i><i></i></span>
        <h1>Bienvenue dans Mon Organisateur</h1>
        <p>Tes tâches, ton agenda, tes projets et tes objectifs au même endroit. Gratuit, en français, sur ordinateur et sur téléphone.</p></div>
      <p class="ob-text">En une minute, on règle l'appli pour toi. Tu pourras tout changer plus tard dans Réglages.</p>
      ${dots()}<div class="sheet-actions">${back}${next('Commencer')}</div>`;
  }
  if (step === 1) {
    const role = state.shared.role || '';
    return `
      <h2 class="sheet-title">Faisons connaissance</h2>
      <label class="field"><span>Ton prénom</span><input data-ob-field="name" value="${esc(state.shared.name || '')}" placeholder="Prénom" autocomplete="given-name"></label>
      <div class="field"><span>Tu es plutôt…</span><div class="chips wrap">${ROLES.map(([k, label]) => `<button class="chip ${role === k ? 'on' : ''}" data-ob-role="${k}">${label}</button>`).join('')}</div></div>
      <label class="field"><span>En une phrase, ce qui t'occupe en ce moment (facultatif)</span>
        <textarea data-ob-field="about" rows="2" maxlength="300" placeholder="Par exemple : dernière année d'école, recherche de stage et bureau d'une association">${esc(state.shared.about || '')}</textarea></label>
      <p class="fine">L'assistant s'en sert pour te donner des conseils adaptés. Rien n'est obligatoire.</p>
      ${dots()}<div class="sheet-actions">${back}${next()}</div>`;
  }
  if (step === 2) {
    return `
      <h2 class="sheet-title">Choisis ton style</h2>
      <p class="ob-text">Trois couleurs, chacune en clair ou en sombre. « Auto » suit le réglage de ton appareil.</p>
      <div class="ob-appearance" data-ob-appearance>${appearancePicker()}</div>
      <div class="ob-preview" aria-hidden="true"><b></b><span><i></i><i></i></span><em>Ajouter</em></div>
      ${dots()}<div class="sheet-actions">${back}${next()}</div>`;
  }
  if (step === 3) {
    const tour = TOUR();
    const [ic, title, text] = tour[tourIndex];
    const last = tourIndex === tour.length - 1;
    return `
      <h2 class="sheet-title">Ce que tu peux faire</h2>
      <div class="ob-card" aria-live="polite"><span class="ob-ic">${icon(ic)}</span><strong>${title}</strong><p>${text}</p></div>
      <div class="ob-mini" aria-hidden="true">${tour.map((_, i) => `<i class="${i === tourIndex ? 'on' : ''}"></i>`).join('')}</div>
      ${dots()}<div class="sheet-actions">${tourIndex ? '<button class="btn ghost" data-ob="prev-card">Précédent</button>' : back}
        ${last ? next() : '<button class="btn primary" data-ob="next-card">Suivant</button>'}</div>`;
  }
  return `
    <h2 class="sheet-title">Ton compte</h2>
    <button class="btn block w-google" data-ob="google">Se connecter avec Google</button>
    <p class="ob-text">Ton compte Google sert de compte. Tes données sont rangées dans <b>ton propre</b> Google Drive, dans un dossier que seule l'application voit : personne d'autre n'y a accès. Tu les retrouves sur tous tes appareils et tu peux les chiffrer avec une phrase secrète.</p>
    <button class="btn ghost block" data-ob="local">Continuer sans compte</button>
    <p class="ob-text">Sans compte, tout reste sur cet appareil. Tu pourras te connecter plus tard dans Réglages.</p>
    ${dots()}<div class="sheet-actions">${back}</div>`;
}

function finish(then) {
  local.set('welcome-done', '1');
  local.set('tutorial-done', '1');
  closeSheet(then);
}

function paint(box) {
  box.innerHTML = stepHtml();
  box.querySelector('input, textarea, [data-ob="next"], [data-ob="next-card"]')?.focus({ preventScroll: true });
}

// Met à jour le choix de couleur et le mode affichés dans le tutoriel, après un clic.
export function refreshPickers() {
  const slot = document.querySelector('#sheet [data-ob-appearance]');
  if (slot) slot.innerHTML = appearancePicker();
}

export function openTutorial() {
  step = 0;
  tourIndex = 0;
  openSheet('<div class="onboarding"></div>', (d) => {
    const box = d.querySelector('.onboarding');
    paint(box);
    box.addEventListener('input', (e) => {
      const f = e.target.dataset.obField;
      if (f) update((s) => { s.shared[f] = e.target.value.trim(); }, { silent: true });
    });
    box.addEventListener('click', async (e) => {
      const role = e.target.closest('[data-ob-role]');
      if (role) {
        const k = role.dataset.obRole;
        update((s) => { s.shared.role = s.shared.role === k ? '' : k; }, { silent: true });
        box.querySelectorAll('[data-ob-role]').forEach((b) => b.classList.toggle('on', b.dataset.obRole === state.shared.role));
        return;
      }
      const b = e.target.closest('[data-ob]');
      if (!b) return;
      const a = b.dataset.ob;
      if (a === 'next') { step = Math.min(STEPS - 1, step + 1); tourIndex = 0; paint(box); }
      else if (a === 'back') { step = Math.max(0, step - 1); paint(box); }
      else if (a === 'next-card') { tourIndex++; paint(box); }
      else if (a === 'prev-card') { tourIndex--; paint(box); }
      else if (a === 'skip' || a === 'local') { finish(() => update(() => {})); }
      else if (a === 'google') {
        b.disabled = true;
        try {
          await syncNow({ interactive: true });
          finish(() => toast('Compte connecté. Tu peux chiffrer tes données dans Réglages.'));
        } catch (err) {
          b.disabled = false;
          toast(err.message);
        }
      }
    });
  });
}

// Au premier lancement seulement : appareil neuf et aucune donnée.
export function maybeTutorial() {
  if (local.get('tutorial-done') || local.get('welcome-done') || state.settings.syncEnabled || state.tasks.length || state.projects.length) return;
  openTutorial();
}

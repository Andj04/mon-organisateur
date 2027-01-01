// Gestion de vie : objectifs de l'année, vision board, habitudes, équilibre entre domaines,
// et alerte quand une tâche n'a pas démarré à la date prévue.
import { storeImage, photoTag, hasPhoto, legacyImage } from './images.js';
import { state, update, uid } from './store.js';
import { esc } from './text.js';
import { icon } from './icons.js';
import { todayISO, addDays, fmt, weekday, WEEKDAYS_SHORT, MONDAY_FIRST, dueLabel, toISO, diffDays } from './dates.js';
import { activeProjects, getProject, getTask, updateTask, deleteTask, DOMAINS } from './actions.js';
import { openSheet, closeSheet, focusSoon, openConfirm, openTask } from './sheets.js';
import { toast } from './toast.js';

export { DOMAINS };
const plural = (n, word) => `${n} ${word}${n > 1 ? 's' : ''}`;
const tomb = (s, id) => { s.deleted[id] = Date.now(); };
const domainSelect = (name, value) => `<select name="${name}"><option value="">Aucun</option>${DOMAINS.map((d) => `<option ${d === value ? 'selected' : ''}>${d}</option>`).join('')}</select>`;

// ======================================================================
// Calculs (sans affichage), testés dans tests/life.test.js
// ======================================================================
export function notStartedIn(tasks, today, delay) {
  const limit = addDays(today, -delay);
  return tasks.filter((t) => !t.done && t.start && !t.startedAt && t.start <= limit)
    .sort((a, b) => a.start.localeCompare(b.start));
}
export const notStarted = (today = todayISO()) => notStartedIn(state.tasks, today, Number(state.shared.prefs.startAlertDays ?? 1));

export const plannedOn = (h, iso) => !h.days?.length || h.days.includes(weekday(iso));
export const doneOn = (h, iso) => Boolean(h.log?.[iso]?.done);

// Série : jours prévus faits d'affilée, jusqu'à aujourd'hui (aujourd'hui ne casse pas la série tant qu'il n'est pas fini).
export function streak(h, today) {
  let n = 0;
  let d = doneOn(h, today) ? today : addDays(today, -1);
  const start = h.createdAt ? toISO(new Date(h.createdAt)) : '0000-00-00';
  for (let i = 0; i < 400 && d >= start; i++, d = addDays(d, -1)) {
    if (!plannedOn(h, d)) continue;
    if (doneOn(h, d)) n++; else break;
  }
  return n;
}

export function goalProgressIn(g, tasks) {
  if (g.milestones?.length) return g.milestones.filter((m) => m.done).length / g.milestones.length;
  const ts = tasks.filter((t) => (g.projectIds || []).includes(t.projectId));
  return ts.length ? ts.filter((t) => t.done).length / ts.length : 0;
}
export const goalProgress = (g) => goalProgressIn(g, state.tasks);

// Tâches terminées par domaine (domaine du projet) sur les derniers jours.
export function balanceIn(log, projects, days, now = Date.now()) {
  const since = now - days * 86400000;
  const counts = Object.fromEntries(DOMAINS.map((d) => [d, 0]));
  let none = 0;
  for (const l of log) {
    if (l.at < since) continue;
    const d = projects.find((p) => p.id === l.projectId)?.domain;
    if (d && d in counts) counts[d]++; else none++;
  }
  return { counts, none };
}

// Carte du vision board mise en avant aujourd'hui : change chaque jour.
export function visionOfTheDay(today = todayISO()) {
  const cards = state.vision.filter((c) => c.kind === 'phrase' || (c.kind === 'photo' && (hasPhoto(c) || c.caption)));
  if (!cards.length) return null;
  const n = Math.floor(new Date(today + 'T12:00:00').getTime() / 86400000);
  return cards[n % cards.length];
}

// ======================================================================
// Modifications
// ======================================================================
function saveItem(key, item) {
  const id = item.id || uid();
  update((s) => {
    const cur = s[key].find((x) => x.id === id);
    if (cur) Object.assign(cur, item, { updatedAt: Date.now() });
    else s[key].push({ createdAt: Date.now(), ...item, id, updatedAt: Date.now() });
  });
  return id;
}
function deleteItem(key, id) {
  update((s) => { s[key] = s[key].filter((x) => x.id !== id); tomb(s, id); }, { undoable: true });
}

export function toggleMilestone(goalId, msId) {
  update((s) => {
    const g = s.goals.find((x) => x.id === goalId);
    const m = g?.milestones.find((x) => x.id === msId);
    if (m) { m.done = !m.done; g.updatedAt = Date.now(); }
  });
}

export function toggleHabitDay(id, day) {
  update((s) => {
    const h = s.habits.find((x) => x.id === id);
    if (!h) return;
    h.log ||= {};
    h.log[day] = { done: !doneOn(h, day), at: Date.now() };
    h.updatedAt = Date.now();
  });
}

export function startTask(id) {
  updateTask(id, { startedAt: Date.now() });
  toast('C\'est parti ! La tâche est marquée en cours.');
}

// ======================================================================
// Objectifs et équilibre de vie
// ======================================================================
const year = () => new Date().getFullYear();
const deadlineLabel = (g) => (g.deadline ? `avant le ${fmt(g.deadline, { day: 'numeric', month: 'long' })}` : '');

export function goalsList() {
  if (!state.goals.length) {
    return `<div class="empty">${icon('flag', 'empty-ic')}<h3>Aucun objectif pour l'instant</h3><p>Fixe 3 à 5 objectifs pour l'année. Relie-leur des projets : leur avancement se calculera tout seul.</p><button class="btn primary" data-action="new-goal">${icon('plus')}Nouvel objectif</button></div>`;
  }
  return `<div class="goals">${state.goals.map((g, i) => {
    const pct = Math.round(goalProgress(g) * 100);
    const projects = (g.projectIds || []).map(getProject).filter(Boolean);
    return `
    <article class="goal" style="--i:${i}">
      <div class="goal-top">
        <i class="goal-shape s${i % 3}" aria-hidden="true"></i>
        <h3>${esc(g.title)}</h3>
        <small>${esc([g.domain, deadlineLabel(g)].filter(Boolean).join(', '))}</small>
        <button class="icon-btn small" data-action="edit-goal" data-id="${g.id}" aria-label="Modifier l'objectif">${icon('pencil')}</button>
      </div>
      <div class="goal-progress"><span class="d-bar big"><i style="--w:${pct}%"></i></span><b>${pct}%</b></div>
      ${g.milestones?.length ? `<ul class="milestones">${g.milestones.map((m) => `
        <li><button class="ms ${m.done ? 'done' : ''}" data-action="toggle-milestone" data-goal="${g.id}" data-id="${m.id}" aria-label="${m.done ? 'Décocher' : 'Cocher'} le jalon">${icon('check')}</button><span class="${m.done ? 'done' : ''}">${esc(m.title)}</span></li>`).join('')}</ul>` : ''}
      ${projects.length ? `<p class="goal-links">Projets liés : ${projects.map((p) => `<a href="#/projet/${p.id}">${esc(p.name)}</a>`).join(', ')}</p>` : ''}
    </article>`;
  }).join('')}</div>`;
}

export function balanceCard() {
  const { counts, none } = balanceIn(state.log, state.projects, 30);
  const max = Math.max(1, ...Object.values(counts), none);
  const used = new Set([...state.projects.map((p) => p.domain), ...state.goals.map((g) => g.domain), ...state.habits.map((h) => h.domain)].filter(Boolean));
  const quiet = DOMAINS.filter((d) => used.has(d) && !counts[d]);
  const rows = DOMAINS.filter((d) => used.has(d) || counts[d]);
  return `
  <section class="balance">
    <h2 class="d-col-title">Équilibre de vie</h2>
    <p class="balance-sub">Tâches terminées par domaine sur 30 jours</p>
    ${rows.length ? rows.map((d, i) => `<div class="bal-row ${counts[d] ? '' : 'is-quiet'}"><span>${esc(d)}</span><small>${plural(counts[d], 'tâche')}</small><span class="bal-bar"><i style="--w:${(counts[d] / max) * 100}%; --i:${i}"></i></span></div>`).join('')
      : '<p class="balance-sub">Choisis un domaine pour tes projets (Études, Carrière, Santé…) dans leur fiche : l\'équilibre apparaîtra ici.</p>'}
    ${none ? `<div class="bal-row"><span>Sans domaine</span><small>${plural(none, 'tâche')}</small><span class="bal-bar"><i style="--w:${(none / max) * 100}%"></i></span></div>` : ''}
    ${quiet.length ? `<p class="balance-note">${esc(quiet.join(' et '))} ${quiet.length > 1 ? 'sont' : 'est'} en retrait ce mois-ci : aucune tâche terminée depuis 30 jours.</p>` : ''}
  </section>`;
}

export function openGoal(id) {
  const g = id ? state.goals.find((x) => x.id === id) : { title: '', domain: '', deadline: `${year()}-12-31`, milestones: [], projectIds: [] };
  if (!g) return;
  let milestones = (g.milestones || []).map((m) => ({ ...m }));
  const projectIds = new Set(g.projectIds || []);
  const msList = () => milestones.map((m, i) => `<div class="ms-edit"><input data-ms="${i}" value="${esc(m.title)}" aria-label="Jalon ${i + 1}"><button type="button" class="icon-btn small" data-ms-del="${i}" aria-label="Retirer">${icon('x')}</button></div>`).join('');
  openSheet(`
    <form class="goal-form">
      <h2 class="sheet-title">${id ? 'Objectif' : 'Nouvel objectif'}</h2>
      <label class="field"><span>Objectif</span><input name="title" required maxlength="90" value="${esc(g.title)}" placeholder="Ex : décrocher un stage de fin d'études" autocomplete="off"></label>
      <div class="ts-grid">
        <label class="field"><span>Domaine</span>${domainSelect('domain', g.domain)}</label>
        <label class="field"><span>Échéance</span><input type="date" name="deadline" value="${esc(g.deadline || '')}"></label>
      </div>
      <div class="field"><span>Jalons (étapes à cocher)</span><div class="ms-list">${msList()}</div>
        <div class="ms-add"><input name="newms" placeholder="Ajouter un jalon puis Entrée" autocomplete="off" enterkeyhint="done"></div></div>
      ${activeProjects().length ? `<div class="field"><span>Projets liés</span><div class="chips wrap">${activeProjects().map((p) => `<button type="button" class="chip ${projectIds.has(p.id) ? 'on' : ''}" data-proj="${p.id}">${esc(p.name)}</button>`).join('')}</div>
        <small class="fine">Sans jalon, l'avancement se calcule avec les tâches terminées de ces projets.</small></div>` : ''}
      <div class="sheet-actions">
        ${id ? `<button type="button" class="btn ghost danger" data-del>${icon('trash')}Supprimer</button>` : '<button type="button" class="btn ghost" data-action="close-sheet">Annuler</button>'}
        <button type="submit" class="btn primary">Enregistrer</button>
      </div>
    </form>`, (d) => {
    const form = d.querySelector('form');
    const redraw = () => { form.querySelector('.ms-list').innerHTML = msList(); };
    form.addEventListener('input', (e) => { if (e.target.dataset.ms) milestones[Number(e.target.dataset.ms)].title = e.target.value; });
    form.newms.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      if (!form.newms.value.trim()) return;
      milestones.push({ id: uid(), title: form.newms.value.trim(), done: false });
      form.newms.value = '';
      redraw();
    });
    form.addEventListener('click', (e) => {
      const del = e.target.closest('[data-ms-del]');
      if (del) { milestones.splice(Number(del.dataset.msDel), 1); redraw(); }
      const pb = e.target.closest('[data-proj]');
      if (pb) { const pid = pb.dataset.proj; if (projectIds.has(pid)) projectIds.delete(pid); else projectIds.add(pid); pb.classList.toggle('on'); }
      if (e.target.closest('[data-del]')) openConfirm({ title: 'Supprimer cet objectif ?', text: 'Ses jalons seront supprimés. Les projets liés ne changent pas.', confirm: 'Supprimer', onConfirm: () => { deleteItem('goals', id); toast('Objectif supprimé', { action: 'Annuler', undo: true }); } });
    });
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (form.newms.value.trim()) milestones.push({ id: uid(), title: form.newms.value.trim(), done: false });
      saveItem('goals', { ...(id ? { id } : {}), title: form.title.value.trim(), domain: form.domain.value, deadline: form.deadline.value || null, milestones: milestones.filter((m) => m.title.trim()), projectIds: [...projectIds] });
      closeSheet();
      toast(id ? 'Objectif enregistré' : 'Objectif ajouté');
    });
    if (!id) focusSoon(form.title);
  });
}

// ======================================================================
// Vision board
// ======================================================================
const ROT = [-2.5, 1.8, -1.2, 2.4, -1.8, 1.2, -2.2, 2];
// Petites variations propres à chaque carte (décalage, scotch, punaise), toujours les mêmes pour une carte donnée.
const DX = [-10, 14, -4, 8, -14, 6, 12, -8, 2];
const DY = [6, -12, 14, -4, 10, -8, 2, 16, -10];
const TAPE = [-6, 4, -2, 7, -8, 3, 5];
const PIN = ['#ff5a3c', '#ffd23f', '#3ec1d3', '#ff8fab', '#7bd389', '#a29bfe'];
const PAPER = ['#fff6d6', '#ffe3e3', '#e3f1ff', '#e9ffe3', '#f3e8ff', '#fff'];
export const VISION_STYLE = { ROT, DX, DY, TAPE, PIN, PAPER };
export const VISION_LAYOUTS = [['polaroid', 'Polaroïds'], ['collage', 'Collage'], ['liege', 'Liège'], ['mosaique', 'Mosaïque']];
const visionLayout = () => (VISION_LAYOUTS.some(([k]) => k === state.shared.prefs.visionLayout) ? state.shared.prefs.visionLayout : 'polaroid');

function visionCard(c, i) {
  const rot = `--rot:${ROT[i % ROT.length]}deg; --i:${i}; --dx:${DX[i % DX.length]}px; --dy:${DY[i % DY.length]}px; --tape:${TAPE[i % TAPE.length]}deg; --pin:${PIN[i % PIN.length]}; --paper:${PAPER[i % PAPER.length]}`;
  if (c.kind === 'phrase') return `<button class="vcard k-phrase" style="${rot}" data-action="edit-vision" data-id="${c.id}"><span class="vc-quote">« ${esc(c.text)} »</span>${c.domain ? `<small>${esc(c.domain)}</small>` : ''}</button>`;
  if (c.kind === 'mot') return `<button class="vcard k-mot" style="${rot}" data-action="edit-vision" data-id="${c.id}"><small>Mon mot pour ${year()}</small><span class="vc-word">${esc(c.text)}</span></button>`;
  if (c.kind === 'objectif') {
    const g = state.goals.find((x) => x.id === c.goalId);
    const pct = g ? Math.round(goalProgress(g) * 100) : 0;
    return `<button class="vcard k-goal" style="${rot}" data-action="edit-vision" data-id="${c.id}"><small>Objectif lié</small><span class="vc-word">${esc(g ? g.title : 'Objectif supprimé')}</span><span class="d-bar"><i style="--w:${pct}%"></i></span></button>`;
  }
  return `<button class="vcard k-photo" style="${rot}" data-action="edit-vision" data-id="${c.id}">
    <span class="vc-img">${photoTag(c) || `${icon('upload')}<em>Ajoute ta photo</em>`}</span>
    <strong>${esc(c.domain || '')}</strong><small>${esc(c.caption || '')}</small></button>`;
}

export function visionBoard() {
  const cards = [...state.vision].sort((a, b) => (a.order ?? a.createdAt ?? 0) - (b.order ?? b.createdAt ?? 0));
  return `
  <div class="vboard lay-${visionLayout()}" id="vboard">
    ${cards.map(visionCard).join('')}
    <button class="vcard k-add" data-action="new-vision" style="--rot:0deg; --i:${cards.length}">${icon('plus')}<span>Ajouter une carte</span><small>Photo, phrase, mot de l'année ou objectif</small></button>
  </div>`;
}

export function visionFooter() {
  const r = state.shared.prefs.visionReminder || 'jour';
  const b = (k, l) => `<button class="${r === k ? 'on' : ''}" data-action="vision-reminder" data-key="${k}">${l}</button>`;
  const lay = visionLayout();
  return `<div class="vfoot"><span>Disposition</span><div class="vseg" role="radiogroup" aria-label="Disposition du vision board">${VISION_LAYOUTS.map(([k, l]) => `<button class="${lay === k ? 'on' : ''}" role="radio" aria-checked="${lay === k}" data-action="vision-layout" data-key="${k}">${l}</button>`).join('')}</div>
    <span>Me rappeler mon vision board</span><div class="vseg">${b('jamais', 'Jamais')}${b('jour', 'Chaque jour')}${b('semaine', 'Chaque semaine')}</div><small>Passe la souris sur une carte pour la mettre en avant</small></div>`;
}

// Plusieurs photos d'un coup : une carte par photo, en qualité d'origine, avec la même légende et le même domaine si donnés.
export async function addVisionPhotos(files, { caption = '', domain = '' } = {}) {
  const images = files.filter((f) => /^image\//.test(f.type));
  if (!images.length) { toast('Aucune image dans la sélection.'); return 0; }
  if (images.length > 1) toast(`Ajout de ${images.length} photos…`);
  const ids = [];
  const refused = [];
  for (const f of images) {
    try { ids.push(await storeImage(f)); } catch (err) { refused.push(`${f.name} : ${err.message}`); }
  }
  if (ids.length) {
    const now = Date.now();
    update((s) => {
      ids.forEach((imageId, i) => s.vision.push({ id: uid(), kind: 'photo', imageId, image: '', caption, domain, text: '', goalId: null, order: now + i, createdAt: now, updatedAt: now }));
    }, { undoable: true });
  }
  const skipped = files.length - images.length + refused.length;
  if (ids.length) toast(`${ids.length} carte${ids.length > 1 ? 's' : ''} ajoutée${ids.length > 1 ? 's' : ''}${skipped ? ` (${skipped} fichier${skipped > 1 ? 's' : ''} ignoré${skipped > 1 ? 's' : ''})` : ''}`, { action: 'Annuler', undo: true });
  else toast(refused[0] || 'Aucune photo n\'a pu être ajoutée.');
  return ids.length;
}

export function openVision(id) {
  const c = id ? state.vision.find((x) => x.id === id) : { kind: 'photo', text: '', caption: '', domain: '', image: '', goalId: null };
  if (!c) return;
  let kind = c.kind;
  let image = legacyImage(c.image); // ancienne photo réduite, gardée tant qu'on n'en choisit pas une nouvelle
  let imageId = c.imageId || '';
  const body = () => {
    if (kind === 'photo') return `
      <div class="field"><span>Photo</span>
        <label class="vphoto">${photoTag({ imageId, image }) || `${icon('upload')}<em>Choisir une photo</em>`}<input type="file" name="image" accept="image/*" ${id ? '' : 'multiple'} hidden></label>
        ${id ? '' : '<small class="fine">Tu peux choisir plusieurs photos : chacune devient une carte.</small>'}
        <small class="fine">Gardée en qualité d'origine, sans réduction. Elle est rangée sur cet appareil et dans le dossier caché de ton Google Drive${state.settings.crypto ? ', chiffrée' : ''}.</small></div>
      <label class="field"><span>Légende</span><input name="caption" maxlength="80" value="${esc(c.caption || '')}" placeholder="Ex : mon premier poste en conseil"></label>
      <label class="field"><span>Domaine</span>${domainSelect('domain', c.domain)}</label>`;
    if (kind === 'objectif') return state.goals.length
      ? `<label class="field"><span>Objectif</span><select name="goalId">${state.goals.map((g) => `<option value="${g.id}" ${g.id === c.goalId ? 'selected' : ''}>${esc(g.title)}</option>`).join('')}</select></label>`
      : '<p class="fine">Crée d\'abord un objectif dans la vue Objectifs.</p>';
    return `<label class="field"><span>${kind === 'mot' ? 'Ton mot pour l\'année' : 'Ta phrase'}</span><input name="text" maxlength="${kind === 'mot' ? 30 : 140}" value="${esc(c.text || '')}" placeholder="${kind === 'mot' ? 'Ex : Oser' : 'Une phrase qui te porte'}" autocomplete="off"></label>
      ${kind === 'phrase' ? `<label class="field"><span>Domaine</span>${domainSelect('domain', c.domain)}</label>` : ''}`;
  };
  const kinds = [['photo', 'Photo'], ['phrase', 'Phrase'], ['mot', 'Mot de l\'année'], ['objectif', 'Objectif']];
  openSheet(`
    <form class="vision-form">
      <h2 class="sheet-title">${id ? 'Carte du vision board' : 'Nouvelle carte'}</h2>
      <div class="segmented wide">${kinds.map(([k, l]) => `<button type="button" class="${k === kind ? 'on' : ''}" data-kind="${k}">${l}</button>`).join('')}</div>
      <div class="vf-body">${body()}</div>
      <div class="sheet-actions">
        ${id ? `<button type="button" class="btn ghost danger" data-del>${icon('trash')}Supprimer</button>` : '<button type="button" class="btn ghost" data-action="close-sheet">Annuler</button>'}
        <button type="submit" class="btn primary">Enregistrer</button>
      </div>
    </form>`, (d) => {
    const form = d.querySelector('form');
    const redraw = () => { form.querySelector('.vf-body').innerHTML = body(); };
    form.addEventListener('click', (e) => {
      const k = e.target.closest('[data-kind]');
      if (k) { kind = k.dataset.kind; form.querySelectorAll('[data-kind]').forEach((x) => x.classList.toggle('on', x === k)); redraw(); }
      if (e.target.closest('[data-del]')) { deleteItem('vision', id); closeSheet(); toast('Carte supprimée', { action: 'Annuler', undo: true }); }
    });
    form.addEventListener('change', async (e) => {
      if (e.target.name !== 'image' || !e.target.files[0]) return;
      if (!id && e.target.files.length > 1) {
        // Plusieurs photos : une carte chacune, avec la légende et le domaine déjà saisis.
        const files = [...e.target.files];
        const caption = form.caption?.value.trim() || '';
        const domain = form.domain?.value || '';
        closeSheet(() => addVisionPhotos(files, { caption, domain }));
        return;
      }
      try {
        imageId = await storeImage(e.target.files[0]);
        image = '';
        const caption = form.caption?.value;
        redraw();
        if (caption != null) form.caption.value = caption;
      } catch (err) { toast(err.message); }
    });
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const v = (n) => form.elements[n]?.value?.trim() ?? '';
      const item = { ...(id ? { id } : { order: Date.now() }), kind, domain: v('domain'), text: v('text'), caption: v('caption'), image: kind === 'photo' && !imageId ? image : '', imageId: kind === 'photo' ? imageId : '', goalId: kind === 'objectif' ? v('goalId') || null : null };
      if (kind === 'objectif' && !item.goalId) { toast('Crée d\'abord un objectif'); return; }
      if ((kind === 'phrase' || kind === 'mot') && !item.text) { toast('Écris ta phrase ou ton mot'); return; }
      saveItem('vision', item);
      closeSheet();
      toast(id ? 'Carte enregistrée' : 'Carte ajoutée');
    });
  });
}

// ======================================================================
// Habitudes
// ======================================================================
const scheduleLabel = (h) => {
  if (!h.days?.length || h.days.length === 7) return 'Chaque jour';
  if (h.days.length === 5 && [1, 2, 3, 4, 5].every((d) => h.days.includes(d))) return 'Du lundi au vendredi';
  return MONDAY_FIRST.filter((d) => h.days.includes(d)).map((d) => WEEKDAYS_SHORT[d]).join(', ');
};

export function habitsTable(days = 14) {
  const today = todayISO();
  if (!state.habits.length) {
    return `<div class="empty">${icon('repeat', 'empty-ic')}<h3>Aucune habitude suivie</h3><p>Sport, lecture, révisions, budget… Coche chaque jour ce que tu as fait et regarde ta série grandir.</p><button class="btn primary" data-action="new-habit">${icon('plus')}Nouvelle habitude</button></div>`;
  }
  const dates = Array.from({ length: days }, (_, i) => addDays(today, i - days + 1));
  return `
  <div class="habits" style="--n:${days}">
    <div class="h-row h-head"><span class="h-label">${days} derniers jours</span>${dates.map((d) => `<span class="h-day ${d === today ? 'today' : ''}">${esc(WEEKDAYS_SHORT[weekday(d)].charAt(0))}</span>`).join('')}<span class="h-streak">Série</span></div>
    ${state.habits.map((h, i) => {
      const created = h.createdAt ? toISO(new Date(h.createdAt)) : dates[0];
      const s = streak(h, today);
      return `
      <div class="h-row" style="--i:${i}">
        <button class="h-label" data-action="edit-habit" data-id="${h.id}"><strong>${esc(h.title)}</strong><small>${esc(scheduleLabel(h))}</small></button>
        ${dates.map((d) => {
          const planned = plannedOn(h, d);
          const done = doneOn(h, d);
          const cls = done ? 'done' : !planned ? 'off' : d < today && d >= created ? 'missed' : 'todo';
          const label = `${fmt(d, { weekday: 'long', day: 'numeric' })} : ${done ? 'fait' : !planned ? 'pas prévu' : cls === 'missed' ? 'prévu, pas fait' : 'à faire'}`;
          return `<button class="h-cell ${cls} ${d === today ? 'today' : ''}" data-action="habit-day" data-id="${h.id}" data-day="${d}" aria-label="${esc(label)}" title="${esc(label)}"></button>`;
        }).join('')}
        <b class="h-streak">${s ? `${s} ${!h.days?.length || h.days.length === 7 ? 'j' : 'fois'}` : '·'}</b>
      </div>`;
    }).join('')}
  </div>
  <p class="h-legend"><i class="h-cell done"></i>fait <i class="h-cell todo"></i>prévu <i class="h-cell missed"></i>prévu mais pas fait <i class="h-cell off"></i>pas prévu ce jour-là. Clique sur une case pour la cocher.</p>`;
}

export function habitsToday() {
  const today = todayISO();
  const list = state.habits.filter((h) => plannedOn(h, today));
  if (!list.length) return '<p class="d-empty">Aucune habitude prévue aujourd\'hui.</p>';
  return `<div class="h-today">${list.map((h) => {
    const done = doneOn(h, today);
    const goal = state.goals.find((g) => g.id === h.goalId);
    return `<button class="h-chip ${done ? 'done' : ''}" data-action="habit-day" data-id="${h.id}" data-day="${today}"><strong>${esc(h.title)}</strong><small>${done ? 'fait' : 'à faire'}</small>${goal ? `<em>Fait avancer « ${esc(goal.title)} »</em>` : ''}</button>`;
  }).join('')}</div>`;
}

export function openHabit(id) {
  const h = id ? state.habits.find((x) => x.id === id) : { title: '', domain: '', days: [], goalId: null };
  if (!h) return;
  let days = [...(h.days || [])];
  const dayBtns = () => MONDAY_FIRST.map((d) => `<button type="button" class="${!days.length || days.includes(d) ? 'on' : ''}" data-day="${d}">${WEEKDAYS_SHORT[d]}</button>`).join('');
  openSheet(`
    <form class="habit-form">
      <h2 class="sheet-title">${id ? 'Habitude' : 'Nouvelle habitude'}</h2>
      <label class="field"><span>Habitude</span><input name="title" required maxlength="60" value="${esc(h.title)}" placeholder="Ex : lecture, 20 minutes" autocomplete="off"></label>
      <div class="field"><span>Jours prévus</span><div class="days">${dayBtns()}</div><small class="fine">Tous les jours allumés = chaque jour.</small></div>
      <div class="ts-grid">
        <label class="field"><span>Domaine</span>${domainSelect('domain', h.domain)}</label>
        <label class="field"><span>Objectif lié</span><select name="goalId"><option value="">Aucun</option>${state.goals.map((g) => `<option value="${g.id}" ${g.id === h.goalId ? 'selected' : ''}>${esc(g.title)}</option>`).join('')}</select></label>
      </div>
      <div class="sheet-actions">
        ${id ? `<button type="button" class="btn ghost danger" data-del>${icon('trash')}Supprimer</button>` : '<button type="button" class="btn ghost" data-action="close-sheet">Annuler</button>'}
        <button type="submit" class="btn primary">Enregistrer</button>
      </div>
    </form>`, (d) => {
    const form = d.querySelector('form');
    form.addEventListener('click', (e) => {
      const b = e.target.closest('[data-day]');
      if (b) {
        const v = Number(b.dataset.day);
        const all = days.length ? days : [0, 1, 2, 3, 4, 5, 6];
        days = all.includes(v) ? all.filter((x) => x !== v) : [...all, v];
        if (!days.length || days.length === 7) days = [];
        form.querySelector('.days').innerHTML = dayBtns();
      }
      if (e.target.closest('[data-del]')) openConfirm({ title: `Supprimer « ${h.title} » ?`, text: 'Son historique sera supprimé.', confirm: 'Supprimer', onConfirm: () => { deleteItem('habits', id); toast('Habitude supprimée', { action: 'Annuler', undo: true }); } });
    });
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      saveItem('habits', { ...(id ? { id } : { log: {} }), title: form.title.value.trim(), domain: form.domain.value, days, goalId: form.goalId.value || null });
      closeSheet();
      toast(id ? 'Habitude enregistrée' : 'Habitude ajoutée');
    });
    if (!id) focusSoon(form.title);
  });
}

// ======================================================================
// Alerte « pas encore commencé »
// ======================================================================
export function notStartedCard() {
  const t = notStarted()[0];
  if (!t) return '';
  const days = diffDays(todayISO(), t.start);
  return `
  <div class="d-nudge ns-card">
    <strong>Pas encore commencé</strong>
    <span>${esc(t.title)} devait commencer ${days ? `il y a ${plural(days, 'jour')}` : 'aujourd\'hui'}.</span>
    <div class="row-gap"><button class="btn small d-dark" data-action="start-task" data-id="${t.id}">Je commence</button><button class="btn small ghost" data-action="not-started" data-id="${t.id}">Autres choix</button></div>
  </div>`;
}

export function openNotStarted(id) {
  const t = getTask(id);
  if (!t) return;
  const delay = Number(state.shared.prefs.startAlertDays ?? 1);
  const opt = (v, l) => `<button type="button" class="${delay === v ? 'on' : ''}" data-delay="${v}">${l}</button>`;
  openSheet(`
    <div class="ns-sheet">
      <span class="ns-shapes" aria-hidden="true"><i></i><i></i></span>
      <h2 class="ns-title">Pas encore commencé</h2>
      <p>${esc(t.title)}. Début prévu ${esc(dueLabel(t.start).toLowerCase())}${t.due ? `, à rendre ${esc(dueLabel(t.due).toLowerCase())}` : ''}.</p>
      <div class="ns-pref"><span>M'alerter quand une tâche n'a pas démarré</span><div class="vseg">${opt(0, 'Le jour même')}${opt(1, '1 jour après')}${opt(3, '3 jours après')}</div></div>
      <div class="ns-actions">
        <button class="btn d-dark" data-ns="start">Je commence</button>
        <button class="btn" data-ns="split">Découper</button>
        <button class="btn" data-ns="later">Reporter de 3 jours</button>
        <button class="btn ghost danger" data-ns="drop">Abandonner</button>
      </div>
    </div>`, (d) => {
    d.querySelector('.ns-sheet').addEventListener('click', (e) => {
      const p = e.target.closest('[data-delay]');
      if (p) {
        update((s) => { s.shared.prefs.startAlertDays = Number(p.dataset.delay); });
        d.querySelectorAll('[data-delay]').forEach((x) => x.classList.toggle('on', x === p));
      }
      const b = e.target.closest('[data-ns]');
      if (!b) return;
      if (b.dataset.ns === 'start') { closeSheet(); startTask(id); }
      if (b.dataset.ns === 'split') { closeSheet(() => openTask(id)); toast('Ajoute des sous-tâches plus petites pour démarrer plus facilement'); }
      if (b.dataset.ns === 'later') {
        const start = addDays(todayISO(), 3);
        updateTask(id, { start });
        closeSheet();
        toast(`Début reporté ${dueLabel(start).toLowerCase()}`);
      }
      if (b.dataset.ns === 'drop') { deleteTask(id); closeSheet(); toast('Tâche abandonnée', { action: 'Annuler', undo: true }); }
    });
  });
}

export const lifeHandlers = {
  'new-goal': () => openGoal(null),
  'edit-goal': (el) => openGoal(el.dataset.id),
  'toggle-milestone': (el) => toggleMilestone(el.dataset.goal, el.dataset.id),
  'new-vision': () => openVision(null),
  'edit-vision': (el) => openVision(el.dataset.id),
  'vision-full': () => {
    const b = document.getElementById('vboard')?.closest('.vision-wrap');
    if (b?.requestFullscreen) b.requestFullscreen().catch(() => toast('Plein écran indisponible ici'));
  },
  'vision-layout': (el) => update((s) => { s.shared.prefs.visionLayout = el.dataset.key; }),
  'vision-reminder': (el) => update((s) => { s.shared.prefs.visionReminder = el.dataset.key; }),
  'new-habit': () => openHabit(null),
  'edit-habit': (el) => openHabit(el.dataset.id),
  'habit-day': (el) => {
    if (el.dataset.day > todayISO()) { toast('Ce jour n\'est pas encore arrivé'); return; }
    toggleHabitDay(el.dataset.id, el.dataset.day);
  },
  'start-task': (el) => startTask(el.dataset.id),
  'not-started': (el) => openNotStarted(el.dataset.id),
};

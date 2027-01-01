// Point d'entrée : navigation, rendu des écrans et gestion des clics.
import { state, initStore, subscribe, update, replaceState, resetState, flush, local, setAppPassword } from './store.js';
import { icon } from './icons.js';
import { esc } from './text.js';
import { todayISO } from './dates.js';
import { tasksView, projectsView, projectView, inboxView, projectDot, projectOld } from './views.js';
import { todayView } from './today.js';
import { settingsView } from './settings.js';
import { calendarView, calendarHandlers, scrollCalendar, openEvent } from './calendar.js';
import { mailsView, mailHandlers, refreshAll, findMail, isNew, markSeen } from './mail.js';
import { assistantView, assistantHandlers, onChatSubmit, setChatDraft, testAssistant } from './assistant.js';
import { reviewView, followupsView, ideasView, searchView, moreView, setSearch, extrasHandlers, openFollowup } from './extras.js';
import { openTimetableImport } from './timetable.js';
import { initSheets, openQuickAdd, openTask, openProjectEditor, openConfirm, closeSheet, toastDone } from './sheets.js';
import { getTask, activeProjects, completeTask, reopenTask, createTask, rollDailyTasks, addIdea, dueFollowups } from './actions.js';
import { parseQuick } from './parser.js';
import { toast } from './toast.js';
import { startNotifier, enableNotifications, disableNotifications, testNotification, updateBadge } from './notify.js';
import { syncNow, startAutoSync, disconnectSync, afterSync } from './sync.js';
import { preloadGoogle } from './google.js';
import { makeBriefing, briefingHandlers } from './briefing.js';
import { analyzeMails, mailTasksHandlers, proposalsCard } from './mailtasks.js';
import { setMailsTop } from './mail.js';
import { deskView, deskTab, deskTabs, deskRight, panelView, searchOverlay, DESK_TABS } from './desk.js';
import { suggestProject } from './actions.js';
import { secureHandlers, initLock, isLocked } from './secure.js';
import { maybeTutorial, openTutorial, refreshPickers } from './onboarding.js';
import { openAgendaImport } from './agenda-import.js';
import { lifeHandlers, goalsList, balanceCard, visionBoard, visionFooter, habitsTable, habitsToday, addVisionPhotos } from './life.js';

const $ = (sel) => document.querySelector(sel);
const filter = { status: 'open', project: 'all', old: false };

// ---------- Thème (préférence propre à chaque appareil) ----------
import { getTheme, applyTheme, setTheme, setAccent } from './theme.js';

// ---------- Navigation ----------
function route() {
  const [name = 'aujourdhui', ...args] = location.hash.replace(/^#\/?/, '').split('/');
  return { name: name || 'aujourdhui', arg: args[0], arg2: args[1] };
}

const NAV = [
  ['aujourdhui', 'Accueil', 'sun'],
  ['taches', 'Tâches', 'tasks'],
  ['agenda', 'Agenda', 'calendar'],
  ['projets', 'Projets', 'folder'],
  ['mails', 'Mails', 'mail'],
  ['assistant', 'Assistant', 'sparkles'],
  ['objectifs', 'Objectifs', 'flag'],
  ['vision', 'Vision', 'sparkles'],
  ['habitudes', 'Habitudes', 'repeat'],
  ['revue', 'Bilans', 'check'],
  ['relances', 'Relances', 'clock'],
  ['idees', 'Idées', 'pencil'],
  ['recherche', 'Recherche', 'list'],
  ['reglages', 'Réglages', 'sliders'],
];
const TABS = ['aujourdhui', 'agenda', 'taches', 'vision'];
const SECTION_OF = { projet: 'projets', boite: 'projets' };

function badgeFor(k) {
  const today = todayISO();
  if (k === 'aujourdhui') return state.tasks.filter((t) => !t.done && t.due && t.due <= today).length;
  if (k === 'relances') return dueFollowups().length;
  if (k === 'mails') return state.accounts.flatMap((a) => state.mails[a.id]?.items || []).filter((m) => m.important && isNew(m)).length;
  return 0;
}

// ---------- Interface ordinateur ----------
const desk = () => matchMedia('(min-width: 900px)').matches;
const ui = { panel: local.get('assistant-open') === 'true', search: false };
let inkFrom = null;

function initDesk() {
  $('#topbar').innerHTML = `
    <a class="d-brand" href="#/aujourdhui"><span class="d-logo" aria-hidden="true"><i></i></span><span>Mon Organisateur</span></a>
    <div class="d-tabs-wrap"><nav class="d-tabs" id="dtabs" aria-label="Vues"></nav><span class="d-ink" id="dink" aria-hidden="true"></span></div>
    <button class="d-search" data-action="open-search">${icon('list')}<span>Rechercher</span><kbd>Ctrl K</kbd></button>
    <button class="btn d-add" data-action="quick-add">${icon('plus')}<span>Ajouter</span></button>
    <div class="d-right" id="dright"></div>`;
  $('#deskfoot').innerHTML = `
    <span class="d-where"><i></i><span id="dwhere"></span></span>
    <span class="d-track"><i id="dtrack"></i></span>
    <span class="d-hint">Molette appuyée ou flèches ← → pour changer de vue</span>
    <span class="d-pull" id="dpull" aria-hidden="true"><span></span><b><i></i></b></span>
    <button class="d-assist" data-action="toggle-assistant">${icon('sparkles')}Assistant</button>`;
}

function moveInk(animate) {
  const ink = $('#dink');
  const on = document.querySelector('.d-tab.on');
  if (!ink || !on) { if (ink) ink.style.opacity = 0; return; }
  const to = { x: on.offsetLeft, w: on.offsetWidth };
  if (animate && inkFrom) {
    ink.style.transition = 'none';
    ink.style.transform = `translateX(${inkFrom.x}px)`;
    ink.style.width = inkFrom.w + 'px';
    void ink.offsetWidth;
    ink.style.transition = '';
  }
  ink.style.opacity = 1;
  ink.style.transform = `translateX(${to.x}px)`;
  ink.style.width = to.w + 'px';
  inkFrom = to;
}

function renderDeskChrome(r) {
  const active = deskTab(r.name);
  $('#dtabs').innerHTML = deskTabs(active, badgeFor);
  $('#dright').innerHTML = deskRight();
  const i = DESK_TABS.findIndex(([k]) => k === active);
  $('#dwhere').textContent = i >= 0 ? DESK_TABS[i][1] : 'Réglages';
  const track = $('#dtrack');
  track.style.width = `${100 / DESK_TABS.length}%`;
  track.style.transform = `translateX(${Math.max(i, 0) * 100}%)`;
  track.style.opacity = i >= 0 ? 1 : 0;
  document.body.classList.toggle('panel-open', ui.panel);
  // Le panneau n'est réécrit que si son contenu change : un message en cours de saisie n'est pas effacé.
  const panelHtml = ui.panel ? panelView() : '';
  if (panelHtml !== renderChrome.panelHtml) { renderChrome.panelHtml = panelHtml; $('#panel').innerHTML = panelHtml; }
  const ov = $('#overlay');
  ov.hidden = !ui.search;
  ov.innerHTML = ui.search ? searchOverlay() : '';
}

function renderChrome(r) {
  if (desk()) { renderDeskChrome(r); return; }
  const active = SECTION_OF[r.name] || r.name;
  const navItem = ([k, label, ic]) => {
    const n = badgeFor(k);
    return `<a href="#/${k}" class="nav-item ${active === k ? 'on' : ''}">${icon(ic)}<span>${label}</span>${n ? `<b class="badge">${n}</b>` : ''}</a>`;
  };
  const tab = (k) => navItem(NAV.find((x) => x[0] === k));
  const moreOn = !TABS.includes(active);
  const moreBadge = ['relances', 'mails'].reduce((a, k) => a + badgeFor(k), 0);
  $('#tabbar').innerHTML = `
    ${tab('aujourdhui')}${tab('taches')}
    <button class="fab" data-action="quick-add" aria-label="Nouvelle tâche">${icon('plus')}</button>
    ${tab('agenda')}${tab('vision')}
    <a href="#/plus" class="nav-item ${moreOn ? 'on' : ''}">${icon('list')}<span>Plus</span>${moreBadge ? `<b class="badge">${moreBadge}</b>` : ''}</a>`;
}

// Passe à la vue précédente ou suivante (molette, flèches).
function stepView(dir) {
  const i = DESK_TABS.findIndex(([k]) => k === deskTab(route().name));
  const next = DESK_TABS[Math.min(DESK_TABS.length - 1, Math.max(0, (i < 0 ? 0 : i) + dir))][0];
  if (next !== deskTab(route().name)) location.hash = `#/${next}`;
}

function openSearch() { ui.search = true; render(); $('#overlay [data-search]')?.focus(); }
function closeSearch() { if (!ui.search) return; ui.search = false; render(); }
function togglePanel(force) {
  ui.panel = force ?? !ui.panel;
  local.set('assistant-open', ui.panel);
  render();
  if (ui.panel) setTimeout(() => $('#panel textarea[name="q"]')?.focus(), 60);
}

// Molette : fait défiler la liste survolée tant qu'elle peut défiler, sinon change de vue.
const wheel = { acc: 0, lockUntil: 0, lastInner: 0, timer: 0 };
const WHEEL_NEEDED = 420; // distance de molette à parcourir, en continu, pour changer de vue
function wheelHint(dir, ratio) {
  const el = $('#dpull');
  if (!el) return;
  if (!dir || ratio <= 0) { el.classList.remove('on'); return; }
  const i = DESK_TABS.findIndex(([k]) => k === deskTab(route().name));
  const next = DESK_TABS[(i < 0 ? 0 : i) + dir];
  if (!next) { el.classList.remove('on'); return; }
  el.dataset.side = dir > 0 ? 'next' : 'prev';
  el.querySelector('span').textContent = (dir > 0 ? 'Continue vers ' : 'Retour vers ') + next[1];
  el.style.setProperty('--p', Math.min(1, ratio).toFixed(3));
  el.classList.add('on');
}
function canScroll(el, dy, horizontal) {
  for (; el && el !== document.body; el = el.parentElement) {
    const cs = getComputedStyle(el);
    if (horizontal) {
      if (el.scrollWidth > el.clientWidth + 1 && /(auto|scroll)/.test(cs.overflowX)
        && ((dy > 0 && el.scrollLeft + el.clientWidth < el.scrollWidth - 1) || (dy < 0 && el.scrollLeft > 0))) return true;
    } else if (el.scrollHeight > el.clientHeight + 1 && /(auto|scroll)/.test(cs.overflowY)
      && ((dy > 0 && el.scrollTop + el.clientHeight < el.scrollHeight - 1) || (dy < 0 && el.scrollTop > 0))) return true;
  }
  return false;
}
function onWheel(e) {
  if (isLocked()) return;
  if (!desk() || e.ctrlKey || ui.search || $('#sheet').open || e.target.closest('#panel, #overlay, .sheet')) return;
  const horizontal = Math.abs(e.deltaX) > Math.abs(e.deltaY);
  const d = horizontal ? e.deltaX : e.deltaY;
  if (!d) return;
  const now = Date.now();
  if (canScroll(e.target, d, horizontal)) { wheel.lastInner = now; return; }
  e.preventDefault();
  // Un geste qui continue (inertie du pavé tactile) ne fait pas sauter deux vues.
  if (now < wheel.lockUntil) { wheel.lockUntil = now + 220; return; }
  if (now - wheel.lastInner < 450) return;
  clearTimeout(wheel.timer);
  // Une pause de plus d'une demi-seconde, et il faut recommencer depuis zéro.
  wheel.timer = setTimeout(() => { wheel.acc = 0; wheelHint(0, 0); }, 500);
  if (wheel.acc && Math.sign(d) !== Math.sign(wheel.acc)) wheel.acc = 0; // changement de sens
  wheel.acc += Math.max(-120, Math.min(120, d)); // un cran très rapide ne compte pas plus qu'un cran normal
  const dir = wheel.acc > 0 ? 1 : -1;
  wheelHint(dir, Math.abs(wheel.acc) / WHEEL_NEEDED);
  if (Math.abs(wheel.acc) >= WHEEL_NEEDED) {
    wheel.acc = 0;
    wheelHint(0, 0);
    stepView(dir);
    wheel.lockUntil = now + 900;
  }
}

function renderView(r) {
  if (desk()) return deskView(r, { filter, theme: getTheme() });
  switch (r.name) {
    case 'taches': return tasksView(filter);
    case 'agenda': return calendarView(r.arg, r.arg2);
    case 'projets': return projectsView();
    case 'projet': return projectView(r.arg);
    case 'boite': return inboxView();
    case 'mails': return mailsView();
    case 'assistant': return assistantView();
    case 'revue': return reviewView();
    case 'objectifs': return `<div class="page-head"><h1>Objectifs</h1><button class="btn primary" data-action="new-goal">${icon('plus')}<span>Nouveau</span></button></div>${goalsList()}<div class="card d-dark-card m-balance">${balanceCard()}</div>`;
    case 'vision': return `<div class="vision-wrap m-vision"><div class="page-head"><h1>Vision</h1><div class="row-gap"><label class="btn d-outline file-btn" aria-label="Ajouter plusieurs photos">${icon('upload')}<span>Photos</span><input type="file" accept="image/*" multiple data-vision-multi hidden></label><button class="btn d-light" data-action="new-vision">${icon('plus')}<span>Carte</span></button></div></div>${visionBoard()}${visionFooter()}</div>`;
    case 'habitudes': return `<div class="page-head"><h1>Habitudes</h1><button class="btn primary" data-action="new-habit">${icon('plus')}<span>Nouvelle</span></button></div><h3 class="group-title">Aujourd'hui</h3>${habitsToday()}<div class="m-habits">${habitsTable(7)}</div>`;
    case 'relances': return followupsView();
    case 'idees': return ideasView();
    case 'recherche': return searchView();
    case 'plus': return moreView();
    case 'reglages': return settingsView(getTheme());
    default: return todayView();
  }
}

let lastRouteKey = '';
let lastTabIndex = -1;
function render({ transition = false } = {}) {
  let r = route();
  if (desk() && ['assistant', 'recherche', 'plus'].includes(r.name)) {
    // Sur ordinateur, l'assistant est un panneau et la recherche une fenêtre : on reste sur la vue en cours.
    if (r.name === 'assistant') { ui.panel = true; local.set('assistant-open', true); }
    if (r.name === 'recherche') ui.search = true;
    const back = lastRouteKey && !lastRouteKey.startsWith(r.name + '/') ? lastRouteKey.split('/').filter(Boolean).join('/') : 'aujourdhui';
    history.replaceState(null, '', '#/' + back);
    r = route();
  }
  const doRender = () => {
    const view = $('#view');
    // Garde la position des listes qui défilent à l'intérieur des vues.
    const scrolls = {};
    document.querySelectorAll('[data-scroll]').forEach((el) => { scrolls[el.dataset.scroll] = el.scrollTop; });
    // Garde le focus et le curseur dans un champ en cours de saisie.
    const f = document.activeElement;
    const keep = f && f.closest('#view, #panel, #overlay') && f.matches('input[data-setting], textarea[data-setting], input[data-search], input[data-shared-tt], textarea[name="q"]')
      ? { sel: f.matches('[data-search]') ? '[data-search]' : f.matches('[name="q"]') ? 'textarea[name="q"]' : `[data-setting="${f.dataset.setting}"],[data-shared-tt="${f.dataset.sharedTt}"]`, value: f.value, pos: f.selectionStart }
      : null;
    const holder = f && f.closest('#panel, #overlay') ? '#' + f.closest('#panel, #overlay').id : '#view';
    try { renderChrome(r); } catch (err) { console.error(err); }
    try {
      const html = renderView(r);
      // Même écran, même contenu (synchro, sauvegarde…) : on ne touche à rien, donc rien ne clignote.
      if (html !== render.lastHtml || !view.innerHTML) {
        render.lastHtml = html;
        view.innerHTML = html;
      }
    } catch (err) {
      render.lastHtml = '';
      // Un écran en erreur ne doit pas bloquer le reste (synchro, sauvegarde).
      console.error(err);
      view.innerHTML = `<div class="empty">${icon('alert', 'empty-ic')}<h3>Cet écran n'a pas pu s'afficher</h3><p>${esc(err.message)}</p><button class="btn" data-action="go" data-route="aujourdhui">Revenir à Aujourd'hui</button></div>`;
    }
    const sameRoute = (r.name + '/' + (r.arg || '') + '/' + (r.arg2 || '')) === lastRouteKey;
    // Mise à jour du même écran : le contenu change sans rejouer les animations d'arrivée.
    view.classList.toggle('static', sameRoute);
    if (sameRoute) document.querySelectorAll('[data-scroll]').forEach((el) => { if (scrolls[el.dataset.scroll] != null) el.scrollTop = scrolls[el.dataset.scroll]; });
    if (keep) {
      const el = document.querySelector(holder).querySelector(keep.sel);
      if (el && el !== document.activeElement) { el.value = keep.value; el.focus(); try { el.setSelectionRange(keep.pos, keep.pos); } catch { /* type sans curseur */ } }
    }
  };
  const key = r.name + '/' + (r.arg || '') + '/' + (r.arg2 || '');
  const changed = key !== lastRouteKey;
  if (desk()) {
    doRender();
    lastRouteKey = key;
    const i = DESK_TABS.findIndex(([k]) => k === deskTab(r.name));
    const tabChanged = i !== lastTabIndex;
    moveInk(tabChanged && lastTabIndex !== -1);
    if (changed && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const view = $('#view');
      view.classList.remove('enter', 'from-left', 'from-right');
      void view.offsetWidth;
      view.classList.add('enter', i < lastTabIndex ? 'from-left' : 'from-right');
      clearTimeout(render.enterTimer);
      render.enterTimer = setTimeout(() => view.classList.remove('enter', 'from-left', 'from-right'), 1400);
      if (tabChanged && lastTabIndex !== -1) {
        const w = $('#dwipe');
        w.classList.remove('go', 'back');
        void w.offsetWidth;
        w.classList.add('go', i < lastTabIndex ? 'back' : 'fwd');
      }
    }
    lastTabIndex = i;
    if (changed && r.name === 'agenda') scrollCalendar();
    return;
  }
  lastRouteKey = key;
  if (transition && changed && document.startViewTransition && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    document.startViewTransition(doRender).finished.then(() => { if (r.name === 'agenda') scrollCalendar(); });
  } else {
    doRender();
    if (changed && r.name === 'agenda') scrollCalendar();
  }
  if (changed) window.scrollTo({ top: 0 });
}

// ---------- Actions déclenchées par les clics ----------
function completeWithAnimation(id) {
  const t = getTask(id);
  if (!t) return;
  if (t.done) { reopenTask(id); return; }
  document.querySelectorAll(`.task[data-id="${id}"]`).forEach((row) => row.classList.add('completing'));
  setTimeout(() => {
    const next = completeTask(id);
    toastDone(t, next);
    if (navigator.vibrate) navigator.vibrate(12);
  }, 380);
}

function download(filename, text) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

async function connectSync() {
  try {
    await syncNow({ interactive: true });
    toast('Synchronisation activée');
  } catch (e) {
    toast(e.message);
  }
}

const handlers = {
  ...calendarHandlers,
  ...mailHandlers,
  ...assistantHandlers,
  ...extrasHandlers,
  ...briefingHandlers,
  ...mailTasksHandlers,
  ...lifeHandlers,
  ...secureHandlers,
  'quick-add': () => {
    const r = route();
    openQuickAdd(r.name === 'projet' ? { projectId: r.arg } : r.name === 'idees' ? { mode: 'idee' } : {});
  },
  'close-sheet': () => closeSheet(),
  'toggle-assistant': () => togglePanel(),
  'open-search': () => openSearch(),
  'close-search': () => closeSearch(),
  'toggle-task': (el) => completeWithAnimation(el.dataset.id),
  'open-task': (el) => openTask(el.dataset.id),
  'open-project': (el) => { location.hash = `#/projet/${el.dataset.id}`; },
  'open-inbox': () => { location.hash = '#/boite'; },
  'new-project': () => openProjectEditor(null, (id) => { location.hash = `#/projet/${id}`; }),
  'edit-project': (el) => openProjectEditor(el.dataset.id),
  'import-edt': () => openAgendaImport(),
  'import-school': () => openTimetableImport(),
  go: (el) => { location.hash = `#/${el.dataset.route}`; },
  'filter-status': (el) => { filter.status = el.dataset.key; filter.old = false; render(); },
  'toggle-old': (el) => {
    if (el.dataset.id) { if (projectOld.has(el.dataset.id)) projectOld.delete(el.dataset.id); else projectOld.add(el.dataset.id); } else filter.old = !filter.old;
    render();
  },
  'filter-project': (el) => { filter.project = el.dataset.key; render(); },
  'set-theme': (el) => { setTheme(el.dataset.key); render(); refreshPickers(); },
  'open-tutorial': () => openTutorial(),
  'export-vision': async (el) => {
    const layout = document.querySelector('[data-export-layout]')?.value;
    el.disabled = true;
    toast('Création de l\'image…');
    try {
      const { downloadVisionPNG } = await import('./vision-export.js');
      await downloadVisionPNG(layout);
      toast('Image du vision board téléchargée');
    } catch (err) {
      toast(err.message);
    } finally {
      el.disabled = false;
    }
  },
  'set-role': (el) => update((s) => { s.shared.role = s.shared.role === el.dataset.key ? '' : el.dataset.key; }),
  'set-accent': (el) => { setAccent(el.dataset.key); render(); refreshPickers(); },
  'test-notif': () => testNotification(),
  'test-assistant': () => testAssistant(),
  'sync-connect': () => connectSync(),
  'sync-now': () => syncNow({ interactive: true }).then(() => toast('Synchronisé')).catch((e) => toast(e.message)),
  'sync-off': () => openConfirm({
    title: 'Désactiver la synchronisation ?',
    text: 'Tes données restent sur cet appareil et dans ton Drive, mais ne seront plus mises à jour entre tes appareils.',
    confirm: 'Désactiver',
    onConfirm: () => { disconnectSync(); toast('Synchronisation désactivée'); },
  }),
  'mail-seen': (el) => markSeen(el.dataset.id, true),
  'mail-unseen': (el) => markSeen(el.dataset.id, false),
  'mail-task': (el) => {
    const m = findMail(el.dataset.id);
    if (m) openQuickAdd({ prefill: m.subject, link: m.link, notes: `Mail de ${m.fromName || m.fromEmail}` });
  },
  'mail-event': (el) => {
    const m = findMail(el.dataset.id);
    const d = m?.dates[Number(el.dataset.i)];
    if (d) openEvent(null, { title: m.subject, date: d.due, start: d.time || '', allDay: !d.time, notes: `Mail de ${m.fromName || m.fromEmail}`, link: m.link, source: 'mail' });
  },
  'mail-followup': (el) => {
    const m = findMail(el.dataset.id);
    if (m) openFollowup(null, { person: m.fromName || m.fromEmail, subject: m.subject, kind: 'attente', link: m.link });
  },
  'reset-model': () => openConfirm({
    title: 'Oublier l\'apprentissage ?',
    text: 'Le rangement automatique repartira des noms et descriptions de tes projets. Tes tâches ne changent pas.',
    confirm: 'Oublier',
    onConfirm: () => {
      update((s) => {
        s.model = { words: {}, docs: {} };
        s.stats = { autoKept: 0, autoFixed: 0 };
        s.tasks.forEach((t) => { t.learned = null; t.autoAssigned = false; });
      });
      toast('Apprentissage réinitialisé');
    },
  }),
  export: () => {
    const { mails, ...data } = state;
    download(`mon-organisateur-${todayISO()}.json`, JSON.stringify({ app: 'mon-organisateur', exportedAt: new Date().toISOString(), data }, null, 2));
    toast('Sauvegarde téléchargée');
  },
  wipe: () => openConfirm({
    title: 'Tout effacer ?',
    text: 'Projets, tâches, agenda et apprentissage seront supprimés de cet appareil. Exporte une sauvegarde avant si besoin.',
    confirm: 'Tout effacer',
    onConfirm: () => { resetState(); toast('Données effacées'); },
  }),
};

function onClick(e) {
  const el = e.target.closest('[data-action]');
  if (!el || el.matches('input')) return;
  const fn = handlers[el.dataset.action];
  if (fn) { e.preventDefault(); fn(el); }
}

async function onChange(e) {
  const el = e.target;
  if (el.dataset.action === 'toggle-notif') {
    if (el.checked) {
      const res = await enableNotifications();
      if (res === 'granted') { toast('Notifications activées'); testNotification(); } else toast('Notifications refusées');
    } else {
      disableNotifications();
      toast('Notifications désactivées');
    }
    render();
  }
  if (el.matches('[data-vision-multi]') && el.files.length) {
    const files = [...el.files];
    el.value = '';
    addVisionPhotos(files);
  }
  if (el.dataset.toggleSetting) {
    const key = el.dataset.toggleSetting;
    update((s) => { s.shared.prefs[key] = el.checked; });
    if (key === 'briefing' && el.checked) makeBriefing();
    if (key === 'mailConsent' && el.checked) toast('Autorisé : utilise « Proposer des tâches » dans Mails');
  }
  if (el.dataset.local === 'app-password' && el.value) {
    setAppPassword(el.value);
    el.value = '';
    toast('Mot de passe enregistré');
    render();
  }
  if (el.dataset.action === 'import' && el.files[0]) {
    try {
      const json = JSON.parse(await el.files[0].text());
      const data = json.data || json;
      if (!Array.isArray(data.tasks) || !Array.isArray(data.projects)) throw new Error('format');
      openConfirm({
        title: 'Remplacer les données ?',
        text: `La sauvegarde contient ${data.projects.length} projets et ${data.tasks.length} tâches. Elle remplacera les données actuelles de cet appareil.`,
        confirm: 'Importer',
        onConfirm: () => { replaceState({ ...data, accounts: state.accounts, mails: state.mails, settings: state.settings, sync: state.sync }); toast('Sauvegarde importée'); },
      });
    } catch {
      toast('Ce fichier n\'est pas une sauvegarde valide');
    }
    el.value = '';
  }
}

let typingTimer;
function onInput(e) {
  const t = e.target;
  if (t.dataset.setting) {
    clearTimeout(typingTimer);
    typingTimer = setTimeout(() => update((s) => { s.shared[t.dataset.setting] = t.value.trim(); }), 400);
  }
  if (t.dataset.sharedTt) {
    clearTimeout(typingTimer);
    typingTimer = setTimeout(() => update((s) => { s.shared.timetable[t.dataset.sharedTt] = t.value.trim(); }), 400);
  }
  if (t.matches('textarea[name="q"]')) setChatDraft(t.value);
  if (t.matches('[data-search]')) { setSearch(t.value); render(); }
  if (t.matches('textarea[name="q"]')) { t.style.height = 'auto'; t.style.height = t.scrollHeight + 'px'; }
}

function onSubmit(e) {
  const form = e.target;
  if (form.matches('[data-form="project-add"]')) {
    e.preventDefault();
    const text = form.title.value.trim();
    if (!text) return;
    const parsed = parseQuick(text, state.projects);
    createTask(parsed, { projectId: parsed.projectId ?? form.dataset.id });
    form.title.value = '';
    setTimeout(() => document.querySelector('[data-form="project-add"] input')?.focus(), 0);
  } else if (form.matches('[data-form="task-add"]')) {
    e.preventDefault();
    const text = form.title.value.trim();
    if (!text) return;
    const parsed = parseQuick(text, state.projects);
    const auto = parsed.projectId ? null : suggestProject(parsed.title)?.projectId ?? null;
    createTask(parsed, { projectId: parsed.projectId ?? auto, auto });
    form.title.value = '';
    toast(auto ? `Tâche ajoutée dans ${state.projects.find((p) => p.id === auto)?.name || 'un projet'}` : 'Tâche ajoutée');
    setTimeout(() => document.querySelector('[data-form="task-add"] input')?.focus(), 0);
  } else if (form.matches('[data-form="idea"]')) {
    e.preventDefault();
    if (!form.text.value.trim()) return;
    addIdea(form.text.value);
    form.text.value = '';
    setTimeout(() => document.querySelector('[data-form="idea"] input')?.focus(), 0);
  } else if (form.matches('[data-form="chat"]')) {
    e.preventDefault();
    onChatSubmit(form);
  }
}

function onKey(e) {
  if (isLocked()) return;
  if (e.target.matches('textarea[name="q"]') && e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    e.target.form.requestSubmit();
    return;
  }
  if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K') && !$('#sheet').open) {
    e.preventDefault();
    if (desk()) { if (ui.search) closeSearch(); else openSearch(); } else location.hash = '#/recherche';
    return;
  }
  if (e.key === 'Escape' && desk() && !$('#sheet').open) {
    if (ui.search) { e.preventDefault(); closeSearch(); return; }
    if (ui.panel && e.target.closest('#panel')) { e.preventDefault(); togglePanel(false); return; }
  }
  if (e.target.matches('input, textarea, select') || e.metaKey || e.ctrlKey || e.altKey) return;
  if ($('#sheet').open || ui.search) return;
  if (e.key === 'n' || e.key === 'N' || e.key === '+') { e.preventDefault(); handlers['quick-add'](); }
  if (e.key === '/') {
    e.preventDefault();
    if (desk()) openSearch(); else { location.hash = '#/recherche'; setTimeout(() => $('[data-search]')?.focus(), 50); }
  }
  if (desk() && (e.key === 'ArrowRight' || e.key === 'ArrowLeft') && !e.target.closest('#panel')) {
    e.preventDefault();
    stepView(e.key === 'ArrowRight' ? 1 : -1);
  }
}

// Récupère les mails puis, si tu l'as autorisé, cherche des tâches dans les nouveaux.
function refreshMailsThenAnalyze() {
  refreshAll(false).then(() => analyzeMails({ auto: true }));
}

// ---------- Démarrage ----------
async function start() {
  applyTheme();
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => applyTheme());
  await initStore();
  // Ces étapes ne doivent pas empêcher l'affichage si l'une d'elles échoue.
  for (const step of [rollDailyTasks, initSheets, initDesk, () => setMailsTop(proposalsCard)]) {
    try { step(); } catch (err) { console.error(err); }
  }

  document.addEventListener('click', onClick);
  document.addEventListener('change', onChange);
  document.addEventListener('input', onInput);
  document.addEventListener('submit', onSubmit);
  document.addEventListener('keydown', onKey);
  window.addEventListener('hashchange', () => { if (desk() && ui.search) ui.search = false; render({ transition: true }); });
  window.addEventListener('wheel', onWheel, { passive: false });
  window.addEventListener('resize', () => { if (desk()) moveInk(false); });
  $('#overlay').addEventListener('click', (e) => { if (e.target.id === 'overlay') closeSearch(); });
  window.addEventListener('pagehide', () => flush());
  matchMedia('(min-width: 900px)').addEventListener('change', () => render());
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) flush();
    else { rollDailyTasks(); refreshMailsThenAnalyze(); makeBriefing(); render(); }
  });

  subscribe(() => { render(); updateBadge(); });
  try { render(); } catch (err) { console.error(err); }
  document.body.classList.add('ready');
  initLock();
  if (!isLocked()) setTimeout(maybeTutorial, 400);

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
    navigator.serviceWorker.addEventListener('message', (e) => {
      if (e.data?.type === 'open-task' && getTask(e.data.taskId)) openTask(e.data.taskId);
    });
  }
  const params = new URLSearchParams(location.search);
  const ajout = params.get('ajout');
  if (ajout) { history.replaceState(null, '', location.pathname + location.hash); openQuickAdd(ajout === 'idee' ? { mode: 'idee' } : {}); }
  preloadGoogle();
  startNotifier();
  // Après chaque synchro, les comptes mail arrivés d'un autre appareil sont lus aussitôt.
  afterSync(() => refreshAll(false));
  startAutoSync();
  refreshMailsThenAnalyze();
  makeBriefing();
}

// Une erreur au démarrage ne doit jamais laisser une page blanche : on affiche le message et une sortie.
function showStartError(err) {
  console.error(err);
  document.body.classList.add('ready');
  const box = document.createElement('div');
  box.className = 'start-error';
  box.innerHTML = `<h2>L'application n'a pas pu démarrer</h2>
    <p>Message : <code>${esc(String(err?.message || err))}</code></p>
    <p>Tes données ne sont pas effacées. Essaie de recharger la page. Si l'erreur revient, envoie ce message.</p>
    <button class="btn primary" onclick="location.reload()">Recharger</button>`;
  document.body.appendChild(box);
}
window.addEventListener('error', (e) => { if (!document.body.classList.contains('ready')) showStartError(e.error || e.message); });
window.addEventListener('unhandledrejection', (e) => { if (!document.body.classList.contains('ready')) showStartError(e.reason); });
start().catch(showStartError);


// Interface ordinateur : une vue à la fois, en plein écran, sans défilement vertical de la page.
// On passe d'une vue à l'autre avec les onglets, la molette ou les flèches du clavier.
import { photoTag } from './images.js';
import { state, appPassword } from './store.js';
import { esc } from './text.js';
import { icon } from './icons.js';
import { todayISO, addDays, fmt, cap, dueLabel, timeAgo, weekday, nowTime } from './dates.js';
import { activeProjects, openTasks, dayProgress, projectProgress, sortTasks, eventsOn, dueFollowups, inactiveProjects, getProject } from './actions.js';
import { taskRow, empty, projectDot, tasksView, projectView, inboxView } from './views.js';
import { calendarView } from './calendar.js';
import { mailsView } from './mail.js';
import { assistantView, formatAnswer } from './assistant.js';
import { reviewView, followupsView, ideasView, searchView, followupsBlock } from './extras.js';
import { settingsView } from './settings.js';
import { proposalsCard } from './mailtasks.js';
import { briefingCard } from './briefing.js';
import { goalsList, balanceCard, visionBoard, visionFooter, habitsTable, habitsToday, notStartedCard, visionOfTheDay } from './life.js';

export const DESK_TABS = [
  ['aujourdhui', 'Accueil'],
  ['taches', 'Tâches'],
  ['agenda', 'Agenda'],
  ['projets', 'Projets'],
  ['objectifs', 'Objectifs'],
  ['vision', 'Vision'],
  ['habitudes', 'Habitudes'],
  ['mails', 'Mails'],
  ['revue', 'Bilans'],
];
const TAB_OF = { projet: 'projets', boite: 'projets', relances: 'mails', idees: 'taches', plus: 'aujourdhui' };
export const deskTab = (name) => TAB_OF[name] || name;

// Les écrans existants commencent par un titre : on le retire, la vue a déjà le sien.
const noTitle = (html) => html.replace(/<h1>[^<]*<\/h1>/, '');
const deco = () => '<span class="deco" aria-hidden="true"><i></i><i></i><i></i></span>';
const head = (title, { sub = '', right = '' } = {}) => `
  <div class="d-head">
    <h1 class="d-title">${title}</h1>${deco()}
    ${sub ? `<p class="d-sub">${sub}</p>` : ''}
    <div class="d-actions">${right}</div>
  </div>`;
const plural = (n, word) => `${n} ${word}${n > 1 ? 's' : ''}`;
const mondayOf = (iso) => addDays(iso, -((weekday(iso) + 6) % 7));

const projectStats = (p) => projectProgress(p.id);

// ---------- Accueil ----------
// Carte du vision board du jour, en grand : photo dans un cadre, ou phrase sur papier.
function visionSpot(today) {
  const v = visionOfTheDay(today);
  if (!v) {
    return `<a class="d-vspot is-empty" href="#/vision">
      <span class="vs-empty">${icon('image')}<strong>Ton vision board</strong><small>Ajoute des photos qui t'inspirent : chaque jour, l'une d'elles s'affichera ici, en grand.</small></span></a>`;
  }
  const label = `<span class="vs-chip">${icon('sparkles')}Vision du jour</span>`;
  if (v.kind === 'phrase') {
    return `<a class="d-vspot is-phrase" href="#/vision">${label}<span class="vs-quote">« ${esc(v.text)} »</span>${v.domain ? `<small class="vs-domain">${esc(v.domain)}</small>` : ''}</a>`;
  }
  const img = photoTag(v);
  return `<a class="d-vspot" href="#/vision" aria-label="Vision du jour : ${esc(v.caption || v.domain || 'photo')}">
    ${img ? photoTag(v, 'class="vs-bg" aria-hidden="true"') : ''}
    ${label}<span class="vs-open" aria-hidden="true">${icon('next')}</span>
    <span class="vs-img">${img || icon('image')}</span>
    <span class="vs-cap">${v.domain && v.caption ? `<small>${esc(v.domain)}</small>` : ''}<b>${esc(v.caption || v.domain || 'Ma vision')}</b></span>
    <span class="vs-more">Voir tout le vision board${state.vision.length > 1 ? ` · ${state.vision.length} cartes` : ''}</span></a>`;
}

function heroCard(today) {
  const briefingOn = state.shared.prefs.briefing && Boolean(appPassword());
  const b = state.briefing;
  if (briefingOn && b.date === today && b.text) {
    return `<section class="d-hero d-card"><p class="d-eyebrow">${icon('sparkles')}Ton résumé du matin<button class="icon-btn small" data-action="briefing-refresh" aria-label="Refaire le résumé">${icon('repeat')}</button></p><div class="d-hero-body" data-scroll="hero">${formatAnswer(b.text)}</div>${shapes()}</section>`;
  }
  if (briefingOn && b.loading) {
    return `<section class="d-hero d-card"><p class="d-eyebrow">${icon('sparkles')}Ton résumé du matin arrive…</p><div class="skeleton"><i></i><i></i><i></i></div>${shapes()}</section>`;
  }
  // Sinon : le prochain rendez-vous, aujourd'hui ou dans les jours qui viennent.
  const now = nowTime();
  let next = null;
  for (let i = 0; i < 14 && !next; i++) {
    const d = addDays(today, i);
    next = eventsOn(d).find((e) => i > 0 || e.allDay || !e.start || (e.end || e.start) > now);
    if (next) next = { ...next, day: d };
  }
  const body = next
    ? `<p class="d-eyebrow">${icon('calendar')}Prochain rendez-vous</p>
       <button class="d-hero-main" data-action="open-event" data-id="${next.id}">${esc(next.title)}</button>
       <p class="d-hero-meta">${esc(cap(dueLabel(next.day)))}${next.start && !next.allDay ? ', ' + esc(next.start.replace(':', 'h')) : ''}${next.location ? ' · ' + esc(next.location) : ''}</p>`
    : `<p class="d-eyebrow">${icon('calendar')}Agenda</p><p class="d-hero-main">Rien de prévu ces deux prochaines semaines.</p>
       <p class="d-hero-meta">Ajoute tes rendez-vous ou importe ton agenda depuis la vue Agenda.</p>`;
  return `<section class="d-hero d-card">${body}${shapes()}</section>`;
}

const shapes = () => '<span class="hero-shapes" aria-hidden="true"><i></i><i></i><i></i></span>';

// Priorité du moment et progression du jour (accueil ordinateur et téléphone).
function focusParts(open, late, now, doneN, total) {
  const focus = late[0] || now[0] || open.find((t) => t.due);
  const focusProject = focus && getProject(focus.projectId);
  const priority = focus ? `
    <button class="d-priority" data-action="open-task" data-id="${focus.id}">
      <span>Priorité :</span> <mark>${esc(focus.title)}</mark>
      <small>${focusProject ? esc(focusProject.name) + ', ' : ''}${esc(dueLabel(focus.due).toLowerCase())}</small>
    </button>` : '';
  return { priority, pct: total ? Math.round((doneN / total) * 100) : 0 };
}

export function mobileTop() {
  const today = todayISO();
  const open = sortTasks(openTasks());
  const late = open.filter((t) => t.due && t.due < today);
  const now = open.filter((t) => t.due === today);
  const { done: doneN, total } = dayProgress();
  const { priority, pct } = focusParts(open, late, now, doneN, total);
  const hello = new Date().getHours() >= 18 ? 'Bonsoir' : 'Bonjour';
  const initial = (state.shared.name || '').trim().charAt(0).toUpperCase();
  return `
  <div class="m-top">
    <div><p class="m-date">${esc(cap(fmt(today, { weekday: 'long', day: 'numeric', month: 'long' })))}</p><h1>${hello}${state.shared.name ? ' ' + esc(state.shared.name) : ''}</h1></div>
    <a class="d-avatar m-avatar" href="#/plus" aria-label="Tout le reste et réglages">${initial ? esc(initial) : icon('sliders')}</a>
  </div>
  ${visionOfTheDay(today) ? visionSpot(today) : heroCard(today)}
  ${priority}
  <div class="d-progress"><span class="d-bar big"><i style="--w:${pct}%"></i></span><small>${total ? `${doneN} sur ${total}` : 'Journée libre'}</small></div>`;
}

function homeView() {
  const today = todayISO();
  const open = sortTasks(openTasks());
  const late = open.filter((t) => t.due && t.due < today);
  const now = open.filter((t) => t.due === today);
  const { done: doneN, total } = dayProgress();
  const events = eventsOn(today);
  const hello = new Date().getHours() >= 18 ? 'Bonsoir' : 'Bonjour';
  const name = state.shared.name ? ' ' + esc(state.shared.name) : '';
  const inactive = inactiveProjects();

  const facts = [];
  facts.push(events.length ? `${plural(events.length, 'cours ou événement')} aujourd'hui` : 'pas de cours ni d\'événement aujourd\'hui');
  const todo = now.length + late.length;
  facts.push(todo ? `${plural(todo, 'tâche')} à faire${late.length ? `, dont ${late.length} en retard` : ''}` : 'aucune tâche prévue');
  if (inactive[0]) facts.push(`${esc(inactive[0].p.name)} n'a pas bougé depuis ${inactive[0].days} jours`);
  const sentence = facts.map(cap).join('. ') + '.';

  const { priority, pct } = focusParts(open, late, now, doneN, total);

  let tasksCol;
  if (!state.tasks.length && !state.projects.length) {
    tasksCol = empty('sparkles', 'Bienvenue !', 'Crée tes projets, puis ajoute tes tâches. L\'application apprendra à les ranger toute seule.',
      `<div class="row-gap"><button class="btn primary" data-action="new-project">${icon('folder')}Créer un projet</button><button class="btn" data-action="quick-add">${icon('plus')}Tâche</button></div>`);
  } else if (!todo) {
    tasksCol = '<p class="d-empty">Rien de prévu aujourd\'hui. Profites-en, ou avance sur une tâche à venir.</p>';
  } else {
    tasksCol = `<div class="d-list">${[...late, ...now].map((t) => taskRow(t)).join('')}</div>`;
  }

  const evList = events.length
    ? events.map((e) => `<button class="d-ev" data-action="open-event" data-id="${e.id}"><b>${e.allDay || !e.start ? 'Journée' : esc(e.start)}</b><span>${esc(e.title)}${e.location ? `<small>${esc(e.location)}</small>` : ''}</span></button>`).join('')
    : '<p class="d-empty">Journée libre.</p>';

  // Les prochains jours, pour ne pas laisser la colonne vide quand aujourd'hui est calme.
  const next = [];
  for (let i = 1; i <= 5 && next.length < 4; i++) {
    const d = addDays(today, i);
    for (const e of eventsOn(d)) if (next.length < 4) next.push({ ...e, day: d });
  }
  const upcoming = next.length ? `<h3 class="d-sub">Prochains jours</h3><div class="d-evs is-next">${next.map((e) => `<button class="d-ev" data-action="open-event" data-id="${e.id}"><b>${esc(cap(fmt(e.day, { weekday: 'short' })))}${e.allDay || !e.start ? '' : ' ' + esc(e.start)}</b><span>${esc(e.title)}</span></button>`).join('')}</div>` : '';

  // Tâches des trois prochains jours, en aperçu sous celles du jour.
  const soon = open.filter((t) => t.due && t.due > today && t.due <= addDays(today, 3)).slice(0, 4);
  const soonBlock = soon.length ? `<h3 class="d-sub">Bientôt</h3><div class="d-list is-soon">${soon.map((t) => taskRow(t)).join('')}</div>` : '';

  const monday = mondayOf(today);
  const wd = weekday(today);
  const needReview = (wd === 0 || wd === 1 || wd === 5)
    && !(state.shared.lastReview && state.shared.lastReview >= addDays(monday, wd === 1 ? -7 : 0)) && state.tasks.length > 0;

  const inactiveIds = new Map(inactive.map((x) => [x.p.id, x.days]));
  const projects = activeProjects().map((p) => {
    const { done, total: n } = projectStats(p);
    const days = inactiveIds.get(p.id);
    return `<button class="d-proj ${days ? 'is-late' : ''}" data-action="open-project" data-id="${p.id}">
      <span class="d-proj-top">${projectDot(p)}<strong>${esc(p.name)}</strong><small title="Terminées ces 7 derniers jours, sur tâches à faire et terminées récemment">${done} sur ${n}</small></span>
      <span class="d-bar"><i style="--w:${n ? (done / n) * 100 : 0}%"></i></span>
      ${days ? `<small class="d-late">Rien depuis ${days} jours</small>` : ''}
    </button>`;
  }).join('');

  return `
  <div class="d-view d-home">
   <div class="d-home-main">
    <header class="d-home-head">
      <div class="d-home-intro">
        <div class="d-head"><h1 class="d-title">${hello}${name}</h1>${deco()}</div>
        <p class="d-date">${esc(cap(fmt(today, { weekday: 'long', day: 'numeric', month: 'long' })))}</p>
        <p class="d-lead">${sentence}</p>
        ${priority}
      </div>
      <div class="d-home-stats">
        <a class="d-stat is-ring" href="#/taches"><span class="d-ring" style="--p:${pct}"><span>${doneN}/${total}</span></span><small>${total ? 'tâches faites<br>aujourd\'hui' : 'Journée<br>libre'}</small></a>
        <a class="d-stat" href="#/agenda"><b>${events.length}</b><small>${events.length > 1 ? 'cours ou événements' : 'cours ou événement'}</small></a>
        <a class="d-stat ${late.length ? 'is-late' : ''}" href="#/taches"><b>${late.length}</b><small>${late.length > 1 ? 'tâches en retard' : 'tâche en retard'}</small></a>
      </div>
    </header>
    ${heroCard(today)}
    <div class="d-grid cols-3">
      <section class="d-col d-plain" data-scroll="home-tasks">
        <h2 class="d-col-title"><i class="dot-late"></i>Aujourd'hui<small>${total ? `${doneN} faites sur ${total}` : ''}</small></h2>
        ${proposalsCard()}
        ${tasksCol}
        ${soonBlock}
      </section>
      <section class="d-col d-plain" data-scroll="home-agenda">
        <h2 class="d-col-title"><i class="dot-ink"></i>Agenda<a class="see-all" href="#/agenda">Semaine</a></h2>
        <div class="d-evs">${evList}</div>
        ${upcoming}
        ${followupsBlock(dueFollowups(), 'Relances du jour')}
        ${notStartedCard()}
        ${needReview ? `<a class="d-nudge" href="#/revue"><strong>C'est le moment de ta revue de la semaine</strong><span>5 minutes pour faire le point sur le retard, les blocages et les relances.</span><em>J'y vais</em></a>` : ''}
      </section>
      <section class="d-col d-plain" data-scroll="home-projects">
        <h2 class="d-col-title"><i class="dot-soft"></i>Projets<a class="see-all" href="#/projets">Tous</a></h2>
        ${projects || '<p class="d-empty">Aucun projet pour l\'instant.</p>'}
      </section>
    </div>
   </div>
   ${visionSpot(today)}
  </div>`;
}

// ---------- Tâches ----------
function tasksDesk(filter) {
  const today = todayISO();
  const open = openTasks();
  const late = open.filter((t) => t.due && t.due < today).length;
  return `
  <div class="d-view">
    ${head('Tâches', { sub: `${open.length} à faire${late ? `, dont ${late} en retard` : ''}` })}
    <div class="d-grid cols-main">
      <section class="d-col" data-scroll="tasks">
        <form class="d-quick" data-form="task-add">${icon('plus')}<input name="title" placeholder="Nouvelle tâche, par exemple : réviser les stats demain 18h" autocomplete="off" enterkeyhint="done"></form>
        ${noTitle(tasksView(filter))}
      </section>
      <section class="d-col d-card d-side" data-scroll="ideas">
        <h2 class="d-col-title">Idées à trier</h2>
        <p class="d-help">Note tout ce qui te passe par la tête. Tu en feras une tâche, ou rien du tout.</p>
        ${noTitle(ideasView()).replace(/<div class="page-head">[\s\S]*?<\/div>/, '')}
      </section>
    </div>
  </div>`;
}

// ---------- Agenda ----------
function agendaDesk(mode, date) {
  return `
  <div class="d-view">
    <section class="d-col d-agenda" data-scroll="agenda">${noTitle(calendarView(mode, date)).replace('<div class="page-head cal-head">', `<div class="page-head cal-head"><div class="d-head"><h1 class="d-title">Agenda</h1>${deco()}</div>`)}</section>
  </div>`;
}

// ---------- Projets ----------
function projectsDesk(r) {
  const projects = activeProjects();
  const inbox = state.tasks.filter((t) => !t.projectId && !t.done).length;
  const inactive = new Map(inactiveProjects().map((x) => [x.p.id, x.days]));
  const selected = r.name === 'boite' ? 'inbox' : r.name === 'projet' ? r.arg : projects[0]?.id;
  const list = projects.map((p) => {
    const { done, total } = projectStats(p);
    const open = total - done;
    const days = inactive.get(p.id);
    return `<a class="d-pitem ${selected === p.id ? 'on' : ''} ${days ? 'is-late' : ''}" href="#/projet/${p.id}">
      <span class="d-proj-top">${projectDot(p)}<strong>${esc(p.name)}</strong><small title="Terminées ces 7 derniers jours, sur tâches à faire et terminées récemment">${done} sur ${total}</small></span>
      <span class="d-bar"><i style="--w:${total ? (done / total) * 100 : 0}%"></i></span>
      <small class="${days ? 'd-late' : ''}">${days ? `Rien depuis ${days} jours` : `${plural(open, 'tâche')} à faire · activité ${esc(timeAgo(p.lastActivity))}`}</small>
    </a>`;
  }).join('');
  let detail;
  if (selected === 'inbox') detail = noTitle(inboxView());
  else if (selected) detail = projectView(selected);
  else detail = empty('folder', 'Aucun projet', 'Crée un projet pour chaque chose sur laquelle tu travailles : cours, association, stage, perso…');
  return `
  <div class="d-view">
    ${head('Projets', { right: `<button class="btn d-dark" data-action="new-project">${icon('plus')}Nouveau</button>` })}
    <div class="d-grid cols-list">
      <nav class="d-col d-plist" data-scroll="plist">
        ${list}
        ${inbox ? `<a class="d-pitem ${selected === 'inbox' ? 'on' : ''}" href="#/boite"><span class="d-proj-top">${icon('inbox')}<strong>Boîte de réception</strong><small>${inbox}</small></span><small>Tâches que l'application n'a pas su ranger</small></a>` : ''}
      </nav>
      <section class="d-col d-pdetail" data-scroll="pdetail-${esc(selected || '')}">${detail}</section>
    </div>
  </div>`;
}

// ---------- Objectifs, vision board, habitudes ----------
function goalsDesk() {
  return `
  <div class="d-view">
    ${head(`Objectifs ${new Date().getFullYear()}`, { right: `<button class="btn primary" data-action="new-goal">${icon('plus')}Nouvel objectif</button>` })}
    <div class="d-grid cols-main">
      <section class="d-col" data-scroll="goals">${goalsList()}</section>
      <section class="d-col d-card d-dark-card" data-scroll="balance">${balanceCard()}</section>
    </div>
  </div>`;
}

function visionDesk() {
  return `
  <div class="d-view vision-wrap">
    ${head('L\'année que je construis', { right: `<button class="btn d-outline" data-action="vision-full">Plein écran</button><label class="btn d-outline file-btn" title="Chaque photo devient une carte">${icon('upload')}Plusieurs photos<input type="file" accept="image/*" multiple data-vision-multi hidden></label><button class="btn d-light" data-action="new-vision">${icon('plus')}Ajouter une carte</button>` })}
    <section class="d-col" data-scroll="vision">${visionBoard()}</section>
    ${visionFooter()}
  </div>`;
}

function habitsDesk() {
  return `
  <div class="d-view">
    ${head('Habitudes', { right: `<button class="btn d-dark" data-action="new-habit">${icon('plus')}Nouvelle habitude</button>` })}
    <div class="d-grid cols-main">
      <section class="d-col" data-scroll="habits">${habitsTable()}</section>
      <section class="d-col d-card d-side" data-scroll="habits-today">
        <h2 class="d-col-title">Aujourd'hui</h2>
        ${habitsToday()}
        <p class="d-help h-tip">Relie une habitude à un objectif pour voir ce qu'elle fait avancer.</p>
      </section>
    </div>
  </div>`;
}

// ---------- Mails et relances ----------
function mailsDesk() {
  return `
  <div class="d-view">
    ${head('Mails')}
    <div class="d-grid cols-main">
      <section class="d-col" data-scroll="mails">${noTitle(mailsView())}</section>
      <section class="d-col d-card d-side" data-scroll="followups">
        <h2 class="d-col-title">Relances</h2>
        ${noTitle(followupsView())}
      </section>
    </div>
  </div>`;
}

// ---------- Bilans ----------
function weeksChart() {
  const monday = mondayOf(todayISO());
  const weeks = Array.from({ length: 12 }, (_, i) => addDays(monday, -7 * (11 - i)));
  const counts = weeks.map((w) => {
    const start = new Date(w + 'T00:00:00').getTime();
    const end = new Date(addDays(w, 7) + 'T00:00:00').getTime();
    return state.log.filter((l) => l.at >= start && l.at < end).length;
  });
  const max = Math.max(1, ...counts);
  return `
  <div class="d-chart" role="img" aria-label="Tâches terminées par semaine sur 12 semaines">
    ${weeks.map((w, i) => `<div class="d-barcol" style="--i:${i}"><b>${counts[i]}</b><i class="${i === 11 ? 'now' : ''}" style="--h:${(counts[i] / max) * 100}%"></i><small>${esc(fmt(w, { day: 'numeric', month: 'short' }))}</small></div>`).join('')}
  </div>`;
}

function reviewDesk() {
  return `
  <div class="d-view">
    ${head('Bilan de la semaine')}
    <div class="d-grid cols-review">
      <section class="d-col d-card" data-scroll="chart">
        <h2 class="d-col-title">Tâches terminées, 12 dernières semaines</h2>
        ${weeksChart()}
      </section>
      <section class="d-col d-side" data-scroll="review">${noTitle(reviewView())}</section>
    </div>
  </div>`;
}

// ---------- Réglages ----------
function settingsDesk(theme) {
  return `
  <div class="d-view">
    ${head('Réglages')}
    <section class="d-col d-settings" data-scroll="settings">${noTitle(settingsView(theme))}</section>
  </div>`;
}

export function deskView(r, { filter, theme }) {
  switch (r.name) {
    case 'taches': case 'idees': return tasksDesk(filter);
    case 'agenda': return agendaDesk(r.arg, r.arg2);
    case 'projets': case 'projet': case 'boite': return projectsDesk(r);
    case 'mails': case 'relances': return mailsDesk();
    case 'revue': return reviewDesk();
    case 'objectifs': return goalsDesk();
    case 'vision': return visionDesk();
    case 'habitudes': return habitsDesk();
    case 'reglages': return settingsDesk(theme);
    default: return homeView();
  }
}

// ---------- Barre du haut, pied de page, assistant, recherche ----------
export function deskTabs(active, badgeFor) {
  return DESK_TABS.map(([k, label]) => {
    const n = badgeFor(k);
    return `<a href="#/${k}" class="d-tab ${active === k ? 'on' : ''}" data-tab="${k}">${label}${n ? `<b class="badge">${n}</b>` : ''}</a>`;
  }).join('');
}

export function deskRight() {
  const s = state.settings.syncEnabled ? state.sync.status : '';
  const chip = s === 'reconnect' || s === 'error' || s === 'locked'
    ? `<a href="#/reglages" class="d-sync">${icon('repeat')}${s === 'reconnect' ? 'Reconnecter' : s === 'locked' ? 'Phrase secrète requise' : 'Erreur synchro'}</a>` : '';
  const initial = (state.shared.name || '').trim().charAt(0).toUpperCase();
  return `${chip}<a class="d-avatar ${s === 'ok' ? 'synced' : ''}" href="#/reglages" title="Compte et réglages" aria-label="Compte et réglages">${initial ? esc(initial) : icon('sliders')}</a>`;
}

export function panelView() {
  return `
  <div class="d-panel-head"><strong>Assistant</strong><button class="icon-btn small" data-action="toggle-assistant" aria-label="Fermer l'assistant">${icon('x')}</button></div>
  <div class="d-panel-body" data-scroll="panel">${noTitle(assistantView())}</div>`;
}

export function searchOverlay() {
  return `
  <div class="d-search-box" role="dialog" aria-label="Recherche">
    ${noTitle(searchView()).replace(/<div class="page-head">\s*<\/div>/, '')}
    <p class="d-help">Échap pour fermer</p>
  </div>`;
}

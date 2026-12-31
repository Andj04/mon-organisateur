// Assistant conversationnel (Groq en premier, Gemini en relais, via le serveur Vercel).
// Les données de l'appli (titres, dates, notes courtes) sont envoyées ; des mails, seulement l'expéditeur et l'objet, si tu l'as autorisé.
import { state, local, update, uid, appPassword } from './store.js';
import { esc, normalize } from './text.js';
import { icon } from './icons.js';
import { todayISO, addDays, fmt, diffDays, toISO, timeAgo, dueLabel, weekday } from './dates.js';
import { getProject, getTask, getEvent, openTasks, inactiveProjects, createTask, saveEvent, deleteTask, deleteEvent, suggestProject,
  updateTask, moveTask, completeTask, createProject, saveFollowup, addIdea, dayProgress } from './actions.js';
import { goalProgress, streak, doneOn, plannedOn } from './life.js';
import { roleLabel } from './onboarding.js';
import { firstDue } from './recurrence.js';
import { parseAssistantReply, normalizeActions } from './ai-parse.js';
import { recurrenceLabel } from './recurrence.js';
import { toast } from './toast.js';
import { allMails } from './mail.js';
import { openSheet, closeSheet, openConfirm } from './sheets.js';

export const MAX_CHATS = 100; // les conversations épinglées sont toujours gardées en plus
const SENT_MESSAGES = 30; // messages de la conversation renvoyés à Gemini à chaque question
// Conversation affichée : retrouvée après un rechargement ou une fermeture de l'appli.
let currentId = local.get('chat-current') || null;
const setCurrent = (id) => { currentId = id; local.set('chat-current', id || ''); };
let refs = {}; // repères courts (t1, e1, g1…) donnés à l'IA, vers les vrais identifiants

const currentChat = () => state.chats.find((c) => c.id === currentId) || null;
const currentMessages = () => currentChat()?.messages || [];
let pending = false;
// Brouillon du message en cours : survit aux mises à jour de l'écran et à un rechargement.
let draft = local.get('chat-draft', '');
export function setChatDraft(text) { draft = text; local.set('chat-draft', text); }
const PRIORITY = ['', 'basse', 'moyenne', 'haute'];

export async function callAssistantApi(payload) {
  const password = appPassword();
  if (!password) throw new Error('Saisis d\'abord le mot de passe de l\'assistant dans Réglages.');
  let res;
  // Une coupure réseau passagère : un second essai après une courte pause.
  for (let i = 0; i < 2 && !res; i++) {
    try {
      res = await fetch('api/gemini', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-app-password': password },
        body: JSON.stringify(payload),
      });
    } catch {
      if (i === 1 || !navigator.onLine) throw new Error(navigator.onLine ? 'La connexion avec le serveur de l\'appli a été coupée. Vérifie ton réseau puis réessaie.' : 'Pas de connexion internet.');
      await new Promise((ok) => setTimeout(ok, 1500));
    }
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 504 && !data.error) throw new Error('L\'assistant a mis trop de temps à répondre. Réessaie dans un instant.');
    throw new Error(data.error || `Erreur ${res.status}`);
  }
  return data.text || '';
}

// Résumé des données envoyé avec chaque question. Chaque élément modifiable a un repère court (t1, e1, g1…).
export function buildContext() {
  const today = todayISO();
  const lines = [];
  refs = {};
  const tag = (prefix, id) => { const k = prefix + (Object.keys(refs).filter((x) => x.startsWith(prefix)).length + 1); refs[k] = id; return k; };
  const day = (iso) => fmt(iso, { weekday: 'short', day: 'numeric', month: 'short' });
  const short = (t, n) => { const x = String(t || '').replace(/\s+/g, ' ').trim(); return x.length > n ? x.slice(0, n - 1) + '…' : x; };
  lines.push(`Aujourd'hui : ${fmt(today, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}, il est ${new Date().toTimeString().slice(0, 5)}.`);
  const prog = dayProgress();
  lines.push(`Progression du jour : ${prog.done} tâche(s) faite(s) sur ${prog.total} prévue(s) aujourd'hui ou en retard.`);

  lines.push('\nPROJETS (nom | domaine | dernière activité | tâches ouvertes | seuil d\'alerte | description) :');
  for (const p of state.projects.filter((x) => !x.archived)) {
    const open = state.tasks.filter((t) => t.projectId === p.id && !t.done).length;
    const days = diffDays(today, toISO(new Date(p.lastActivity || p.createdAt)));
    lines.push(`- ${p.name} | ${p.domain || '-'} | il y a ${days} j | ${open} | ${p.inactivityDays || 'aucun'} j | ${short(p.description, 120) || '-'}`);
  }
  const inactive = inactiveProjects();
  if (inactive.length) lines.push(`Projets considérés comme négligés : ${inactive.map((x) => x.p.name).join(', ')}.`);

  lines.push('\nTÂCHES OUVERTES (repère | titre | projet | échéance | début prévu | priorité | répétition | état | sous-tâches | notes) :');
  for (const t of openTasks().slice(0, 250)) {
    const p = getProject(t.projectId);
    const subs = (t.subtasks || []).length ? `${t.subtasks.filter((x) => x.done).length}/${t.subtasks.length}` : '-';
    const etat = [t.blocked ? 'bloquée' : '', t.startedAt ? 'en cours' : ''].filter(Boolean).join(', ') || '-';
    lines.push(`- ${tag('t', t.id)} | ${t.title} | ${p ? p.name : 'sans projet'} | ${t.due ? day(t.due) + ' (' + t.due + ')' + (t.time ? ' ' + t.time : '') : 'sans date'}${t.due && t.due < today ? ' EN RETARD' : ''} | ${t.start || '-'} | ${PRIORITY[t.priority] || '-'} | ${recurrenceLabel(t.recurrence) || '-'} | ${etat} | ${subs} | ${short(t.notes, 200) || '-'}`);
  }

  const monthAgo = Date.now() - 30 * 86400000;
  const done = state.log.filter((l) => l.at >= monthAgo);
  if (done.length) {
    lines.push('\nTÂCHES TERMINÉES CES 30 DERNIERS JOURS (date | titre | projet) :');
    for (const l of done.slice(-120)) lines.push(`- ${day(toISO(new Date(l.at)))} | ${l.title} | ${getProject(l.projectId)?.name || '-'}`);
  }

  const from = addDays(today, -7);
  const end = addDays(today, 30);
  const events = state.events.filter((e) => e.date >= from && e.date <= end)
    .sort((a, b) => (a.date + (a.start || '')).localeCompare(b.date + (b.start || '')));
  lines.push('\nAGENDA, DE 7 JOURS AVANT À 30 JOURS APRÈS (repère | jour | horaire | titre | lieu) :');
  for (const e of events.slice(0, 250)) lines.push(`- ${tag('e', e.id)} | ${day(e.date)} (${e.date}) | ${e.allDay ? 'journée' : `${e.start || ''}-${e.end || ''}`} | ${e.title} | ${e.location || '-'}`);

  if (state.goals.length) {
    lines.push('\nOBJECTIFS (repère | titre | domaine | échéance | avancement | jalons [x = fait] | projets liés) :');
    for (const g of state.goals) {
      const ms = (g.milestones || []).map((m) => `${m.done ? '[x]' : '[ ]'} ${m.title}`).join(' ; ') || '-';
      const ps = (g.projectIds || []).map((id) => getProject(id)?.name).filter(Boolean).join(', ') || '-';
      lines.push(`- ${tag('g', g.id)} | ${g.title} | ${g.domain || '-'} | ${g.deadline || '-'} | ${Math.round(goalProgress(g) * 100)} % | ${ms} | ${ps}`);
    }
  }
  if (state.habits.length) {
    lines.push('\nHABITUDES (titre | jours prévus | faite aujourd\'hui | série) :');
    for (const h of state.habits) {
      lines.push(`- ${h.title} | ${h.days?.length ? h.days.map((d) => ['dim', 'lun', 'mar', 'mer', 'jeu', 'ven', 'sam'][d]).join(', ') : 'tous les jours'} | ${plannedOn(h, today) ? (doneOn(h, today) ? 'oui' : 'pas encore') : 'pas prévue'} | ${streak(h, today)}`);
    }
  }
  const vision = state.vision.filter((v) => v.kind !== 'objectif' && (v.text || v.caption));
  if (vision.length) lines.push(`\nVISION BOARD : ${vision.map((v) => `${v.kind === 'mot' ? 'mot de l\'année' : v.kind} « ${short(v.text || v.caption, 100)} »${v.domain ? ' (' + v.domain + ')' : ''}`).join(' ; ')}`);
  if (state.ideas.length) lines.push(`\nIDÉES NOTÉES : ${state.ideas.slice(0, 40).map((i) => short(i.text, 120)).join(' ; ')}`);

  const follow = state.followups.filter((f) => !f.done);
  if (follow.length) {
    lines.push('\nRELANCES :');
    for (const f of follow) lines.push(`- ${f.kind === 'relancer' ? 'À relancer' : 'Attend une réponse de'} ${f.person} : ${f.subject} (depuis ${day(f.since)}, rappel ${f.remindOn ? day(f.remindOn) : '-'})`);
  }
  // Mails : seulement si tu l'as autorisé, et uniquement expéditeur, objet et date.
  if (state.shared.prefs.mailConsent) {
    const since = Date.now() - 7 * 86400000;
    const mails = allMails().filter((m) => m.date >= since && !m.promo).slice(0, 25);
    if (mails.length) {
      lines.push('\nMAILS DES 7 DERNIERS JOURS (expéditeur | objet | reçu le) :');
      for (const m of mails) lines.push(`- ${m.fromName || m.fromEmail} | ${m.subject} | ${day(toISO(new Date(m.date)))}${m.important ? ' (important)' : ''}`);
    }
  }
  return lines.join('\n');
}

function systemPrompt() {
  const name = state.shared.name || 'l\'utilisateur';
  const who = [roleLabel(state.shared.role), state.shared.about].filter(Boolean).join('. ');
  return `Tu es l'assistant personnel d'organisation de ${name}.${who ? ` Ce que tu sais de cette personne : ${who}.` : ''}
Tutoie-la.
Réponds en français, de façon brève, concrète et bienveillante. Utilise des listes courtes.
Base-toi UNIQUEMENT sur les données ci-dessous. Si une information n'y figure pas, dis-le simplement, sans inventer.
N'utilise pas de tiret long.

TU PEUX AUSSI AGIR, mais seulement quand l'utilisateur te le demande (« ajoute », « déplace », « coche », « supprime », « planifie », « crée »…). Ne modifie jamais rien de toi-même.
Réponds TOUJOURS avec un objet JSON valide, sans texte autour :
{"reply":"ta réponse en texte (peut contenir **gras** et des listes)","actions":[...]}
Actions possibles (laisse "actions" vide si on ne te demande rien de concret). "ref" est le repère donné dans les données (t1, e3, g2…) :
- {"type":"add_task","title":"…","due":"AAAA-MM-JJ ou null","time":"HH:MM ou null","priority":0 à 3,"project":"nom exact d'un projet existant ou null","recurrence":null ou {"freq":"daily"} ou {"freq":"weekly","days":[0 = dimanche, 1 = lundi…]},"notes":"facultatif"}
- {"type":"update_task","ref":"t4", puis seulement les champs à changer parmi "title","due" (date ou null pour retirer),"time","start" (début prévu),"priority","project" (nom ou null),"notes"}
- {"type":"complete_task","ref":"t4"} et {"type":"delete_task","ref":"t4"}
- {"type":"add_event","title":"…","date":"AAAA-MM-JJ","start":"HH:MM ou null","end":"HH:MM ou null","location":"… ou vide"}
- {"type":"update_event","ref":"e2", puis les champs à changer parmi "title","date","start","end","location"} et {"type":"delete_event","ref":"e2"}
- {"type":"add_project","name":"…","domain":"Études, Carrière, Association, Finances, Santé, Relations ou Perso","description":"…"}
- {"type":"add_goal","title":"…","domain":"…","deadline":"AAAA-MM-JJ ou null","milestones":["…","…"],"projects":["noms de projets existants"]}
- {"type":"complete_milestone","ref":"g1","milestone":"titre exact du jalon"}
- {"type":"add_habit","title":"…","days":[] pour tous les jours, sinon [1,3,5]…}
- {"type":"add_followup","person":"…","subject":"…","kind":"relancer (je dois relancer) ou attente (j'attends une réponse)","remindOn":"AAAA-MM-JJ ou null"}
- {"type":"add_idea","text":"…"}
Règles :
- Une tâche est une chose à faire ; un événement a lieu à une date précise (réunion, rendez-vous, examen, soirée…).
- Calcule les dates relatives (demain, jeudi, la semaine prochaine…) avec le calendrier ci-dessous. N'invente jamais de date.
- S'il manque la date d'un événement, ne crée rien et demande-la dans "reply".
- N'utilise que des repères présents dans les données. Si tu ne sais pas de quel élément il s'agit, demande plutôt que de deviner.
- Pour supprimer plusieurs choses d'un coup (plus de 3), liste-les d'abord dans "reply" et demande confirmation, sans action.
- Dans "reply", confirme en une ou deux phrases ce que tu as fait, avec les dates. L'utilisateur peut tout annuler d'un clic.

PLANIFIER : quand on te demande de planifier la journée ou la semaine, regarde l'agenda (cours, réunions), les échéances, les priorités et les retards.
Propose un ordre réaliste avec des créneaux libres, sans chevaucher les événements, en gardant des pauses. Quand on te demande de l'appliquer
(ou d'organiser directement), utilise update_task pour fixer "due" et "time", et pour décaler ce qui ne tient pas. N'en mets pas trop sur une même journée.

CALENDRIER DES 14 PROCHAINS JOURS :
${Array.from({ length: 14 }, (_, i) => addDays(todayISO(), i)).map((d) => `${fmt(d, { weekday: 'long', day: 'numeric', month: 'long' })} = ${d}`).join('\n')}

${buildContext()}`;
}

// Exécute les actions et garde de quoi les annuler (état d'avant), pour la carte affichée dans la conversation.
const clone = (x) => (x ? JSON.parse(JSON.stringify(x)) : null);
const whenOf = (t) => (t?.due ? dueLabel(t.due) + (t.time ? ' ' + t.time.replace(':', 'h') : '') : 'sans date');
const evWhen = (e) => dueLabel(e.date) + (e.start ? ' ' + e.start.replace(':', 'h') + (e.end ? '–' + e.end.replace(':', 'h') : '') : '');

function applyActions(actions) {
  const done = [];
  const today = todayISO();
  for (const a of actions) {
    try {
      if (a.type === 'task') {
        let { due, recurrence } = a;
        if (recurrence?.freq === 'weekly' && !recurrence.days.length) recurrence = { ...recurrence, days: [weekday(due || today)] };
        if (recurrence && !due) due = firstDue(recurrence, today);
        const auto = a.projectGiven ? null : suggestProject(a.title)?.projectId ?? null;
        const projectId = a.projectId ?? auto;
        const id = createTask({ title: a.title, due, time: a.time, priority: a.priority, recurrence, projectId: null }, { projectId, auto, notes: a.notes });
        done.push({ kind: 'task', coll: 'tasks', op: 'create', id, title: a.title, when: whenOf({ due, time: a.time }), project: getProject(projectId)?.name || '' });
      } else if (a.type === 'event') {
        const id = saveEvent({ title: a.title, date: a.date, start: a.start, end: a.end, allDay: a.allDay, location: a.location, source: 'assistant' });
        done.push({ kind: 'event', coll: 'events', op: 'create', id, title: a.title, when: evWhen(a), project: a.location });
      } else if (a.type === 'update_task') {
        const before = clone(getTask(a.id));
        if (!before) continue;
        const { projectId, ...patch } = a.patch;
        if (Object.keys(patch).length) updateTask(a.id, patch);
        if (projectId !== undefined && projectId !== before.projectId) moveTask(a.id, projectId);
        const t = getTask(a.id);
        done.push({ kind: 'task', coll: 'tasks', op: 'update', id: a.id, before, title: t.title, when: whenOf(t), project: getProject(t.projectId)?.name || '' });
      } else if (a.type === 'complete_task') {
        const before = clone(getTask(a.id));
        if (!before || before.done) continue;
        completeTask(a.id);
        const logAt = state.log.findLast((l) => l.taskId === a.id)?.at || null;
        done.push({ kind: 'task', coll: 'tasks', op: 'complete', id: a.id, before, logAt, title: before.title, when: before.recurrence ? 'prochaine fois ' + whenOf(getTask(a.id)) : '', project: getProject(before.projectId)?.name || '' });
      } else if (a.type === 'delete_task') {
        const before = clone(getTask(a.id));
        if (!before) continue;
        deleteTask(a.id);
        done.push({ kind: 'task', coll: 'tasks', op: 'delete', id: a.id, before, title: before.title, when: whenOf(before), project: getProject(before.projectId)?.name || '' });
      } else if (a.type === 'update_event') {
        const before = clone(getEvent(a.id));
        if (!before) continue;
        saveEvent({ ...before, ...a.patch, id: a.id });
        const e = getEvent(a.id);
        done.push({ kind: 'event', coll: 'events', op: 'update', id: a.id, before, title: e.title, when: evWhen(e), project: e.location });
      } else if (a.type === 'delete_event') {
        const before = clone(getEvent(a.id));
        if (!before) continue;
        deleteEvent(a.id);
        done.push({ kind: 'event', coll: 'events', op: 'delete', id: a.id, before, title: before.title, when: evWhen(before), project: before.location });
      } else if (a.type === 'project') {
        const id = createProject({ name: a.name, description: a.description, domain: a.domain });
        done.push({ kind: 'project', coll: 'projects', op: 'create', id, title: a.name, when: a.domain || '', project: '' });
      } else if (a.type === 'goal') {
        const id = uid();
        update((s) => {
          s.goals.push({ id, title: a.title, domain: a.domain, deadline: a.deadline, projectIds: a.projectIds,
            milestones: a.milestones.map((title) => ({ id: uid(), title, done: false })), createdAt: Date.now(), updatedAt: Date.now() });
        });
        done.push({ kind: 'goal', coll: 'goals', op: 'create', id, title: a.title, when: a.deadline ? 'avant le ' + fmt(a.deadline, { day: 'numeric', month: 'long' }) : '', project: a.milestones.length ? `${a.milestones.length} jalons` : '' });
      } else if (a.type === 'complete_milestone') {
        const g = state.goals.find((x) => x.id === a.goalId);
        const m = g?.milestones.find((x) => normalize(x.title) === normalize(a.milestone));
        if (!m || m.done) continue;
        const before = clone(g);
        update((s) => { const gg = s.goals.find((x) => x.id === a.goalId); const mm = gg.milestones.find((x) => x.id === m.id); mm.done = true; gg.updatedAt = Date.now(); });
        done.push({ kind: 'goal', coll: 'goals', op: 'update', id: g.id, before, title: `${g.title} : ${m.title}`, when: 'jalon atteint', project: '' });
      } else if (a.type === 'habit') {
        const id = uid();
        update((s) => { s.habits.push({ id, title: a.title, days: a.days, log: {}, createdAt: Date.now(), updatedAt: Date.now() }); });
        done.push({ kind: 'habit', coll: 'habits', op: 'create', id, title: a.title, when: a.days.length ? a.days.map((d) => ['dim', 'lun', 'mar', 'mer', 'jeu', 'ven', 'sam'][d]).join(', ') : 'tous les jours', project: '' });
      } else if (a.type === 'followup') {
        const id = saveFollowup({ person: a.person, subject: a.subject, kind: a.kind, ...(a.remindOn ? { remindOn: a.remindOn } : {}) });
        done.push({ kind: 'followup', coll: 'followups', op: 'create', id, title: `${a.person} : ${a.subject}`, when: a.remindOn ? 'rappel ' + dueLabel(a.remindOn).toLowerCase() : '', project: '' });
      } else if (a.type === 'idea') {
        addIdea(a.text);
        const id = state.ideas[0]?.id;
        done.push({ kind: 'idea', coll: 'ideas', op: 'create', id, title: a.text, when: '', project: '' });
      }
    } catch (e) {
      console.error(e);
    }
  }
  return done;
}

const LABELS = {
  task: { create: 'Tâche ajoutée', update: 'Tâche modifiée', complete: 'Tâche terminée', delete: 'Tâche supprimée' },
  event: { create: 'Événement ajouté', update: 'Événement modifié', delete: 'Événement supprimé' },
  project: { create: 'Projet créé' },
  goal: { create: 'Objectif créé', update: 'Jalon coché' },
  habit: { create: 'Habitude créée' },
  followup: { create: 'Relance ajoutée' },
  idea: { create: 'Idée notée' },
};
const ICONS = { task: 'tasks', event: 'calendar', project: 'folder', goal: 'check', habit: 'repeat', followup: 'clock', idea: 'pencil' };
const OPEN = { task: 'open-task', event: 'open-event', project: 'open-project', goal: 'edit-goal', habit: 'edit-habit', followup: 'open-followup' };
const exists = (a) => (state[a.coll] || []).some((x) => x.id === a.id);

// Annule une action de l'assistant : remet l'élément comme il était avant.
function undoAction(a) {
  const op = a.op || 'create'; // anciennes cartes : ajout seulement
  if (op === 'create') {
    if (a.kind === 'task') deleteTask(a.id);
    else if (a.kind === 'event') deleteEvent(a.id);
    else update((s) => { s[a.coll] = s[a.coll].filter((x) => x.id !== a.id); s.deleted[a.id] = Date.now(); });
    return;
  }
  update((s) => {
    delete s.deleted[a.id];
    const restored = { ...a.before, updatedAt: Date.now() };
    const list = s[a.coll];
    const i = list.findIndex((x) => x.id === a.id);
    if (i >= 0) list[i] = restored; else list.push(restored);
    if (a.logAt) s.log = s.log.filter((l) => !(l.taskId === a.id && l.at === a.logAt));
  });
}

function actionCards(m, chatId, index) {
  if (!m.actions?.length) return '';
  return `<div class="chat-actions">${m.actions.map((a, i) => {
    const op = a.op || 'create';
    const gone = a.undone || (op !== 'delete' && !exists(a));
    const label = LABELS[a.kind]?.[op] || 'Action';
    const canOpen = !gone && op !== 'delete' && OPEN[a.kind];
    return `
    <div class="chat-action ${gone ? 'undone' : ''}">
      ${icon(ICONS[a.kind] || 'sparkles')}
      <div><strong>${a.undone ? 'Annulé' : gone ? 'Supprimé depuis' : label} : ${esc(a.title)}</strong><small>${esc([a.when, a.project].filter(Boolean).join(' · '))}</small></div>
      ${a.undone || gone ? '' : `<span class="ca-btns">${canOpen ? `<button class="btn small ghost" data-action="${OPEN[a.kind]}" data-id="${a.id}">Ouvrir</button>` : ''}
      <button class="btn small ghost danger" data-action="chat-undo" data-chat="${chatId}" data-msg="${index}" data-i="${i}">Annuler</button></span>`}
    </div>`;
  }).join('')}${m.actions.filter((a) => !a.undone).length > 1 ? `<button class="btn small ghost" data-action="chat-undo-all" data-chat="${chatId}" data-msg="${index}">Tout annuler</button>` : ''}</div>`;
}

// Mise en forme simple et sûre : gras et listes.
export function formatAnswer(text) {
  const safe = esc(text).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  const out = [];
  let list = false;
  for (const line of safe.split('\n')) {
    const m = line.match(/^\s*(?:[-*•]|\d+\.)\s+(.*)$/);
    if (m) { if (!list) { out.push('<ul>'); list = true; } out.push(`<li>${m[1]}</li>`); continue; }
    if (list) { out.push('</ul>'); list = false; }
    if (line.trim()) out.push(`<p>${line.replace(/^#+\s*/, '')}</p>`);
  }
  if (list) out.push('</ul>');
  return out.join('');
}

const SUGGESTIONS = [
  'Qu\'est-ce que j\'ai cette semaine ?',
  'Quels projets je néglige ?',
  'Par quoi je commence aujourd\'hui ?',
  'Qu\'est-ce qui est en retard ?',
  'Ajoute une tâche : préparer la réunion du bureau demain à 18h',
  'Planifie ma journée',
  'Décale ce qui est en retard sur les prochains jours',
  'Où j\'en suis dans mes objectifs ?',
];

export function assistantView() {
  const configured = Boolean(appPassword());
  const chat = currentChat();
  const messages = currentMessages();
  return `
  <div class="page-head"><h1>Assistant</h1>
    <div class="row-gap">
      ${state.chats.length ? `<button class="btn ghost" data-action="chat-history">${icon('clock')}<span>Historique</span></button>` : ''}
      ${messages.length ? `<button class="btn" data-action="chat-new">${icon('plus')}<span>Nouvelle</span></button>` : ''}
    </div>
  </div>
  ${chat ? `<p class="chat-title">${esc(chat.title)} · ${esc(timeAgo(chat.updatedAt))}</p>` : ''}
  ${configured ? '' : `<div class="card form-card"><p class="fine">${icon('alert')}<span>Pour utiliser l'assistant, saisis le mot de passe choisi sur Vercel dans <a href="#/reglages"><b>Réglages</b></a>.</span></p></div>`}
  <div class="chat" id="chat">
    ${messages.length ? '' : `
      <div class="chat-hello">${icon('sparkles', 'empty-ic')}<h3>Pose-moi une question</h3>
      <p>Je connais tes projets, tâches, objectifs, habitudes, idées, relances et ton agenda. Je peux ajouter, déplacer, cocher ou supprimer des tâches et des événements, créer projets, objectifs et habitudes, et planifier ta journée. Tout s'annule d'un clic.${state.shared.prefs.mailConsent ? ' Je vois aussi l\'expéditeur et l\'objet de tes mails récents.' : ' Je ne lis pas tes mails (tu peux l\'autoriser dans Réglages).'}</p></div>`}
    ${messages.map((m, i) => `<div class="bubble ${m.role}">${m.role === 'assistant' ? formatAnswer(m.text) : `<p>${esc(m.text)}</p>`}</div>${actionCards(m, chat?.id, i)}${m.error && i === messages.length - 1 && !pending ? `<button class="btn small chat-retry" data-action="chat-retry">${icon('repeat')}Réessayer</button>` : ''}`).join('')}
    ${pending ? '<div class="bubble assistant typing"><i></i><i></i><i></i></div>' : ''}
  </div>
  <div class="chat-suggestions chips scroll-x">${state.shared.prefs.mailConsent && state.accounts.length ? `<button class="chip on" data-action="analyze-mails">${icon('mail')}Trouver des tâches dans mes mails</button>` : ''}${SUGGESTIONS.map((s) => `<button class="chip" data-action="chat-suggest">${esc(s)}</button>`).join('')}</div>
  <form class="chat-input card" data-form="chat">
    <textarea name="q" rows="1" placeholder="Ta question…" enterkeyhint="send" ${pending ? 'disabled' : ''}>${esc(draft)}</textarea>
    <button class="icon-btn send" type="submit" aria-label="Envoyer" ${pending ? 'disabled' : ''}>${icon('next')}</button>
  </form>
  <details class="fine-details"><summary>Ce qui est envoyé à l'IA (Groq ou Gemini)</summary><pre>${esc(buildContext())}</pre></details>`;
}

// Ajoute un message à la conversation en cours (créée au premier message).
// Les 100 conversations les plus récentes sont gardées, plus toutes celles épinglées.
export function trimChats(chats, max = MAX_CHATS) {
  const sorted = [...chats].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  const pinned = sorted.filter((c) => c.pinned);
  const others = sorted.filter((c) => !c.pinned).slice(0, max);
  return sorted.filter((c) => pinned.includes(c) || others.includes(c));
}

function addMessage(msg) {
  const m = { id: uid(), at: Date.now(), ...msg };
  update((s) => {
    let c = s.chats.find((x) => x.id === currentId);
    if (!c) {
      setCurrent(uid());
      const title = m.text.length > 60 ? m.text.slice(0, 57) + '…' : m.text;
      c = { id: currentId, title, messages: [], createdAt: Date.now() };
      s.chats.unshift(c);
    }
    c.messages.push(m);
    c.updatedAt = Date.now();
    s.chats = trimChats(s.chats);
  });
}

async function ask(question, { retry = false } = {}) {
  if (!question.trim() || pending) return;
  if (!retry) addMessage({ role: 'user', text: question.trim() });
  pending = true;
  update(() => {}, { silent: true });
  try {
    // Les messages d'erreur ne sont pas renvoyés à Gemini, et seulement les 30 derniers messages.
    const history = currentMessages().filter((m) => !m.error).slice(-SENT_MESSAGES);
    const raw = await callAssistantApi({ kind: 'chat', json: true, system: systemPrompt(), messages: history.map(({ role, text }) => ({ role, text })) });
    const { reply, actions } = parseAssistantReply(raw);
    const done = applyActions(normalizeActions(actions, state.projects, refs));
    const text = reply || (done.length ? 'C\'est fait.' : 'Je n\'ai pas de réponse.');
    addMessage({ role: 'assistant', text, ...(done.length ? { actions: done } : {}) });
  } catch (e) {
    addMessage({ role: 'assistant', text: `⚠️ ${e.message}`, error: true, retry: true });
  } finally {
    pending = false;
    update(() => {}, { silent: true });
    requestAnimationFrame(() => document.querySelector('.bubble:last-child')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  }
}

function markUndone(chatId, msgIndex, indexes) {
  update((s) => {
    const msg = s.chats.find((y) => y.id === chatId)?.messages[msgIndex];
    for (const i of indexes) if (msg?.actions?.[i]) msg.actions[i].undone = true;
    const c = s.chats.find((y) => y.id === chatId);
    if (c) c.updatedAt = Date.now();
  }, { silent: true });
}

export const assistantHandlers = {
  'chat-suggest': (el) => ask(el.textContent),
  // Relance la dernière question sans la retaper : le message d'erreur est retiré.
  'chat-retry': () => {
    const msgs = currentMessages();
    const last = msgs[msgs.length - 1];
    const question = [...msgs].reverse().find((m) => m.role === 'user');
    if (!last?.error || !question || pending) return;
    update((s) => { const c = s.chats.find((x) => x.id === currentId); if (c && c.messages[c.messages.length - 1]?.error) { c.messages.pop(); c.updatedAt = Date.now(); } }, { silent: true });
    ask(question.text, { retry: true });
  },
  'chat-new': () => { setCurrent(null); update(() => {}, { silent: true }); },
  'chat-history': () => openHistory(),
  'chat-undo': (el) => {
    const c = state.chats.find((x) => x.id === el.dataset.chat);
    const msg = Number(el.dataset.msg);
    const i = Number(el.dataset.i);
    const a = c?.messages[msg]?.actions?.[i];
    if (!a || a.undone) return;
    undoAction(a);
    markUndone(c.id, msg, [i]);
    toast('Action annulée');
  },
  'chat-undo-all': (el) => {
    const c = state.chats.find((x) => x.id === el.dataset.chat);
    const msg = Number(el.dataset.msg);
    const acts = c?.messages[msg]?.actions || [];
    const todo = acts.map((a, i) => (a.undone ? -1 : i)).filter((i) => i >= 0);
    // Dans l'ordre inverse, pour revenir exactement à l'état d'avant.
    for (const i of [...todo].reverse()) undoAction(acts[i]);
    markUndone(c.id, msg, todo);
    toast(`${todo.length} actions annulées`);
  },
};

// ---------- Historique ----------
let historyQuery = '';
function chatText(c) {
  return [c.title, ...c.messages.map((m) => m.text)].join(' ');
}
function historyHtml() {
  if (!state.chats.length) return '<h2 class="sheet-title">Historique</h2><p class="fine">Aucune conversation enregistrée.</p>';
  const q = normalize(historyQuery);
  const list = trimChats(state.chats).filter((c) => !q || normalize(chatText(c)).includes(q))
    .sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || (b.updatedAt || 0) - (a.updatedAt || 0));
  const row = (c) => {
    const n = c.messages.filter((m) => m.role === 'user').length;
    return `
    <div class="row-item ${c.id === currentId ? 'current' : ''}">
      <button class="ri-main" data-chat-open="${c.id}">${icon(c.pinned ? 'flag' : 'sparkles')}<span><strong>${esc(c.title)}</strong><small>${esc(timeAgo(c.updatedAt))} · ${n} question${n > 1 ? 's' : ''}</small></span></button>
      <button class="icon-btn small" data-chat-pin="${c.id}" aria-label="${c.pinned ? 'Désépingler' : 'Épingler'}" title="${c.pinned ? 'Désépingler' : 'Épingler : jamais supprimée automatiquement'}">${icon('flag')}</button>
      <button class="icon-btn small" data-chat-rename="${c.id}" aria-label="Renommer">${icon('pencil')}</button>
      <button class="icon-btn small" data-chat-del="${c.id}" aria-label="Supprimer cette conversation">${icon('trash')}</button>
    </div>`;
  };
  return `
  <h2 class="sheet-title">Historique</h2>
  <p class="fine">${state.chats.length} conversation${state.chats.length > 1 ? 's' : ''} enregistrée${state.chats.length > 1 ? 's' : ''}, aussi sur tes autres appareils si la synchronisation Google Drive est activée. Les ${MAX_CHATS} plus récentes sont gardées, et toutes celles que tu épingles.</p>
  <input class="hist-search" type="search" data-hist-search placeholder="Chercher dans les conversations" value="${esc(historyQuery)}">
  <div class="card list chat-list">${list.map(row).join('') || '<p class="hint">Aucune conversation ne correspond.</p>'}</div>
  <div class="sheet-actions">
    <button class="btn ghost danger" data-chat-wipe>${icon('trash')}Tout effacer</button>
    <button class="btn ghost" data-chat-export>${icon('download')}Exporter</button>
    <button class="btn" data-action="close-sheet">Fermer</button>
  </div>`;
}

function exportChats() {
  const text = trimChats(state.chats).map((c) => [
    `# ${c.title}`,
    `${new Date(c.createdAt || c.updatedAt).toLocaleString('fr-FR')}`,
    '',
    ...c.messages.map((m) => `${m.role === 'user' ? 'Moi' : 'Assistant'} (${m.at ? new Date(m.at).toLocaleString('fr-FR') : ''}) :\n${m.text}\n`),
  ].join('\n')).join('\n\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
  a.download = `conversations-assistant-${todayISO()}.txt`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function openHistory() {
  openSheet(`<div class="chat-history">${historyHtml()}</div>`, (d) => {
    const box = d.querySelector('.chat-history');
    const refresh = () => {
      const pos = box.querySelector('[data-hist-search]')?.selectionStart;
      box.innerHTML = historyHtml();
      const input = box.querySelector('[data-hist-search]');
      if (pos != null && input) { input.focus(); input.setSelectionRange(pos, pos); }
    };
    box.addEventListener('input', (e) => { if (e.target.matches('[data-hist-search]')) { historyQuery = e.target.value; refresh(); } });
    box.addEventListener('click', (e) => {
      const open = e.target.closest('[data-chat-open]');
      const del = e.target.closest('[data-chat-del]');
      const pin = e.target.closest('[data-chat-pin]');
      const ren = e.target.closest('[data-chat-rename]');
      if (open) {
        setCurrent(open.dataset.chatOpen);
        closeSheet(() => update(() => {}, { silent: true }));
      } else if (pin) {
        update((s) => { const c = s.chats.find((x) => x.id === pin.dataset.chatPin); if (c) { c.pinned = !c.pinned; c.updatedAt = Date.now(); } });
        box.innerHTML = historyHtml();
      } else if (ren) {
        const c = state.chats.find((x) => x.id === ren.dataset.chatRename);
        const title = c && window.prompt('Nouveau nom de la conversation', c.title);
        if (title && title.trim()) {
          update((s) => { const x = s.chats.find((y) => y.id === c.id); x.title = title.trim().slice(0, 80); x.updatedAt = Date.now(); });
          box.innerHTML = historyHtml();
        }
      } else if (del) {
        const id = del.dataset.chatDel;
        update((s) => { s.chats = s.chats.filter((c) => c.id !== id); s.deleted[id] = Date.now(); });
        if (currentId === id) setCurrent(null);
        box.innerHTML = historyHtml();
      } else if (e.target.closest('[data-chat-export]')) {
        exportChats();
      } else if (e.target.closest('[data-chat-wipe]')) {
        openConfirm({
          title: 'Effacer tout l\'historique ?',
          text: 'Toutes les conversations seront supprimées, sur cet appareil et sur les autres. Les conversations épinglées aussi.',
          confirm: 'Tout effacer',
          onConfirm: () => {
            setCurrent(null);
            update((s) => { for (const c of s.chats) s.deleted[c.id] = Date.now(); s.chats = []; });
            toast('Historique effacé');
          },
        });
      }
    });
  });
}

export function onChatSubmit(form) {
  const q = form.q.value;
  if (!q.trim() || pending) return;
  form.q.value = '';
  setChatDraft('');
  ask(q);
}

export function testAssistant() {
  return callAssistantApi({ kind: 'chat', system: 'Réponds seulement "OK".', messages: [{ role: 'user', text: 'Test' }] })
    .then(() => toast('Assistant connecté'))
    .catch((e) => toast(e.message));
}

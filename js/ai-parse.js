// Lecture prudente des réponses de l'IA : on ne garde que ce qui est valide, rien n'est inventé côté application.
import { normalize } from './text.js';

export function parseJsonArray(text) {
  const clean = String(text || '').replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, '').trim();
  try {
    const data = JSON.parse(clean);
    if (Array.isArray(data)) return data;
    if (Array.isArray(data?.tasks)) return data.tasks;
  } catch { /* réponse illisible */ }
  return [];
}

// mails : [{ id, ... }] envoyés à l'IA ; projects : projets existants.
export function normalizeProposals(list, mails, projects) {
  const byId = new Map(mails.map((m) => [m.id, m]));
  const seen = new Set();
  const out = [];
  for (const p of list) {
    const mail = byId.get(String(p?.mailId ?? ''));
    const title = String(p?.title || '').trim().slice(0, 140);
    if (!mail || !title) continue;
    const key = mail.id + '|' + normalize(title);
    if (seen.has(key)) continue;
    seen.add(key);
    const project = p.project
      ? projects.find((x) => !x.archived && normalize(x.name) === normalize(String(p.project)))
      : null;
    out.push({
      key: 'p' + out.length,
      mailId: mail.id,
      title,
      due: /^\d{4}-\d{2}-\d{2}$/.test(p.due) ? p.due : null,
      time: /^\d{2}:\d{2}$/.test(p.time) ? p.time : null,
      priority: [0, 1, 2, 3].includes(Number(p.priority)) ? Number(p.priority) : 0,
      projectId: project ? project.id : null,
      reason: String(p.reason || '').slice(0, 160),
      checked: true,
    });
  }
  return out;
}

// Réponse du chat : { reply, actions }. Si l'IA a répondu en texte simple, on garde le texte.
export function parseAssistantReply(text) {
  const clean = String(text || '').replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, '').trim();
  try {
    const data = JSON.parse(clean);
    if (data && typeof data === 'object' && !Array.isArray(data)) {
      return { reply: String(data.reply || '').trim(), actions: Array.isArray(data.actions) ? data.actions : [] };
    }
  } catch { /* texte simple */ }
  return { reply: clean, actions: [] };
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const HM = /^([01]\d|2[0-3]):[0-5]\d$/;
const validDate = (s) => ISO.test(s) && !isNaN(Date.parse(s + 'T00:00:00'));

const DOMAIN_LIST = ['Études', 'Carrière', 'Association', 'Finances', 'Santé', 'Relations', 'Perso'];
const str = (v, n) => String(v ?? '').trim().slice(0, n);
const findProject = (projects, name) => (name
  ? projects.find((p) => !p.archived && normalize(p.name) === normalize(String(name))) || null
  : null);
const domainOf = (d) => DOMAIN_LIST.find((x) => normalize(x) === normalize(String(d || ''))) || '';
const daysOf = (list) => [...new Set((Array.isArray(list) ? list : []).map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort();

function recurrenceOf(r) {
  if (r?.freq === 'daily') return { freq: 'daily', days: [] };
  if (r?.freq === 'weekly') return { freq: 'weekly', days: daysOf(r.days) };
  return null;
}

// Champs modifiables d'une tâche : seuls ceux présents dans la demande sont changés.
function taskPatch(a, projects) {
  const patch = {};
  if (a.title != null && str(a.title, 140)) patch.title = str(a.title, 140);
  if ('due' in a) { if (a.due === null) patch.due = null; else if (validDate(a.due)) patch.due = a.due; }
  if ('time' in a) { if (a.time === null) patch.time = null; else if (HM.test(a.time)) patch.time = a.time; }
  if ('start' in a) { if (a.start === null) patch.start = null; else if (validDate(a.start)) patch.start = a.start; }
  if ('priority' in a && [0, 1, 2, 3].includes(Number(a.priority))) patch.priority = Number(a.priority);
  if ('project' in a) {
    if (a.project === null) patch.projectId = null;
    else { const p = findProject(projects, a.project); if (p) patch.projectId = p.id; }
  }
  if (typeof a.notes === 'string') patch.notes = a.notes.slice(0, 2000);
  return patch;
}

// Ne garde que des actions complètes et valides. refs : repères courts donnés à l'IA (t1, e2, g1…) vers les vrais identifiants.
export function normalizeActions(list, projects, refs = {}) {
  const out = [];
  const ref = (v, prefix) => { const k = String(v ?? '').trim().toLowerCase(); return k.startsWith(prefix) && refs[k] ? refs[k] : null; };
  for (const a of Array.isArray(list) ? list.slice(0, 40) : []) {
    if (!a || typeof a !== 'object') continue;
    const title = str(a.title, 140);
    switch (a.type) {
      case 'add_task': {
        if (!title) break;
        const project = findProject(projects, a.project);
        out.push({
          type: 'task', title,
          due: validDate(a.due) ? a.due : null,
          time: HM.test(a.time) ? a.time : null,
          priority: [0, 1, 2, 3].includes(Number(a.priority)) ? Number(a.priority) : 0,
          projectId: project ? project.id : null,
          projectGiven: Boolean(a.project),
          recurrence: recurrenceOf(a.recurrence),
          notes: typeof a.notes === 'string' ? a.notes.slice(0, 2000) : '',
        });
        break;
      }
      case 'add_event': {
        if (!title || !validDate(a.date)) break; // pas de date, pas d'événement
        const start = HM.test(a.start) ? a.start : null;
        const end = start && HM.test(a.end) && a.end > start ? a.end : null;
        out.push({ type: 'event', title, date: a.date, start, end, allDay: !start, location: str(a.location, 100) });
        break;
      }
      case 'update_task': {
        const id = ref(a.ref, 't');
        const patch = taskPatch(a, projects);
        if (id && Object.keys(patch).length) out.push({ type: 'update_task', id, patch });
        break;
      }
      case 'complete_task':
      case 'delete_task': {
        const id = ref(a.ref, 't');
        if (id) out.push({ type: a.type, id });
        break;
      }
      case 'update_event': {
        const id = ref(a.ref, 'e');
        if (!id) break;
        const patch = {};
        if (title) patch.title = title;
        if (validDate(a.date)) patch.date = a.date;
        if ('start' in a) patch.start = HM.test(a.start) ? a.start : null;
        if ('end' in a) patch.end = HM.test(a.end) ? a.end : null;
        if (typeof a.location === 'string') patch.location = str(a.location, 100);
        if ('start' in patch) patch.allDay = !patch.start;
        if (patch.start && patch.end && patch.end <= patch.start) patch.end = null;
        if (Object.keys(patch).length) out.push({ type: 'update_event', id, patch });
        break;
      }
      case 'delete_event': {
        const id = ref(a.ref, 'e');
        if (id) out.push({ type: 'delete_event', id });
        break;
      }
      case 'add_project': {
        const name = str(a.name || a.title, 60);
        if (!name || findProject(projects, name)) break; // pas de doublon
        out.push({ type: 'project', name, domain: domainOf(a.domain), description: str(a.description, 300) });
        break;
      }
      case 'add_goal': {
        if (!title) break;
        const milestones = (Array.isArray(a.milestones) ? a.milestones : []).map((m) => str(typeof m === 'string' ? m : m?.title, 120)).filter(Boolean).slice(0, 12);
        const projectIds = (Array.isArray(a.projects) ? a.projects : []).map((n) => findProject(projects, n)?.id).filter(Boolean);
        out.push({ type: 'goal', title, domain: domainOf(a.domain), deadline: validDate(a.deadline) ? a.deadline : null, milestones, projectIds });
        break;
      }
      case 'complete_milestone': {
        const goalId = ref(a.ref, 'g');
        const name = str(a.milestone, 120);
        if (goalId && name) out.push({ type: 'complete_milestone', goalId, milestone: name });
        break;
      }
      case 'add_habit': {
        if (!title) break;
        out.push({ type: 'habit', title, days: daysOf(a.days) });
        break;
      }
      case 'add_followup': {
        const person = str(a.person, 80);
        const subject = str(a.subject || a.title, 140);
        if (!person || !subject) break;
        out.push({ type: 'followup', person, subject, kind: a.kind === 'relancer' ? 'relancer' : 'attente', remindOn: validDate(a.remindOn) ? a.remindOn : null });
        break;
      }
      case 'add_idea': {
        const text = str(a.text || a.title, 500);
        if (text) out.push({ type: 'idea', text });
        break;
      }
      default: break;
    }
  }
  return out;
}

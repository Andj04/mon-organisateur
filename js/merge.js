// Fusion de deux versions des données (cet appareil et Google Drive).
// Pour chaque élément, la version modifiée le plus récemment l'emporte ; une suppression l'emporte
// sur toute modification plus ancienne.
const LISTS = ['projects', 'tasks', 'events', 'ideas', 'followups', 'chats', 'accounts', 'goals', 'vision', 'habits'];
const MAX_CHATS = 100; // plus toutes les conversations épinglées
const TOMBSTONE_DAYS = 90;

const stamp = (x) => x.updatedAt || x.lastActivity || x.createdAt || 0;

function mergeList(a = [], b = [], deleted) {
  const byId = new Map();
  for (const x of [...a, ...b]) {
    const cur = byId.get(x.id);
    if (!cur || stamp(x) > stamp(cur)) byId.set(x.id, x);
  }
  return [...byId.values()].filter((x) => !(deleted[x.id] && deleted[x.id] >= stamp(x)));
}

// Mails marqués « Vu » : ceux des deux appareils sont gardés, pendant 60 jours.
export function mergeSeen(x = {}, y = {}, now = Date.now()) {
  const out = {};
  for (const [id, at] of [...Object.entries(x || {}), ...Object.entries(y || {})]) {
    if (at >= now - 60 * 86400000) out[id] = Math.max(out[id] || 0, at);
  }
  return out;
}

export function mergeData(a, b) {
  const deleted = { ...(a.deleted || {}) };
  for (const [id, at] of Object.entries(b.deleted || {})) deleted[id] = Math.max(deleted[id] || 0, at);
  const limit = Date.now() - TOMBSTONE_DAYS * 86400000;
  for (const id of Object.keys(deleted)) if (deleted[id] < limit) delete deleted[id];

  const newer = (a.savedAt || 0) >= (b.savedAt || 0) ? a : b;
  const out = { deleted, savedAt: Math.max(a.savedAt || 0, b.savedAt || 0) };
  for (const k of LISTS) out[k] = mergeList(a[k], b[k], deleted);

  const seen = new Set();
  out.log = [...(a.log || []), ...(b.log || [])]
    .filter((l) => { const k = l.taskId + ':' + l.at; if (seen.has(k)) return false; seen.add(k); return true; })
    .sort((x, y) => x.at - y.at)
    .slice(-2000);

  // Habitudes : chaque jour coché ou décoché garde sa propre date, pour ne rien perdre entre deux appareils.
  const habitsA = new Map((a.habits || []).map((h) => [h.id, h]));
  const habitsB = new Map((b.habits || []).map((h) => [h.id, h]));
  out.habits = out.habits.map((h) => {
    const log = {};
    for (const src of [habitsA.get(h.id)?.log, habitsB.get(h.id)?.log, h.log]) {
      for (const [day, v] of Object.entries(src || {})) if (!log[day] || (v.at || 0) > (log[day].at || 0)) log[day] = v;
    }
    return { ...h, log };
  });

  // Conversations : une même conversation continuée sur deux appareils garde les messages des deux.
  const chatsA = new Map((a.chats || []).map((c) => [c.id, c]));
  const chatsB = new Map((b.chats || []).map((c) => [c.id, c]));
  out.chats = out.chats.map((c) => {
    const ca = chatsA.get(c.id);
    const cb = chatsB.get(c.id);
    if (!ca || !cb) return c;
    const key = (m) => m.id || `${m.role}|${m.at || ''}|${m.text}`;
    const byKey = new Map();
    for (const m of [...ca.messages, ...cb.messages]) {
      const k = key(m);
      const cur = byKey.get(k);
      // Pour un même message, garde la version où des actions ont été annulées.
      if (!cur || (m.actions || []).filter((x) => x.undone).length > (cur.actions || []).filter((x) => x.undone).length) byKey.set(k, m);
    }
    const messages = [...byKey.values()].map((m, i) => [m, i]).sort(([x, i], [y, j]) => (x.at && y.at ? x.at - y.at : i - j)).map(([m]) => m);
    return { ...c, messages };
  });
  const sortedChats = out.chats.sort((x, y) => stamp(y) - stamp(x));
  const keepIds = new Set([...sortedChats.filter((c) => c.pinned), ...sortedChats.filter((c) => !c.pinned).slice(0, MAX_CHATS)].map((c) => c.id));
  out.chats = sortedChats.filter((c) => keepIds.has(c.id));
  // Un même compte mail ajouté sur deux appareils ne doit apparaître qu'une fois.
  const seenAcc = new Set();
  out.accounts = out.accounts.sort((x, y) => stamp(x) - stamp(y)).filter((acc) => {
    const k = acc.type + ':' + acc.email;
    if (seenAcc.has(k)) return false;
    seenAcc.add(k);
    return true;
  });

  // Coffre : mot de passe le plus récent, autorisations de chaque compte réunies.
  const va = a.vault || {};
  const vb = b.vault || {};
  const newerVault = (va.updatedAt || 0) >= (vb.updatedAt || 0) ? va : vb;
  const olderVault = newerVault === va ? vb : va;
  out.vault = {
    appPassword: newerVault.appPassword || olderVault.appPassword || '',
    refresh: Object.fromEntries(Object.entries({ ...(olderVault.refresh || {}), ...(newerVault.refresh || {}) })
      // Autorisation d'un compte mail retiré : supprimée aussi.
      .filter(([k]) => !k.startsWith('gmail:') || out.accounts.some((acc) => 'gmail:' + acc.email === k))),
    updatedAt: Math.max(va.updatedAt || 0, vb.updatedAt || 0),
  };

  out.model = newer.model || a.model || b.model;
  out.stats = newer.stats || a.stats || b.stats;
  // Réglages partagés : les plus récents l'emportent, sans perdre ce qu'une ancienne version ne connaissait pas.
  const older = newer === a ? b : a;
  const os = older.shared || {};
  const ns = newer.shared || {};
  out.shared = {
    ...os, ...ns,
    timetable: { ...(os.timetable || {}), ...(ns.timetable || {}) },
    prefs: { ...(os.prefs || {}), ...(ns.prefs || {}) },
    seenMails: mergeSeen(os.seenMails, ns.seenMails),
  };
  return out;
}

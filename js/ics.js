// Import d'un agenda au format .ics (Google Agenda, Outlook, Apple Calendar…), lu sur l'appareil.
// Les répétitions simples (chaque jour, chaque semaine, chaque mois) sont dépliées sur la période choisie.

const pad = (n) => String(n).padStart(2, '0');
const isoOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const hmOf = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const DAYS = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };

function unescapeText(v) {
  return v.replace(/\\n/gi, ' ').replace(/\\([,;\\])/g, '$1').trim();
}

// « 20270105 », « 20270105T090000 » ou « 20270105T090000Z » (UTC, converti en heure locale).
function parseDate(value, params) {
  const m = String(value).match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/);
  if (!m) return null;
  const [, y, mo, d, h, mi, s, z] = m;
  if (h == null || /VALUE=DATE(?!-)/i.test(params || '')) return { date: new Date(+y, +mo - 1, +d), allDay: true };
  const date = z ? new Date(Date.UTC(+y, +mo - 1, +d, +h, +mi, +(s || 0))) : new Date(+y, +mo - 1, +d, +h, +mi, +(s || 0));
  return { date, allDay: false };
}

function lines(text) {
  // Les lignes longues sont coupées et continuent sur la suivante après un espace.
  return String(text).replace(/\r\n/g, '\n').replace(/\n[ \t]/g, '').split('\n');
}

export function parseICS(text, { from, to } = {}) {
  const fromD = from ? new Date(from + 'T00:00:00') : new Date(Date.now() - 30 * 86400000);
  const toD = to ? new Date(to + 'T23:59:59') : new Date(Date.now() + 180 * 86400000);
  const raw = [];
  let cur = null;
  for (const line of lines(text)) {
    if (line === 'BEGIN:VEVENT') { cur = { exdates: [] }; continue; }
    if (line === 'END:VEVENT') { if (cur) raw.push(cur); cur = null; continue; }
    if (!cur) continue;
    const i = line.indexOf(':');
    if (i < 0) continue;
    const head = line.slice(0, i);
    const value = line.slice(i + 1);
    const [name, ...rest] = head.split(';');
    const params = rest.join(';');
    switch (name.toUpperCase()) {
      case 'SUMMARY': cur.title = unescapeText(value); break;
      case 'LOCATION': cur.location = unescapeText(value); break;
      case 'UID': cur.uid = value.trim(); break;
      case 'DTSTART': cur.start = parseDate(value.trim(), params); break;
      case 'DTEND': cur.end = parseDate(value.trim(), params); break;
      case 'RRULE': cur.rrule = Object.fromEntries(value.split(';').map((p) => p.split('='))); break;
      case 'EXDATE': for (const v of value.split(',')) { const d = parseDate(v.trim(), params); if (d) cur.exdates.push(isoOf(d.date)); } break;
      case 'STATUS': cur.cancelled = /CANCELLED/i.test(value); break;
      default: break;
    }
  }

  const out = [];
  const seen = new Set();
  for (const e of raw) {
    if (!e.start || e.cancelled) continue;
    const duration = e.end ? e.end.date - e.start.date : 0;
    const push = (startDate) => {
      if (startDate < fromD || startDate > toD) return;
      const date = isoOf(startDate);
      if (e.exdates.includes(date)) return;
      const key = (e.uid || e.title) + '|' + date + '|' + (e.start.allDay ? '' : hmOf(startDate));
      if (seen.has(key)) return;
      seen.add(key);
      const endDate = new Date(startDate.getTime() + duration);
      const sameDay = isoOf(endDate) === date;
      out.push({
        title: (e.title || 'Sans titre').slice(0, 140),
        date,
        start: e.start.allDay ? null : hmOf(startDate),
        end: e.start.allDay || !duration || !sameDay ? null : hmOf(endDate),
        allDay: e.start.allDay,
        location: (e.location || '').slice(0, 100),
        uid: e.uid || '',
      });
    };
    const r = e.rrule;
    if (!r || !['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'].includes(r.FREQ)) { push(e.start.date); continue; }
    const interval = Math.max(1, Number(r.INTERVAL) || 1);
    const count = Number(r.COUNT) || Infinity;
    const until = r.UNTIL ? parseDate(r.UNTIL)?.date : null;
    const byDay = r.BYDAY ? r.BYDAY.split(',').map((x) => DAYS[x.slice(-2)]).filter((x) => x != null) : null;
    const base = e.start.date;
    let n = 0;
    // Jusqu'à 2 000 occurrences examinées : largement assez pour six mois d'agenda.
    for (let k = 0, guard = 0; n < count && guard < 2000; k++, guard++) {
      let candidates;
      if (r.FREQ === 'DAILY') candidates = [new Date(base.getFullYear(), base.getMonth(), base.getDate() + k * interval, base.getHours(), base.getMinutes())];
      else if (r.FREQ === 'WEEKLY') {
        const monday = new Date(base.getFullYear(), base.getMonth(), base.getDate() - ((base.getDay() + 6) % 7) + k * 7 * interval, base.getHours(), base.getMinutes());
        candidates = (byDay || [base.getDay()]).map((wd) => new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + ((wd + 6) % 7), base.getHours(), base.getMinutes()))
          .sort((a, b) => a - b);
      } else if (r.FREQ === 'MONTHLY') candidates = [new Date(base.getFullYear(), base.getMonth() + k * interval, base.getDate(), base.getHours(), base.getMinutes())];
      else candidates = [new Date(base.getFullYear() + k * interval, base.getMonth(), base.getDate(), base.getHours(), base.getMinutes())];
      let stop = false;
      for (const c of candidates) {
        if (c < base) continue;
        if ((until && c > until) || c > toD || n >= count) { stop = true; break; }
        n++;
        push(c);
      }
      if (stop) break;
    }
  }
  return out.sort((a, b) => (a.date + (a.start || '')).localeCompare(b.date + (b.start || '')));
}

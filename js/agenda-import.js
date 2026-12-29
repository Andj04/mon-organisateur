// Fenêtre « Importer » de l'agenda : fichier .ics pour tout le monde, emploi du temps de l'école en option.
import { state, update, uid } from './store.js';
import { esc } from './text.js';
import { icon } from './icons.js';
import { openSheet, closeSheet } from './sheets.js';
import { parseICS } from './ics.js';
import { openTimetableImport } from './timetable.js';
import { toast } from './toast.js';
import { fmt } from './dates.js';

export const schoolEnabled = () => Boolean(state.shared.prefs.schoolTimetable);

// Ajoute les événements lus ; un même événement importé deux fois est remplacé, pas dupliqué.
export function addIcsEvents(list) {
  const key = (e) => (e.uid || e.title) + '|' + e.date + '|' + (e.start || '');
  const keys = new Set(list.map(key));
  update((s) => {
    const old = s.events.filter((e) => e.source === 'ics' && keys.has(key(e)));
    for (const e of old) s.deleted[e.id] = Date.now();
    s.events = s.events.filter((e) => !old.includes(e));
    for (const e of list) s.events.push({ ...e, notes: '', id: uid(), source: 'ics', createdAt: Date.now(), updatedAt: Date.now() });
  }, { undoable: true });
}

function pickerHtml() {
  return `
  <div class="agenda-import">
    <h2 class="sheet-title">Importer dans l'agenda</h2>
    <div class="card form-card">
      <strong>${icon('calendar')} Un agenda (.ics)</strong>
      <p class="fine">Depuis Google Agenda, Outlook ou Apple Calendar, exporte ton agenda au format .ics, puis choisis le fichier ici. Il est lu sur ton appareil. Les événements d'un mois avant à six mois après aujourd'hui sont ajoutés.</p>
      <label class="btn primary file-btn">${icon('upload')}Choisir un fichier .ics<input type="file" accept=".ics,text/calendar" data-ics-file hidden></label>
      <div class="ics-status" aria-live="polite"></div>
    </div>
    ${schoolEnabled() ? `
    <div class="card form-card">
      <strong>${icon('upload')} Emploi du temps de l'École Centrale Casablanca</strong>
      <p class="fine">Excel ou PDF de l'école, trié selon ta filière, ton option et tes groupes.</p>
      <button class="btn" data-import="school">Importer l'emploi du temps</button>
    </div>` : ''}
    <div class="sheet-actions"><button class="btn ghost" data-action="close-sheet">Fermer</button></div>
  </div>`;
}

export function openAgendaImport() {
  openSheet(pickerHtml(), (d) => {
    const box = d.querySelector('.agenda-import');
    let found = [];
    box.addEventListener('click', (e) => {
      if (e.target.closest('[data-import="school"]')) closeSheet(() => openTimetableImport());
      if (e.target.closest('[data-ics-add]')) {
        addIcsEvents(found);
        closeSheet(() => toast(`${found.length} événement${found.length > 1 ? 's' : ''} ajouté${found.length > 1 ? 's' : ''} à l'agenda`));
      }
    });
    box.addEventListener('change', async (e) => {
      const input = e.target.closest('[data-ics-file]');
      if (!input?.files[0]) return;
      const status = box.querySelector('.ics-status');
      try {
        found = parseICS(await input.files[0].text());
        if (!found.length) throw new Error('Aucun événement trouvé sur la période dans ce fichier.');
        const first = found[0].date;
        const last = found[found.length - 1].date;
        status.innerHTML = `<p class="fine">${icon('check')}<span>${found.length} événement${found.length > 1 ? 's' : ''} trouvé${found.length > 1 ? 's' : ''}, du ${esc(fmt(first, { day: 'numeric', month: 'long' }))} au ${esc(fmt(last, { day: 'numeric', month: 'long', year: 'numeric' }))}.</span></p>
          <button class="btn primary" data-ics-add>Ajouter à l'agenda</button>`;
      } catch (err) {
        status.innerHTML = `<p class="warn">${icon('alert')}${esc(err.message)}</p>`;
      }
    });
  });
}

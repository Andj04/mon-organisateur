import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseICS } from '../js/ics.js';

const ICS = `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:a1
SUMMARY:Réunion du bureau\\, salle B
LOCATION:B102
DTSTART:20270105T180000
DTEND:20270105T193000
END:VEVENT
BEGIN:VEVENT
UID:a2
SUMMARY:Anniversaire de
  Larissa
DTSTART;VALUE=DATE:20270110
DTEND;VALUE=DATE:20270111
END:VEVENT
BEGIN:VEVENT
UID:a3
SUMMARY:Sport
DTSTART:20270104T070000
DTEND:20270104T080000
RRULE:FREQ=WEEKLY;BYDAY=MO,WE;COUNT=4
EXDATE:20270106T070000
END:VEVENT
BEGIN:VEVENT
UID:a4
SUMMARY:Annulé
STATUS:CANCELLED
DTSTART:20270107T100000
END:VEVENT
END:VCALENDAR`;

test('import .ics : événements simples, journée entière, répétitions et exceptions', () => {
  const out = parseICS(ICS, { from: '2027-01-01', to: '2027-03-01' });
  assert.deepEqual(out.map((e) => [e.date, e.start, e.end, e.title]), [
    ['2027-01-04', '07:00', '08:00', 'Sport'],
    ['2027-01-05', '18:00', '19:30', 'Réunion du bureau, salle B'],
    ['2027-01-10', null, null, 'Anniversaire de Larissa'],
    ['2027-01-11', '07:00', '08:00', 'Sport'],
    ['2027-01-13', '07:00', '08:00', 'Sport'],
  ]);
  assert.equal(out[1].location, 'B102');
  assert.equal(out[2].allDay, true);
});

test('import .ics : seulement la période demandée', () => {
  const out = parseICS(ICS, { from: '2027-01-08', to: '2027-01-12' });
  assert.deepEqual(out.map((e) => e.date), ['2027-01-10', '2027-01-11']);
});

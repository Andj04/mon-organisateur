import { test } from 'node:test';
import assert from 'node:assert/strict';
import { notStartedIn, streak, goalProgressIn, balanceIn } from '../js/life.js';
import { mergeData } from '../js/merge.js';
import { createVault, unlockWithPassphrase, unlockWithRecovery, rewrapPassphrase, encryptJSON, decryptJSON, hashPin } from '../js/crypto.js';

const T = '2026-10-18'; // dimanche

test('alerte « pas commencé » selon le délai choisi', () => {
  const tasks = [
    { id: 'a', start: '2026-10-17', done: false },
    { id: 'b', start: '2026-10-15', done: false, startedAt: 1 },
    { id: 'c', start: '2026-10-18', done: false },
    { id: 'd', start: '2026-10-10', done: true },
    { id: 'e', start: '2026-10-14', done: false },
  ];
  assert.deepEqual(notStartedIn(tasks, T, 0).map((t) => t.id), ['e', 'a', 'c']);
  assert.deepEqual(notStartedIn(tasks, T, 1).map((t) => t.id), ['e', 'a']);
  assert.deepEqual(notStartedIn(tasks, T, 3).map((t) => t.id), ['e']);
});

test('série d\'une habitude : jours prévus seulement, aujourd\'hui ne casse pas la série', () => {
  const daily = { days: [], log: { '2026-10-15': { done: true }, '2026-10-16': { done: true }, '2026-10-17': { done: true } } };
  assert.equal(streak(daily, T), 3);
  daily.log[T] = { done: true };
  assert.equal(streak(daily, T), 4);
  // Sport lundi, mercredi, samedi : le jeudi et le vendredi ne comptent pas.
  const sport = { days: [1, 3, 6], log: { '2026-10-12': { done: true }, '2026-10-14': { done: true }, '2026-10-17': { done: true } } };
  assert.equal(streak(sport, T), 3);
  sport.log['2026-10-14'] = { done: false };
  assert.equal(streak(sport, T), 1);
});

test('avancement d\'un objectif : jalons, sinon tâches des projets liés', () => {
  assert.equal(goalProgressIn({ milestones: [{ done: true }, { done: false }, { done: false }, { done: true }] }, []), 0.5);
  const tasks = [{ projectId: 'p', done: true }, { projectId: 'p', done: false }, { projectId: 'q', done: true }];
  assert.equal(goalProgressIn({ milestones: [], projectIds: ['p'] }, tasks), 0.5);
  assert.equal(goalProgressIn({ milestones: [], projectIds: [] }, tasks), 0);
});

test('équilibre de vie : tâches terminées par domaine sur 30 jours', () => {
  const now = Date.UTC(2026, 9, 18);
  const projects = [{ id: 'p', domain: 'Études' }, { id: 'q', domain: 'Santé' }, { id: 'r' }];
  const log = [
    { projectId: 'p', at: now - 86400000 }, { projectId: 'p', at: now - 2 * 86400000 },
    { projectId: 'q', at: now - 40 * 86400000 }, { projectId: 'r', at: now - 86400000 }, { projectId: null, at: now },
  ];
  const b = balanceIn(log, projects, 30, now);
  assert.equal(b.counts['Études'], 2);
  assert.equal(b.counts['Santé'], 0);
  assert.equal(b.none, 2);
});

test('synchro : objectifs fusionnés, jours d\'habitude cochés sur deux appareils conservés', () => {
  const a = { savedAt: 2, goals: [{ id: 'g', title: 'A', updatedAt: 5 }], habits: [{ id: 'h', updatedAt: 10, log: { '2026-10-17': { done: true, at: 10 } } }], deleted: {} };
  const b = { savedAt: 1, goals: [{ id: 'g', title: 'B', updatedAt: 9 }, { id: 'g2', title: 'C', updatedAt: 1 }], habits: [{ id: 'h', updatedAt: 12, log: { '2026-10-18': { done: true, at: 12 }, '2026-10-17': { done: false, at: 3 } } }], deleted: {} };
  const m = mergeData(a, b);
  assert.deepEqual(m.goals.map((g) => g.title).sort(), ['B', 'C']);
  assert.deepEqual(m.habits[0].log, { '2026-10-17': { done: true, at: 10 }, '2026-10-18': { done: true, at: 12 } });
});

test('chiffrement : phrase secrète, clé de récupération, changement de phrase', async () => {
  const { key, meta, recoveryKey } = await createVault('ma petite phrase');
  assert.match(recoveryKey, /^([A-Z2-9]{4}-){7}[A-Z2-9]{4}$/);
  const data = { savedAt: 7, tasks: [{ id: 't', title: 'Rédiger le rapport' }] };
  const file = await encryptJSON(data, key, meta);
  assert.ok(!JSON.stringify(file).includes('Rédiger'));
  assert.deepEqual(await decryptJSON(file, key), data);

  assert.equal(await unlockWithPassphrase(meta, 'mauvaise phrase'), null);
  const k2 = await unlockWithPassphrase(meta, 'ma petite phrase');
  assert.deepEqual(await decryptJSON(file, k2), data);
  const k3 = await unlockWithRecovery(meta, recoveryKey.toLowerCase().replace(/-/g, ' '));
  assert.deepEqual(await decryptJSON(file, k3), data);

  const meta2 = await rewrapPassphrase(meta, key, 'nouvelle phrase');
  assert.equal(await unlockWithPassphrase(meta2, 'ma petite phrase'), null);
  assert.ok(await unlockWithPassphrase(meta2, 'nouvelle phrase'));
  await assert.rejects(decryptJSON(file, null), (e) => e.locked === true);
  assert.deepEqual(await decryptJSON({ savedAt: 1, tasks: [] }, null), { savedAt: 1, tasks: [] });
});

test('code de verrouillage : empreinte stable avec le même sel', async () => {
  const h = await hashPin('1234');
  assert.equal((await hashPin('1234', h.salt)).hash, h.hash);
  assert.notEqual((await hashPin('4321', h.salt)).hash, h.hash);
});
